import React, { useState } from 'react';
import { ActivityIndicator, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import {
  downloadOfflineSpeechPack,
  isOnDeviceSpeechAvailable,
  supportsStrictOfflineSpeech,
} from '../../../adapters/native/on-device-speech';
import {
  WHISPER_MODELS,
  deleteWhisperModel,
  downloadWhisperModel,
  isWhisperModelDownloaded,
  isWhisperNativeAvailable,
} from '../../../adapters/native/whisper-on-device';
import { PrivacySettings, VoiceEngineMode, WhisperModelId } from '../../../core/domain/types';
import { MukiTheme } from '../../theme/tokens';
import { SegmentedPill, SettingsSection, SettingsSubHeader } from './SettingsPrimitives';

const ENGINE_OPTIONS: readonly { id: VoiceEngineMode; label: string }[] = [
  { id: 'device-builtin', label: 'Phone Built-in' },
  { id: 'whisper-on-device', label: 'On-Device Whisper' },
];

interface VoiceTranscriptionSettingsViewProps {
  readonly theme: MukiTheme;
  readonly privacySettings: PrivacySettings;
  readonly onUpdateSettings: (patch: Partial<PrivacySettings>) => Promise<void>;
  readonly onBack: () => void;
  readonly showToast: (msg: string) => void;
}

export function VoiceTranscriptionSettingsView({
  theme,
  privacySettings,
  onUpdateSettings,
  onBack,
  showToast,
}: VoiceTranscriptionSettingsViewProps) {
  const [downloadingModel, setDownloadingModel] = useState<WhisperModelId | null>(null);
  const [whisperProgress, setWhisperProgress] = useState<number | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [, setTick] = useState(0);

  const c = theme.colors;
  const f = theme.fonts;
  const activeEngine: VoiceEngineMode = privacySettings.voiceEngine ?? 'device-builtin';
  const activeWhisperId: WhisperModelId = privacySettings.whisperModelId ?? 'base';

  return (
    <View style={styles.container}>
      <SettingsSubHeader
        theme={theme}
        title="Voice Transcription"
        subtitle="Runs 100% offline on your phone."
        onBack={onBack}
      />

      <SegmentedPill
        theme={theme}
        fullWidth
        options={ENGINE_OPTIONS}
        value={activeEngine}
        onChange={(voiceEngine) => {
          setStatusMsg(null);
          onUpdateSettings({ voiceEngine }).catch(() => {});
        }}
      />

      {activeEngine === 'device-builtin' ? (
        <SettingsSection theme={theme} title="BUILT-IN DICTATION">
          <View style={styles.builtinCard}>
            <View style={styles.builtinHeader}>
              <Ionicons name="checkmark-circle" size={19} color={c.success} />
              <Text style={[styles.rowTitle, { color: c.textPrimary, fontFamily: f.sansSemiBold }]}>
                {isOnDeviceSpeechAvailable()
                  ? supportsStrictOfflineSpeech()
                    ? 'Ready offline · 0 MB download'
                    : 'Phone speech recognition active'
                  : 'Web / Expo Go preview mode'}
              </Text>
            </View>
            <Text style={[styles.rowDesc, { color: c.textSecondary, fontFamily: f.sansRegular }]}>
              {isOnDeviceSpeechAvailable()
                ? supportsStrictOfflineSpeech()
                  ? 'Instant live dictation with Airplane Mode support.'
                  : 'Download the offline English pack below for Airplane Mode.'
                : 'On-device speech runs in the standalone iOS and Android builds.'}
            </Text>
            {isOnDeviceSpeechAvailable() && Platform.OS === 'android' && (
              <Pressable
                onPress={async () => {
                  const res = await downloadOfflineSpeechPack('en-US');
                  showToast(res.message);
                }}
                style={[styles.packBtn, { backgroundColor: c.accentSoft }]}
              >
                <Ionicons name="cloud-download-outline" size={15} color={c.accent} />
                <Text style={[styles.packBtnText, { color: c.accent, fontFamily: f.sansSemiBold }]}>
                  Verify / Download Offline English Pack
                </Text>
              </Pressable>
            )}
          </View>
        </SettingsSection>
      ) : (
        <>
          <SettingsSection theme={theme} title="WHISPER MODELS">
            {WHISPER_MODELS.map((model) => {
              const downloaded = isWhisperModelDownloaded(model.id);
              const selected = activeWhisperId === model.id;
              const busy = downloadingModel === model.id;

              return (
                <View key={model.id} style={styles.modelRow}>
                  <Pressable
                    style={styles.modelLeft}
                    onPress={() => {
                      if (downloaded) {
                        onUpdateSettings({
                          voiceEngine: 'whisper-on-device',
                          whisperModelId: model.id,
                        }).catch(() => {});
                      }
                    }}
                  >
                    <View
                      style={[
                        styles.radioCircle,
                        {
                          borderColor: selected && downloaded ? c.accent : c.borderStrong,
                          backgroundColor: selected && downloaded ? c.accent : 'transparent',
                        },
                      ]}
                    >
                      {selected && downloaded && (
                        <Ionicons name="checkmark" size={13} color={c.accentText} />
                      )}
                    </View>

                    <View style={styles.modelMeta}>
                      <View style={styles.modelTitleRow}>
                        <Text
                          style={[
                            styles.rowTitle,
                            { color: c.textPrimary, fontFamily: f.sansSemiBold },
                          ]}
                        >
                          {model.label}
                        </Text>
                        <View style={[styles.sizePill, { backgroundColor: c.surfaceElevated }]}>
                          <Text
                            style={[
                              styles.sizePillText,
                              { color: c.textSecondary, fontFamily: f.sansMedium },
                            ]}
                          >
                            {model.sizeLabel}
                          </Text>
                        </View>
                      </View>
                      <Text
                        numberOfLines={2}
                        style={[
                          styles.rowDesc,
                          { color: c.textSecondary, fontFamily: f.sansRegular },
                        ]}
                      >
                        {model.description}
                      </Text>
                    </View>
                  </Pressable>

                  {downloaded ? (
                    <View style={styles.modelActions}>
                      <Pressable
                        onPress={() =>
                          onUpdateSettings({
                            voiceEngine: 'whisper-on-device',
                            whisperModelId: model.id,
                          })
                        }
                        style={[
                          styles.statusPill,
                          { backgroundColor: selected ? c.successSoft : c.surfaceElevated },
                        ]}
                      >
                        <Text
                          style={[
                            styles.statusPillText,
                            {
                              color: selected ? c.success : c.textSecondary,
                              fontFamily: f.sansSemiBold,
                            },
                          ]}
                        >
                          {selected ? 'Active ✓' : 'Use'}
                        </Text>
                      </Pressable>
                      <Pressable
                        accessibilityLabel={`Delete ${model.label}`}
                        onPress={async () => {
                          await deleteWhisperModel(model.id);
                          setTick((t) => t + 1);
                          setStatusMsg(`${model.label} removed from device.`);
                        }}
                        hitSlop={8}
                      >
                        <Ionicons name="trash-outline" size={16} color={c.textMuted} />
                      </Pressable>
                    </View>
                  ) : (
                    <Pressable
                      disabled={downloadingModel !== null || !isWhisperNativeAvailable()}
                      onPress={async () => {
                        setDownloadingModel(model.id);
                        setWhisperProgress(0);
                        setStatusMsg(`Downloading ${model.label} (${model.sizeLabel})…`);
                        const res = await downloadWhisperModel(model.id, (pct) => {
                          setWhisperProgress(pct);
                          if (pct !== null) {
                            setStatusMsg(`Downloading ${model.label} · ${pct}%`);
                          }
                        });
                        setDownloadingModel(null);
                        setWhisperProgress(null);
                        setTick((t) => t + 1);
                        setStatusMsg(res.message);
                        if (res.ok) {
                          await onUpdateSettings({
                            voiceEngine: 'whisper-on-device',
                            whisperModelId: model.id,
                          });
                        }
                      }}
                      style={[
                        styles.statusPill,
                        {
                          backgroundColor: isWhisperNativeAvailable()
                            ? c.accentSoft
                            : c.surfaceElevated,
                        },
                      ]}
                    >
                      {busy ? (
                        whisperProgress !== null ? (
                          <Text
                            style={[
                              styles.statusPillText,
                              { color: c.accent, fontFamily: f.sansSemiBold },
                            ]}
                          >
                            {whisperProgress}%
                          </Text>
                        ) : (
                          <ActivityIndicator size="small" color={c.accent} />
                        )
                      ) : (
                        <Text
                          style={[
                            styles.statusPillText,
                            {
                              color: isWhisperNativeAvailable() ? c.accent : c.textMuted,
                              fontFamily: f.sansSemiBold,
                            },
                          ]}
                        >
                          {isWhisperNativeAvailable() ? 'Download' : 'Mobile Only'}
                        </Text>
                      )}
                    </Pressable>
                  )}
                </View>
              );
            })}
          </SettingsSection>

          {statusMsg && (
            <Text style={[styles.statusBanner, { color: c.accent, fontFamily: f.sansMedium }]}>
              {statusMsg}
            </Text>
          )}

          <Text style={[styles.footnote, { color: c.textSecondary, fontFamily: f.sansRegular }]}>
            Models download once over Wi-Fi and never send audio to any server.
          </Text>
        </>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    gap: 18,
  },
  builtinCard: {
    padding: 16,
    gap: 10,
  },
  builtinHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  packBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    gap: 6,
    paddingVertical: 8,
    paddingHorizontal: 14,
    borderRadius: 999,
    marginTop: 2,
  },
  packBtnText: {
    fontSize: 13,
  },
  modelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 15,
    paddingHorizontal: 16,
  },
  modelLeft: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 12,
  },
  radioCircle: {
    width: 22,
    height: 22,
    borderRadius: 11,
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 2,
  },
  modelMeta: {
    flex: 1,
    gap: 4,
  },
  modelTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6,
  },
  rowTitle: {
    fontSize: 15,
    lineHeight: 20,
  },
  rowDesc: {
    fontSize: 12.5,
    lineHeight: 18,
  },
  sizePill: {
    paddingVertical: 2,
    paddingHorizontal: 7,
    borderRadius: 999,
  },
  sizePillText: {
    fontSize: 11,
  },
  modelActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  statusPill: {
    paddingVertical: 7,
    paddingHorizontal: 13,
    borderRadius: 999,
  },
  statusPillText: {
    fontSize: 12.5,
  },
  statusBanner: {
    fontSize: 13,
    paddingHorizontal: 4,
  },
  footnote: {
    fontSize: 12.5,
    lineHeight: 18,
    paddingHorizontal: 4,
  },
});
