import React, { useEffect, useRef, useState } from 'react';
import { AppState, Linking, Platform, Pressable, StyleSheet, Switch, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { requestRecordingPermissionsAsync } from 'expo-audio';
import { exportJsonBackupFile } from '../../../adapters/native/backup-export';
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
  onUpdateSettings,
  onNavigate,
  onReplayOnboarding,
  onRefreshAll,
  showToast,
}: SettingsOverviewViewProps) {
  const [overlayBusy, setOverlayBusy] = useState(false);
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
    const bundle = await service.exportAllData(privacySettings.showDemoData);
    const json = JSON.stringify(bundle, null, 2);
    const filename = `muki-backup-v${bundle.exportSchemaVersion}-${new Date()
      .toISOString()
      .slice(0, 10)}.json`;
    const outcome = await exportJsonBackupFile(json, filename);

    if (outcome.shared) {
      showToast(
        outcome.method === 'download'
          ? `Downloaded ${bundle.memories.length} memories`
          : `Ready to share ${bundle.memories.length} memories`
      );
    } else {
      showToast(`Exported ${bundle.memories.length} memories`);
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

  const voiceValue =
    privacySettings.voiceEngine === 'whisper-on-device'
      ? (WHISPER_MODELS.find((m) => m.id === privacySettings.whisperModelId)?.label ??
        'Whisper')
      : 'Phone Built-in';

  const searchValue =
    privacySettings.semanticSearchModelId && privacySettings.semanticSearchModelId !== 'off'
      ? (EMBEDDING_MODELS.find((m) => m.id === privacySettings.semanticSearchModelId)?.label ??
        'On')
      : 'Off';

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
          value="JSON"
          chevron="forward"
          onPress={handleExport}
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
