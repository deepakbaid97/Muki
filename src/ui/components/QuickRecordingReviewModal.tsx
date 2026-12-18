import React, { useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Linking,
  Modal,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useAudioPlayer, useAudioPlayerStatus } from 'expo-audio';
import * as Haptics from 'expo-haptics';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useMuki } from '../context/MukiContext';
import { CARD_SHADOW } from '../theme/tokens';

function formatDuration(ms: number): string {
  const totalSec = Math.max(0, Math.round(ms / 1000));
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

function describeInterruption(reason?: string | null, recovered?: boolean): string | null {
  if (reason === 'audio_interruption') {
    return 'Recording paused by an interruption (such as a call) — your audio was kept safely.';
  }
  if (reason === 'audio_route_lost') {
    return 'Audio input changed — your captured recording was saved for review.';
  }
  if (reason === 'app_terminated' || recovered) {
    return 'Recovered from your last session — choose whether to save or discard it.';
  }
  return null;
}

/**
 * Minimal, native-feeling review sheet shown after stopping an iOS Quick Recording
 * (Control Center, Lock Screen, Action Button, or Dynamic Island Stop).
 *
 * Also surfaces:
 * - Active recording Stop controls if the user opens Muki mid-recording.
 * - Clear iOS Settings recovery if microphone permission was denied.
 */
export function QuickRecordingReviewModal() {
  const {
    theme,
    quickRecordingSnapshot,
    togglePauseQuickRecording,
    stopQuickRecording,
    saveQuickRecording,
    discardQuickRecording,
    dismissQuickRecordingTerminalState,
    openMemoryDetail,
    showToast,
  } = useMuki();
  const insets = useSafeAreaInsets();

  const {
    state,
    pendingRecording,
    startedAtMs,
    isPaused,
    pausedElapsedMs,
    permissionDenied,
    liveActivityDisabled,
    storageUnavailable,
    errorMessage,
    savedMemoryId,
  } = quickRecordingSnapshot;

  // Never block the screen while transcribing/organizing (`Processing`) or auto-saving
  // a background quick capture — the voice draft is already visible in the feed.
  const isAutoSaving = Boolean(pendingRecording?.autoSave);
  const isVisible =
    state === 'Recording' ||
    state === 'Stopping' ||
    ((state === 'AwaitingReview' || state === 'Saving') && !isAutoSaving) ||
    state === 'Discarding' ||
    (state === 'Failed' &&
      (permissionDenied ||
        liveActivityDisabled ||
        storageUnavailable ||
        Boolean(pendingRecording) ||
        Boolean(savedMemoryId)));

  // Live elapsed counter when Muki is opened while recording is still active
  const [liveElapsedMs, setLiveElapsedMs] = useState(0);
  useEffect(() => {
    if (state !== 'Recording' || !startedAtMs) {
      setLiveElapsedMs(0);
      return;
    }
    if (isPaused) {
      setLiveElapsedMs(Math.max(0, pausedElapsedMs ?? 0));
      return;
    }
    const tick = () => setLiveElapsedMs(Math.max(0, Date.now() - startedAtMs));
    tick();
    const id = setInterval(tick, 250);
    return () => clearInterval(id);
  }, [state, startedAtMs, isPaused, pausedElapsedMs]);

  const audioUri = pendingRecording?.uri ?? null;
  const player = useAudioPlayer(audioUri ? { uri: audioUri } : null);
  const playerStatus = useAudioPlayerStatus(player);

  useEffect(() => {
    if (!isVisible && playerStatus.playing) {
      try {
        player.pause();
      } catch {
        // ignore
      }
    }
  }, [isVisible, player, playerStatus.playing]);

  const bars = useMemo(() => {
    const raw = pendingRecording?.waveformSamples;
    if (raw && raw.length >= 12) return raw.slice(0, 28);
    return [
      0.24, 0.36, 0.58, 0.42, 0.72, 0.54, 0.3, 0.64, 0.82, 0.48, 0.36, 0.68, 0.52, 0.38, 0.6,
      0.44, 0.28, 0.5, 0.34, 0.26,
    ];
  }, [pendingRecording?.waveformSamples]);

  if (!isVisible) return null;

  const c = theme.colors;
  const f = theme.fonts;
  const busy = state === 'Stopping' || state === 'Saving' || state === 'Discarding';

  const handleTogglePlayback = () => {
    if (!audioUri) return;
    try {
      if (playerStatus.playing) {
        player.pause();
      } else {
        if (
          playerStatus.duration > 0 &&
          playerStatus.currentTime >= playerStatus.duration - 0.15
        ) {
          player.seekTo(0);
        }
        player.play();
      }
    } catch {
      showToast('Could not play audio preview');
    }
  };

  const handleTogglePause = async () => {
    if (Platform.OS !== 'web') {
      Haptics.selectionAsync().catch(() => {});
    }
    await togglePauseQuickRecording();
  };

  const handleStopNow = async () => {
    if (Platform.OS !== 'web') {
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
    }
    await stopQuickRecording();
  };

  const handleSave = async () => {
    try {
      if (playerStatus.playing) player.pause();
    } catch {
      // ignore
    }
    if (Platform.OS !== 'web') {
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
    }
    showToast('Saved — transcribing in background');
    const next = await saveQuickRecording();
    if (next.state === 'Completed') {
      dismissQuickRecordingTerminalState();
    }
  };

  const handleDiscard = async () => {
    try {
      if (playerStatus.playing) player.pause();
    } catch {
      // ignore
    }
    if (Platform.OS !== 'web') {
      Haptics.selectionAsync().catch(() => {});
    }
    await discardQuickRecording();
    showToast('Recording discarded');
  };

  const handleOpenSettings = async () => {
    try {
      await Linking.openSettings();
    } catch {
      showToast('Open iOS Settings → Muki → Microphone');
    }
  };

  const interruptionBanner = pendingRecording
    ? describeInterruption(
        pendingRecording.interruptedReason,
        pendingRecording.recoveredAfterTermination
      )
    : null;

  const playbackDurationMs =
    playerStatus.duration > 0
      ? Math.round(playerStatus.duration * 1000)
      : pendingRecording?.durationMs ?? 0;
  const playbackPosMs = Math.round((playerStatus.currentTime ?? 0) * 1000);
  const playRatio =
    playbackDurationMs > 0 ? Math.min(1, playbackPosMs / playbackDurationMs) : 0;

  return (
    <Modal
      visible={isVisible}
      transparent
      animationType="slide"
      onRequestClose={() => {
        if (state === 'Failed' && !pendingRecording) {
          dismissQuickRecordingTerminalState();
        }
      }}
    >
      <View style={styles.backdrop}>
        <View
          style={[
            styles.sheet,
            CARD_SHADOW,
            {
              backgroundColor: c.surface,
              borderColor: c.border,
              paddingBottom: Math.max(insets.bottom + 16, 28),
            },
          ]}
        >
          <View style={[styles.handle, { backgroundColor: c.borderStrong }]} />

          {/* Active Recording View */}
          {(state === 'Recording' || state === 'Stopping') && (
            <View style={styles.body}>
              <View
                style={[
                  styles.statusBadge,
                  { backgroundColor: isPaused ? c.accentSoft : c.dangerSoft },
                ]}
              >
                <View
                  style={[
                    styles.liveDot,
                    { backgroundColor: isPaused ? c.accent : c.danger },
                  ]}
                />
                <Text
                  style={[
                    styles.statusBadgeText,
                    { color: isPaused ? c.accent : c.danger, fontFamily: f.sansBold },
                  ]}
                >
                  {state === 'Stopping'
                    ? 'STOPPING…'
                    : isPaused
                      ? 'RECORDING PAUSED'
                      : 'MUKI IS LISTENING'}
                </Text>
              </View>

              <Text style={[styles.timerLarge, { color: c.textPrimary, fontFamily: f.serifMedium }]}>
                {formatDuration(liveElapsedMs)}
              </Text>
              <Text style={[styles.subtitle, { color: c.textSecondary, fontFamily: f.sansRegular }]}>
                {isPaused
                  ? 'Paused. Tap Resume to continue or Stop to finish.'
                  : 'Speak naturally. You can pause or stop anytime.'}
              </Text>

              <View style={styles.actionRow}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={isPaused ? 'Resume recording' : 'Pause recording'}
                  disabled={busy}
                  onPress={handleTogglePause}
                  style={({ pressed }) => [
                    styles.rowBtn,
                    {
                      backgroundColor: c.surfaceElevated,
                      borderColor: c.border,
                      borderWidth: 1,
                      opacity: busy || pressed ? 0.8 : 1,
                    },
                  ]}
                >
                  <Ionicons
                    name={isPaused ? 'play' : 'pause'}
                    size={18}
                    color={c.textPrimary}
                  />
                  <Text
                    style={[styles.primaryBtnText, { color: c.textPrimary, fontFamily: f.sansSemiBold }]}
                  >
                    {isPaused ? 'Resume' : 'Pause'}
                  </Text>
                </Pressable>

                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Stop recording"
                  disabled={busy}
                  onPress={handleStopNow}
                  style={({ pressed }) => [
                    styles.rowBtn,
                    { backgroundColor: c.danger, opacity: busy || pressed ? 0.8 : 1 },
                  ]}
                >
                  <Ionicons name="stop" size={18} color="#FFFFFF" />
                  <Text style={[styles.primaryBtnText, { color: '#FFFFFF', fontFamily: f.sansSemiBold }]}>
                    {state === 'Stopping' ? 'Finishing…' : 'Stop'}
                  </Text>
                </Pressable>
              </View>
            </View>
          )}

          {/* Permission Denied or Live Activities Disabled Recovery View */}
          {state === 'Failed' && (permissionDenied || liveActivityDisabled) && !pendingRecording && (
            <View style={styles.body}>
              <View style={[styles.iconCircle, { backgroundColor: c.terracottaSoft }]}>
                <Ionicons
                  name={permissionDenied ? 'mic-off-outline' : 'notifications-off-outline'}
                  size={24}
                  color={c.terracotta}
                />
              </View>
              <Text style={[styles.title, { color: c.textPrimary, fontFamily: f.serifMedium }]}>
                {permissionDenied ? 'Microphone access needed' : 'Enable Live Activities'}
              </Text>
              <Text style={[styles.subtitle, { color: c.textSecondary, fontFamily: f.sansRegular }]}>
                {permissionDenied
                  ? 'Muki needs microphone permission to record thoughts from Control Center, the Lock Screen, or the Action Button. Enable Microphone in iOS Settings.'
                  : 'iOS requires Live Activities to be enabled for background recording from Control Center or the Action Button. Turn on Live Activities for Muki in iOS Settings.'}
              </Text>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Open iOS Settings"
                onPress={handleOpenSettings}
                style={[styles.primaryBtn, { backgroundColor: c.accent }]}
              >
                <Text style={[styles.primaryBtnText, { color: c.accentText, fontFamily: f.sansSemiBold }]}>
                  Open iOS Settings
                </Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                onPress={dismissQuickRecordingTerminalState}
                style={styles.secondaryBtn}
              >
                <Text style={[styles.secondaryBtnText, { color: c.textSecondary, fontFamily: f.sansMedium }]}>
                  Not now
                </Text>
              </Pressable>
            </View>
          )}

          {/* Shared App Group Storage Error (no pending recording lost) */}
          {state === 'Failed' &&
            storageUnavailable &&
            !permissionDenied &&
            !liveActivityDisabled &&
            !pendingRecording && (
              <View style={styles.body}>
                <View style={[styles.iconCircle, { backgroundColor: c.dangerSoft }]}>
                  <Ionicons name="alert-circle-outline" size={24} color={c.danger} />
                </View>
                <Text style={[styles.title, { color: c.textPrimary, fontFamily: f.serifMedium }]}>
                  Quick recording storage unavailable
                </Text>
                <Text style={[styles.subtitle, { color: c.textSecondary, fontFamily: f.sansRegular }]}>
                  {errorMessage ??
                    'Shared App Group storage could not be accessed. Any existing recordings remain untouched.'}
                </Text>
                <Pressable
                  accessibilityRole="button"
                  onPress={dismissQuickRecordingTerminalState}
                  style={[styles.primaryBtn, { backgroundColor: c.accent }]}
                >
                  <Text style={[styles.primaryBtnText, { color: c.accentText, fontFamily: f.sansSemiBold }]}>
                    Close
                  </Text>
                </Pressable>
              </View>
            )}

          {/* Transcription Failed after Safe Persistence */}
          {state === 'Failed' &&
            !permissionDenied &&
            !liveActivityDisabled &&
            !storageUnavailable &&
            !pendingRecording &&
            savedMemoryId && (
            <View style={styles.body}>
              <View style={[styles.iconCircle, { backgroundColor: c.accentSoft }]}>
                <Ionicons name="checkmark-circle-outline" size={24} color={c.accent} />
              </View>
              <Text style={[styles.title, { color: c.textPrimary, fontFamily: f.serifMedium }]}>
                Audio saved safely
              </Text>
              <Text style={[styles.subtitle, { color: c.textSecondary, fontFamily: f.sansRegular }]}>
                {errorMessage ?? 'Transcription could not finish right now. You can retry inside the note.'}
              </Text>
              <Pressable
                accessibilityRole="button"
                onPress={() => {
                  const id = savedMemoryId;
                  dismissQuickRecordingTerminalState();
                  openMemoryDetail(id);
                }}
                style={[styles.primaryBtn, { backgroundColor: c.accent }]}
              >
                <Text style={[styles.primaryBtnText, { color: c.accentText, fontFamily: f.sansSemiBold }]}>
                  Open note
                </Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                onPress={dismissQuickRecordingTerminalState}
                style={styles.secondaryBtn}
              >
                <Text style={[styles.secondaryBtnText, { color: c.textSecondary, fontFamily: f.sansMedium }]}>
                  Close
                </Text>
              </Pressable>
            </View>
          )}

          {/* Save or Discard Review View */}
          {(state === 'AwaitingReview' ||
            state === 'Saving' ||
            state === 'Discarding' ||
            (state === 'Failed' && Boolean(pendingRecording))) && (
            <View style={styles.body}>
              <Text style={[styles.title, { color: c.textPrimary, fontFamily: f.serifMedium }]}>
                Review recording
              </Text>

              {interruptionBanner && (
                <View style={[styles.noticePill, { backgroundColor: c.accentSoft }]}>
                  <Ionicons name="information-circle-outline" size={16} color={c.accent} />
                  <Text
                    style={[styles.noticeText, { color: c.textPrimary, fontFamily: f.sansRegular }]}
                  >
                    {interruptionBanner}
                  </Text>
                </View>
              )}

              {errorMessage && state === 'Failed' && (
                <View style={[styles.noticePill, { backgroundColor: c.dangerSoft }]}>
                  <Ionicons name="alert-circle-outline" size={16} color={c.danger} />
                  <Text style={[styles.noticeText, { color: c.danger, fontFamily: f.sansMedium }]}>
                    {errorMessage}
                  </Text>
                </View>
              )}

              {/* Playback Card */}
              {pendingRecording && (
                <View
                  style={[
                    styles.playerCard,
                    { backgroundColor: c.surfaceElevated, borderColor: c.border },
                  ]}
                >
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={playerStatus.playing ? 'Pause recording preview' : 'Play recording preview'}
                    disabled={busy}
                    onPress={handleTogglePlayback}
                    style={[styles.playBtn, { backgroundColor: c.accent }]}
                  >
                    <Ionicons
                      name={playerStatus.playing ? 'pause' : 'play'}
                      size={18}
                      color={c.accentText}
                    />
                  </Pressable>

                  <View style={styles.waveformWrap}>
                    {bars.map((amp, i) => {
                      const ratio = (i + 1) / bars.length;
                      const played = playerStatus.playing ? ratio <= playRatio : false;
                      return (
                        <View
                          key={i}
                          style={[
                            styles.waveBar,
                            {
                              height: Math.max(6, Math.round(amp * 30)),
                              backgroundColor: played ? c.accent : c.borderStrong,
                            },
                          ]}
                        />
                      );
                    })}
                  </View>

                  <Text
                    style={[styles.durationText, { color: c.textSecondary, fontFamily: f.sansMedium }]}
                  >
                    {formatDuration(playerStatus.playing ? playbackPosMs : playbackDurationMs)}
                  </Text>
                </View>
              )}

              {/* Primary Action: Save recording */}
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Save recording"
                disabled={busy}
                onPress={handleSave}
                style={({ pressed }) => [
                  styles.primaryBtn,
                  { backgroundColor: c.accent, opacity: busy || pressed ? 0.8 : 1 },
                ]}
              >
                {state === 'Saving' ? (
                  <>
                    <ActivityIndicator size="small" color={c.accentText} />
                    <Text
                      style={[
                        styles.primaryBtnText,
                        { color: c.accentText, fontFamily: f.sansSemiBold },
                      ]}
                    >
                      Saving recording…
                    </Text>
                  </>
                ) : (
                  <>
                    <Ionicons name="checkmark-circle-outline" size={19} color={c.accentText} />
                    <Text
                      style={[
                        styles.primaryBtnText,
                        { color: c.accentText, fontFamily: f.sansSemiBold },
                      ]}
                    >
                      Save recording
                    </Text>
                  </>
                )}
              </Pressable>

              {/* Secondary Action: Discard */}
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Discard recording"
                disabled={busy}
                onPress={handleDiscard}
                style={({ pressed }) => [
                  styles.secondaryBtn,
                  { opacity: busy || pressed ? 0.6 : 1 },
                ]}
              >
                <Text
                  style={[styles.secondaryBtnText, { color: c.danger, fontFamily: f.sansSemiBold }]}
                >
                  {state === 'Discarding' ? 'Discarding…' : 'Discard'}
                </Text>
              </Pressable>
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
    backgroundColor: 'rgba(10, 12, 14, 0.46)',
    justifyContent: 'flex-end',
  },
  sheet: {
    borderTopLeftRadius: 26,
    borderTopRightRadius: 26,
    borderTopWidth: 1,
    paddingHorizontal: 22,
    paddingTop: 10,
  },
  handle: {
    width: 40,
    height: 4,
    borderRadius: 99,
    alignSelf: 'center',
    marginBottom: 18,
  },
  body: {
    gap: 14,
    alignItems: 'center',
  },
  statusBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    paddingVertical: 5,
    paddingHorizontal: 12,
    borderRadius: 999,
  },
  liveDot: {
    width: 8,
    height: 8,
    borderRadius: 99,
  },
  statusBadgeText: {
    fontSize: 11,
    letterSpacing: 0.7,
  },
  timerLarge: {
    fontSize: 44,
    lineHeight: 50,
    letterSpacing: -0.6,
  },
  iconCircle: {
    width: 50,
    height: 50,
    borderRadius: 999,
    alignItems: 'center',
    justifyContent: 'center',
  },
  title: {
    fontSize: 24,
    lineHeight: 30,
    textAlign: 'center',
  },
  subtitle: {
    fontSize: 14,
    lineHeight: 20,
    textAlign: 'center',
    paddingHorizontal: 8,
  },
  noticePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingVertical: 10,
    paddingHorizontal: 12,
    borderRadius: 14,
    width: '100%',
  },
  noticeText: {
    flex: 1,
    fontSize: 12.5,
    lineHeight: 17,
  },
  playerCard: {
    width: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 12,
    paddingHorizontal: 14,
    borderRadius: 18,
    borderWidth: 1,
  },
  playBtn: {
    width: 40,
    height: 40,
    borderRadius: 999,
    alignItems: 'center',
    justifyContent: 'center',
  },
  waveformWrap: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    height: 32,
  },
  waveBar: {
    width: 3,
    borderRadius: 99,
  },
  durationText: {
    fontSize: 13,
    minWidth: 38,
    textAlign: 'right',
  },
  primaryBtn: {
    width: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingVertical: 15,
    borderRadius: 999,
    marginTop: 4,
  },
  actionRow: {
    width: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    marginTop: 4,
  },
  rowBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingVertical: 15,
    borderRadius: 999,
  },
  primaryBtnText: {
    fontSize: 15.5,
  },
  secondaryBtn: {
    paddingVertical: 10,
    paddingHorizontal: 20,
  },
  secondaryBtnText: {
    fontSize: 14.5,
  },
});
