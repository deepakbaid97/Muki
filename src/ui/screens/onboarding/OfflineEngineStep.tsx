import React, { useMemo, useState } from 'react';
import { ActivityIndicator, StyleSheet, Switch, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { getDeviceCapabilities } from '../../../adapters/native/device-capabilities';
import {
  downloadEmbeddingModel,
  getEmbeddingModelSpec,
  isEmbeddingModelDownloaded,
  isEmbeddingNativeAvailable,
} from '../../../adapters/native/on-device-embeddings';
import {
  downloadWhisperModel,
  getWhisperModelSpec,
  isWhisperModelDownloaded,
  isWhisperNativeAvailable,
} from '../../../adapters/native/whisper-on-device';
import { PrivacySettings } from '../../../core/domain/types';
import { recommendLocalModels } from '../../../core/engines/model-recommender';
import { CARD_SHADOW, MukiTheme } from '../../theme/tokens';
import { onboardingStyles as shared } from './onboardingStyles';

interface OfflineEngineStepProps {
  readonly theme: MukiTheme;
  readonly privacySettings: PrivacySettings;
  readonly onUpdateSettings: (patch: Partial<PrivacySettings>) => Promise<void>;
  readonly onBackfillSemanticIndex: () => void;
  readonly showToast: (msg: string) => void;
}

const READY_NOW_ITEMS = [
  'Built-in offline dictation (where supported)',
  'Local memory storage',
  'No account required',
] as const;

/**
 * Screen 4 — Your offline engine.
 * Communicates privacy-by-default clearly and honestly, without blanket
 * offline guarantees or technical model jargon. Download sizes are read
 * directly from the verified model registries.
 */
export function OfflineEngineStep({
  theme,
  privacySettings,
  onUpdateSettings,
  onBackfillSemanticIndex,
  showToast,
}: OfflineEngineStepProps) {
  const recommendation = useMemo(() => recommendLocalModels(getDeviceCapabilities()), []);
  const whisperSpec = useMemo(() => getWhisperModelSpec('base'), []);
  const embeddingSpec = useMemo(() => getEmbeddingModelSpec('bge-small-en'), []);

  const [whisperDownloading, setWhisperDownloading] = useState(false);
  const [whisperPct, setWhisperPct] = useState<number | null>(null);
  const [whisperNote, setWhisperNote] = useState<string | null>(null);
  const [embDownloading, setEmbDownloading] = useState(false);
  const [embPct, setEmbPct] = useState<number | null>(null);
  const [embNote, setEmbNote] = useState<string | null>(null);
  const [, setModelTick] = useState(0);

  const whisperSizeLabel = whisperSpec.sizeLabel ? `~${whisperSpec.sizeLabel}` : null;
  const embeddingSizeLabel = embeddingSpec.sizeLabel ? `~${embeddingSpec.sizeLabel}` : null;

  const handleToggleWhisper = async (enable: boolean) => {
    if (!enable) {
      await onUpdateSettings({ voiceEngine: 'device-builtin' });
      setWhisperNote(null);
      return;
    }

    if (!isWhisperNativeAvailable()) {
      showToast('On-device Whisper is available in the standalone mobile app');
      return;
    }

    if (isWhisperModelDownloaded('base')) {
      await onUpdateSettings({ voiceEngine: 'whisper-on-device', whisperModelId: 'base' });
      setWhisperNote('On-device Whisper ready');
      return;
    }

    if (!recommendation.canDownloadWhisper) {
      showToast(
        `Not enough free storage right now for On-device Whisper (${whisperSizeLabel ?? 'model'})`
      );
      return;
    }

    if (whisperDownloading) return;
    setWhisperDownloading(true);
    setWhisperPct(0);
    setWhisperNote(`Downloading On-device Whisper (${whisperSizeLabel ?? ''})…`);
    const res = await downloadWhisperModel('base', (pct) => {
      setWhisperPct(pct);
      if (pct !== null) {
        setWhisperNote(`Downloading On-device Whisper · ${pct}%`);
      }
    });
    setWhisperDownloading(false);
    setWhisperPct(null);
    setModelTick((t) => t + 1);
    if (res.ok) {
      await onUpdateSettings({ voiceEngine: 'whisper-on-device', whisperModelId: 'base' });
      setWhisperNote('On-device Whisper downloaded & active');
    } else {
      setWhisperNote(res.message);
    }
  };

  const handleToggleSemanticSearch = async (enable: boolean) => {
    if (!enable) {
      await onUpdateSettings({ semanticSearchModelId: 'off' });
      setEmbNote(null);
      return;
    }

    if (!isEmbeddingNativeAvailable()) {
      showToast('Smart Offline Search is available in the standalone mobile app');
      return;
    }

    if (isEmbeddingModelDownloaded('bge-small-en')) {
      await onUpdateSettings({ semanticSearchModelId: 'bge-small-en' });
      setEmbNote('Smart Offline Search ready');
      onBackfillSemanticIndex();
      return;
    }

    if (!recommendation.canDownloadSemanticSearch) {
      showToast(
        `Not enough free storage right now for Smart Offline Search (${embeddingSizeLabel ?? 'model'})`
      );
      return;
    }

    if (embDownloading) return;
    setEmbDownloading(true);
    setEmbPct(0);
    setEmbNote(`Downloading Smart Offline Search (${embeddingSizeLabel ?? ''})…`);
    const res = await downloadEmbeddingModel('bge-small-en', (pct) => {
      setEmbPct(pct);
      if (pct !== null) {
        setEmbNote(`Downloading Smart Offline Search · ${pct}%`);
      }
    });
    setEmbDownloading(false);
    setEmbPct(null);
    setModelTick((t) => t + 1);
    if (res.ok) {
      await onUpdateSettings({ semanticSearchModelId: 'bge-small-en' });
      setEmbNote('Smart Offline Search ready');
      onBackfillSemanticIndex();
    } else {
      setEmbNote(res.message);
    }
  };

  const c = theme.colors;
  const f = theme.fonts;
  const whisperActive =
    whisperDownloading || privacySettings.voiceEngine === 'whisper-on-device';
  const semanticActive =
    embDownloading || privacySettings.semanticSearchModelId !== 'off';

  return (
    <View style={shared.leftStage}>
      <View style={styles.headerBlock}>
        <Text style={[shared.headlineLeft, { color: c.textPrimary, fontFamily: f.serifMedium }]}>
          Your thoughts{'\n'}stay yours.
        </Text>
        <Text style={[shared.subtitleLeft, { color: c.textSecondary, fontFamily: f.sansRegular }]}>
          Private by default. Your memories start on your device. Add more powerful offline
          intelligence whenever you want.
        </Text>
      </View>

      {/* Ready Now Status Card */}
      <View
        style={[
          styles.readyCard,
          {
            backgroundColor: c.successSoft,
            borderColor: theme.isDark ? c.border : '#D5E4DC',
          },
        ]}
      >
        <View style={styles.readyHeader}>
          <Ionicons name="shield-checkmark" size={20} color={c.success} />
          <Text style={[shared.rowTitle, { color: c.textPrimary, fontFamily: f.sansSemiBold }]}>
            Ready now
          </Text>
        </View>
        <View style={styles.readyList}>
          {READY_NOW_ITEMS.map((item) => (
            <View key={item} style={styles.readyRow}>
              <Ionicons name="checkmark" size={16} color={c.success} style={{ marginTop: 2 }} />
              <Text
                style={[styles.readyRowText, { color: c.textPrimary, fontFamily: f.sansRegular }]}
              >
                {item}
              </Text>
            </View>
          ))}
        </View>
      </View>

      <Text
        style={[
          styles.sectionEyebrow,
          { color: c.textSecondary, fontFamily: f.sansSemiBold },
        ]}
      >
        OPTIONAL UPGRADES
      </Text>

      {/* Optional Upgrade 1: On-device Whisper */}
      <View
        style={[
          styles.upgradeCard,
          CARD_SHADOW,
          { backgroundColor: c.surface, borderColor: c.border },
        ]}
      >
        <View style={styles.upgradeTop}>
          <View style={styles.upgradeTextCol}>
            <View style={shared.cardHeaderInline}>
              <Text style={[shared.rowTitle, { color: c.textPrimary, fontFamily: f.sansSemiBold }]}>
                On-device Whisper
              </Text>
              {whisperSizeLabel && (
                <View style={[shared.microBadge, { backgroundColor: c.surfaceElevated }]}>
                  <Text
                    style={[
                      shared.microBadgeText,
                      { color: c.textSecondary, fontFamily: f.sansMedium },
                    ]}
                  >
                    {whisperSizeLabel}
                  </Text>
                </View>
              )}
            </View>
            <Text style={[shared.bodyDesc, { color: c.textSecondary, fontFamily: f.sansRegular }]}>
              More accurate local transcription for longer recordings.
            </Text>
          </View>
          {whisperDownloading ? (
            <View style={styles.downloadBadge}>
              <ActivityIndicator size="small" color={c.accent} />
              {whisperPct !== null && (
                <Text style={[styles.downloadPct, { color: c.accent, fontFamily: f.sansSemiBold }]}>
                  {whisperPct}%
                </Text>
              )}
            </View>
          ) : (
            <Switch
              value={whisperActive}
              onValueChange={handleToggleWhisper}
              trackColor={{ false: c.borderStrong, true: c.accent }}
              accessibilityLabel="Enable On-device Whisper"
            />
          )}
        </View>
        {whisperNote && (
          <Text style={[styles.downloadNote, { color: c.accent, fontFamily: f.sansMedium }]}>
            {whisperNote}
          </Text>
        )}
      </View>

      {/* Optional Upgrade 2: Smart Offline Search */}
      <View
        style={[
          styles.upgradeCard,
          CARD_SHADOW,
          { backgroundColor: c.surface, borderColor: c.border },
        ]}
      >
        <View style={styles.upgradeTop}>
          <View style={styles.upgradeTextCol}>
            <View style={shared.cardHeaderInline}>
              <Text style={[shared.rowTitle, { color: c.textPrimary, fontFamily: f.sansSemiBold }]}>
                Smart Offline Search
              </Text>
              {embeddingSizeLabel && (
                <View style={[shared.microBadge, { backgroundColor: c.surfaceElevated }]}>
                  <Text
                    style={[
                      shared.microBadgeText,
                      { color: c.textSecondary, fontFamily: f.sansMedium },
                    ]}
                  >
                    {embeddingSizeLabel}
                  </Text>
                </View>
              )}
            </View>
            <Text style={[shared.bodyDesc, { color: c.textSecondary, fontFamily: f.sansRegular }]}>
              Find related memories by meaning, not just keywords.
            </Text>
          </View>
          {embDownloading ? (
            <View style={styles.downloadBadge}>
              <ActivityIndicator size="small" color={c.accent} />
              {embPct !== null && (
                <Text style={[styles.downloadPct, { color: c.accent, fontFamily: f.sansSemiBold }]}>
                  {embPct}%
                </Text>
              )}
            </View>
          ) : (
            <Switch
              value={semanticActive}
              onValueChange={handleToggleSemanticSearch}
              trackColor={{ false: c.borderStrong, true: c.accent }}
              accessibilityLabel="Enable Smart Offline Search"
            />
          )}
        </View>
        {embNote && (
          <Text style={[styles.downloadNote, { color: c.accent, fontFamily: f.sansMedium }]}>
            {embNote}
          </Text>
        )}
      </View>

      <Text
        style={[styles.upgradeFootnote, { color: c.textMuted, fontFamily: f.sansRegular }]}
      >
        Optional models use additional device storage. You can download or remove them anytime in
        Settings.
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  headerBlock: {
    gap: 6,
    marginBottom: 4,
  },
  readyCard: {
    borderRadius: 20,
    borderWidth: 1,
    padding: 18,
    gap: 12,
  },
  readyHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  readyList: {
    gap: 8,
  },
  readyRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 9,
  },
  readyRowText: {
    flex: 1,
    fontSize: 13.5,
    lineHeight: 20,
  },
  sectionEyebrow: {
    fontSize: 11,
    letterSpacing: 0.9,
    marginTop: 6,
    paddingHorizontal: 2,
  },
  upgradeCard: {
    borderRadius: 20,
    borderWidth: 1,
    padding: 17,
    gap: 8,
  },
  upgradeTop: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  upgradeTextCol: {
    flex: 1,
    gap: 4,
  },
  downloadBadge: {
    alignItems: 'center',
    gap: 3,
    minWidth: 44,
  },
  downloadPct: {
    fontSize: 11,
  },
  downloadNote: {
    fontSize: 12,
  },
  upgradeFootnote: {
    fontSize: 12.5,
    lineHeight: 18,
    marginTop: 2,
    paddingHorizontal: 2,
  },
});
