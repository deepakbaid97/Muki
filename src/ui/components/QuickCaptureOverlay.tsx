import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Keyboard,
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
  LiveOnDeviceSpeechHandle,
  startLiveOnDeviceSpeech,
  supportsStrictOfflineSpeech,
} from '../../adapters/native/on-device-speech';
import { CaptureModality } from '../../core/domain/types';
import { useMuki } from '../context/MukiContext';
import { CARD_SHADOW } from '../theme/tokens';

const BAR_COUNT = 19;

function formatDuration(ms: number): string {
  const totalSec = Math.floor(ms / 1000);
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function normalizeMetering(db: number | undefined): number {
  if (typeof db !== 'number' || Number.isNaN(db)) {
    return 0.22 + Math.random() * 0.55;
  }
  const clamped = Math.max(-60, Math.min(0, db));
  return Number((0.14 + ((clamped + 60) / 60) * 0.84).toFixed(2));
}

export function QuickCaptureOverlay() {
  const {
    captureOpen,
    captureMode,
    closeCapture,
    service,
    theme,
    privacySettings,
    captureVoiceInBackground,
    refreshAll,
    showToast,
  } = useMuki();

  const isWhisperActive = privacySettings.voiceEngine === 'whisper-on-device';

  const nativeRecorder = useAudioRecorder({
    ...RecordingPresets.HIGH_QUALITY,
    isMeteringEnabled: true,
  });

  const [mode, setMode] = useState<CaptureModality>(captureMode);
  const [textValue, setTextValue] = useState('');
  const [saving, setSaving] = useState(false);
  const [keyboardHeight, setKeyboardHeight] = useState(0);

  useEffect(() => {
    const showEvent = Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow';
    const hideEvent = Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide';
    const showSub = Keyboard.addListener(showEvent, (e) => {
      setKeyboardHeight(e.endCoordinates?.height ?? 0);
    });
    const hideSub = Keyboard.addListener(hideEvent, () => {
      setKeyboardHeight(0);
    });
    return () => {
      showSub.remove();
      hideSub.remove();
    };
  }, []);

  const [recState, setRecState] = useState<'idle' | 'recording' | 'paused'>('idle');
  const [micWarning, setMicWarning] = useState<string | null>(null);
  const [onDeviceLiveActive, setOnDeviceLiveActive] = useState(false);
  const [durationMs, setDurationMs] = useState(0);
  const [bars, setBars] = useState<number[]>(() =>
    Array.from({ length: BAR_COUNT }, (_, i) => {
      const dist = Math.abs(i - Math.floor(BAR_COUNT / 2)) / (BAR_COUNT / 2);
      return Number((0.2 + (1 - dist) * 0.45).toFixed(2));
    })
  );
  const [liveTranscript, setLiveTranscript] = useState('');

  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const samplesRef = useRef<number[]>([]);
  const mediaRecorderRef = useRef<any>(null);
  const mediaChunksRef = useRef<Blob[]>([]);
  const speechRecRef = useRef<any>(null);
  const nativeAudioActiveRef = useRef(false);
  const onDeviceSpeechHandleRef = useRef<LiveOnDeviceSpeechHandle | null>(null);
  const onDeviceAudioUriRef = useRef<string | null>(null);
  const committedTranscriptRef = useRef<string>('');
  const liveTranscriptRef = useRef<string>('');
  const latestVolumeRef = useRef<number>(0.3);

  const setCombinedTranscript = useCallback((text: string) => {
    liveTranscriptRef.current = text;
    setLiveTranscript(text);
  }, []);

  const stopMediaHardware = useCallback(
    async (abortSpeech: boolean = false) => {
      if (timerRef.current) {
        clearInterval(timerRef.current);
        timerRef.current = null;
      }

      if (onDeviceSpeechHandleRef.current) {
        const handle = onDeviceSpeechHandleRef.current;
        onDeviceSpeechHandleRef.current = null;
        if (abortSpeech) handle.abort();
        else await handle.stop();
      }

      if (Platform.OS !== 'web' && nativeAudioActiveRef.current) {
        nativeAudioActiveRef.current = false;
        try {
          await nativeRecorder.stop();
        } catch {
          // ignore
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
    },
    [nativeRecorder]
  );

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
          level = 0.22 + Math.random() * 0.55;
        }
      } else if (!onDeviceSpeechHandleRef.current) {
        level = 0.18 + Math.random() * 0.72;
      } else {
        latestVolumeRef.current = Math.max(0.18, latestVolumeRef.current * 0.88);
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
          if (code === 'no-speech' || code === 'speech-timeout' || code === 'aborted') return;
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

    if (Platform.OS !== 'web') {
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
      const startedOnDevice = await launchOnDeviceSpeechSession();
      if (startedOnDevice) {
        startWaveformLoop();
        return;
      }

      try {
        const perm = await requestRecordingPermissionsAsync();
        if (!perm.granted) {
          setMicWarning('Mic permission needed — tap the keyboard icon to type instead.');
          setRecState('paused');
          return;
        }
        await setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true });
        await nativeRecorder.prepareToRecordAsync();
        nativeRecorder.record();
        nativeAudioActiveRef.current = true;
      } catch (err) {
        setMicWarning(err instanceof Error ? err.message : 'Mic unavailable.');
      }
      startWaveformLoop();
      return;
    }

    startWaveformLoop();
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
        // graceful fallback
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
        // ignore
      }
    }
  }, [launchOnDeviceSpeechSession, nativeRecorder, setCombinedTranscript, startWaveformLoop]);

  useEffect(() => {
    if (captureOpen) {
      setMode(captureMode);
      setTextValue('');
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
    if (saving) return;
    setMode(next);
    if (next === 'voice') {
      startVoiceRecording();
    } else {
      stopMediaHardware(true);
      setRecState('idle');
    }
  };

  const togglePause = async () => {
    if (saving) return;
    if (recState === 'recording') {
      if (timerRef.current) {
        clearInterval(timerRef.current);
        timerRef.current = null;
      }
      if (onDeviceSpeechHandleRef.current) {
        committedTranscriptRef.current = liveTranscriptRef.current;
        const handle = onDeviceSpeechHandleRef.current;
        onDeviceSpeechHandleRef.current = null;
        const stoppedUri = await handle.stop();
        if (stoppedUri) {
          onDeviceAudioUriRef.current = stoppedUri;
        }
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
      setMicWarning(null);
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
    if (saving) return;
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
      showToast(`Saved · ${outcome.memory.category}`);
      setTextValue('');
      closeCapture();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not save');
    } finally {
      setSaving(false);
    }
  };

  const handleFinishVoice = async () => {
    if (saving) return;
    setSaving(true);
    setMicWarning(null);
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
          const handle = onDeviceSpeechHandleRef.current;
          onDeviceSpeechHandleRef.current = null;
          const stoppedAudioUri = await handle.stop();
          if (stoppedAudioUri) {
            onDeviceAudioUriRef.current = stoppedAudioUri;
          }
        }
        if (onDeviceAudioUriRef.current) {
          audioUri = onDeviceAudioUriRef.current;
          mimeType = audioUri.endsWith('.wav') ? 'audio/wav' : 'audio/m4a';
        }
      } else if (Platform.OS !== 'web' && nativeAudioActiveRef.current) {
        nativeAudioActiveRef.current = false;
        try {
          await nativeRecorder.stop();
          if (nativeRecorder.uri) audioUri = nativeRecorder.uri;
        } catch {
          // fallback URI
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
      await captureVoiceInBackground({
        uri: audioUri,
        mimeType,
        durationMs: Math.max(1000, durationMs),
        sizeBytes,
        waveformSamples: samplesRef.current.length > 0 ? samplesRef.current : bars,
        liveTranscriptHint: finalTranscript || undefined,
      });

      if (Platform.OS !== 'web') {
        Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
      }
      showToast(
        isWhisperActive
          ? 'Saved · Whisper transcribing in background'
          : 'Saved · Organizing in background'
      );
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
  const f = theme.fonts;

  return (
    <Modal
      visible={captureOpen}
      transparent
      statusBarTranslucent
      animationType="slide"
      onRequestClose={handleCancel}
    >
      <View
        style={[
          styles.backdrop,
          {
            backgroundColor: c.overlayBackdrop,
            paddingBottom: keyboardHeight > 0 ? keyboardHeight + 16 : 28,
          },
        ]}
      >
        <Pressable style={StyleSheet.absoluteFill} onPress={handleCancel} />

        <View
          style={[
            styles.sheet,
            CARD_SHADOW,
            { backgroundColor: c.surface, borderColor: c.border },
          ]}
        >
          {/* Quiet top drag handle */}
          <View style={[styles.dragHandle, { backgroundColor: c.borderStrong }]} />

          {mode === 'voice' ? (
            <View style={styles.voiceBody}>
              {/* Minimal Top Row: Terracotta dot + Listening | Timer + Offline pill */}
              <View style={styles.statusRow}>
                <View style={styles.rowGap}>
                  <View
                    style={[
                      styles.recDot,
                      {
                        backgroundColor: saving
                          ? c.accent
                          : recState === 'recording'
                            ? c.terracotta
                            : c.textMuted,
                      },
                    ]}
                  />
                  <Text
                    style={[
                      styles.statusLabel,
                      { color: c.textPrimary, fontFamily: f.sansMedium },
                    ]}
                  >
                    {saving
                      ? isWhisperActive
                        ? 'Transcribing with Whisper…'
                        : 'Saving…'
                      : recState === 'recording'
                        ? 'Listening'
                        : 'Paused'}
                  </Text>
                </View>

                <View style={styles.rowGap}>
                  <Text
                    style={[
                      styles.timerText,
                      { color: c.textSecondary, fontFamily: f.sansMedium },
                    ]}
                  >
                    {formatDuration(durationMs)}
                  </Text>
                  <View style={[styles.offlineBadge, { backgroundColor: c.successSoft }]}>
                    <Text
                      style={[
                        styles.offlineText,
                        { color: c.success, fontFamily: f.sansSemiBold },
                      ]}
                    >
                      {isWhisperActive
                        ? 'Whisper'
                        : onDeviceLiveActive && supportsStrictOfflineSpeech()
                          ? 'Offline'
                          : 'Local'}
                    </Text>
                  </View>
                </View>
              </View>

              {micWarning && (
                <Text style={[styles.warnText, { color: c.terracotta, fontFamily: f.sansRegular }]}>
                  {micWarning}
                </Text>
              )}

              {/* Sculptural Organic Vertical Waveform */}
              <View style={styles.waveformWrap}>
                {bars.map((val, idx) => {
                  const centerBias = 1 - Math.abs(idx - (BAR_COUNT - 1) / 2) / (BAR_COUNT / 2);
                  const h = Math.max(10, Math.round((val * 0.72 + centerBias * 0.28) * 64));
                  const isEdge = centerBias < 0.35;
                  return (
                    <View
                      key={idx}
                      style={[
                        styles.waveBar,
                        {
                          height: h,
                          backgroundColor:
                            !saving && recState === 'recording' ? c.accent : c.textMuted,
                          opacity: isEdge ? 0.35 : 0.6 + val * 0.4,
                        },
                      ]}
                    />
                  );
                })}
              </View>

              {/* Editorial Live Transcript (Editable inline, borderless) */}
              <TextInput
                value={liveTranscript}
                onChangeText={(txt) => {
                  committedTranscriptRef.current = txt;
                  setCombinedTranscript(txt);
                }}
                placeholder="Speak naturally…"
                placeholderTextColor={c.textMuted}
                editable={!saving}
                multiline
                style={[
                  styles.liveProse,
                  { color: c.textPrimary, fontFamily: f.serifRegular },
                ]}
              />

              {/* Clean 4-Action Thumb Bar: X, Keyboard, Pause, ✓ Save */}
              <View style={styles.controlBar}>
                <View style={[styles.leftIcons, saving && { opacity: 0.35 }]}>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Cancel capture"
                    onPress={handleCancel}
                    disabled={saving}
                    hitSlop={10}
                    style={styles.iconAction}
                  >
                    <Ionicons name="close" size={22} color={c.textPrimary} />
                  </Pressable>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Switch to typing"
                    onPress={() => switchMode('text')}
                    disabled={saving}
                    hitSlop={10}
                    style={styles.iconAction}
                  >
                    <Ionicons name="keypad-outline" size={20} color={c.textPrimary} />
                  </Pressable>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={recState === 'recording' ? 'Pause recording' : 'Resume recording'}
                    onPress={togglePause}
                    disabled={saving}
                    hitSlop={10}
                    style={styles.iconAction}
                  >
                    <Ionicons
                      name={recState === 'recording' ? 'pause' : 'play'}
                      size={20}
                      color={c.textPrimary}
                    />
                  </Pressable>
                </View>

                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Save voice capture"
                  onPress={handleFinishVoice}
                  disabled={saving}
                  style={[styles.savePill, { backgroundColor: c.accent }]}
                >
                  <Ionicons name="checkmark" size={18} color={c.accentText} />
                  <Text
                    style={[
                      styles.savePillText,
                      { color: c.accentText, fontFamily: f.sansSemiBold },
                    ]}
                  >
                    {saving ? (isWhisperActive ? 'Whisper…' : 'Saving…') : 'Save'}
                  </Text>
                </Pressable>
              </View>
            </View>
          ) : (
            <View style={styles.textBody}>
              <View style={styles.statusRow}>
                <Text
                  style={[styles.statusLabel, { color: c.textSecondary, fontFamily: f.sansMedium }]}
                >
                  Quick note
                </Text>
                <View style={[styles.offlineBadge, { backgroundColor: c.successSoft }]}>
                  <Text
                    style={[
                      styles.offlineText,
                      { color: c.success, fontFamily: f.sansSemiBold },
                    ]}
                  >
                    Offline
                  </Text>
                </View>
              </View>

              <TextInput
                autoFocus
                multiline
                value={textValue}
                onChangeText={setTextValue}
                placeholder="What's on your mind?"
                placeholderTextColor={c.textMuted}
                style={[
                  styles.textProse,
                  { color: c.textPrimary, fontFamily: f.serifRegular },
                ]}
              />

              <View style={styles.controlBar}>
                <View style={styles.leftIcons}>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Cancel capture"
                    onPress={handleCancel}
                    hitSlop={10}
                    style={styles.iconAction}
                  >
                    <Ionicons name="close" size={22} color={c.textPrimary} />
                  </Pressable>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Switch to voice"
                    onPress={() => switchMode('voice')}
                    hitSlop={10}
                    style={styles.iconAction}
                  >
                    <Ionicons name="mic-outline" size={21} color={c.textPrimary} />
                  </Pressable>
                </View>

                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Save text note"
                  onPress={handleSaveText}
                  disabled={!textValue.trim() || saving}
                  style={[
                    styles.savePill,
                    {
                      backgroundColor: textValue.trim() ? c.accent : c.surfaceElevated,
                    },
                  ]}
                >
                  <Ionicons
                    name="checkmark"
                    size={18}
                    color={textValue.trim() ? c.accentText : c.textMuted}
                  />
                  <Text
                    style={[
                      styles.savePillText,
                      {
                        color: textValue.trim() ? c.accentText : c.textMuted,
                        fontFamily: f.sansSemiBold,
                      },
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
    justifyContent: 'flex-end',
    padding: 16,
    paddingBottom: 24,
  },
  sheet: {
    width: '100%',
    maxWidth: 520,
    alignSelf: 'center',
    borderRadius: 28,
    borderWidth: 1,
    paddingHorizontal: 24,
    paddingTop: 12,
    paddingBottom: 24,
  },
  dragHandle: {
    width: 38,
    height: 4,
    borderRadius: 99,
    alignSelf: 'center',
    marginBottom: 18,
    opacity: 0.45,
  },
  voiceBody: {
    gap: 22,
  },
  textBody: {
    gap: 18,
  },
  statusRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  rowGap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  recDot: {
    width: 9,
    height: 9,
    borderRadius: 99,
  },
  statusLabel: {
    fontSize: 14,
  },
  timerText: {
    fontSize: 13,
    fontVariant: ['tabular-nums'],
  },
  offlineBadge: {
    paddingVertical: 3,
    paddingHorizontal: 10,
    borderRadius: 999,
  },
  offlineText: {
    fontSize: 11,
  },
  warnText: {
    fontSize: 12,
    lineHeight: 17,
  },
  waveformWrap: {
    height: 76,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 6,
  },
  waveBar: {
    width: 4,
    borderRadius: 99,
  },
  liveProse: {
    minHeight: 72,
    maxHeight: 150,
    fontSize: 22,
    lineHeight: 30,
    textAlignVertical: 'top',
  },
  textProse: {
    minHeight: 130,
    maxHeight: 220,
    fontSize: 22,
    lineHeight: 30,
    textAlignVertical: 'top',
  },
  controlBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 4,
  },
  leftIcons: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 18,
  },
  iconAction: {
    padding: 6,
  },
  savePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    paddingVertical: 12,
    paddingHorizontal: 22,
    borderRadius: 999,
  },
  savePillText: {
    fontSize: 15,
  },
});
