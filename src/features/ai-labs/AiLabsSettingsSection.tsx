import React, { useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { getDeviceCapabilities } from '../../adapters/native/device-capabilities';
import { PrivacySettings } from '../../core/domain/types';
import { recommendLocalModels } from '../../core/engines/model-recommender';
import { SegmentedPill, SettingsSection } from '../../ui/components/settings/SettingsPrimitives';
import { MukiTheme } from '../../ui/theme/tokens';
import {
  ON_DEVICE_LLM_MODELS,
  deleteLabsModel,
  downloadLabsModel,
  eraseAllLabsModels,
  isLabsModelDownloaded,
  isOnDeviceLlmRuntimeAvailable,
} from './on-device-llm';
import { createAiLabsSecureVault } from './secure-vault';
import {
  assertLocalPrivateEndpoint,
  validateCustomGgufUrl,
} from './security-policy';
import {
  AI_LABS_SECRET_KEYS,
  AiLabsConfig,
  AiLabsEngineMode,
  CloudLlmVendor,
  DEFAULT_AI_LABS_CONFIG,
  OnDeviceLlmModelId,
} from './types';

interface Props {
  readonly theme: MukiTheme;
  readonly privacySettings: PrivacySettings;
  readonly onUpdatePrivacy: (patch: Partial<PrivacySettings>) => Promise<void>;
  readonly onToast: (msg: string) => void;
  /** Retained for backwards compatibility */
  readonly embedded?: boolean;
}

type EngineTab = 'builtin' | 'on-device' | 'custom';
type CustomProviderMode = Extract<AiLabsEngineMode, 'cloud-llm' | 'kev-local' | 'jev-cloud'>;

const ENGINE_TABS: readonly { id: EngineTab; label: string }[] = [
  { id: 'builtin', label: 'Built-in' },
  { id: 'on-device', label: 'On-Device AI' },
  { id: 'custom', label: 'Custom' },
];

const CUSTOM_PROVIDER_OPTIONS: readonly { id: CustomProviderMode; label: string }[] = [
  { id: 'cloud-llm', label: 'Cloud LLM' },
  { id: 'kev-local', label: 'Local Kev' },
  { id: 'jev-cloud', label: 'Cloud Jev' },
];

const VENDOR_DEFAULTS: Record<CloudLlmVendor, string> = {
  gemini: 'gemini-2.5-flash',
  openai: 'gpt-4.1-mini',
  openrouter: 'qwen/qwen-2.5-7b-instruct',
};

function resolveActiveTab(labs: AiLabsConfig): EngineTab {
  if (!labs.enabled || labs.mode === 'off') return 'builtin';
  if (labs.mode === 'on-device-llm') return 'on-device';
  return 'custom';
}

function isCustomMode(mode: AiLabsEngineMode): mode is CustomProviderMode {
  return mode === 'cloud-llm' || mode === 'kev-local' || mode === 'jev-cloud';
}

/**
 * Calm engine chooser for Muki's AI Understanding settings:
 * Built-in (instant 0 MB offline) | On-Device AI (local GGUF) | Custom (BYOK / LAN).
 * Secrets remain strictly in hardware SecureStore (never SQLite or exports).
 */
export function AiLabsSettingsSection({
  theme,
  privacySettings,
  onUpdatePrivacy,
  onToast,
}: Props) {
  const c = theme.colors;
  const f = theme.fonts;
  const labs: AiLabsConfig = {
    ...DEFAULT_AI_LABS_CONFIG,
    ...(privacySettings.aiLabs ?? {}),
  };

  const [vault] = useState(() => createAiLabsSecureVault());
  const deviceRecommendation = useMemo(() => recommendLocalModels(getDeviceCapabilities()), []);
  const [lastCustomMode, setLastCustomMode] = useState<CustomProviderMode>(
    isCustomMode(labs.mode) ? labs.mode : 'cloud-llm'
  );

  const [hasJevKey, setHasJevKey] = useState(false);
  const [hasKevToken, setHasKevToken] = useState(false);
  const [hasCloudKey, setHasCloudKey] = useState(false);

  const [kevUrlDraft, setKevUrlDraft] = useState(labs.kevLocalUrl);
  const [kevTokenDraft, setKevTokenDraft] = useState('');
  const [jevUrlDraft, setJevUrlDraft] = useState(labs.jevCloudUrl);
  const [jevModelDraft, setJevModelDraft] = useState(labs.jevModelName);
  const [jevKeyDraft, setJevKeyDraft] = useState('');
  const [customGgufDraft, setCustomGgufDraft] = useState(labs.customGgufUrl);
  const [cloudModelDraft, setCloudModelDraft] = useState(labs.cloudLlmModel);
  const [cloudKeyDraft, setCloudKeyDraft] = useState('');

  const [downloadingId, setDownloadingId] = useState<OnDeviceLlmModelId | null>(null);
  const [downloadPercent, setDownloadPercent] = useState<number | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [, setTick] = useState(0);

  const activeTab = resolveActiveTab(labs);
  const activeCustomMode: CustomProviderMode = isCustomMode(labs.mode)
    ? labs.mode
    : lastCustomMode;

  const refreshKeyPresence = async () => {
    const [j, k, cl] = await Promise.all([
      vault.getSecret(AI_LABS_SECRET_KEYS.jevCloudApiKey),
      vault.getSecret(AI_LABS_SECRET_KEYS.kevLocalToken),
      vault.getSecret(AI_LABS_SECRET_KEYS.cloudLlmApiKey),
    ]);
    setHasJevKey(Boolean(j));
    setHasKevToken(Boolean(k));
    setHasCloudKey(Boolean(cl));
  };

  useEffect(() => {
    refreshKeyPresence();
  }, []);

  const updateLabs = async (patch: Partial<AiLabsConfig>) => {
    const next: AiLabsConfig = { ...labs, ...patch };
    await onUpdatePrivacy({ aiLabs: next });
  };

  const handleSelectTab = async (tab: EngineTab) => {
    setStatusMsg(null);
    if (tab === 'builtin') {
      await updateLabs({ enabled: false, mode: 'off' });
      return;
    }
    if (tab === 'on-device') {
      await updateLabs({ enabled: true, mode: 'on-device-llm' });
      return;
    }
    await updateLabs({ enabled: true, mode: activeCustomMode });
  };

  const handleSelectCustomMode = async (mode: CustomProviderMode) => {
    setStatusMsg(null);
    setLastCustomMode(mode);
    await updateLabs({ enabled: true, mode });
  };

  const handleSaveSecret = async (
    keyName: string,
    draft: string,
    clearDraft: () => void,
    label: string
  ) => {
    if (!draft.trim()) return;
    await vault.setSecret(keyName, draft.trim());
    clearDraft();
    await refreshKeyPresence();
    setStatusMsg(`${label} saved in hardware Keystore (never exported).`);
    onToast(`${label} saved securely`);
  };

  const handleRemoveSecret = async (keyName: string, label: string) => {
    await vault.deleteSecret(keyName);
    await refreshKeyPresence();
    setStatusMsg(`${label} permanently erased from Keystore.`);
    onToast(`${label} removed`);
  };

  const handleEraseAll = async () => {
    await vault.eraseAllLabsSecrets();
    await eraseAllLabsModels();
    await onUpdatePrivacy({ aiLabs: { ...DEFAULT_AI_LABS_CONFIG } });
    setKevTokenDraft('');
    setJevKeyDraft('');
    setCloudKeyDraft('');
    setCustomGgufDraft('');
    await refreshKeyPresence();
    setTick((t) => t + 1);
    setStatusMsg('Downloaded models and stored keys cleared.');
    onToast('Downloaded models & keys cleared');
  };

  const anyModelDownloaded =
    ON_DEVICE_LLM_MODELS.some((m) => isLabsModelDownloaded(m.id)) ||
    isLabsModelDownloaded('custom');
  const hasStoredArtifacts = anyModelDownloaded || hasJevKey || hasKevToken || hasCloudKey;

  return (
    <View style={styles.container}>
      {/* Primary Engine Chooser (mirrors Voice Transcription pattern) */}
      <SegmentedPill
        theme={theme}
        fullWidth
        options={ENGINE_TABS}
        value={activeTab}
        onChange={(tab) => {
          handleSelectTab(tab).catch(() => {});
        }}
      />

      {/* TAB 1: BUILT-IN (Instant 0 MB Offline) */}
      {activeTab === 'builtin' && (
        <SettingsSection theme={theme} title="BUILT-IN ENGINE">
          <View style={styles.builtinCard}>
            <View style={styles.builtinHeader}>
              <Ionicons name="checkmark-circle" size={19} color={c.success} />
              <Text style={[styles.rowTitle, { color: c.textPrimary, fontFamily: f.sansSemiBold }]}>
                Ready offline · 0 MB download
              </Text>
            </View>
            <Text style={[styles.rowDesc, { color: c.textSecondary, fontFamily: f.sansRegular }]}>
              Instant extraction for tasks, reminders, commitments, and notes with zero extra
              battery or memory usage.
            </Text>
          </View>
        </SettingsSection>
      )}

      {/* TAB 2: ON-DEVICE AI MODELS */}
      {activeTab === 'on-device' && (
        <>
          <SettingsSection theme={theme} title="ON-DEVICE MODELS">
            {ON_DEVICE_LLM_MODELS.map((m) => {
              const downloaded = isLabsModelDownloaded(m.id);
              const selected = downloaded && labs.onDeviceModelId === m.id;
              const busy = downloadingId === m.id;
              const isRecommended = deviceRecommendation.recommendedLlmId === m.id;

              return (
                <View key={m.id} style={styles.modelRow}>
                  <Pressable
                    style={styles.modelLeft}
                    onPress={() => {
                      if (downloaded) {
                        updateLabs({ enabled: true, mode: 'on-device-llm', onDeviceModelId: m.id });
                      }
                    }}
                  >
                    <View
                      style={[
                        styles.radioCircle,
                        {
                          borderColor: selected ? c.accent : c.borderStrong,
                          backgroundColor: selected ? c.accent : 'transparent',
                        },
                      ]}
                    >
                      {selected && <Ionicons name="checkmark" size={13} color={c.accentText} />}
                    </View>

                    <View style={styles.modelMeta}>
                      <View style={styles.modelTitleWrap}>
                        <Text
                          style={[
                            styles.rowTitle,
                            { color: c.textPrimary, fontFamily: f.sansSemiBold },
                          ]}
                        >
                          {m.label}
                        </Text>
                        <View style={[styles.sizePill, { backgroundColor: c.surfaceElevated }]}>
                          <Text
                            style={[
                              styles.sizePillText,
                              { color: c.textSecondary, fontFamily: f.sansMedium },
                            ]}
                          >
                            {m.sizeLabel}
                          </Text>
                        </View>
                        {isRecommended && (
                          <View style={[styles.sizePill, { backgroundColor: c.accentSoft }]}>
                            <Text
                              style={[
                                styles.sizePillText,
                                { color: c.accent, fontFamily: f.sansSemiBold },
                              ]}
                            >
                              Recommended
                            </Text>
                          </View>
                        )}
                      </View>
                      <Text
                        numberOfLines={2}
                        style={[
                          styles.rowDesc,
                          { color: c.textSecondary, fontFamily: f.sansRegular },
                        ]}
                      >
                        {m.description}
                      </Text>
                    </View>
                  </Pressable>

                  {downloaded ? (
                    <View style={styles.modelActions}>
                      <Pressable
                        onPress={() =>
                          updateLabs({
                            enabled: true,
                            mode: 'on-device-llm',
                            onDeviceModelId: m.id,
                          })
                        }
                        style={[
                          styles.statusPill,
                          {
                            backgroundColor: selected
                              ? isOnDeviceLlmRuntimeAvailable()
                                ? c.successSoft
                                : c.warningSoft
                              : c.surfaceElevated,
                          },
                        ]}
                      >
                        <Text
                          style={[
                            styles.statusPillText,
                            {
                              color: selected
                                ? isOnDeviceLlmRuntimeAvailable()
                                  ? c.success
                                  : c.warning
                                : c.textSecondary,
                              fontFamily: f.sansSemiBold,
                            },
                          ]}
                        >
                          {selected
                            ? isOnDeviceLlmRuntimeAvailable()
                              ? 'Active ✓'
                              : 'Saved'
                            : 'Use'}
                        </Text>
                      </Pressable>
                      <Pressable
                        accessibilityLabel={`Delete ${m.label}`}
                        onPress={async () => {
                          await deleteLabsModel(m.id);
                          setTick((t) => t + 1);
                          setStatusMsg(`${m.label} deleted from device.`);
                        }}
                        hitSlop={8}
                      >
                        <Ionicons name="trash-outline" size={16} color={c.textMuted} />
                      </Pressable>
                    </View>
                  ) : (
                    <Pressable
                      disabled={downloadingId !== null}
                      onPress={async () => {
                        setDownloadingId(m.id);
                        setDownloadPercent(0);
                        setStatusMsg(`Downloading ${m.label} (${m.sizeLabel})…`);
                        const res = await downloadLabsModel(m.id, undefined, (pct) => {
                          setDownloadPercent(pct);
                          if (pct !== null) {
                            setStatusMsg(`Downloading ${m.label} · ${pct}%`);
                          }
                        });
                        setDownloadingId(null);
                        setDownloadPercent(null);
                        setTick((t) => t + 1);
                        setStatusMsg(res.message);
                        if (res.ok) {
                          await updateLabs({
                            enabled: true,
                            mode: 'on-device-llm',
                            onDeviceModelId: m.id,
                          });
                        }
                      }}
                      style={[styles.statusPill, { backgroundColor: c.accentSoft }]}
                    >
                      {busy ? (
                        downloadPercent !== null ? (
                          <Text
                            style={[
                              styles.statusPillText,
                              { color: c.accent, fontFamily: f.sansSemiBold },
                            ]}
                          >
                            {downloadPercent}%
                          </Text>
                        ) : (
                          <ActivityIndicator size="small" color={c.accent} />
                        )
                      ) : (
                        <Text
                          style={[
                            styles.statusPillText,
                            { color: c.accent, fontFamily: f.sansSemiBold },
                          ]}
                        >
                          Download
                        </Text>
                      )}
                    </Pressable>
                  )}
                </View>
              );
            })}
          </SettingsSection>

          {/* Optional Custom GGUF Import */}
          <SettingsSection theme={theme} title="CUSTOM GGUF MODEL">
            <View style={styles.customCard}>
              <Text style={[styles.rowDesc, { color: c.textSecondary, fontFamily: f.sansRegular }]}>
                Import any compatible HuggingFace `.gguf` file directly to your phone.
              </Text>
              <View style={styles.inputRow}>
                <TextInput
                  value={customGgufDraft}
                  onChangeText={setCustomGgufDraft}
                  autoCapitalize="none"
                  autoCorrect={false}
                  placeholder="https://huggingface.co/.../model.gguf"
                  placeholderTextColor={c.textMuted}
                  style={[
                    styles.input,
                    { flex: 1, borderColor: c.border, color: c.textPrimary, fontFamily: f.sansRegular },
                  ]}
                />
                <Pressable
                  disabled={downloadingId !== null}
                  onPress={async () => {
                    try {
                      const valid = validateCustomGgufUrl(customGgufDraft);
                      setDownloadingId('custom');
                      setDownloadPercent(0);
                      setStatusMsg('Downloading custom GGUF model…');
                      const res = await downloadLabsModel('custom', valid, (pct) => {
                        setDownloadPercent(pct);
                        if (pct !== null) {
                          setStatusMsg(`Downloading custom GGUF model · ${pct}%`);
                        }
                      });
                      setDownloadingId(null);
                      setDownloadPercent(null);
                      setTick((t) => t + 1);
                      setStatusMsg(res.message);
                      if (res.ok) {
                        await updateLabs({
                          enabled: true,
                          mode: 'on-device-llm',
                          onDeviceModelId: 'custom',
                          customGgufUrl: valid,
                        });
                      }
                    } catch (err) {
                      setDownloadingId(null);
                      setDownloadPercent(null);
                      setStatusMsg(err instanceof Error ? err.message : 'Invalid URL');
                    }
                  }}
                  style={[styles.statusPill, { backgroundColor: c.accentSoft }]}
                >
                  {downloadingId === 'custom' ? (
                    <ActivityIndicator size="small" color={c.accent} />
                  ) : (
                    <Text
                      style={[
                        styles.statusPillText,
                        { color: c.accent, fontFamily: f.sansSemiBold },
                      ]}
                    >
                      Fetch
                    </Text>
                  )}
                </Pressable>
              </View>
            </View>
          </SettingsSection>

          <Text style={[styles.footnote, { color: c.textSecondary, fontFamily: f.sansRegular }]}>
            {isOnDeviceLlmRuntimeAvailable()
              ? 'Models download once over Wi-Fi and run 100% offline on your phone.'
              : 'On-device runtime (llama.rn) runs in the standalone mobile build; falls back to Built-in otherwise.'}
          </Text>
        </>
      )}

      {/* TAB 3: CUSTOM PROVIDERS (Cloud LLM / Local Kev / Cloud Jev) */}
      {activeTab === 'custom' && (
        <>
          <View style={styles.providerPills}>
            {CUSTOM_PROVIDER_OPTIONS.map((opt) => {
              const active = activeCustomMode === opt.id;
              return (
                <Pressable
                  key={opt.id}
                  onPress={() => handleSelectCustomMode(opt.id)}
                  style={[
                    styles.pill,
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
                        fontFamily: active ? f.sansSemiBold : f.sansMedium,
                      },
                    ]}
                  >
                    {opt.label}
                  </Text>
                </Pressable>
              );
            })}
          </View>

          {activeCustomMode === 'cloud-llm' && (
            <SettingsSection theme={theme} title="CLOUD LLM (BYOK)">
              <View style={styles.customCard}>
                <View style={styles.rowBetween}>
                  <Text
                    style={[
                      styles.rowDesc,
                      {
                        flex: 1,
                        color: labs.allowCloudRequests ? c.success : c.warning,
                        fontFamily: f.sansSemiBold,
                      },
                    ]}
                  >
                    {labs.allowCloudRequests
                      ? 'External requests enabled'
                      : 'External requests blocked (off by default)'}
                  </Text>
                  <Switch
                    value={Boolean(labs.allowCloudRequests)}
                    onValueChange={(val) => updateLabs({ allowCloudRequests: val })}
                    trackColor={{ false: c.borderStrong, true: c.accent }}
                  />
                </View>

                <View style={styles.providerPills}>
                  {(['gemini', 'openai', 'openrouter'] as const).map((vendor) => {
                    const active = labs.cloudLlmVendor === vendor;
                    return (
                      <Pressable
                        key={vendor}
                        onPress={() => {
                          const defModel = VENDOR_DEFAULTS[vendor];
                          setCloudModelDraft(defModel);
                          updateLabs({ cloudLlmVendor: vendor, cloudLlmModel: defModel });
                        }}
                        style={[
                          styles.pill,
                          {
                            backgroundColor: active ? c.accentSoft : c.bg,
                            borderColor: active ? c.accent : c.border,
                          },
                        ]}
                      >
                        <Text
                          style={[
                            styles.pillText,
                            {
                              color: active ? c.accent : c.textSecondary,
                              textTransform: 'capitalize',
                              fontFamily: active ? f.sansSemiBold : f.sansMedium,
                            },
                          ]}
                        >
                          {vendor}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>

                <View style={styles.inputRow}>
                  <TextInput
                    value={cloudModelDraft}
                    onChangeText={setCloudModelDraft}
                    autoCapitalize="none"
                    autoCorrect={false}
                    placeholder="Model ID (e.g. gemini-2.5-flash)"
                    placeholderTextColor={c.textMuted}
                    style={[
                      styles.input,
                      { flex: 1, borderColor: c.border, color: c.textPrimary, fontFamily: f.sansRegular },
                    ]}
                  />
                  <Pressable
                    onPress={async () => {
                      await updateLabs({ cloudLlmModel: cloudModelDraft.trim() });
                      setStatusMsg(`Cloud model set to ${cloudModelDraft.trim()}.`);
                    }}
                    style={[styles.statusPill, { backgroundColor: c.accent }]}
                  >
                    <Text
                      style={[
                        styles.statusPillText,
                        { color: c.accentText, fontFamily: f.sansSemiBold },
                      ]}
                    >
                      Save
                    </Text>
                  </Pressable>
                </View>

                <View style={styles.inputRow}>
                  <TextInput
                    value={cloudKeyDraft}
                    onChangeText={setCloudKeyDraft}
                    secureTextEntry
                    autoCapitalize="none"
                    autoCorrect={false}
                    placeholder={hasCloudKey ? 'API key stored in Keystore ✓' : 'Paste provider API key'}
                    placeholderTextColor={c.textMuted}
                    style={[
                      styles.input,
                      { flex: 1, borderColor: c.border, color: c.textPrimary, fontFamily: f.sansRegular },
                    ]}
                  />
                  {hasCloudKey ? (
                    <Pressable
                      onPress={() =>
                        handleRemoveSecret(AI_LABS_SECRET_KEYS.cloudLlmApiKey, 'Cloud API key')
                      }
                      style={[styles.statusPill, { backgroundColor: c.dangerSoft }]}
                    >
                      <Text
                        style={[
                          styles.statusPillText,
                          { color: c.danger, fontFamily: f.sansSemiBold },
                        ]}
                      >
                        Remove
                      </Text>
                    </Pressable>
                  ) : (
                    <Pressable
                      onPress={() =>
                        handleSaveSecret(
                          AI_LABS_SECRET_KEYS.cloudLlmApiKey,
                          cloudKeyDraft,
                          () => setCloudKeyDraft(''),
                          'Cloud API key'
                        )
                      }
                      style={[styles.statusPill, { backgroundColor: c.accentSoft }]}
                    >
                      <Text
                        style={[
                          styles.statusPillText,
                          { color: c.accent, fontFamily: f.sansSemiBold },
                        ]}
                      >
                        Store
                      </Text>
                    </Pressable>
                  )}
                </View>
              </View>
            </SettingsSection>
          )}

          {activeCustomMode === 'kev-local' && (
            <SettingsSection theme={theme} title="LOCAL KEV (LAN / LOOPBACK)">
              <View style={styles.customCard}>
                <Text style={[styles.rowDesc, { color: c.textSecondary, fontFamily: f.sansRegular }]}>
                  Calls POST /v1/systemone on localhost or private LAN only. Public URLs are blocked.
                </Text>
                <View style={styles.inputRow}>
                  <TextInput
                    value={kevUrlDraft}
                    onChangeText={setKevUrlDraft}
                    autoCapitalize="none"
                    autoCorrect={false}
                    placeholder="http://192.168.1.10:8000"
                    placeholderTextColor={c.textMuted}
                    style={[
                      styles.input,
                      { flex: 1, borderColor: c.border, color: c.textPrimary, fontFamily: f.sansRegular },
                    ]}
                  />
                  <Pressable
                    onPress={async () => {
                      try {
                        const safe = assertLocalPrivateEndpoint(kevUrlDraft);
                        await updateLabs({ kevLocalUrl: safe });
                        setStatusMsg(`Local Kev endpoint saved (${safe}).`);
                      } catch (err) {
                        setStatusMsg(err instanceof Error ? err.message : 'Invalid local URL');
                      }
                    }}
                    style={[styles.statusPill, { backgroundColor: c.accent }]}
                  >
                    <Text
                      style={[
                        styles.statusPillText,
                        { color: c.accentText, fontFamily: f.sansSemiBold },
                      ]}
                    >
                      Save
                    </Text>
                  </Pressable>
                </View>

                <View style={styles.inputRow}>
                  <TextInput
                    value={kevTokenDraft}
                    onChangeText={setKevTokenDraft}
                    secureTextEntry
                    autoCapitalize="none"
                    autoCorrect={false}
                    placeholder={hasKevToken ? 'Token stored in Keystore ✓' : 'Optional bearer token'}
                    placeholderTextColor={c.textMuted}
                    style={[
                      styles.input,
                      { flex: 1, borderColor: c.border, color: c.textPrimary, fontFamily: f.sansRegular },
                    ]}
                  />
                  {hasKevToken ? (
                    <Pressable
                      onPress={() =>
                        handleRemoveSecret(AI_LABS_SECRET_KEYS.kevLocalToken, 'Kev token')
                      }
                      style={[styles.statusPill, { backgroundColor: c.dangerSoft }]}
                    >
                      <Text
                        style={[
                          styles.statusPillText,
                          { color: c.danger, fontFamily: f.sansSemiBold },
                        ]}
                      >
                        Remove
                      </Text>
                    </Pressable>
                  ) : (
                    <Pressable
                      onPress={() =>
                        handleSaveSecret(
                          AI_LABS_SECRET_KEYS.kevLocalToken,
                          kevTokenDraft,
                          () => setKevTokenDraft(''),
                          'Kev token'
                        )
                      }
                      style={[styles.statusPill, { backgroundColor: c.accentSoft }]}
                    >
                      <Text
                        style={[
                          styles.statusPillText,
                          { color: c.accent, fontFamily: f.sansSemiBold },
                        ]}
                      >
                        Store
                      </Text>
                    </Pressable>
                  )}
                </View>
              </View>
            </SettingsSection>
          )}

          {activeCustomMode === 'jev-cloud' && (
            <SettingsSection theme={theme} title="CLOUD JEV (OPT-IN)">
              <View style={styles.customCard}>
                <View style={styles.rowBetween}>
                  <Text
                    style={[
                      styles.rowDesc,
                      {
                        flex: 1,
                        color: labs.allowCloudRequests ? c.success : c.warning,
                        fontFamily: f.sansSemiBold,
                      },
                    ]}
                  >
                    {labs.allowCloudRequests
                      ? 'External requests enabled'
                      : 'External requests blocked (off by default)'}
                  </Text>
                  <Switch
                    value={Boolean(labs.allowCloudRequests)}
                    onValueChange={(val) => updateLabs({ allowCloudRequests: val })}
                    trackColor={{ false: c.borderStrong, true: c.accent }}
                  />
                </View>

                <View style={styles.inputRow}>
                  <TextInput
                    value={jevUrlDraft}
                    onChangeText={setJevUrlDraft}
                    autoCapitalize="none"
                    autoCorrect={false}
                    placeholder="https://api.typesafe.ai"
                    placeholderTextColor={c.textMuted}
                    style={[
                      styles.input,
                      { flex: 1.4, borderColor: c.border, color: c.textPrimary, fontFamily: f.sansRegular },
                    ]}
                  />
                  <TextInput
                    value={jevModelDraft}
                    onChangeText={setJevModelDraft}
                    autoCapitalize="none"
                    autoCorrect={false}
                    placeholder="jev-1"
                    placeholderTextColor={c.textMuted}
                    style={[
                      styles.input,
                      { flex: 0.7, borderColor: c.border, color: c.textPrimary, fontFamily: f.sansRegular },
                    ]}
                  />
                  <Pressable
                    onPress={async () => {
                      await updateLabs({
                        jevCloudUrl: jevUrlDraft.trim(),
                        jevModelName: jevModelDraft.trim() || 'jev-1',
                      });
                      setStatusMsg('Jev endpoint & model updated.');
                    }}
                    style={[styles.statusPill, { backgroundColor: c.accent }]}
                  >
                    <Text
                      style={[
                        styles.statusPillText,
                        { color: c.accentText, fontFamily: f.sansSemiBold },
                      ]}
                    >
                      Save
                    </Text>
                  </Pressable>
                </View>

                <View style={styles.inputRow}>
                  <TextInput
                    value={jevKeyDraft}
                    onChangeText={setJevKeyDraft}
                    secureTextEntry
                    autoCapitalize="none"
                    autoCorrect={false}
                    placeholder={hasJevKey ? 'API key stored in Keystore ✓' : 'Paste Jev API key'}
                    placeholderTextColor={c.textMuted}
                    style={[
                      styles.input,
                      { flex: 1, borderColor: c.border, color: c.textPrimary, fontFamily: f.sansRegular },
                    ]}
                  />
                  {hasJevKey ? (
                    <Pressable
                      onPress={() =>
                        handleRemoveSecret(AI_LABS_SECRET_KEYS.jevCloudApiKey, 'Jev API key')
                      }
                      style={[styles.statusPill, { backgroundColor: c.dangerSoft }]}
                    >
                      <Text
                        style={[
                          styles.statusPillText,
                          { color: c.danger, fontFamily: f.sansSemiBold },
                        ]}
                      >
                        Remove
                      </Text>
                    </Pressable>
                  ) : (
                    <Pressable
                      onPress={() =>
                        handleSaveSecret(
                          AI_LABS_SECRET_KEYS.jevCloudApiKey,
                          jevKeyDraft,
                          () => setJevKeyDraft(''),
                          'Jev API key'
                        )
                      }
                      style={[styles.statusPill, { backgroundColor: c.accentSoft }]}
                    >
                      <Text
                        style={[
                          styles.statusPillText,
                          { color: c.accent, fontFamily: f.sansSemiBold },
                        ]}
                      >
                        Store
                      </Text>
                    </Pressable>
                  )}
                </View>
              </View>
            </SettingsSection>
          )}

          <Text style={[styles.footnote, { color: c.textSecondary, fontFamily: f.sansRegular }]}>
            API keys are stored only in hardware Keystore and never included in backups.
          </Text>
        </>
      )}

      {statusMsg && (
        <Text style={[styles.statusBanner, { color: c.accent, fontFamily: f.sansMedium }]}>
          {statusMsg}
        </Text>
      )}

      {hasStoredArtifacts && (
        <Pressable
          onPress={handleEraseAll}
          style={[
            styles.wipeBtn,
            { backgroundColor: c.dangerSoft, borderColor: c.danger },
          ]}
        >
          <Ionicons name="trash-outline" size={14} color={c.danger} />
          <Text style={[styles.statusPillText, { color: c.danger, fontFamily: f.sansSemiBold }]}>
            Clear Downloaded Models & Keys
          </Text>
        </Pressable>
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
    gap: 8,
  },
  builtinHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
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
    minWidth: 0,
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
    minWidth: 0,
    gap: 4,
  },
  modelTitleWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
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
  customCard: {
    padding: 16,
    gap: 12,
  },
  rowBetween: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  providerPills: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  pill: {
    paddingVertical: 7,
    paddingHorizontal: 13,
    borderRadius: 999,
    borderWidth: 1,
  },
  pillText: {
    fontSize: 12.5,
  },
  inputRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  input: {
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 11,
    paddingVertical: 8,
    fontSize: 13,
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
  wipeBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 11,
    borderRadius: 999,
    borderWidth: 1,
  },
});
