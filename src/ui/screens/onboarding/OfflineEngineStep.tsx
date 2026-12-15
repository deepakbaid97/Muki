import React, { useState } from 'react';
import { ActivityIndicator, StyleSheet, Switch, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import {
  downloadEmbeddingModel,
  isEmbeddingModelDownloaded,
  isEmbeddingNativeAvailable,
} from '../../../adapters/native/on-device-embeddings';
import {
  downloadWhisperModel,
  isWhisperModelDownloaded,
  isWhisperNativeAvailable,
} from '../../../adapters/native/whisper-on-device';
import { PrivacySettings } from '../../../core/domain/types';
import { CARD_SHADOW, MukiTheme } from '../../theme/tokens';
import { onboardingStyles as shared } from './onboardingStyles';

interface OfflineEngineStepProps {
  readonly theme: MukiTheme;
  readonly privacySettings: PrivacySettings;
  readonly onUpdateSettings: (patch: Partial<PrivacySettings>) => Promise<void>;
  readonly onBackfillSemanticIndex: () => void;
  readonly showToast: (msg: string) => void;
}

export function OfflineEngineStep({
  theme,
  privacySettings,
  onUpdateSettings,
  onBackfillSemanticIndex,
  showToast,
}: OfflineEngineStepProps) {
  const [whisperDownloading, setWhisperDownloading] = useState(false);
  const [whisperPct, setWhisperPct] = useState<number | null>(null);
  const [whisperNote, setWhisperNote] = useState<string | null>(null);
  const [embDownloading, setEmbDownloading] = useState(false);
  const [embPct, setEmbPct] = useState<number | null>(null);
  const [embNote, setEmbNote] = useState<string | null>(null);
  const [, setModelTick] = useState(0);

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
      setWhisperNote('Whisper Base ready offline');
      return;
    }

    if (whisperDownloading) return;
    setWhisperDownloading(true);
    setWhisperPct(0);
    setWhisperNote('Downloading Whisper Base (~142 MB)…');
    const res = await downloadWhisperModel('base', (pct) => {
      setWhisperPct(pct);
      if (pct !== null) {
        setWhisperNote(`Downloading Whisper Base · ${pct}%`);
      }
    });
    setWhisperDownloading(false);
    setWhisperPct(null);
    setModelTick((t) => t + 1);
    if (res.ok) {
      await onUpdateSettings({ voiceEngine: 'whisper-on-device', whisperModelId: 'base' });
      setWhisperNote('Whisper Base downloaded & active');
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

    if (embDownloading) return;
    setEmbDownloading(true);
    setEmbPct(0);
    setEmbNote('Downloading BGE Small (~67 MB)…');
    const res = await downloadEmbeddingModel('bge-small-en', (pct) => {
      setEmbPct(pct);
      if (pct !== null) {
        setEmbNote(`Downloading Smart Search · ${pct}%`);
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
      <Text style={[shared.headlineLeft, { color: c.textPrimary, fontFamily: f.serifMedium }]}>
        Private intelligence, zero setup.
      </Text>
      <Text style={[shared.subtitleLeft, { color: c.textSecondary, fontFamily: f.sansRegular }]}>
        Works instantly offline. Upgrade with local AI models anytime.
      </Text>

      {/* Ready-Now Sage Card */}
      <View
        style={[
          styles.readyCard,
          {
            backgroundColor: c.successSoft,
            borderColor: theme.isDark ? c.border : '#CFE6DA',
          },
        ]}
      >
        <Ionicons
          name="shield-checkmark-outline"
          size={20}
          color={c.success}
          style={{ marginTop: 2 }}
        />
        <View style={{ flex: 1, gap: 4 }}>
          <Text style={[shared.rowTitle, { color: c.textPrimary, fontFamily: f.sansSemiBold }]}>
            Ready now · Built-in Offline Dictation
          </Text>
          <Text style={[shared.bodyDesc, { color: c.success, fontFamily: f.sansRegular }]}>
            0 MB download · Live voice transcription · Airplane Mode ready.
          </Text>
        </View>
      </View>

      <Text
        style={[
          styles.sectionEyebrow,
          { color: c.textSecondary, fontFamily: f.sansSemiBold },
        ]}
      >
        OPTIONAL ON-DEVICE UPGRADES
      </Text>

      {/* Upgrade 1: On-Device Whisper */}
      <View
        style={[
          styles.upgradeCard,
          CARD_SHADOW,
          { backgroundColor: c.surface, borderColor: c.border },
        ]}
      >
        <View style={styles.upgradeTop}>
          <View style={{ flex: 1, gap: 4 }}>
            <View style={shared.cardHeaderInline}>
              <Text style={[shared.rowTitle, { color: c.textPrimary, fontFamily: f.sansSemiBold }]}>
                On-Device Whisper
              </Text>
              <View style={[shared.microBadge, { backgroundColor: c.surfaceElevated }]}>
                <Text
                  style={[
                    shared.microBadgeText,
                    { color: c.textSecondary, fontFamily: f.sansMedium },
                  ]}
                >
                  ~142 MB
                </Text>
              </View>
            </View>
            <Text style={[shared.bodyDesc, { color: c.textSecondary, fontFamily: f.sansRegular }]}>
              Higher-accuracy local transcription for longer notes & accents.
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
            />
          )}
        </View>
        {whisperNote && (
          <Text style={[styles.downloadNote, { color: c.accent, fontFamily: f.sansMedium }]}>
            {whisperNote}
          </Text>
        )}
      </View>

      {/* Upgrade 2: Smart Offline Search */}
      <View
        style={[
          styles.upgradeCard,
          CARD_SHADOW,
          { backgroundColor: c.surface, borderColor: c.border },
        ]}
      >
        <View style={styles.upgradeTop}>
          <View style={{ flex: 1, gap: 4 }}>
            <View style={shared.cardHeaderInline}>
              <Text style={[shared.rowTitle, { color: c.textPrimary, fontFamily: f.sansSemiBold }]}>
                Smart Offline Search
              </Text>
              <View style={[shared.microBadge, { backgroundColor: c.surfaceElevated }]}>
                <Text
                  style={[
                    shared.microBadgeText,
                    { color: c.textSecondary, fontFamily: f.sansMedium },
                  ]}
                >
                  ~67 MB
                </Text>
              </View>
            </View>
            <Text style={[shared.bodyDesc, { color: c.textSecondary, fontFamily: f.sansRegular }]}>
              Find paraphrased notes by meaning — e.g. “gift for mom” finds “bought a saree”.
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
        style={[styles.upgradeFootnote, { color: c.textSecondary, fontFamily: f.sansRegular }]}
      >
        Optional models download once over Wi-Fi and stay 100% on your phone.
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  readyCard: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 12,
    borderRadius: 20,
    borderWidth: 1,
    padding: 16,
  },
  sectionEyebrow: {
    fontSize: 11,
    letterSpacing: 0.9,
    marginTop: 6,
  },
  upgradeCard: {
    borderRadius: 20,
    borderWidth: 1,
    padding: 16,
    gap: 8,
  },
  upgradeTop: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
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
  },
});
