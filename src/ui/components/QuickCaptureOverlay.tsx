import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Modal,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import {
  RecordingPresets,
  requestRecordingPermissionsAsync,
  setAudioModeAsync,
  useAudioRecorder,
} from 'expo-audio';
import { getPersistentAudioDirectoryUri } from '../../adapters/native/audio-vault';
import {
  isOnDeviceSpeechAvailable,
  startLiveOnDeviceSpeech,
  supportsStrictOfflineSpeech,
} from '../../adapters/native/on-device-speech';
import { CaptureModality } from '../../core/domain/types';
import { useMuki } from '../context/MukiContext';

const BAR_COUNT = 24;

function formatDuration(ms: number): string {
  const totalSec = Math.floor(ms / 1000);
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function normalizeMetering(db: number | undefined): number {
  if (typeof db !== 'number' || Number.isNaN(db)) {
    return 0.18 + Math.random() * 0.45;
  }
  const clamped = Math.max(-60, Math.min(0, db));
  return Number((0.14 + ((clamped + 60) / 60) * 0.82).toFixed(2));
}

export function QuickCaptureOverlay() {
  const {
    captureOpen,
    captureMode,
    closeCapture,
    service,
    theme,
    refreshAll,
    showToast,
  } = useMuki();

  const nativeRecorder = useAudioRecorder({
    ...RecordingPresets.HIGH_QUALITY,
    isMeteringEnabled: true,
  });

  const [mode, setMode] = useState<CaptureModality>(captureMode);
  const [textValue, setTextValue] = useState('');
  const [saving, setSaving] = useState(false);

  // Voice recording state
  const [recState, setRecState] = useState<'idle' | 'recording' | 'paused'>('idle');
  const [micWarning, setMicWarning] = useState<string | null>(null);
  const [onDeviceLiveActive, setOnDeviceLiveActive] = useState(false);
  const [durationMs, setDurationMs] = useState(0);
  const [bars, setBars] = useState<number[]>(() => Array(BAR_COUNT).fill(0.18));
  const [liveTranscript, setLiveTranscript] = useState('');
  const [queueOfflineOnly, setQueueOfflineOnly] = useState(false);

  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const samplesRef = useRef<number[]>([]);
  const mediaRecorderRef = useRef<any>(null);
  const mediaChunksRef = useRef<Blob[]>([]);
  const speechRecRef = useRef<any>(null);
  const nativeAudioActiveRef = useRef(false);
  const onDeviceSpeechHandleRef = useRef<{ stop: () => void; abort: () => void } | null>(null);
  const onDeviceAudioUriRef = useRef<string | null>(null);
  const committedTranscriptRef = useRef<string>('');
  const liveTranscriptRef = useRef<string>('');
  const latestVolumeRef = useRef<number>(0.24);

  const setCombinedTranscript = useCallback((text: string) => {
    liveTranscriptRef.current = text;
    setLiveTranscript(text);
  }, []);

  const stopMediaHardware = useCallback(async (abortSpeech: boolean = false) => {
    if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }

    if (onDeviceSpeechHandleRef.current) {
      const handle = onDeviceSpeechHandleRef.current;
      onDeviceSpeechHandleRef.current = null;
      if (abortSpeech) handle.abort();
      else handle.stop();
    }

    if (Platform.OS !== 'web' && nativeAudioActiveRef.current) {
      nativeAudioActiveRef.current = false;
      try {
        await nativeRecorder.stop();
      } catch {
        // ignore if already stopped
      }
      try {
        await setAudioModeAsync({ allowsRecording: false, playsInSilentMode: true });
      } catch {
        // ignore
      }
      return;
    }

    try {
      if (speechRecRef.current) {
        speechRecRef.current.stop();
        speechRecRef.current = null;
      }
    } catch {
      // ignore
    }
    try {
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
        mediaRecorderRef.current.stop();
        mediaRecorderRef.current.stream?.getTracks?.().forEach((t: any) => t.stop());
      }
    } catch {
      // ignore
    }
  }, [nativeRecorder]);

  const startWaveformLoop = useCallback(() => {
    if (timerRef.current) clearInterval(timerRef.current);
    timerRef.current = setInterval(() => {
      setDurationMs((prev) => prev + 120);
      let level = latestVolumeRef.current;
      if (Platform.OS !== 'web' && nativeAudioActiveRef.current) {
        try {
          const st = nativeRecorder.getStatus();
          level = normalizeMetering(st.metering);
        } catch {
          level = 0.2 + Math.random() * 0.5;
        }
      } else if (!onDeviceSpeechHandleRef.current) {
        level = 0.16 + Math.random() * 0.72;
      } else {
        // Decay slightly when quiet so waveform breathes smoothly
        latestVolumeRef.current = Math.max(0.16, latestVolumeRef.current * 0.88);
      }
      samplesRef.current.push(Number(level.toFixed(2)));
      if (samplesRef.current.length > 64) samplesRef.current.shift();
      setBars((prev) => [...prev.slice(1), level]);
    }, 120);
  }, [nativeRecorder]);

  const launchOnDeviceSpeechSession = useCallback(async (): Promise<boolean> => {
    if (!isOnDeviceSpeechAvailable()) return false;
    const outputDir = getPersistentAudioDirectoryUri();
    const fileName = `voice_${Date.now()}.wav`;

    const handle = await startLiveOnDeviceSpeech({
      outputDirectory: outputDir,
      outputFileName: fileName,
      callbacks: {
        onPartial: (partial) => {
          const prefix = committedTranscriptRef.current;
          const combined = prefix ? `${prefix} ${partial}` : partial;
          setCombinedTranscript(combined.trim());
        },
        onFinal: (finalText) => {
          const prefix = committedTranscriptRef.current;
          const combined = prefix ? `${prefix} ${finalText}` : finalText;
          committedTranscriptRef.current = combined.trim();
          setCombinedTranscript(committedTranscriptRef.current);
        },
        onVolume: (v) => {
          latestVolumeRef.current = v;
        },
        onAudioSaved: (uri) => {
          onDeviceAudioUriRef.current = uri;
        },
        onError: (msg, code) => {
          if (code === 'no-speech' || code === 'speech-timeout') return;
          setMicWarning(msg);
        },
        onEnd: () => {
          onDeviceSpeechHandleRef.current = null;
        },
      },
    });

    if (handle) {
      onDeviceSpeechHandleRef.current = handle;
      setOnDeviceLiveActive(true);
      return true;
    }
    return false;
  }, [setCombinedTranscript]);

  const startVoiceRecording = useCallback(async () => {
    setRecState('recording');
    setMicWarning(null);
    setOnDeviceLiveActive(false);
    setDurationMs(0);
    committedTranscriptRef.current = '';
    onDeviceAudioUriRef.current = null;
    setCombinedTranscript('');
    samplesRef.current = [];
    mediaChunksRef.current = [];
    setBars(Array(BAR_COUNT).fill(0.2));

    if (Platform.OS !== 'web') {
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});

      // Preferred on standalone Pixel / iOS builds: simultaneous live on-device STT + audio file capture!
      const startedOnDevice = await launchOnDeviceSpeechSession();
      if (startedOnDevice) {
        startWaveformLoop();
        return;
      }

      // Fallback for Expo Go (where native speech module isn't bundled): direct expo-audio recording
      try {
        const perm = await requestRecordingPermissionsAsync();
        if (!perm.granted) {
          setMicWarning('Microphone permission denied — you can still type your note below.');
          setRecState('paused');
          return;
        }
        await setAudioModeAsync({
          allowsRecording: true,
          playsInSilentMode: true,
        });
        await nativeRecorder.prepareToRecordAsync();
        nativeRecorder.record();
        nativeAudioActiveRef.current = true;
      } catch (err) {
        setMicWarning(
          err instanceof Error
            ? `Mic unavailable (${err.message}). You can still type below.`
            : 'Mic unavailable on this device.'
        );
      }
      startWaveformLoop();
      return;
    }

    startWaveformLoop();

    // Web microphone capture (strictly initiated only on explicit user voice capture)
    if (typeof navigator !== 'undefined' && navigator.mediaDevices?.getUserMedia) {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        if (typeof MediaRecorder !== 'undefined') {
          const mr = new MediaRecorder(stream);
          mediaRecorderRef.current = mr;
          mr.ondataavailable = (ev: any) => {
            if (ev.data && ev.data.size > 0) mediaChunksRef.current.push(ev.data);
          };
          mr.start();
        }
      } catch {
        setMicWarning('Browser mic unavailable — type below or enable mic access.');
      }
    }

    const win = globalThis as any;
    const SpeechRecognitionCtor = win.SpeechRecognition || win.webkitSpeechRecognition;
    if (SpeechRecognitionCtor) {
      try {
        const sr = new SpeechRecognitionCtor();
        sr.continuous = true;
        sr.interimResults = true;
        sr.lang = 'en-US';
        sr.onresult = (event: any) => {
          let combined = '';
          for (let i = 0; i < event.results.length; i++) {
            combined += event.results[i][0].transcript;
          }
          setCombinedTranscript(combined.trim());
        };
        sr.start();
        speechRecRef.current = sr;
      } catch {
        // Offline / unsupported browser speech API is fine
      }
    }
  }, [launchOnDeviceSpeechSession, nativeRecorder, setCombinedTranscript, startWaveformLoop]);

  useEffect(() => {
    if (captureOpen) {
      setMode(captureMode);
      setTextValue('');
      setQueueOfflineOnly(false);
      if (captureMode === 'voice') {
        startVoiceRecording();
      } else {
        stopMediaHardware(true);
        setRecState('idle');
      }
    } else {
      stopMediaHardware(true);
      setRecState('idle');
    }
    return () => {
      stopMediaHardware(true);
    };
  }, [captureOpen, captureMode, startVoiceRecording, stopMediaHardware]);

  const switchMode = (next: CaptureModality) => {
    setMode(next);
    if (next === 'voice') {
      startVoiceRecording();
    } else {
      stopMediaHardware(true);
      setRecState('idle');
    }
  };

  const togglePause = async () => {
    if (recState === 'recording') {
      if (timerRef.current) {
        clearInterval(timerRef.current);
        timerRef.current = null;
      }
      if (onDeviceSpeechHandleRef.current) {
        committedTranscriptRef.current = liveTranscriptRef.current;
        onDeviceSpeechHandleRef.current.stop();
        onDeviceSpeechHandleRef.current = null;
      } else if (Platform.OS !== 'web' && nativeAudioActiveRef.current) {
        try {
          nativeRecorder.pause();
        } catch {
          // ignore
        }
      } else {
        try {
          mediaRecorderRef.current?.pause?.();
        } catch {
          // ignore
        }
      }
      setRecState('paused');
    } else if (recState === 'paused') {
      if (onDeviceLiveActive) {
        await launchOnDeviceSpeechSession();
      } else if (Platform.OS !== 'web' && nativeAudioActiveRef.current) {
        try {
          nativeRecorder.record();
        } catch {
          // ignore
        }
      } else {
        try {
          mediaRecorderRef.current?.resume?.();
        } catch {
          // ignore
        }
      }
      setRecState('recording');
      startWaveformLoop();
    }
  };

  const handleCancel = async () => {
    await stopMediaHardware(true);
    setRecState('idle');
    setTextValue('');
    setCombinedTranscript('');
    closeCapture();
  };

  const handleSaveText = async () => {
    if (!textValue.trim() || saving) return;
    setSaving(true);
    try {
      const outcome = await service.captureText(textValue);
      await refreshAll();
      if (Platform.OS !== 'web') {
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
      }
      const extras: string[] = [];
      if (outcome.tasks.length > 0) extras.push(`${outcome.tasks.length} task`);
      if (outcome.reminders.length > 0) extras.push(`${outcome.reminders.length} reminder`);
      showToast(
        extras.length > 0
          ? `Saved locally · extracted ${extras.join(' & ')}`
          : `Saved as ${outcome.memory.category} · On-device`
      );
      setTextValue('');
      closeCapture();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not save capture');
    } finally {
      setSaving(false);
    }
  };

  const handleFinishVoice = async () => {
    if (saving) return;
    setSaving(true);
    if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }

    try {
      let audioUri = `local://muki/audio/voice_${Date.now()}.m4a`;
      let mimeType = Platform.OS === 'web' ? 'audio/webm' : 'audio/m4a';
      let sizeBytes = Math.max(12_000, Math.round(durationMs * 8));

      if (onDeviceLiveActive) {
        if (onDeviceSpeechHandleRef.current) {
          onDeviceSpeechHandleRef.current.stop();
          onDeviceSpeechHandleRef.current = null;
        }
        // Allow native audioend / final result events up to 450ms to flush cleanly
        await new Promise((r) => setTimeout(r, 450));
        if (onDeviceAudioUriRef.current) {
          audioUri = onDeviceAudioUriRef.current;
          mimeType = audioUri.endsWith('.wav') ? 'audio/wav' : 'audio/m4a';
        }
      } else if (Platform.OS !== 'web' && nativeAudioActiveRef.current) {
        nativeAudioActiveRef.current = false;
        try {
          await nativeRecorder.stop();
          if (nativeRecorder.uri) {
            audioUri = nativeRecorder.uri;
          }
        } catch {
          // keep fallback URI if emulator mic threw on stop
        }
        try {
          await setAudioModeAsync({ allowsRecording: false, playsInSilentMode: true });
        } catch {
          // ignore
        }
      } else {
        await stopMediaHardware(false);
        if (Platform.OS === 'web' && mediaChunksRef.current.length > 0 && typeof URL !== 'undefined') {
          const blob = new Blob(mediaChunksRef.current, { type: 'audio/webm' });
          audioUri = URL.createObjectURL(blob);
          sizeBytes = blob.size;
        }
      }

      const finalTranscript = liveTranscriptRef.current.trim();
      const outcome = await service.captureVoice({
        uri: audioUri,
        mimeType,
        durationMs: Math.max(1000, durationMs),
        sizeBytes,
        waveformSamples: samplesRef.current.length > 0 ? samplesRef.current : bars,
        liveTranscriptHint: queueOfflineOnly ? undefined : finalTranscript || undefined,
      });

      await refreshAll();
      if (Platform.OS !== 'web') {
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
      }
      if (outcome.memory.processingStatus === 'failed') {
        showToast('Audio saved safely · Open in Inbox to transcribe');
      } else {
        const extras: string[] = [];
        if (outcome.tasks.length > 0) extras.push(`${outcome.tasks.length} task`);
        if (outcome.reminders.length > 0) extras.push(`${outcome.reminders.length} reminder`);
        showToast(
          extras.length > 0
            ? `Voice saved · extracted ${extras.join(' & ')}`
            : `Voice saved · ${outcome.memory.category}`
        );
      }
      setRecState('idle');
      setCombinedTranscript('');
      closeCapture();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not save recording');
    } finally {
      setSaving(false);
    }
  };

  const c = theme.colors;

  return (
    <Modal
      visible={captureOpen}
      transparent
      animationType="fade"
      onRequestClose={handleCancel}
    >
      <View style={[styles.backdrop, { backgroundColor: c.overlayBackdrop }]}>
        <Pressable style={StyleSheet.absoluteFill} onPress={handleCancel} />
        <View
          style={[
            styles.sheet,
            {
              backgroundColor: c.surface,
              borderColor: c.border,
            },
          ]}
        >
          {/* Minimal header & mode toggle */}
          <View style={styles.headerRow}>
            <View style={[styles.segmented, { backgroundColor: c.surfaceElevated }]}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Voice capture mode"
                onPress={() => switchMode('voice')}
                style={[
                  styles.segBtn,
                  mode === 'voice' && { backgroundColor: c.surface, borderColor: c.border },
                ]}
              >
                <Ionicons
                  name="mic-outline"
                  size={15}
                  color={mode === 'voice' ? c.textPrimary : c.textSecondary}
                />
                <Text
                  style={[
                    styles.segLabel,
                    { color: mode === 'voice' ? c.textPrimary : c.textSecondary },
                  ]}
                >
                  Voice
                </Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Text capture mode"
                onPress={() => switchMode('text')}
                style={[
                  styles.segBtn,
                  mode === 'text' && { backgroundColor: c.surface, borderColor: c.border },
                ]}
              >
                <Ionicons
                  name="create-outline"
                  size={15}
                  color={mode === 'text' ? c.textPrimary : c.textSecondary}
                />
                <Text
                  style={[
                    styles.segLabel,
                    { color: mode === 'text' ? c.textPrimary : c.textSecondary },
                  ]}
                >
                  Text
                </Text>
              </Pressable>
            </View>

            <View style={styles.localPill}>
              <View style={[styles.dotSmall, { backgroundColor: c.success }]} />
              <Text style={[styles.localPillText, { color: c.textMuted }]}>
                {onDeviceLiveActive && supportsStrictOfflineSpeech()
                  ? 'On-device offline'
                  : 'On-device'}
              </Text>
            </View>

            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Close quick capture"
              onPress={handleCancel}
              style={styles.closeBtn}
            >
              <Ionicons name="close" size={20} color={c.textSecondary} />
            </Pressable>
          </View>

          {mode === 'voice' ? (
            <View style={styles.voiceBody}>
              {/* Recording indicator & timer */}
              <View style={styles.recStatusRow}>
                <View
                  style={[
                    styles.recDot,
                    { backgroundColor: recState === 'recording' ? c.danger : c.warning },
                  ]}
                />
                <Text style={[styles.recStatusText, { color: c.textPrimary }]}>
                  {recState === 'recording'
                    ? onDeviceLiveActive
                      ? 'Listening on-device'
                      : 'Recording'
                    : 'Paused'}
                </Text>
                <Text style={[styles.timerText, { color: c.textSecondary }]}>
                  {formatDuration(durationMs)}
                </Text>
              </View>

              {micWarning && (
                <Text style={[styles.warningText, { color: c.warning }]}>{micWarning}</Text>
              )}

              {/* Animated waveform */}
              <View style={[styles.waveformBox, { backgroundColor: c.surfaceElevated }]}>
                {bars.map((val, idx) => (
                  <View
                    key={idx}
                    style={[
                      styles.waveBar,
                      {
                        height: Math.max(8, Math.round(val * 46)),
                        backgroundColor: recState === 'recording' ? c.accent : c.textMuted,
                        opacity: 0.45 + val * 0.55,
                      },
                    ]}
                  />
                ))}
              </View>

              {/* Live transcript preview / editable note */}
              <TextInput
                value={liveTranscript}
                onChangeText={(txt) => {
                  committedTranscriptRef.current = txt;
                  setCombinedTranscript(txt);
                }}
                placeholder={
                  onDeviceLiveActive
                    ? 'Speak naturally… your words appear here offline on your phone'
                    : 'Recording audio… (optional: type a note or leave blank to transcribe)'
                }
                placeholderTextColor={c.textMuted}
                multiline
                style={[
                  styles.transcriptBox,
                  {
                    backgroundColor: c.bg,
                    borderColor: c.border,
                    color: c.textPrimary,
                  },
                ]}
              />

              {/* Offline audio-only preservation option */}
              <Pressable
                onPress={() => setQueueOfflineOnly((v) => !v)}
                style={styles.offlineToggleRow}
              >
                <Ionicons
                  name={queueOfflineOnly ? 'checkbox' : 'square-outline'}
                  size={16}
                  color={queueOfflineOnly ? c.accent : c.textMuted}
                />
                <Text style={[styles.offlineToggleText, { color: c.textSecondary }]}>
                  Save raw audio now, transcribe later in Inbox
                </Text>
              </Pressable>

              {/* Voice Controls: Cancel, Pause/Resume, Finish */}
              <View style={styles.voiceActions}>
                <Pressable
                  onPress={handleCancel}
                  style={[styles.secondaryBtn, { borderColor: c.border }]}
                >
                  <Text style={[styles.secondaryBtnText, { color: c.textSecondary }]}>
                    Cancel
                  </Text>
                </Pressable>

                <Pressable
                  onPress={togglePause}
                  style={[styles.secondaryBtn, { borderColor: c.border }]}
                >
                  <Ionicons
                    name={recState === 'recording' ? 'pause' : 'play'}
                    size={16}
                    color={c.textPrimary}
                  />
                  <Text style={[styles.secondaryBtnText, { color: c.textPrimary }]}>
                    {recState === 'recording' ? 'Pause' : 'Resume'}
                  </Text>
                </Pressable>

                <Pressable
                  onPress={handleFinishVoice}
                  disabled={saving}
                  style={[styles.primaryBtn, { backgroundColor: c.accent }]}
                >
                  <Ionicons name="checkmark" size={17} color={c.accentText} />
                  <Text style={[styles.primaryBtnText, { color: c.accentText }]}>
                    {saving ? 'Processing…' : 'Finish & Save'}
                  </Text>
                </Pressable>
              </View>
            </View>
          ) : (
            <View style={styles.textBody}>
              <TextInput
                autoFocus
                multiline
                value={textValue}
                onChangeText={setTextValue}
                placeholder="Capture a thought, promise, idea, task, or reminder… Muki organizes it automatically."
                placeholderTextColor={c.textMuted}
                style={[styles.textInput, { color: c.textPrimary }]}
              />
              <View style={styles.textFooter}>
                <Text style={[styles.hintText, { color: c.textMuted }]}>
                  No folders or tags needed · stays offline
                </Text>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Save captured note"
                  onPress={handleSaveText}
                  disabled={!textValue.trim() || saving}
                  style={[
                    styles.primaryBtn,
                    {
                      backgroundColor: textValue.trim() ? c.accent : c.surfaceElevated,
                    },
                  ]}
                >
                  <Text
                    style={[
                      styles.primaryBtnText,
                      { color: textValue.trim() ? c.accentText : c.textMuted },
                    ]}
                  >
                    {saving ? 'Saving…' : 'Save'}
                  </Text>
                </Pressable>
              </View>
            </View>
          )}
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    padding: 18,
  },
  sheet: {
    width: '100%',
    maxWidth: 540,
    borderRadius: 22,
    borderWidth: 1,
    padding: 20,
    shadowColor: '#000',
    shadowOpacity: 0.12,
    shadowRadius: 24,
    shadowOffset: { width: 0, height: 10 },
    elevation: 10,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 18,
    gap: 10,
  },
  segmented: {
    flexDirection: 'row',
    borderRadius: 999,
    padding: 3,
    gap: 4,
  },
  segBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingVertical: 6,
    paddingHorizontal: 14,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: 'transparent',
  },
  segLabel: {
    fontSize: 13,
    fontWeight: '600',
  },
  localPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginLeft: 'auto',
  },
  dotSmall: {
    width: 7,
    height: 7,
    borderRadius: 99,
  },
  localPillText: {
    fontSize: 12,
    fontWeight: '500',
  },
  closeBtn: {
    padding: 4,
  },
  voiceBody: {
    gap: 14,
  },
  recStatusRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  recDot: {
    width: 10,
    height: 10,
    borderRadius: 99,
  },
  recStatusText: {
    fontSize: 15,
    fontWeight: '600',
  },
  timerText: {
    fontSize: 14,
    fontVariant: ['tabular-nums'],
    marginLeft: 'auto',
  },
  warningText: {
    fontSize: 12,
    lineHeight: 17,
  },
  waveformBox: {
    height: 68,
    borderRadius: 14,
    paddingHorizontal: 14,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 4,
  },
  waveBar: {
    flex: 1,
    borderRadius: 99,
    maxWidth: 6,
  },
  transcriptBox: {
    minHeight: 72,
    maxHeight: 130,
    borderWidth: 1,
    borderRadius: 12,
    padding: 12,
    fontSize: 14,
    lineHeight: 20,
    textAlignVertical: 'top',
  },
  offlineToggleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  offlineToggleText: {
    fontSize: 12,
  },
  voiceActions: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end',
    gap: 8,
    marginTop: 4,
  },
  textBody: {
    gap: 14,
  },
  textInput: {
    minHeight: 130,
    maxHeight: 240,
    fontSize: 16,
    lineHeight: 24,
    textAlignVertical: 'top',
  },
  textFooter: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingTop: 10,
  },
  hintText: {
    fontSize: 12,
  },
  primaryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingVertical: 10,
    paddingHorizontal: 18,
    borderRadius: 999,
  },
  primaryBtnText: {
    fontSize: 14,
    fontWeight: '600',
  },
  secondaryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingVertical: 9,
    paddingHorizontal: 14,
    borderRadius: 999,
    borderWidth: 1,
  },
  secondaryBtnText: {
    fontSize: 13,
    fontWeight: '500',
  },
});
