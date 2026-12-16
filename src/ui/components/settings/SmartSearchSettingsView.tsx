import React, { useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import {
  EMBEDDING_MODELS,
  deleteEmbeddingModel,
  downloadEmbeddingModel,
  isEmbeddingModelDownloaded,
  isEmbeddingNativeAvailable,
} from '../../../adapters/native/on-device-embeddings';
import { PrivacySettings } from '../../../core/domain/types';
import { ActiveSemanticModelId } from '../../../core/ports/interfaces';
import { SemanticIndexStatus } from '../../../core/usecases/memory-index-coordinator';
import { MukiService } from '../../../core/usecases/muki-service';
import { MukiTheme } from '../../theme/tokens';
import { SettingsRow, SettingsSection, SettingsSubHeader } from './SettingsPrimitives';

interface SmartSearchSettingsViewProps {
  readonly theme: MukiTheme;
  readonly service: MukiService;
  readonly privacySettings: PrivacySettings;
  readonly onUpdateSettings: (patch: Partial<PrivacySettings>) => Promise<void>;
  readonly onBack: () => void;
}

export function SmartSearchSettingsView({
  theme,
  service,
  privacySettings,
  onUpdateSettings,
  onBack,
}: SmartSearchSettingsViewProps) {
  const [downloadingModel, setDownloadingModel] = useState<ActiveSemanticModelId | null>(null);
  const [progressPct, setProgressPct] = useState<number | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [indexStatus, setIndexStatus] = useState<SemanticIndexStatus | null>(null);
  const [indexingNow, setIndexingNow] = useState(false);
  const [indexingCount, setIndexingCount] = useState(0);
  const [, setTick] = useState(0);

  useEffect(() => {
    service.getSemanticIndexStatus().then(setIndexStatus).catch(() => {});
  }, [privacySettings.semanticSearchModelId, service]);

  const runBackfill = async (label?: string) => {
    setIndexingNow(true);
    setIndexingCount(0);
    const count = await service
      .backfillSemanticIndex({ onProgress: (delta) => setIndexingCount(delta) })
      .catch(() => 0);
    setIndexingNow(false);
    const fresh = await service.getSemanticIndexStatus().catch(() => null);
    setIndexStatus(fresh);
    if (count > 0) {
      setStatusMsg(
        label
          ? `${label} ready · indexed ${count} ${count === 1 ? 'memory' : 'memories'}.`
          : `Indexed ${count} ${count === 1 ? 'memory' : 'memories'} offline.`
      );
    } else if (fresh?.lastError) {
      setStatusMsg(`Indexing error: ${fresh.lastError}`);
    } else if (label) {
      setStatusMsg(`${label} ready offline.`);
    }
  };

  const c = theme.colors;
  const f = theme.fonts;
  const activeId = privacySettings.semanticSearchModelId ?? 'off';

  return (
    <View style={styles.container}>
      <SettingsSubHeader
        theme={theme}
        title="Smart Offline Search"
        subtitle="Find paraphrased notes by meaning — 100% offline."
        onBack={onBack}
      />

      <SettingsSection theme={theme} title="MODE">
        <SettingsRow
          theme={theme}
          label="Off (Keyword Only)"
          subtitle="Instant lexical + structured search with 0 MB extra storage."
          onPress={async () => {
            await onUpdateSettings({ semanticSearchModelId: 'off' });
            setIndexStatus(await service.getSemanticIndexStatus().catch(() => null));
            setStatusMsg('Switched to instant keyword search.');
          }}
          rightElement={
            <View
              style={[
                styles.radioCircle,
                {
                  borderColor: activeId === 'off' ? c.accent : c.borderStrong,
                  backgroundColor: activeId === 'off' ? c.accent : 'transparent',
                },
              ]}
            >
              {activeId === 'off' && <Ionicons name="checkmark" size={13} color={c.accentText} />}
            </View>
          }
        />
      </SettingsSection>

      <SettingsSection theme={theme} title="EMBEDDING MODELS">
        {EMBEDDING_MODELS.map((model) => {
          const downloaded = isEmbeddingModelDownloaded(model.id);
          const active = activeId === model.id;
          const busy = downloadingModel === model.id;

          return (
            <View key={model.id} style={styles.modelRow}>
              <Pressable
                style={styles.modelLeft}
                onPress={async () => {
                  if (!downloaded) return;
                  await onUpdateSettings({ semanticSearchModelId: model.id });
                  await runBackfill(model.label);
                }}
              >
                <View
                  style={[
                    styles.radioCircle,
                    {
                      borderColor: active && downloaded ? c.accent : c.borderStrong,
                      backgroundColor: active && downloaded ? c.accent : 'transparent',
                    },
                  ]}
                >
                  {active && downloaded && (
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
                    style={[styles.rowDesc, { color: c.textSecondary, fontFamily: f.sansRegular }]}
                  >
                    {model.description}
                  </Text>
                </View>
              </Pressable>

              {downloaded ? (
                <View style={styles.modelActions}>
                  <Pressable
                    onPress={async () => {
                      await onUpdateSettings({ semanticSearchModelId: model.id });
                      await runBackfill(model.label);
                    }}
                    style={[
                      styles.statusPill,
                      { backgroundColor: active ? c.successSoft : c.surfaceElevated },
                    ]}
                  >
                    <Text
                      style={[
                        styles.statusPillText,
                        {
                          color: active ? c.success : c.textSecondary,
                          fontFamily: f.sansSemiBold,
                        },
                      ]}
                    >
                      {active ? 'Active ✓' : 'Use'}
                    </Text>
                  </Pressable>
                  <Pressable
                    accessibilityLabel={`Delete ${model.label}`}
                    onPress={async () => {
                      if (active) {
                        await onUpdateSettings({ semanticSearchModelId: 'off' });
                      }
                      await deleteEmbeddingModel(model.id);
                      setTick((t) => t + 1);
                      setIndexStatus(await service.getSemanticIndexStatus().catch(() => null));
                      setStatusMsg(`${model.label} removed.`);
                    }}
                    hitSlop={8}
                  >
                    <Ionicons name="trash-outline" size={16} color={c.textMuted} />
                  </Pressable>
                </View>
              ) : (
                <Pressable
                  disabled={downloadingModel !== null || !isEmbeddingNativeAvailable()}
                  onPress={async () => {
                    setDownloadingModel(model.id);
                    setProgressPct(0);
                    setStatusMsg(`Downloading ${model.label} (${model.sizeLabel})…`);
                    const res = await downloadEmbeddingModel(model.id, (pct) => {
                      setProgressPct(pct);
                      if (pct !== null) {
                        setStatusMsg(`Downloading ${model.label} · ${pct}%`);
                      }
                    });
                    setDownloadingModel(null);
                    setProgressPct(null);
                    setTick((t) => t + 1);
                    setStatusMsg(res.message);
                    if (res.ok) {
                      await onUpdateSettings({ semanticSearchModelId: model.id });
                      await runBackfill(model.label);
                    }
                  }}
                  style={[
                    styles.statusPill,
                    {
                      backgroundColor: isEmbeddingNativeAvailable()
                        ? c.accentSoft
                        : c.surfaceElevated,
                    },
                  ]}
                >
                  {busy ? (
                    progressPct !== null ? (
                      <Text
                        style={[
                          styles.statusPillText,
                          { color: c.accent, fontFamily: f.sansSemiBold },
                        ]}
                      >
                        {progressPct}%
                      </Text>
                    ) : (
                      <ActivityIndicator size="small" color={c.accent} />
                    )
                  ) : (
                    <Text
                      style={[
                        styles.statusPillText,
                        {
                          color: isEmbeddingNativeAvailable() ? c.accent : c.textMuted,
                          fontFamily: f.sansSemiBold,
                        },
                      ]}
                    >
                      {isEmbeddingNativeAvailable() ? 'Download' : 'Mobile Only'}
                    </Text>
                  )}
                </Pressable>
              )}
            </View>
          );
        })}
      </SettingsSection>

      {indexStatus?.ready && (
        <SettingsSection theme={theme} title="INDEX STATUS">
          <SettingsRow
            theme={theme}
            label={
              indexingNow
                ? indexingCount > 0
                  ? `Indexing memories (${indexingCount} done)…`
                  : 'Indexing memories…'
                : `Indexed ${indexStatus.indexedMemories} of ${indexStatus.totalEligibleMemories} memories`
            }
            rightElement={
              !indexingNow &&
              indexStatus.indexedMemories < indexStatus.totalEligibleMemories ? (
                <Pressable
                  onPress={() => runBackfill()}
                  style={[styles.statusPill, { backgroundColor: c.accentSoft }]}
                >
                  <Text
                    style={[
                      styles.statusPillText,
                      { color: c.accent, fontFamily: f.sansSemiBold },
                    ]}
                  >
                    Index now
                  </Text>
                </Pressable>
              ) : undefined
            }
          />
        </SettingsSection>
      )}

      {statusMsg && (
        <Text style={[styles.statusBanner, { color: c.accent, fontFamily: f.sansMedium }]}>
          {statusMsg}
        </Text>
      )}

      <Text style={[styles.footnote, { color: c.textSecondary, fontFamily: f.sansRegular }]}>
        Stores compact Int8 vectors locally in SQLite and unloads RAM automatically when idle.
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    gap: 18,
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
