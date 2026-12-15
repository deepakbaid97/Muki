import React, { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  AppState,
  Linking,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { requestRecordingPermissionsAsync } from 'expo-audio';
import {
  EMBEDDING_MODELS,
  deleteEmbeddingModel,
  downloadEmbeddingModel,
  eraseAllEmbeddingModels,
  isEmbeddingModelDownloaded,
  isEmbeddingNativeAvailable,
} from '../../adapters/native/on-device-embeddings';
import {
  clearPendingOverlayCaptures,
  requestFloatingOverlayPermission,
  startFloatingOverlay,
  stopFloatingOverlay,
} from '../../adapters/native/floating-overlay';
import { exportJsonBackupFile } from '../../adapters/native/backup-export';
import { ensureNotificationPermissionAsync } from '../../adapters/native/runtime';
import {
  downloadOfflineSpeechPack,
  isOnDeviceSpeechAvailable,
  supportsStrictOfflineSpeech,
} from '../../adapters/native/on-device-speech';
import {
  WHISPER_MODELS,
  deleteWhisperModel,
  downloadWhisperModel,
  eraseAllWhisperModels,
  isWhisperModelDownloaded,
  isWhisperNativeAvailable,
} from '../../adapters/native/whisper-on-device';
import { APP_VERSION, PRIVACY_POLICY_URL, SUPPORT_URL } from '../../core/domain/app-meta';
import { PrivacySettings, WhisperModelId } from '../../core/domain/types';
import { ActiveSemanticModelId } from '../../core/ports/interfaces';
import { SemanticIndexStatus } from '../../core/usecases/memory-index-coordinator';
import { AiLabsSettingsSection, eraseAllAiLabsTraces } from '../../features/ai-labs';
import { useMuki } from '../context/MukiContext';

export function PrivacySettingsModal() {
  const {
    settingsOpen,
    setSettingsOpen,
    replayOnboarding,
    privacySettings,
    service,
    theme,
    overlayState,
    refreshOverlayState,
    refreshAll,
    showToast,
  } = useMuki();

  const [exportedPreview, setExportedPreview] = useState<string | null>(null);
  const [confirmWipe, setConfirmWipe] = useState(false);
  const [downloadingModel, setDownloadingModel] = useState<WhisperModelId | null>(null);
  const [whisperProgress, setWhisperProgress] = useState<number | null>(null);
  const [whisperStatusMsg, setWhisperStatusMsg] = useState<string | null>(null);
  const [downloadingEmbModel, setDownloadingEmbModel] = useState<ActiveSemanticModelId | null>(null);
  const [embProgress, setEmbProgress] = useState<number | null>(null);
  const [embStatusMsg, setEmbStatusMsg] = useState<string | null>(null);
  const [indexStatus, setIndexStatus] = useState<SemanticIndexStatus | null>(null);
  const [indexingNow, setIndexingNow] = useState(false);
  const [indexingCount, setIndexingCount] = useState(0);
  const [, setModelRefreshTick] = useState(0);
  const [overlayBusy, setOverlayBusy] = useState(false);
  const pendingOverlayAutoStartRef = useRef(false);

  useEffect(() => {
    if (!settingsOpen) return;
    service.getSemanticIndexStatus().then(setIndexStatus).catch(() => {});
  }, [settingsOpen, privacySettings.semanticSearchModelId, service]);

  useEffect(() => {
    if (!settingsOpen || Platform.OS !== 'android') return;
    refreshOverlayState().catch(() => {});

    const sub = AppState.addEventListener('change', async (nextState) => {
      if (nextState !== 'active') return;
      const fresh = await refreshOverlayState();
      if (
        pendingOverlayAutoStartRef.current &&
        fresh.hasOverlayPermission &&
        fresh.hasMicrophonePermission &&
        !fresh.running
      ) {
        pendingOverlayAutoStartRef.current = false;
        const started = await startFloatingOverlay();
        await refreshOverlayState();
        if (started) {
          showToast('Floating Voice Badge is now active on screen');
        }
      }
    });

    return () => sub.remove();
  }, [settingsOpen, refreshOverlayState, showToast]);

  if (!settingsOpen) return null;

  const c = theme.colors;

  const handleToggleFloatingOverlay = async (enable: boolean) => {
    if (overlayBusy) return;
    setOverlayBusy(true);
    try {
      if (!enable) {
        pendingOverlayAutoStartRef.current = false;
        await stopFloatingOverlay();
        await refreshOverlayState();
        showToast('Floating Voice Badge hidden');
        return;
      }

      const fresh = await refreshOverlayState();
      if (!fresh.supported) {
        showToast('Floating Voice Badge requires the standalone Android build');
        return;
      }

      if (!fresh.hasMicrophonePermission) {
        const micPerm = await requestRecordingPermissionsAsync();
        if (!micPerm.granted) {
          showToast('Microphone permission is required to record from the badge');
          await refreshOverlayState();
          return;
        }
      }

      const afterMic = await refreshOverlayState();
      if (!afterMic.hasOverlayPermission) {
        pendingOverlayAutoStartRef.current = true;
        showToast("Enable 'Display over other apps' for Muki, then return here");
        await requestFloatingOverlayPermission();
        return;
      }

      // Request Android 13+ notification permission so the foreground badge notification displays cleanly
      await ensureNotificationPermissionAsync();

      const started = await startFloatingOverlay();
      await refreshOverlayState();
      showToast(
        started
          ? 'Floating Voice Badge active · tap to record, tap again to stop'
          : 'Could not start Floating Voice Badge'
      );
    } finally {
      setOverlayBusy(false);
    }
  };

  const update = async (patch: Partial<PrivacySettings>) => {
    await service.updatePrivacySettings(patch);
    await refreshAll();
  };

  const handleToggleDemo = async (val: boolean) => {
    if (val) {
      await service.seedDemoData();
      showToast('Sample memories loaded (clearly tagged as Sample)');
    } else {
      await service.updatePrivacySettings({ showDemoData: false });
      showToast('Sample memories hidden');
    }
    await refreshAll();
  };

  const handleExport = async () => {
    const bundle = await service.exportAllData(privacySettings.showDemoData);
    const json = JSON.stringify(bundle, null, 2);
    setExportedPreview(json);

    const filename = `muki-backup-v${bundle.exportSchemaVersion}-${new Date()
      .toISOString()
      .slice(0, 10)}.json`;
    const outcome = await exportJsonBackupFile(json, filename);

    if (outcome.shared) {
      showToast(
        outcome.method === 'download'
          ? `Downloaded ${bundle.memories.length} memories (${filename})`
          : `Ready to save or share ${bundle.memories.length} memories`
      );
    } else {
      showToast(`Exported ${bundle.memories.length} memories (Schema v${bundle.exportSchemaVersion})`);
    }
  };

  const handleWipeAll = async () => {
    if (!confirmWipe) {
      setConfirmWipe(true);
      return;
    }
    await clearPendingOverlayCaptures();
    await eraseAllAiLabsTraces();
    await eraseAllEmbeddingModels();
    await eraseAllWhisperModels();
    await service.wipeAllData();
    setConfirmWipe(false);
    setExportedPreview(null);
    setWhisperStatusMsg(null);
    setEmbStatusMsg(null);
    setModelRefreshTick((t) => t + 1);
    await refreshOverlayState();
    await refreshAll();
    setIndexStatus(await service.getSemanticIndexStatus().catch(() => null));
    showToast('All local memories, audio, models, and reminders erased');
  };

  return (
    <Modal
      visible={settingsOpen}
      transparent
      animationType="fade"
      onRequestClose={() => setSettingsOpen(false)}
    >
      <View style={[styles.backdrop, { backgroundColor: c.overlayBackdrop }]}>
        <Pressable style={StyleSheet.absoluteFill} onPress={() => setSettingsOpen(false)} />
        <View style={[styles.sheet, { backgroundColor: c.surface, borderColor: c.border }]}>
          <View style={styles.header}>
            <View>
              <Text style={[styles.title, { color: c.textPrimary }]}>
                Privacy & Preferences
              </Text>
              <Text style={[styles.subtitle, { color: c.textSecondary }]}>
                Local-first vault · No account required
              </Text>
            </View>
            <Pressable onPress={() => setSettingsOpen(false)} style={{ padding: 6 }}>
              <Ionicons name="close" size={22} color={c.textSecondary} />
            </Pressable>
          </View>

          <ScrollView contentContainerStyle={styles.body} showsVerticalScrollIndicator={false}>
            {/* Privacy Status Banner */}
            <View style={[styles.card, { backgroundColor: c.successSoft, borderColor: c.border }]}>
              <View style={styles.rowGap}>
                <Ionicons name="shield-checkmark-outline" size={18} color={c.success} />
                <Text style={[styles.cardTitle, { color: c.success }]}>
                  100% On-Device Offline Mode
                </Text>
              </View>
              <Text style={[styles.bodySmall, { color: c.textSecondary }]}>
                Zero memories or recordings leave your device. Microphone activates only when you tap Record.
              </Text>
            </View>

            {/* Appearance */}
            <View style={[styles.card, { backgroundColor: c.bg, borderColor: c.border }]}>
              <Text style={[styles.cardTitle, { color: c.textPrimary }]}>Appearance</Text>
              <View style={styles.rowGap}>
                {(['system', 'light', 'dark'] as const).map((pref) => {
                  const active = privacySettings.themePreference === pref;
                  return (
                    <Pressable
                      key={pref}
                      onPress={() => update({ themePreference: pref })}
                      style={[
                        styles.pillBtn,
                        {
                          backgroundColor: active ? c.accent : c.surface,
                          borderColor: active ? c.accent : c.border,
                        },
                      ]}
                    >
                      <Text
                        style={[
                          styles.pillText,
                          { color: active ? c.accentText : c.textSecondary },
                        ]}
                      >
                        {pref}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            </View>

            {/* Always-On Floating Voice Badge (Android) */}
            {Platform.OS === 'android' && (
              <View style={[styles.card, { backgroundColor: c.bg, borderColor: c.border }]}>
                <View style={styles.rowBetween}>
                  <View style={{ flex: 1, gap: 4 }}>
                    <View style={styles.rowGap}>
                      <Text style={[styles.cardTitle, { color: c.textPrimary }]}>
                        Floating Voice Badge
                      </Text>
                      {overlayState.supported && (
                        <View
                          style={[
                            styles.miniPill,
                            {
                              backgroundColor: overlayState.recording
                                ? c.terracottaSoft
                                : overlayState.running
                                  ? c.successSoft
                                  : c.surfaceElevated,
                            },
                          ]}
                        >
                          <Text
                            style={[
                              styles.miniPillText,
                              {
                                color: overlayState.recording
                                  ? c.terracotta
                                  : overlayState.running
                                    ? c.success
                                    : c.textSecondary,
                              },
                            ]}
                          >
                            {overlayState.recording
                              ? 'Recording'
                              : overlayState.running
                                ? 'Visible'
                                : 'Off'}
                          </Text>
                        </View>
                      )}
                    </View>
                    <Text style={[styles.bodySmall, { color: c.textSecondary }]}>
                      {overlayState.supported
                        ? 'Floats over any app. Tap once to record silently, tap again to stop & queue into Muki. Drag to bottom × to hide, or toggle from Quick Settings (“Muki Badge”).'
                        : 'Available in the standalone Android app.'}
                    </Text>
                  </View>
                  {overlayState.supported && (
                    <Switch
                      value={overlayState.running}
                      disabled={overlayBusy}
                      onValueChange={handleToggleFloatingOverlay}
                    />
                  )}
                </View>

                {overlayState.supported &&
                  (!overlayState.hasOverlayPermission || !overlayState.hasMicrophonePermission) && (
                    <View style={styles.rowGap}>
                      {!overlayState.hasOverlayPermission && (
                        <Pressable
                          onPress={async () => {
                            pendingOverlayAutoStartRef.current = true;
                            await requestFloatingOverlayPermission();
                          }}
                          style={[
                            styles.pillBtn,
                            { backgroundColor: c.accentSoft, borderColor: c.border },
                          ]}
                        >
                          <Ionicons name="layers-outline" size={14} color={c.accent} />
                          <Text
                            style={[
                              styles.pillText,
                              { color: c.accent, textTransform: 'none' },
                            ]}
                          >
                            Allow Display Over Apps
                          </Text>
                        </Pressable>
                      )}
                      {!overlayState.hasMicrophonePermission && (
                        <Pressable
                          onPress={async () => {
                            await requestRecordingPermissionsAsync();
                            await refreshOverlayState();
                          }}
                          style={[
                            styles.pillBtn,
                            { backgroundColor: c.accentSoft, borderColor: c.border },
                          ]}
                        >
                          <Ionicons name="mic-outline" size={14} color={c.accent} />
                          <Text
                            style={[
                              styles.pillText,
                              { color: c.accent, textTransform: 'none' },
                            ]}
                          >
                            Allow Microphone
                          </Text>
                        </Pressable>
                      )}
                    </View>
                  )}
              </View>
            )}

            {/* On-Device Speech Recognition & Toggleable Whisper */}
            <View style={[styles.card, { backgroundColor: c.bg, borderColor: c.border }]}>
              <Text style={[styles.cardTitle, { color: c.textPrimary }]}>
                Voice Transcription Engine (100% Free & Offline)
              </Text>
              <View style={styles.rowGap}>
                {(
                  [
                    { id: 'device-builtin', label: 'Phone Built-in' },
                    { id: 'whisper-on-device', label: 'On-Device Whisper' },
                  ] as const
                ).map((opt) => {
                  const active = (privacySettings.voiceEngine ?? 'device-builtin') === opt.id;
                  return (
                    <Pressable
                      key={opt.id}
                      onPress={() => update({ voiceEngine: opt.id })}
                      style={[
                        styles.pillBtn,
                        {
                          backgroundColor: active ? c.accent : c.surface,
                          borderColor: active ? c.accent : c.border,
                        },
                      ]}
                    >
                      <Text
                        style={[
                          styles.pillText,
                          {
                            color: active ? c.accentText : c.textSecondary,
                            textTransform: 'none',
                          },
                        ]}
                      >
                        {opt.label}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>

              {(privacySettings.voiceEngine ?? 'device-builtin') === 'whisper-on-device' ? (
                <View style={{ gap: 8, marginTop: 4 }}>
                  <Text style={[styles.bodySmall, { color: c.textSecondary }]}>
                    {isWhisperNativeAvailable()
                      ? 'Runs OpenAI Whisper locally on your device (zero cloud). Models download once over HTTPS — Wi-Fi recommended:'
                      : 'On-device Whisper is active in the standalone mobile app.'}
                  </Text>

                  {WHISPER_MODELS.map((model) => {
                    const downloaded = isWhisperModelDownloaded(model.id);
                    const selected = (privacySettings.whisperModelId ?? 'base') === model.id;
                    const busy = downloadingModel === model.id;
                    return (
                      <View
                        key={model.id}
                        style={[
                          styles.modelRow,
                          {
                            backgroundColor: c.surface,
                            borderColor: selected ? c.accent : c.border,
                          },
                        ]}
                      >
                        <Pressable
                          style={{ flex: 1 }}
                          onPress={() => update({ whisperModelId: model.id })}
                        >
                          <Text style={[styles.cardTitle, { color: c.textPrimary }]}>
                            {model.label} · {model.sizeLabel}
                          </Text>
                          <Text style={[styles.bodySmall, { color: c.textSecondary }]}>
                            {model.description}
                          </Text>
                        </Pressable>

                        {downloaded ? (
                          <View style={styles.rowGap}>
                            <Pressable
                              onPress={() => update({ whisperModelId: model.id })}
                              style={[
                                styles.miniPill,
                                { backgroundColor: selected ? c.successSoft : c.surfaceElevated },
                              ]}
                            >
                              <Text
                                style={[
                                  styles.miniPillText,
                                  { color: selected ? c.success : c.textSecondary },
                                ]}
                              >
                                {selected ? 'Active ✓' : 'Use'}
                              </Text>
                            </Pressable>
                            <Pressable
                              onPress={async () => {
                                await deleteWhisperModel(model.id);
                                setModelRefreshTick((t) => t + 1);
                                setWhisperStatusMsg(`${model.label} removed.`);
                              }}
                              hitSlop={6}
                            >
                              <Ionicons name="trash-outline" size={16} color={c.danger} />
                            </Pressable>
                          </View>
                        ) : (
                          <Pressable
                            disabled={downloadingModel !== null}
                            onPress={async () => {
                              setDownloadingModel(model.id);
                              setWhisperProgress(0);
                              setWhisperStatusMsg(`Downloading ${model.label} (${model.sizeLabel})…`);
                              const res = await downloadWhisperModel(model.id, (pct) => {
                                setWhisperProgress(pct);
                                if (pct !== null) {
                                  setWhisperStatusMsg(
                                    `Downloading ${model.label} (${model.sizeLabel}) · ${pct}%`
                                  );
                                }
                              });
                              setDownloadingModel(null);
                              setWhisperProgress(null);
                              setModelRefreshTick((t) => t + 1);
                              setWhisperStatusMsg(res.message);
                              if (res.ok) {
                                await update({
                                  voiceEngine: 'whisper-on-device',
                                  whisperModelId: model.id,
                                });
                              }
                            }}
                            style={[styles.miniPill, { backgroundColor: c.accentSoft }]}
                          >
                            {busy ? (
                              whisperProgress !== null ? (
                                <Text style={[styles.miniPillText, { color: c.accent }]}>
                                  {whisperProgress}%
                                </Text>
                              ) : (
                                <ActivityIndicator size="small" color={c.accent} />
                              )
                            ) : (
                              <Text style={[styles.miniPillText, { color: c.accent }]}>
                                Download
                              </Text>
                            )}
                          </Pressable>
                        )}
                      </View>
                    );
                  })}

                  {whisperStatusMsg && (
                    <Text style={[styles.bodySmall, { color: c.accent, fontWeight: '600' }]}>
                      {whisperStatusMsg}
                    </Text>
                  )}
                </View>
              ) : (
                <View style={{ gap: 8, marginTop: 4 }}>
                  <Text style={[styles.bodySmall, { color: c.textSecondary }]}>
                    {isOnDeviceSpeechAvailable()
                      ? supportsStrictOfflineSpeech()
                        ? 'Instant live dictation on your phone (0 MB download, Airplane Mode ready).'
                        : 'Phone speech recognition active. Download the offline English pack for Airplane Mode.'
                      : 'Running in Expo Go / Web mode.'}
                  </Text>
                  {isOnDeviceSpeechAvailable() && Platform.OS === 'android' && (
                    <Pressable
                      onPress={async () => {
                        const res = await downloadOfflineSpeechPack('en-US');
                        showToast(res.message);
                      }}
                      style={[
                        styles.pillBtn,
                        { backgroundColor: c.accentSoft, borderColor: c.border, alignSelf: 'flex-start' },
                      ]}
                    >
                      <Ionicons name="cloud-download-outline" size={14} color={c.accent} />
                      <Text style={[styles.pillText, { color: c.accent, textTransform: 'none' }]}>
                        Verify / Download Offline English Pack
                      </Text>
                    </Pressable>
                  )}
                </View>
              )}
            </View>

            {/* 3-Legged Smart Offline Search (On-Device Int8 Semantic Embeddings) */}
            <View style={[styles.card, { backgroundColor: c.bg, borderColor: c.border }]}>
              <View style={styles.rowBetween}>
                <View style={{ flex: 1 }}>
                  <Text style={[styles.cardTitle, { color: c.textPrimary }]}>
                    Smart Offline Search (Semantic Recall)
                  </Text>
                  <Text style={[styles.bodySmall, { color: c.textSecondary }]}>
                    Finds paraphrased notes offline (e.g. “gift for mom” ↔ “bought a saree”) using Int8 vectors in SQLite. Zero cloud, auto-unloads RAM when idle.
                  </Text>
                </View>
              </View>

              <View style={styles.rowGap}>
                <Pressable
                  onPress={async () => {
                    await update({ semanticSearchModelId: 'off' });
                    setIndexStatus(await service.getSemanticIndexStatus());
                    setEmbStatusMsg('Using instant keyword + structured search.');
                  }}
                  style={[
                    styles.pillBtn,
                    {
                      backgroundColor:
                        (privacySettings.semanticSearchModelId ?? 'off') === 'off'
                          ? c.accent
                          : c.surface,
                      borderColor:
                        (privacySettings.semanticSearchModelId ?? 'off') === 'off'
                          ? c.accent
                          : c.border,
                    },
                  ]}
                >
                  <Text
                    style={[
                      styles.pillText,
                      {
                        color:
                          (privacySettings.semanticSearchModelId ?? 'off') === 'off'
                            ? c.accentText
                            : c.textSecondary,
                        textTransform: 'none',
                      },
                    ]}
                  >
                    Off (Keyword Only)
                  </Text>
                </Pressable>
              </View>

              {EMBEDDING_MODELS.map((model) => {
                const downloaded = isEmbeddingModelDownloaded(model.id);
                const active = (privacySettings.semanticSearchModelId ?? 'off') === model.id;
                const busy = downloadingEmbModel === model.id;
                return (
                  <View
                    key={model.id}
                    style={[
                      styles.modelRow,
                      {
                        backgroundColor: c.surface,
                        borderColor: active ? c.accent : c.border,
                      },
                    ]}
                  >
                    <Pressable
                      style={{ flex: 1 }}
                      onPress={async () => {
                        if (!downloaded) return;
                        await update({ semanticSearchModelId: model.id });
                        setIndexingNow(true);
                        setIndexingCount(0);
                        setEmbStatusMsg(null);
                        const count = await service
                          .backfillSemanticIndex({
                            onProgress: (delta) => setIndexingCount(delta),
                          })
                          .catch(() => 0);
                        setIndexingNow(false);
                        const fresh = await service.getSemanticIndexStatus();
                        setIndexStatus(fresh);
                        if (count > 0) {
                          setEmbStatusMsg(`Indexed ${count} ${count === 1 ? 'memory' : 'memories'} offline.`);
                        } else if (fresh.lastError) {
                          setEmbStatusMsg(`Indexing error: ${fresh.lastError}`);
                        }
                      }}
                    >
                      <Text style={[styles.cardTitle, { color: c.textPrimary }]}>
                        {model.label} · {model.sizeLabel}
                      </Text>
                      <Text style={[styles.bodySmall, { color: c.textSecondary }]}>
                        {model.description}
                      </Text>
                    </Pressable>

                    {downloaded ? (
                      <View style={styles.rowGap}>
                        <Pressable
                          onPress={async () => {
                            await update({ semanticSearchModelId: model.id });
                            setIndexingNow(true);
                            setIndexingCount(0);
                            setEmbStatusMsg(null);
                            const count = await service
                              .backfillSemanticIndex({
                                onProgress: (delta) => setIndexingCount(delta),
                              })
                              .catch(() => 0);
                            setIndexingNow(false);
                            const fresh = await service.getSemanticIndexStatus();
                            setIndexStatus(fresh);
                            if (count > 0) {
                              setEmbStatusMsg(`Indexed ${count} ${count === 1 ? 'memory' : 'memories'} offline.`);
                            } else if (fresh.lastError) {
                              setEmbStatusMsg(`Indexing error: ${fresh.lastError}`);
                            }
                          }}
                          style={[
                            styles.miniPill,
                            { backgroundColor: active ? c.successSoft : c.surfaceElevated },
                          ]}
                        >
                          <Text
                            style={[
                              styles.miniPillText,
                              { color: active ? c.success : c.textSecondary },
                            ]}
                          >
                            {active ? 'Active ✓' : 'Use'}
                          </Text>
                        </Pressable>
                        <Pressable
                          onPress={async () => {
                            if (active) {
                              await update({ semanticSearchModelId: 'off' });
                            }
                            await deleteEmbeddingModel(model.id);
                            setModelRefreshTick((t) => t + 1);
                            setIndexStatus(await service.getSemanticIndexStatus());
                            setEmbStatusMsg(`${model.label} removed.`);
                          }}
                          hitSlop={6}
                        >
                          <Ionicons name="trash-outline" size={16} color={c.danger} />
                        </Pressable>
                      </View>
                    ) : (
                      <Pressable
                        disabled={downloadingEmbModel !== null || !isEmbeddingNativeAvailable()}
                        onPress={async () => {
                          setDownloadingEmbModel(model.id);
                          setEmbProgress(0);
                          setEmbStatusMsg(`Downloading ${model.label} (${model.sizeLabel})…`);
                          const res = await downloadEmbeddingModel(model.id, (pct) => {
                            setEmbProgress(pct);
                            if (pct !== null) {
                              setEmbStatusMsg(
                                `Downloading ${model.label} (${model.sizeLabel}) · ${pct}%`
                              );
                            }
                          });
                          setDownloadingEmbModel(null);
                          setEmbProgress(null);
                          setModelRefreshTick((t) => t + 1);
                          setEmbStatusMsg(res.message);
                          if (res.ok) {
                            await update({ semanticSearchModelId: model.id });
                            setIndexingNow(true);
                            setIndexingCount(0);
                            const count = await service
                              .backfillSemanticIndex({
                                onProgress: (delta) => setIndexingCount(delta),
                              })
                              .catch(() => 0);
                            setIndexingNow(false);
                            const fresh = await service.getSemanticIndexStatus();
                            setIndexStatus(fresh);
                            setEmbStatusMsg(
                              count > 0
                                ? `${model.label} ready · indexed ${count} memories.`
                                : fresh.lastError
                                  ? `${model.label} downloaded, but indexing failed: ${fresh.lastError}`
                                  : `${model.label} ready offline.`
                            );
                          }
                        }}
                        style={[
                          styles.miniPill,
                          {
                            backgroundColor: isEmbeddingNativeAvailable()
                              ? c.accentSoft
                              : c.surfaceElevated,
                          },
                        ]}
                      >
                        {busy ? (
                          embProgress !== null ? (
                            <Text style={[styles.miniPillText, { color: c.accent }]}>
                              {embProgress}%
                            </Text>
                          ) : (
                            <ActivityIndicator size="small" color={c.accent} />
                          )
                        ) : (
                          <Text
                            style={[
                              styles.miniPillText,
                              {
                                color: isEmbeddingNativeAvailable()
                                  ? c.accent
                                  : c.textMuted,
                              },
                            ]}
                          >
                            {isEmbeddingNativeAvailable() ? 'Download' : 'Native Only'}
                          </Text>
                        )}
                      </Pressable>
                    )}
                  </View>
                );
              })}

              {indexStatus?.ready && (
                <View style={styles.rowBetween}>
                  <Text style={[styles.bodySmall, { color: c.textSecondary }]}>
                    {indexingNow
                      ? indexingCount > 0
                        ? `Indexing memories… (${indexingCount} done)`
                        : 'Loading model & indexing memories…'
                      : `Indexed ${indexStatus.indexedMemories} / ${indexStatus.totalEligibleMemories} memories`}
                  </Text>
                  {!indexingNow &&
                    indexStatus.indexedMemories < indexStatus.totalEligibleMemories && (
                      <Pressable
                        onPress={async () => {
                          setIndexingNow(true);
                          setIndexingCount(0);
                          setEmbStatusMsg(null);
                          const count = await service
                            .backfillSemanticIndex({
                              onProgress: (delta) => setIndexingCount(delta),
                            })
                            .catch(() => 0);
                          setIndexingNow(false);
                          const fresh = await service.getSemanticIndexStatus();
                          setIndexStatus(fresh);
                          if (count > 0) {
                            setEmbStatusMsg(`Indexed ${count} ${count === 1 ? 'memory' : 'memories'} offline.`);
                          } else if (fresh.lastError) {
                            setEmbStatusMsg(`Indexing error: ${fresh.lastError}`);
                          } else {
                            setEmbStatusMsg('No new memories needed indexing.');
                          }
                        }}
                        style={[styles.miniPill, { backgroundColor: c.accentSoft }]}
                      >
                        <Text style={[styles.miniPillText, { color: c.accent }]}>
                          Index now
                        </Text>
                      </Pressable>
                    )}
                </View>
              )}

              {embStatusMsg && (
                <Text style={[styles.bodySmall, { color: c.accent, fontWeight: '600' }]}>
                  {embStatusMsg}
                </Text>
              )}
            </View>

            {/* Isolated Experimental AI Labs (Kev / Jev / On-Device GGUF / Cloud LLM) */}
            <AiLabsSettingsSection
              theme={theme}
              privacySettings={privacySettings}
              onUpdatePrivacy={update}
              onToast={showToast}
            />

            {/* Sample Data Toggle */}
            <View style={[styles.card, { backgroundColor: c.bg, borderColor: c.border }]}>
              <View style={styles.rowBetween}>
                <View style={{ flex: 1 }}>
                  <Text style={[styles.cardTitle, { color: c.textPrimary }]}>
                    Explore with Sample Memories
                  </Text>
                  <Text style={[styles.bodySmall, { color: c.textSecondary }]}>
                    Clearly marked as Sample and kept strictly separate from your real captures.
                  </Text>
                </View>
                <Switch
                  value={privacySettings.showDemoData}
                  onValueChange={handleToggleDemo}
                />
              </View>
            </View>

            {/* Data Portability & Deletion */}
            <View style={[styles.card, { backgroundColor: c.bg, borderColor: c.border }]}>
              <Text style={[styles.cardTitle, { color: c.textPrimary }]}>
                Your Data Ownership
              </Text>
              <View style={styles.rowGap}>
                <Pressable
                  onPress={handleExport}
                  style={[styles.pillBtn, { backgroundColor: c.accentSoft, borderColor: c.border }]}
                >
                  <Ionicons name="download-outline" size={14} color={c.accent} />
                  <Text style={[styles.pillText, { color: c.accent }]}>Export JSON Backup</Text>
                </Pressable>

                <Pressable
                  onPress={handleWipeAll}
                  style={[styles.pillBtn, { backgroundColor: c.dangerSoft, borderColor: c.danger }]}
                >
                  <Ionicons name="trash-outline" size={14} color={c.danger} />
                  <Text style={[styles.pillText, { color: c.danger }]}>
                    {confirmWipe ? 'Tap again to erase everything' : 'Delete All Data'}
                  </Text>
                </Pressable>
              </View>

              {exportedPreview && (
                <Text
                  numberOfLines={6}
                  style={[
                    styles.codeBox,
                    { backgroundColor: c.surface, borderColor: c.border, color: c.textSecondary },
                  ]}
                >
                  {exportedPreview}
                </Text>
              )}
            </View>

            {/* About Muki & Legal */}
            <View style={[styles.card, { backgroundColor: c.bg, borderColor: c.border }]}>
              <View style={styles.rowBetween}>
                <Text style={[styles.cardTitle, { color: c.textPrimary }]}>About Muki</Text>
                <Text style={[styles.bodySmall, { color: c.textMuted }]}>v{APP_VERSION}</Text>
              </View>
              <Text style={[styles.bodySmall, { color: c.textSecondary }]}>
                Private, offline-first personal memory & voice assistant. Optional offline speech and
                semantic search models (Whisper.cpp, BGE, E5, Qwen, Gemma) are downloaded directly
                from HuggingFace over HTTPS only when you request them.
              </Text>
              <View style={styles.rowGap}>
                <Pressable
                  onPress={replayOnboarding}
                  style={[styles.pillBtn, { backgroundColor: c.surface, borderColor: c.border }]}
                >
                  <Ionicons name="sparkles-outline" size={14} color={c.accent} />
                  <Text style={[styles.pillText, { color: c.accent, textTransform: 'none' }]}>
                    Replay Welcome Intro
                  </Text>
                </Pressable>
                <Pressable
                  onPress={() => {
                    Linking.openURL(PRIVACY_POLICY_URL).catch(() => {
                      showToast('Could not open Privacy Policy link');
                    });
                  }}
                  style={[styles.pillBtn, { backgroundColor: c.surface, borderColor: c.border }]}
                >
                  <Ionicons name="document-text-outline" size={14} color={c.accent} />
                  <Text style={[styles.pillText, { color: c.accent, textTransform: 'none' }]}>
                    Privacy Policy
                  </Text>
                </Pressable>
                <Pressable
                  onPress={() => {
                    Linking.openURL(SUPPORT_URL).catch(() => {
                      showToast('Could not open Support link');
                    });
                  }}
                  style={[styles.pillBtn, { backgroundColor: c.surface, borderColor: c.border }]}
                >
                  <Ionicons name="help-circle-outline" size={14} color={c.textSecondary} />
                  <Text style={[styles.pillText, { color: c.textSecondary, textTransform: 'none' }]}>
                    Support & Feedback
                  </Text>
                </Pressable>
              </View>
            </View>
          </ScrollView>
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
    padding: 16,
  },
  sheet: {
    width: '100%',
    maxWidth: 600,
    maxHeight: '88%',
    borderRadius: 22,
    borderWidth: 1,
    overflow: 'hidden',
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: 20,
    paddingBottom: 12,
  },
  title: {
    fontSize: 19,
    fontWeight: '700',
  },
  subtitle: {
    fontSize: 13,
    marginTop: 2,
  },
  body: {
    paddingHorizontal: 20,
    paddingBottom: 24,
    gap: 14,
  },
  card: {
    padding: 14,
    borderRadius: 14,
    borderWidth: 1,
    gap: 10,
  },
  cardTitle: {
    fontSize: 14,
    fontWeight: '600',
  },
  bodySmall: {
    fontSize: 13,
    lineHeight: 19,
  },
  rowBetween: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  rowGap: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 8,
  },
  pillBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingVertical: 8,
    paddingHorizontal: 14,
    borderRadius: 999,
    borderWidth: 1,
  },
  pillText: {
    fontSize: 13,
    fontWeight: '600',
    textTransform: 'capitalize',
  },
  input: {
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 8,
    fontSize: 13,
  },
  codeBox: {
    borderWidth: 1,
    borderRadius: 10,
    padding: 10,
    fontSize: 11,
    fontFamily: Platform.OS === 'web' ? 'monospace' : undefined,
  },
  modelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    borderWidth: 1,
    borderRadius: 12,
    padding: 12,
  },
  miniPill: {
    paddingVertical: 6,
    paddingHorizontal: 12,
    borderRadius: 999,
  },
  miniPillText: {
    fontSize: 12,
    fontWeight: '600',
  },
});
