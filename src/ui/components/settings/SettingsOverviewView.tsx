import React, { useEffect, useRef, useState } from 'react';
import { AppState, Linking, Platform, Pressable, StyleSheet, Switch, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { requestRecordingPermissionsAsync } from 'expo-audio';
import {
  exportPortableBackupStream,
  pickBackupFileBytes,
} from '../../../adapters/native/backup-export';
import { PORTABLE_BACKUP_FORMAT_VERSION } from '../../../core/engines/backup-archive';
import {
  clearPendingOverlayCaptures,
  FloatingOverlayState,
  requestFloatingOverlayPermission,
  startFloatingOverlay,
  stopFloatingOverlay,
} from '../../../adapters/native/floating-overlay';
import {
  EMBEDDING_MODELS,
  eraseAllEmbeddingModels,
} from '../../../adapters/native/on-device-embeddings';
import { ensureNotificationPermissionAsync } from '../../../adapters/native/runtime';
import {
  WHISPER_MODELS,
  eraseAllWhisperModels,
} from '../../../adapters/native/whisper-on-device';
import { APP_VERSION, PRIVACY_POLICY_URL, SUPPORT_URL } from '../../../core/domain/app-meta';
import { PrivacySettings } from '../../../core/domain/types';
import { AppUpdateSnapshot } from '../../../core/usecases/app-update-checker';
import { MukiService } from '../../../core/usecases/muki-service';
import { ON_DEVICE_LLM_MODELS, eraseAllAiLabsTraces } from '../../../features/ai-labs';
import { MukiTheme } from '../../theme/tokens';
import { SegmentedPill, SettingsRow, SettingsSection } from './SettingsPrimitives';

export type SettingsSubRoute = 'overview' | 'voice' | 'search' | 'labs';

const THEME_OPTIONS = [
  { id: 'system' as const, label: 'System' },
  { id: 'light' as const, label: 'Light' },
  { id: 'dark' as const, label: 'Dark' },
];

const AI_ENGINE_MODE_LABELS: Record<string, string> = {
  off: 'Built-in',
  'kev-local': 'Local Kev',
  'jev-cloud': 'Cloud Jev',
  'on-device-llm': 'On-Device AI',
  'cloud-llm': 'Cloud LLM',
};

interface SettingsOverviewViewProps {
  readonly theme: MukiTheme;
  readonly service: MukiService;
  readonly privacySettings: PrivacySettings;
  readonly overlayState: FloatingOverlayState;
  readonly refreshOverlayState: () => Promise<FloatingOverlayState>;
  readonly appUpdateSnapshot: AppUpdateSnapshot;
  readonly onCheckForAppUpdate: (options?: { readonly force?: boolean }) => Promise<AppUpdateSnapshot>;
  readonly onOpenAppUpdateStore: () => Promise<void>;
  readonly onUpdateSettings: (patch: Partial<PrivacySettings>) => Promise<void>;
  readonly onNavigate: (route: Exclude<SettingsSubRoute, 'overview'>) => void;
  readonly onReplayOnboarding: () => void;
  readonly onRefreshAll: () => Promise<void>;
  readonly showToast: (msg: string) => void;
}

export function SettingsOverviewView({
  theme,
  service,
  privacySettings,
  overlayState,
  refreshOverlayState,
  appUpdateSnapshot,
  onCheckForAppUpdate,
  onOpenAppUpdateStore,
  onUpdateSettings,
  onNavigate,
  onReplayOnboarding,
  onRefreshAll,
  showToast,
}: SettingsOverviewViewProps) {
  const [overlayBusy, setOverlayBusy] = useState(false);
  const [iosQuickGuideOpen, setIosQuickGuideOpen] = useState(false);
  const [confirmWipe, setConfirmWipe] = useState(false);
  const [wipeBusy, setWipeBusy] = useState(false);
  const pendingOverlayAutoStartRef = useRef(false);

  useEffect(() => {
    if (Platform.OS !== 'android') return;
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
          showToast('Floating Voice Badge is active');
        }
      }
    });

    const handleManualUpdateCheck = async () => {
    if (appUpdateSnapshot.update) {
      await onOpenAppUpdateStore();
      return;
    }
    if (Platform.OS === 'web') {
      showToast(`Muki v${APP_VERSION} is up to date`);
      return;
    }
    const snap = await onCheckForAppUpdate({ force: true });
    if (snap.status === 'update_available' && snap.update) {
      showToast(`Muki v${snap.update.latestVersion} is available — tap again to update`);
    } else if (snap.status === 'up_to_date') {
      showToast(`Muki v${APP_VERSION} is up to date`);
    } else {
      showToast(snap.errorMessage ?? 'Could not check for updates right now');
    }
  };

  const updateRowValue = appUpdateSnapshot.update
    ? `v${appUpdateSnapshot.update.latestVersion} available`
    : appUpdateSnapshot.status === 'checking'
      ? 'Checking…'
      : `v${APP_VERSION}`;

  return () => sub.remove();
  }, [refreshOverlayState, showToast]);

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
        showToast('Floating Voice Badge requires the standalone Android app');
        return;
      }

      if (!fresh.hasMicrophonePermission) {
        const micPerm = await requestRecordingPermissionsAsync();
        if (!micPerm.granted) {
          showToast('Microphone permission is required for the badge');
          await refreshOverlayState();
          return;
        }
      }

      const afterMic = await refreshOverlayState();
      if (!afterMic.hasOverlayPermission) {
        pendingOverlayAutoStartRef.current = true;
        showToast("Allow 'Display over other apps' for Muki, then return here");
        await requestFloatingOverlayPermission();
        return;
      }

      await ensureNotificationPermissionAsync();
      const started = await startFloatingOverlay();
      await refreshOverlayState();
      showToast(
        started
          ? 'Floating Voice Badge active · tap to record'
          : 'Could not start Floating Voice Badge'
      );
    } finally {
      setOverlayBusy(false);
    }
  };

  const handleToggleDemo = async (val: boolean) => {
    if (val) {
      await service.seedDemoData();
      showToast('Sample memories added');
    } else {
      await service.updatePrivacySettings({ showDemoData: false });
      showToast('Sample memories hidden');
    }
    await onRefreshAll();
  };

  const handleExport = async () => {
    try {
      const dateTag = new Date().toISOString().slice(0, 10);
      const filename = `muki-backup-v${PORTABLE_BACKUP_FORMAT_VERSION}-${dateTag}.zip`;
      const { outcome, result } = await exportPortableBackupStream(filename, (writeChunk) =>
        service.streamPortableBackupArchive(writeChunk, privacySettings.showDemoData)
      );

      const memCount = result.manifest.bundle.memories.length;
      const audioSummary =
        result.includedAudioCount > 0
          ? ` & ${result.includedAudioCount} audio file${result.includedAudioCount === 1 ? '' : 's'}`
          : '';
      const missingNote =
        result.missingAudioCount > 0
          ? ` (${result.missingAudioCount} missing audio skipped)`
          : '';

      if (outcome.shared) {
        showToast(
          outcome.method === 'download'
            ? `Downloaded ${memCount} memories${audioSummary}${missingNote}`
            : `Ready to share ${memCount} memories${audioSummary}${missingNote}`
        );
      } else {
        showToast(`Exported ${memCount} memories${audioSummary}${missingNote}`);
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Backup export failed');
    }
  };

  const handleImport = async () => {
    try {
      const picked = await pickBackupFileBytes();
      if (!picked) return;
      const report = await service.importBackup(picked.bytes);
      await onRefreshAll();
      const audioPart =
        report.restoredAudioFiles > 0
          ? ` & ${report.restoredAudioFiles} audio file${report.restoredAudioFiles === 1 ? '' : 's'}`
          : '';
      const warnPart =
        report.warnings.length > 0
          ? ` (${report.warnings.length} warning${report.warnings.length === 1 ? '' : 's'})`
          : '';
      showToast(`Restored ${report.importedMemories} memories${audioPart}${warnPart}`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Backup restore failed');
    }
  };

  const handleConfirmWipe = async () => {
    if (wipeBusy) return;
    setWipeBusy(true);
    try {
      await clearPendingOverlayCaptures();
      await eraseAllAiLabsTraces();
      await eraseAllEmbeddingModels();
      await eraseAllWhisperModels();
      await service.wipeAllData();
      // Keep onboarding dismissed after an explicit wipe unless the user replays it
      await service.updatePrivacySettings({ hasCompletedOnboarding: true });
      setConfirmWipe(false);
      await refreshOverlayState();
      await onRefreshAll();
      showToast('All local memories, audio, models, and reminders erased');
    } finally {
      setWipeBusy(false);
    }
  };

  const c = theme.colors;
  const f = theme.fonts;

  const voiceValue = (() => {
    if (privacySettings.voiceEngine !== 'whisper-on-device') return 'Phone Built-in';
    const spec = WHISPER_MODELS.find((m) => m.id === privacySettings.whisperModelId);
    const shortName = spec?.label.replace(/\s*\([^)]*\)$/, '').trim();
    return shortName ? `Whisper ${shortName}` : 'Whisper';
  })();

  const searchValue = (() => {
    if (!privacySettings.semanticSearchModelId || privacySettings.semanticSearchModelId === 'off') {
      return 'Off';
    }
    const spec = EMBEDDING_MODELS.find((m) => m.id === privacySettings.semanticSearchModelId);
    return spec ? spec.label.replace(/\s*\([^)]*\)$/, '').trim() : 'On';
  })();

  const aiUnderstandingValue = (() => {
    const labs = privacySettings.aiLabs;
    if (!labs?.enabled || labs.mode === 'off') return 'Built-in';
    if (labs.mode === 'on-device-llm') {
      if (labs.onDeviceModelId === 'custom') return 'Custom GGUF';
      const spec = ON_DEVICE_LLM_MODELS.find((m) => m.id === labs.onDeviceModelId);
      return spec ? spec.label.replace(/\s*\([^)]*\)$/, '') : 'On-Device AI';
    }
    return AI_ENGINE_MODE_LABELS[labs.mode] ?? 'Custom';
  })();

  const badgeSubtitle = overlayState.recording
    ? 'Recording now'
    : overlayState.running
      ? 'Active over apps'
      : 'Android';

  const handleManualUpdateCheck = async () => {
    if (appUpdateSnapshot.update) {
      await onOpenAppUpdateStore();
      return;
    }
    if (Platform.OS === 'web') {
      showToast(`Muki v${APP_VERSION} is up to date`);
      return;
    }
    const snap = await onCheckForAppUpdate({ force: true });
    if (snap.status === 'update_available' && snap.update) {
      showToast(`Muki v${snap.update.latestVersion} is available — tap again to update`);
    } else if (snap.status === 'up_to_date') {
      showToast(`Muki v${APP_VERSION} is up to date`);
    } else {
      showToast(snap.errorMessage ?? 'Could not check for updates right now');
    }
  };

  const updateRowValue = appUpdateSnapshot.update
    ? `v${appUpdateSnapshot.update.latestVersion} available`
    : appUpdateSnapshot.status === 'checking'
      ? 'Checking…'
      : `v${APP_VERSION}`;

  return (
    <View style={styles.container}>
      {/* Single-line Calm Privacy Status Strip */}
      <View style={[styles.privacyStrip, { backgroundColor: c.successSoft }]}>
        <Ionicons name="shield-checkmark-outline" size={17} color={c.success} />
        <Text numberOfLines={1} style={styles.privacyStripTextWrap}>
          <Text style={[styles.privacyStripBold, { color: c.textPrimary, fontFamily: f.sansSemiBold }]}>
            100% On-Device
          </Text>
          <Text style={[styles.privacyStripMuted, { color: c.success, fontFamily: f.sansRegular }]}>
            {'  '}Private vault · No account
          </Text>
        </Text>
      </View>

      {/* Section 1: GENERAL */}
      <SettingsSection theme={theme} title="GENERAL">
        <SettingsRow
          theme={theme}
          label="Appearance"
          rightElement={
            <SegmentedPill
              theme={theme}
              compact
              options={THEME_OPTIONS}
              value={privacySettings.themePreference}
              onChange={(themePreference) => {
                onUpdateSettings({ themePreference }).catch(() => {});
              }}
            />
          }
        />

        {Platform.OS === 'android' && overlayState.supported && (
          <View>
            <SettingsRow
              theme={theme}
              label="Floating Voice Badge"
              subtitle={badgeSubtitle}
              rightElement={
                <Switch
                  value={overlayState.running}
                  disabled={overlayBusy}
                  onValueChange={handleToggleFloatingOverlay}
                  trackColor={{ false: c.borderStrong, true: c.accent }}
                />
              }
            />
            {(!overlayState.hasOverlayPermission || !overlayState.hasMicrophonePermission) && (
              <View style={styles.permHintRow}>
                {!overlayState.hasOverlayPermission && (
                  <Pressable
                    onPress={async () => {
                      pendingOverlayAutoStartRef.current = true;
                      await requestFloatingOverlayPermission();
                    }}
                    style={[styles.miniActionPill, { backgroundColor: c.accentSoft }]}
                  >
                    <Ionicons name="layers-outline" size={13} color={c.accent} />
                    <Text
                      style={[
                        styles.miniActionText,
                        { color: c.accent, fontFamily: f.sansSemiBold },
                      ]}
                    >
                      Allow overlay
                    </Text>
                  </Pressable>
                )}
                {!overlayState.hasMicrophonePermission && (
                  <Pressable
                    onPress={async () => {
                      await requestRecordingPermissionsAsync();
                      await refreshOverlayState();
                    }}
                    style={[styles.miniActionPill, { backgroundColor: c.accentSoft }]}
                  >
                    <Ionicons name="mic-outline" size={13} color={c.accent} />
                    <Text
                      style={[
                        styles.miniActionText,
                        { color: c.accent, fontFamily: f.sansSemiBold },
                      ]}
                    >
                      Allow mic
                    </Text>
                  </Pressable>
                )}
              </View>
            )}
          </View>
        )}

        {Platform.OS === 'ios' && (
          <View>
            <SettingsRow
              theme={theme}
              icon="mic-circle-outline"
              label="Quick Capture Shortcuts"
              subtitle="Control Center, Lock Screen & Action Button"
              value={iosQuickGuideOpen ? 'Hide' : 'Setup'}
              chevron="forward"
              onPress={() => setIosQuickGuideOpen((prev) => !prev)}
            />
            {iosQuickGuideOpen && (
              <View
                style={[
                  styles.iosGuideBox,
                  { backgroundColor: c.surfaceElevated, borderTopColor: c.border },
                ]}
              >
                <Text style={[styles.iosGuideLine, { color: c.textPrimary, fontFamily: f.sansSemiBold }]}>
                  1. Control Center &amp; Lock Screen Controls (iOS 18+)
                </Text>
                <Text style={[styles.iosGuideDesc, { color: c.textSecondary, fontFamily: f.sansRegular }]}>
                  Swipe down Control Center (or edit your Lock Screen buttons), tap +, and pick
                  &ldquo;Record a thought&rdquo; under Muki. Starts recording in the background
                  over other apps with Dynamic Island controls (requires Live Activities enabled).
                </Text>

                <Text style={[styles.iosGuideLine, { color: c.textPrimary, fontFamily: f.sansSemiBold }]}>
                  2. Action Button (iPhone 15 Pro &amp; newer)
                </Text>
                <Text style={[styles.iosGuideDesc, { color: c.textSecondary, fontFamily: f.sansRegular }]}>
                  On iOS 18+, go to iOS Settings → Action Button → Controls → Muki → &ldquo;Record
                  a thought&rdquo; for background recording. On iOS 16–17 (or via Siri/Shortcuts),
                  the &ldquo;Record a thought&rdquo; shortcut opens Muki straight into recording.
                </Text>

                <Text style={[styles.iosGuideLine, { color: c.textPrimary, fontFamily: f.sansSemiBold }]}>
                  3. Lock Screen Widget (iOS 16+) &amp; Review Flow
                </Text>
                <Text style={[styles.iosGuideDesc, { color: c.textSecondary, fontFamily: f.sansRegular }]}>
                  On earlier iOS versions, add Muki&apos;s circular Lock Screen widget to open Muki
                  directly into voice recording. Tap Stop anytime to choose Save or Discard.
                </Text>
              </View>
            )}
          </View>
        )}

        <SettingsRow
          theme={theme}
          label="Sample Memories"
          rightElement={
            <Switch
              value={privacySettings.showDemoData}
              onValueChange={handleToggleDemo}
              trackColor={{ false: c.borderStrong, true: c.accent }}
            />
          }
        />
      </SettingsSection>

      {/* Section 2: INTELLIGENCE (Clean Drill-Down Rows) */}
      <SettingsSection theme={theme} title="INTELLIGENCE">
        <SettingsRow
          theme={theme}
          icon="mic-outline"
          label="Voice Transcription"
          value={voiceValue}
          chevron="forward"
          onPress={() => onNavigate('voice')}
        />
        <SettingsRow
          theme={theme}
          icon="sparkles-outline"
          label="Smart Offline Search"
          value={searchValue}
          chevron="forward"
          onPress={() => onNavigate('search')}
        />
        <SettingsRow
          theme={theme}
          icon="hardware-chip-outline"
          label="AI Understanding"
          value={aiUnderstandingValue}
          chevron="forward"
          onPress={() => onNavigate('labs')}
        />
      </SettingsSection>

      {/* Section 3: YOUR DATA */}
      <SettingsSection theme={theme} title="YOUR DATA">
        <SettingsRow
          theme={theme}
          icon="download-outline"
          label="Export Backup"
          subtitle="Notes & audio recordings · API keys excluded"
          value="ZIP"
          chevron="forward"
          onPress={handleExport}
        />
        <SettingsRow
          theme={theme}
          icon="cloud-upload-outline"
          label="Restore Backup"
          subtitle="Import portable ZIP or legacy JSON"
          value="ZIP / JSON"
          chevron="forward"
          onPress={handleImport}
        />

        {confirmWipe ? (
          <View style={[styles.wipeConfirmBox, { backgroundColor: c.dangerSoft }]}>
            <Text
              style={[styles.wipeConfirmTitle, { color: c.danger, fontFamily: f.sansSemiBold }]}
            >
              Erase all local data?
            </Text>
            <Text
              style={[
                styles.wipeConfirmDesc,
                { color: c.textSecondary, fontFamily: f.sansRegular },
              ]}
            >
              Permanently deletes memories, audio recordings, downloaded models, and reminders from
              this device.
            </Text>
            <View style={styles.wipeActions}>
              <Pressable
                disabled={wipeBusy}
                onPress={() => setConfirmWipe(false)}
                style={[styles.wipeBtn, { backgroundColor: c.surface, borderColor: c.border }]}
              >
                <Text
                  style={[styles.wipeBtnText, { color: c.textPrimary, fontFamily: f.sansMedium }]}
                >
                  Cancel
                </Text>
              </Pressable>
              <Pressable
                disabled={wipeBusy}
                onPress={handleConfirmWipe}
                style={[styles.wipeBtn, { backgroundColor: c.danger, borderColor: c.danger }]}
              >
                <Text
                  style={[styles.wipeBtnText, { color: '#FFFFFF', fontFamily: f.sansSemiBold }]}
                >
                  {wipeBusy ? 'Erasing…' : 'Erase Everything'}
                </Text>
              </Pressable>
            </View>
          </View>
        ) : (
          <SettingsRow
            theme={theme}
            icon="trash-outline"
            label="Delete All Data"
            danger
            onPress={() => setConfirmWipe(true)}
          />
        )}
      </SettingsSection>

      {/* Section 4: ABOUT */}
      <SettingsSection theme={theme} title="ABOUT">
        <SettingsRow
          theme={theme}
          icon="arrow-up-circle-outline"
          label={appUpdateSnapshot.update ? 'Update Available' : 'Check for Updates'}
          subtitle={
            appUpdateSnapshot.update
              ? Platform.OS === 'ios'
                ? 'Tap to open App Store / TestFlight'
                : 'Tap to open Google Play'
              : 'Read-only version check · zero user data sent'
          }
          value={updateRowValue}
          chevron={appUpdateSnapshot.update ? 'external' : 'forward'}
          onPress={() => {
            handleManualUpdateCheck().catch(() => {});
          }}
        />
        {Platform.OS !== 'web' && (
          <SettingsRow
            theme={theme}
            label="Automatic Update Checks"
            subtitle="Quietly checks every 12h when online"
            rightElement={
              <Switch
                value={privacySettings.autoCheckUpdates !== false}
                onValueChange={(autoCheckUpdates) => {
                  onUpdateSettings({ autoCheckUpdates }).catch(() => {});
                }}
                trackColor={{ false: c.borderStrong, true: c.accent }}
              />
            }
          />
        )}
        <SettingsRow
          theme={theme}
          label="Replay Welcome Intro"
          chevron="forward"
          onPress={onReplayOnboarding}
        />
        <SettingsRow
          theme={theme}
          label="Privacy Policy"
          chevron="external"
          onPress={() => {
            Linking.openURL(PRIVACY_POLICY_URL).catch(() => {
              showToast('Could not open Privacy Policy link');
            });
          }}
        />
        <SettingsRow
          theme={theme}
          label="Support & Feedback"
          chevron="external"
          onPress={() => {
            Linking.openURL(SUPPORT_URL).catch(() => {
              showToast('Could not open Support link');
            });
          }}
        />
      </SettingsSection>

      <Text style={[styles.footerCaption, { color: c.textMuted, fontFamily: f.sansRegular }]}>
        Muki v{APP_VERSION} · Local-first & private
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    gap: 20,
  },
  privacyStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 12,
    paddingHorizontal: 14,
    borderRadius: 16,
  },
  privacyStripTextWrap: {
    flex: 1,
    fontSize: 13.5,
  },
  privacyStripBold: {
    fontSize: 13.5,
  },
  privacyStripMuted: {
    fontSize: 13,
  },
  permHintRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    paddingHorizontal: 16,
    paddingBottom: 14,
  },
  miniActionPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingVertical: 6,
    paddingHorizontal: 11,
    borderRadius: 999,
  },
  miniActionText: {
    fontSize: 12,
  },
  iosGuideBox: {
    paddingHorizontal: 16,
    paddingVertical: 14,
    gap: 6,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  iosGuideLine: {
    fontSize: 13,
    marginTop: 4,
  },
  iosGuideDesc: {
    fontSize: 12.5,
    lineHeight: 18,
  },
  wipeConfirmBox: {
    padding: 16,
    gap: 8,
  },
  wipeConfirmTitle: {
    fontSize: 14.5,
  },
  wipeConfirmDesc: {
    fontSize: 13,
    lineHeight: 18,
  },
  wipeActions: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 6,
  },
  wipeBtn: {
    flex: 1,
    paddingVertical: 10,
    borderRadius: 999,
    borderWidth: 1,
    alignItems: 'center',
  },
  wipeBtnText: {
    fontSize: 13.5,
  },
  footerCaption: {
    fontSize: 12.5,
    textAlign: 'center',
    marginTop: 2,
    marginBottom: 8,
  },
});
