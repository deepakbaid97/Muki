import React, { useState } from 'react';
import {
  ActivityIndicator,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import {
  downloadOfflineSpeechPack,
  getOnDeviceSpeechStatus,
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
import {
  LexiconEntry,
  LexiconKind,
  PrivacySettings,
  VoiceEngineMode,
  WhisperModelId,
} from '../../../core/domain/types';
import { MukiService } from '../../../core/usecases/muki-service';
import { MukiTheme } from '../../theme/tokens';
import { SegmentedPill, SettingsSection, SettingsSubHeader } from './SettingsPrimitives';

const ENGINE_OPTIONS: readonly { id: VoiceEngineMode; label: string }[] = [
  { id: 'device-builtin', label: 'Phone Built-in' },
  { id: 'whisper-on-device', label: 'On-Device Whisper' },
];

const LEXICON_KINDS: readonly { id: LexiconKind; label: string }[] = [
  { id: 'person', label: 'Person' },
  { id: 'project', label: 'Project' },
  { id: 'place', label: 'Place' },
  { id: 'term', label: 'Term' },
];

interface VoiceTranscriptionSettingsViewProps {
  readonly theme: MukiTheme;
  readonly service: MukiService;
  readonly lexiconEntries: readonly LexiconEntry[];
  readonly privacySettings: PrivacySettings;
  readonly onUpdateSettings: (patch: Partial<PrivacySettings>) => Promise<void>;
  readonly onRefreshAll: () => Promise<void>;
  readonly onBack: () => void;
  readonly showToast: (msg: string) => void;
}

export function VoiceTranscriptionSettingsView({
  theme,
  service,
  lexiconEntries,
  privacySettings,
  onUpdateSettings,
  onRefreshAll,
  onBack,
  showToast,
}: VoiceTranscriptionSettingsViewProps) {
  const [downloadingModel, setDownloadingModel] = useState<WhisperModelId | null>(null);
  const [whisperProgress, setWhisperProgress] = useState<number | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [newCanonical, setNewCanonical] = useState('');
  const [newAlias, setNewAlias] = useState('');
  const [newKind, setNewKind] = useState<LexiconKind>('person');
  const [savingTerm, setSavingTerm] = useState(false);
  const [, setTick] = useState(0);

  const handleAddLexiconTerm = async () => {
    const clean = newCanonical.trim();
    if (!clean || savingTerm) return;
    setSavingTerm(true);
    try {
      const aliases = newAlias
        .split(',')
        .map((a) => a.trim())
        .filter(Boolean);
      await service.upsertLexiconEntry({
        canonical: clean,
        kind: newKind,
        aliases,
        source: 'manual',
      });
      setNewCanonical('');
      setNewAlias('');
      await onRefreshAll();
      showToast(`Added "${clean}" to vocabulary`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not add term');
    } finally {
      setSavingTerm(false);
    }
  };

  const handleDeleteLexiconEntry = async (entry: LexiconEntry) => {
    await service.deleteLexiconEntry(entry.id);
    await onRefreshAll();
    showToast(`Removed "${entry.canonical}"`);
  };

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
          {(() => {
            const speechStatus = getOnDeviceSpeechStatus();
            return (
              <View style={styles.builtinCard}>
                <View style={styles.builtinHeader}>
                  <Ionicons
                    name={speechStatus.strictOfflineSupported ? 'checkmark-circle' : 'alert-circle-outline'}
                    size={19}
                    color={speechStatus.strictOfflineSupported ? c.success : c.terracotta}
                  />
                  <Text style={[styles.rowTitle, { color: c.textPrimary, fontFamily: f.sansSemiBold }]}>
                    {speechStatus.strictOfflineSupported
                      ? 'Ready offline · 0 MB download'
                      : speechStatus.modulePresent
                        ? 'Strict offline dictation unavailable'
                        : 'Web / Expo Go preview mode'}
                  </Text>
                </View>
                <Text style={[styles.rowDesc, { color: c.textSecondary, fontFamily: f.sansRegular }]}>
                  {speechStatus.strictOfflineSupported
                    ? 'Instant live dictation verified on-device (never falls back to cloud).'
                    : speechStatus.modulePresent
                      ? 'Muki never sends voice to cloud OS speech. Your audio still records locally — download the offline English pack below or switch to On-Device Whisper.'
                      : 'On-device speech runs in the standalone iOS and Android builds.'}
                </Text>
                {speechStatus.modulePresent && Platform.OS === 'android' && (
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
            );
          })()}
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

      {/* Personal Vocabulary & Learned Proper Nouns */}
      <SettingsSection
        theme={theme}
        title={`PERSONAL VOCABULARY${lexiconEntries.length > 0 ? ` · ${lexiconEntries.length}` : ''}`}
      >
        <View style={styles.vocabCard}>
          <Text style={[styles.rowDesc, { color: c.textSecondary, fontFamily: f.sansRegular }]}>
            Muki biases offline transcription toward these names and learns automatically whenever
            you fix a spelling in a note.
          </Text>

          <View style={styles.kindRow}>
            {LEXICON_KINDS.map((k) => {
              const active = newKind === k.id;
              return (
                <Pressable
                  key={k.id}
                  onPress={() => setNewKind(k.id)}
                  style={[
                    styles.kindPill,
                    { backgroundColor: active ? c.accent : c.surfaceElevated },
                  ]}
                >
                  <Text
                    style={[
                      styles.kindPillText,
                      { color: active ? c.accentText : c.textSecondary, fontFamily: f.sansMedium },
                    ]}
                  >
                    {k.label}
                  </Text>
                </Pressable>
              );
            })}
          </View>

          <TextInput
            value={newCanonical}
            onChangeText={setNewCanonical}
            placeholder="Correct spelling (e.g. Deepak, Muki, Supabase)"
            placeholderTextColor={c.textMuted}
            style={[
              styles.vocabInput,
              {
                backgroundColor: c.bg,
                borderColor: c.border,
                color: c.textPrimary,
                fontFamily: f.sansRegular,
              },
            ]}
          />
          <TextInput
            value={newAlias}
            onChangeText={setNewAlias}
            placeholder="Often misheard as… optional, comma-separated"
            placeholderTextColor={c.textMuted}
            style={[
              styles.vocabInput,
              {
                backgroundColor: c.bg,
                borderColor: c.border,
                color: c.textPrimary,
                fontFamily: f.sansRegular,
              },
            ]}
          />
          <Pressable
            onPress={handleAddLexiconTerm}
            disabled={!newCanonical.trim() || savingTerm}
            style={[
              styles.addVocabBtn,
              {
                backgroundColor: newCanonical.trim() ? c.accent : c.surfaceElevated,
              },
            ]}
          >
            <Ionicons
              name="add"
              size={16}
              color={newCanonical.trim() ? c.accentText : c.textMuted}
            />
            <Text
              style={[
                styles.addVocabText,
                {
                  color: newCanonical.trim() ? c.accentText : c.textMuted,
                  fontFamily: f.sansSemiBold,
                },
              ]}
            >
              {savingTerm ? 'Saving…' : 'Add to vocabulary'}
            </Text>
          </Pressable>

          {lexiconEntries.length > 0 && (
            <View style={styles.vocabList}>
              {lexiconEntries.slice(0, 24).map((entry) => (
                <View
                  key={entry.id}
                  style={[styles.vocabRow, { borderTopColor: c.border }]}
                >
                  <View style={{ flex: 1 }}>
                    <Text
                      style={[
                        styles.vocabCanonical,
                        { color: c.textPrimary, fontFamily: f.sansSemiBold },
                      ]}
                    >
                      {entry.canonical}
                    </Text>
                    <Text
                      numberOfLines={1}
                      style={[
                        styles.vocabMeta,
                        { color: c.textSecondary, fontFamily: f.sansRegular },
                      ]}
                    >
                      {entry.kind}
                      {entry.aliases.length > 0
                        ? ` · fixes ${entry.aliases.slice(0, 3).map((a) => `“${a}”`).join(', ')}`
                        : entry.source === 'learned-edit'
                          ? ' · learned from edit'
                          : ''}
                    </Text>
                  </View>
                  <Pressable
                    accessibilityLabel={`Remove ${entry.canonical}`}
                    onPress={() => handleDeleteLexiconEntry(entry)}
                    hitSlop={8}
                  >
                    <Ionicons name="close-circle-outline" size={18} color={c.textMuted} />
                  </Pressable>
                </View>
              ))}
            </View>
          )}
        </View>
      </SettingsSection>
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
  vocabCard: {
    padding: 16,
    gap: 10,
  },
  kindRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  kindPill: {
    paddingVertical: 5,
    paddingHorizontal: 11,
    borderRadius: 999,
  },
  kindPillText: {
    fontSize: 12,
  },
  vocabInput: {
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 9,
    fontSize: 13.5,
  },
  addVocabBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    gap: 5,
    paddingVertical: 8,
    paddingHorizontal: 14,
    borderRadius: 999,
  },
  addVocabText: {
    fontSize: 13,
  },
  vocabList: {
    marginTop: 4,
  },
  vocabRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 10,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  vocabCanonical: {
    fontSize: 14,
  },
  vocabMeta: {
    fontSize: 12,
    marginTop: 2,
  },
});
