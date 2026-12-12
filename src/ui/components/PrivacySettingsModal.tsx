import React, { useState } from 'react';
import {
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import {
  downloadOfflineSpeechPack,
  isOnDeviceSpeechAvailable,
  supportsStrictOfflineSpeech,
} from '../../adapters/native/on-device-speech';
import { PrivacySettings } from '../../core/domain/types';
import { useMuki } from '../context/MukiContext';

export function PrivacySettingsModal() {
  const {
    settingsOpen,
    setSettingsOpen,
    privacySettings,
    places,
    service,
    theme,
    refreshAll,
    showToast,
  } = useMuki();

  const [exportedPreview, setExportedPreview] = useState<string | null>(null);
  const [confirmWipe, setConfirmWipe] = useState(false);
  const [placeLabel, setPlaceLabel] = useState('Home');
  const [placeAddress, setPlaceAddress] = useState('');
  const [sttUrlDraft, setSttUrlDraft] = useState(privacySettings.localSttUrl);

  if (!settingsOpen) return null;

  const c = theme.colors;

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

  const handleSavePlace = async () => {
    const label = placeLabel.trim() || 'Home';
    const kind =
      label.toLowerCase() === 'home'
        ? 'home'
        : label.toLowerCase() === 'office'
          ? 'office'
          : 'custom';
    await service.savePlace({
      label,
      kind,
      latitude: 37.7749,
      longitude: -122.4194,
      address: placeAddress.trim() || `${label} saved coordinates`,
    });
    setPlaceAddress('');
    await refreshAll();
    showToast(`Saved "${label}" for location reminders`);
  };

  const handleExport = async () => {
    const bundle = await service.exportAllData(privacySettings.showDemoData);
    const json = JSON.stringify(bundle, null, 2);
    setExportedPreview(json);

    if (Platform.OS === 'web' && typeof document !== 'undefined') {
      try {
        const blob = new Blob([json], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `muki-backup-v${bundle.exportSchemaVersion}.json`;
        a.click();
        URL.revokeObjectURL(url);
      } catch {
        // Preview still shown below
      }
    }
    showToast(`Exported ${bundle.memories.length} memories (Schema v${bundle.exportSchemaVersion})`);
  };

  const handleWipeAll = async () => {
    if (!confirmWipe) {
      setConfirmWipe(true);
      return;
    }
    await service.wipeAllData();
    setConfirmWipe(false);
    setExportedPreview(null);
    await refreshAll();
    showToast('All local memories, audio, and reminders erased');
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
                  {privacySettings.cloudAiEnabled
                    ? `Cloud AI Opt-In Active (${privacySettings.cloudProvider})`
                    : '100% On-Device Offline Mode'}
                </Text>
              </View>
              <Text style={[styles.bodySmall, { color: c.textSecondary }]}>
                {privacySettings.cloudAiEnabled
                  ? 'External AI requests are enabled by your explicit preference.'
                  : 'Zero memories or recordings leave your device. Microphone activates only when you tap Record.'}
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

            {/* On-Device Speech Recognition Status (Standalone Pixel/iOS) */}
            <View style={[styles.card, { backgroundColor: c.bg, borderColor: c.border }]}>
              <Text style={[styles.cardTitle, { color: c.textPrimary }]}>
                On-Device Voice Transcription
              </Text>
              <Text style={[styles.bodySmall, { color: c.textSecondary }]}>
                {isOnDeviceSpeechAvailable()
                  ? supportsStrictOfflineSpeech()
                    ? 'Active directly on your phone (100% offline — works in Airplane Mode, zero PC needed).'
                    : 'Phone speech recognition active. Download the offline English pack below for Airplane Mode.'
                  : 'Running in Expo Go / Web mode. Install the standalone Pixel APK to enable built-in on-phone offline voice transcription.'}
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
                  <Text style={[styles.pillText, { color: c.accent }]}>
                    Verify / Download Offline English Pack
                  </Text>
                </Pressable>
              )}
            </View>

            {/* Cloud AI Opt-In Control */}
            <View style={[styles.card, { backgroundColor: c.bg, borderColor: c.border }]}>
              <Text style={[styles.cardTitle, { color: c.textPrimary }]}>
                Optional Local Whisper URL (Expo Go / LAN)
              </Text>
              <Text style={[styles.bodySmall, { color: c.textSecondary }]}>
                Emulator uses http://10.0.2.2:8787. On a physical phone over Wi-Fi, enter your PC’s LAN IP (e.g. http://192.168.1.10:8787).
              </Text>
              <View style={styles.rowGap}>
                <TextInput
                  value={sttUrlDraft}
                  onChangeText={setSttUrlDraft}
                  autoCapitalize="none"
                  autoCorrect={false}
                  placeholder="http://192.168.1.10:8787"
                  placeholderTextColor={c.textMuted}
                  style={[
                    styles.input,
                    { flex: 1, backgroundColor: c.surface, borderColor: c.border, color: c.textPrimary },
                  ]}
                />
                <Pressable
                  onPress={async () => {
                    await update({ localSttUrl: sttUrlDraft.trim() });
                    showToast('Local Whisper URL saved');
                  }}
                  style={[styles.pillBtn, { backgroundColor: c.accent, borderColor: c.accent }]}
                >
                  <Text style={[styles.pillText, { color: c.accentText }]}>Save</Text>
                </Pressable>
              </View>
            </View>

            {/* Cloud AI Opt-In Control */}
            <View style={[styles.card, { backgroundColor: c.bg, borderColor: c.border }]}>
              <View style={styles.rowBetween}>
                <View style={{ flex: 1 }}>
                  <Text style={[styles.cardTitle, { color: c.textPrimary }]}>
                    Optional Cloud AI Processing
                  </Text>
                  <Text style={[styles.bodySmall, { color: c.textSecondary }]}>
                    Disabled by default. Muki never sends personal content externally without this switch.
                  </Text>
                </View>
                <Switch
                  value={privacySettings.cloudAiEnabled}
                  onValueChange={(val) =>
                    update({
                      cloudAiEnabled: val,
                      cloudProvider: val ? 'gemini' : 'none',
                    })
                  }
                />
              </View>
            </View>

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

            {/* Saved Places */}
            <View style={[styles.card, { backgroundColor: c.bg, borderColor: c.border }]}>
              <Text style={[styles.cardTitle, { color: c.textPrimary }]}>
                Saved Places (Opt-In Location Reminders)
              </Text>
              {places.length === 0 ? (
                <Text style={[styles.bodySmall, { color: c.textMuted }]}>
                  No places saved yet. Add Home or Office below to activate location reminders.
                </Text>
              ) : (
                places.map((p) => (
                  <View key={p.id} style={styles.rowBetween}>
                    <Text style={[styles.bodySmall, { color: c.textPrimary }]}>
                      {p.label} — {p.address}
                    </Text>
                  </View>
                ))
              )}
              <View style={styles.rowGap}>
                <TextInput
                  value={placeLabel}
                  onChangeText={setPlaceLabel}
                  placeholder="Label (Home / Office)"
                  placeholderTextColor={c.textMuted}
                  style={[
                    styles.input,
                    { flex: 1, backgroundColor: c.surface, borderColor: c.border, color: c.textPrimary },
                  ]}
                />
                <TextInput
                  value={placeAddress}
                  onChangeText={setPlaceAddress}
                  placeholder="Address or area"
                  placeholderTextColor={c.textMuted}
                  style={[
                    styles.input,
                    { flex: 1.4, backgroundColor: c.surface, borderColor: c.border, color: c.textPrimary },
                  ]}
                />
                <Pressable
                  onPress={handleSavePlace}
                  style={[styles.pillBtn, { backgroundColor: c.accent, borderColor: c.accent }]}
                >
                  <Text style={[styles.pillText, { color: c.accentText }]}>Save</Text>
                </Pressable>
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
});
