import React, { useEffect, useState } from 'react';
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
import { PrivacySettings } from '../../core/domain/types';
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
  /** When true, renders expanded directly inside its dedicated Settings sub-view */
  readonly embedded?: boolean;
}

const MODE_OPTIONS: { id: AiLabsEngineMode; label: string }[] = [
  { id: 'off', label: 'Off' },
  { id: 'kev-local', label: 'Local Kev' },
  { id: 'jev-cloud', label: 'Cloud Jev' },
  { id: 'on-device-llm', label: 'On-Device LLM' },
  { id: 'cloud-llm', label: 'Cloud LLM' },
];

const VENDOR_DEFAULTS: Record<CloudLlmVendor, string> = {
  gemini: 'gemini-2.5-flash',
  openai: 'gpt-4.1-mini',
  openrouter: 'qwen/qwen-2.5-7b-instruct',
};

/**
 * Self-contained, removable AI Labs experimentation card.
 * API keys are written strictly to hardware SecureStore (never SQLite or exports)
 * and can be removed individually or wiped completely with zero trace.
 */
export function AiLabsSettingsSection({
  theme,
  privacySettings,
  onUpdatePrivacy,
  onToast,
  embedded = false,
}: Props) {
  const c = theme.colors;
  const labs: AiLabsConfig = {
    ...DEFAULT_AI_LABS_CONFIG,
    ...(privacySettings.aiLabs ?? {}),
  };

  const [vault] = useState(() => createAiLabsSecureVault());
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

  const [expanded, setExpanded] = useState(embedded || labs.enabled);
  const [downloadingId, setDownloadingId] = useState<OnDeviceLlmModelId | null>(null);
  const [downloadPercent, setDownloadPercent] = useState<number | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [, setTick] = useState(0);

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

  const handleEraseAllLabs = async () => {
    await vault.eraseAllLabsSecrets();
    await eraseAllLabsModels();
    await onUpdatePrivacy({ aiLabs: { ...DEFAULT_AI_LABS_CONFIG } });
    setKevTokenDraft('');
    setJevKeyDraft('');
    setCloudKeyDraft('');
    setCustomGgufDraft('');
    await refreshKeyPresence();
    setTick((t) => t + 1);
    setStatusMsg('All AI Labs keys, downloaded GGUF models, and settings erased.');
    onToast('AI Labs wiped with zero trace');
  };

  return (
    <View
      style={[
        styles.card,
        {
          backgroundColor: embedded ? c.surface : c.bg,
          borderColor: c.border,
          borderRadius: embedded ? 20 : 14,
          padding: embedded ? 16 : 14,
        },
      ]}
    >
      {/* Collapsible Advanced Drawer Header (hidden when already in dedicated sub-view) */}
      {!embedded && (
        <Pressable
          accessibilityRole="button"
          onPress={() => setExpanded((prev) => !prev)}
          style={styles.rowBetween}
        >
          <View style={{ flex: 1, gap: 2 }}>
            <Text style={[styles.cardTitle, { color: c.textPrimary }]}>
              Advanced · Experimental AI Labs
            </Text>
            <Text style={[styles.bodySmall, { color: c.textSecondary }]}>
              {labs.enabled
                ? `Active (${MODE_OPTIONS.find((m) => m.id === labs.mode)?.label ?? labs.mode})`
                : 'Optional developer sandbox for local GGUF or BYOK classification.'}
            </Text>
          </View>
          <Ionicons
            name={expanded ? 'chevron-up' : 'chevron-down'}
            size={18}
            color={c.textSecondary}
          />
        </Pressable>
      )}

      {(embedded || expanded) && (
        <View style={{ gap: 12, marginTop: 4 }}>
          {/* Master Kill-Switch */}
          <View style={styles.rowBetween}>
            <View style={{ flex: 1 }}>
              <Text style={[styles.subTitle, { color: c.textPrimary }]}>
                Enable AI Labs
              </Text>
              <Text style={[styles.bodySmall, { color: c.textSecondary }]}>
                Isolated sandbox for Kev/Jev decision models, on-device GGUF models, or temporary API keys. Turn off anytime with zero core impact.
              </Text>
            </View>
            <Switch
              value={labs.enabled}
              onValueChange={(val) =>
                updateLabs({ enabled: val, mode: val && labs.mode === 'off' ? 'kev-local' : labs.mode })
              }
            />
          </View>

      {labs.enabled && (
        <View style={{ gap: 12, marginTop: 4 }}>
          {/* Mode selector pills */}
          <View style={styles.rowWrap}>
            {MODE_OPTIONS.map((opt) => {
              const active = labs.mode === opt.id;
              return (
                <Pressable
                  key={opt.id}
                  onPress={() => {
                    setStatusMsg(null);
                    updateLabs({ mode: opt.id });
                  }}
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
                      { color: active ? c.accentText : c.textSecondary },
                    ]}
                  >
                    {opt.label}
                  </Text>
                </Pressable>
              );
            })}
          </View>

          {/* MODE 1: Local Kev (POST /v1/systemone, private LAN/loopback only) */}
          {labs.mode === 'kev-local' && (
            <View style={[styles.subCard, { backgroundColor: c.surface, borderColor: c.border }]}>
              <Text style={[styles.subTitle, { color: c.textPrimary }]}>
                Local Kev Decision Server (Private Network Only)
              </Text>
              <Text style={[styles.bodySmall, { color: c.textSecondary }]}>
                Calls POST /v1/systemone on localhost/LAN only. Public internet URLs are blocked.
              </Text>
              <View style={styles.rowGap}>
                <TextInput
                  value={kevUrlDraft}
                  onChangeText={setKevUrlDraft}
                  autoCapitalize="none"
                  autoCorrect={false}
                  placeholder="http://192.168.1.10:8000"
                  placeholderTextColor={c.textMuted}
                  style={[styles.input, { flex: 1, borderColor: c.border, color: c.textPrimary }]}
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
                  style={[styles.miniBtn, { backgroundColor: c.accent }]}
                >
                  <Text style={[styles.miniBtnText, { color: c.accentText }]}>Save</Text>
                </Pressable>
              </View>

              <View style={styles.rowGap}>
                <TextInput
                  value={kevTokenDraft}
                  onChangeText={setKevTokenDraft}
                  secureTextEntry
                  autoCapitalize="none"
                  autoCorrect={false}
                  placeholder={hasKevToken ? 'Token stored in Keystore ✓' : 'Optional bearer token'}
                  placeholderTextColor={c.textMuted}
                  style={[styles.input, { flex: 1, borderColor: c.border, color: c.textPrimary }]}
                />
                {hasKevToken ? (
                  <Pressable
                    onPress={() =>
                      handleRemoveSecret(AI_LABS_SECRET_KEYS.kevLocalToken, 'Kev token')
                    }
                    style={[styles.miniBtn, { backgroundColor: c.dangerSoft }]}
                  >
                    <Text style={[styles.miniBtnText, { color: c.danger }]}>Remove</Text>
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
                    style={[styles.miniBtn, { backgroundColor: c.accentSoft }]}
                  >
                    <Text style={[styles.miniBtnText, { color: c.accent }]}>Store</Text>
                  </Pressable>
                )}
              </View>
            </View>
          )}

          {/* MODE 2: Cloud Jev (Opt-in HTTPS + Hardware Keystore API key) */}
          {labs.mode === 'jev-cloud' && (
            <View style={[styles.subCard, { backgroundColor: c.surface, borderColor: c.border }]}>
              <Text style={[styles.subTitle, { color: c.textPrimary }]}>
                Cloud Jev Decision API (Opt-In)
              </Text>
              <View style={styles.rowBetween}>
                <Text style={[styles.bodySmall, { flex: 1, color: labs.allowCloudRequests ? c.success : c.warning, fontWeight: '600' }]}>
                  {labs.allowCloudRequests
                    ? 'External lab requests enabled'
                    : 'External requests blocked (off by default)'}
                </Text>
                <Switch
                  value={Boolean(labs.allowCloudRequests)}
                  onValueChange={(val) => updateLabs({ allowCloudRequests: val })}
                />
              </View>
              <View style={styles.rowGap}>
                <TextInput
                  value={jevUrlDraft}
                  onChangeText={setJevUrlDraft}
                  autoCapitalize="none"
                  autoCorrect={false}
                  placeholder="https://api.typesafe.ai"
                  placeholderTextColor={c.textMuted}
                  style={[styles.input, { flex: 1.4, borderColor: c.border, color: c.textPrimary }]}
                />
                <TextInput
                  value={jevModelDraft}
                  onChangeText={setJevModelDraft}
                  autoCapitalize="none"
                  autoCorrect={false}
                  placeholder="jev-1"
                  placeholderTextColor={c.textMuted}
                  style={[styles.input, { flex: 0.7, borderColor: c.border, color: c.textPrimary }]}
                />
                <Pressable
                  onPress={async () => {
                    await updateLabs({
                      jevCloudUrl: jevUrlDraft.trim(),
                      jevModelName: jevModelDraft.trim() || 'jev-1',
                    });
                    setStatusMsg('Jev endpoint & model updated.');
                  }}
                  style={[styles.miniBtn, { backgroundColor: c.accent }]}
                >
                  <Text style={[styles.miniBtnText, { color: c.accentText }]}>Save</Text>
                </Pressable>
              </View>

              <View style={styles.rowGap}>
                <TextInput
                  value={jevKeyDraft}
                  onChangeText={setJevKeyDraft}
                  secureTextEntry
                  autoCapitalize="none"
                  autoCorrect={false}
                  placeholder={hasJevKey ? 'API key stored in Keystore ✓' : 'Paste Jev API key'}
                  placeholderTextColor={c.textMuted}
                  style={[styles.input, { flex: 1, borderColor: c.border, color: c.textPrimary }]}
                />
                {hasJevKey ? (
                  <Pressable
                    onPress={() =>
                      handleRemoveSecret(AI_LABS_SECRET_KEYS.jevCloudApiKey, 'Jev API key')
                    }
                    style={[styles.miniBtn, { backgroundColor: c.dangerSoft }]}
                  >
                    <Text style={[styles.miniBtnText, { color: c.danger }]}>Remove Key</Text>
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
                    style={[styles.miniBtn, { backgroundColor: c.accentSoft }]}
                  >
                    <Text style={[styles.miniBtnText, { color: c.accent }]}>Store Key</Text>
                  </Pressable>
                )}
              </View>
            </View>
          )}

          {/* MODE 3: On-Device GGUF Small LLM (100% Free & Offline) */}
          {labs.mode === 'on-device-llm' && (
            <View style={[styles.subCard, { backgroundColor: c.surface, borderColor: c.border }]}>
              <Text style={[styles.subTitle, { color: c.textPrimary }]}>
                On-Device GGUF Models (100% Offline)
              </Text>
              <Text
                style={[
                  styles.bodySmall,
                  {
                    color: isOnDeviceLlmRuntimeAvailable() ? c.success : c.warning,
                    fontWeight: '500',
                  },
                ]}
              >
                {isOnDeviceLlmRuntimeAvailable()
                  ? 'On-device GGUF engine ready (llama.rn) · runs 100% offline. Large downloads (395–985 MB) — Wi-Fi recommended.'
                  : 'On-device GGUF engine (llama.rn) is not available in this runtime — models will download only and fall back to built-in rules.'}
              </Text>

              {ON_DEVICE_LLM_MODELS.map((m) => {
                const downloaded = isLabsModelDownloaded(m.id);
                const selected = labs.onDeviceModelId === m.id;
                const busy = downloadingId === m.id;
                return (
                  <View
                    key={m.id}
                    style={[
                      styles.modelItem,
                      { borderColor: selected ? c.accent : c.border, backgroundColor: c.bg },
                    ]}
                  >
                    <Pressable
                      style={{ flex: 1 }}
                      onPress={() => updateLabs({ onDeviceModelId: m.id })}
                    >
                      <Text style={[styles.subTitle, { color: c.textPrimary }]}>
                        {m.label} · {m.sizeLabel}
                      </Text>
                      <Text style={[styles.bodySmall, { color: c.textSecondary }]}>
                        {m.description}
                      </Text>
                    </Pressable>
                    {downloaded ? (
                      <View style={styles.rowGap}>
                        <Pressable
                          onPress={() => updateLabs({ onDeviceModelId: m.id })}
                          style={[
                            styles.miniBtn,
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
                              styles.miniBtnText,
                              {
                                color: selected
                                  ? isOnDeviceLlmRuntimeAvailable()
                                    ? c.success
                                    : c.warning
                                  : c.textSecondary,
                              },
                            ]}
                          >
                            {selected
                              ? isOnDeviceLlmRuntimeAvailable()
                                ? 'Active ✓'
                                : 'Saved (No Engine)'
                              : 'Use'}
                          </Text>
                        </Pressable>
                        <Pressable
                          onPress={async () => {
                            await deleteLabsModel(m.id);
                            setTick((t) => t + 1);
                            setStatusMsg(`${m.label} deleted from device.`);
                          }}
                          hitSlop={6}
                        >
                          <Ionicons name="trash-outline" size={16} color={c.danger} />
                        </Pressable>
                      </View>
                    ) : (
                      <Pressable
                        disabled={downloadingId !== null}
                        onPress={async () => {
                          setDownloadingId(m.id);
                          setDownloadPercent(0);
                          setStatusMsg(`Downloading ${m.label} (${m.sizeLabel}) over HTTPS…`);
                          const res = await downloadLabsModel(m.id, undefined, (pct) => {
                            setDownloadPercent(pct);
                            if (pct !== null) {
                              setStatusMsg(`Downloading ${m.label} (${m.sizeLabel}) · ${pct}%`);
                            }
                          });
                          setDownloadingId(null);
                          setDownloadPercent(null);
                          setTick((t) => t + 1);
                          setStatusMsg(res.message);
                          if (res.ok) await updateLabs({ onDeviceModelId: m.id });
                        }}
                        style={[styles.miniBtn, { backgroundColor: c.accentSoft }]}
                      >
                        {busy ? (
                          downloadPercent !== null ? (
                            <Text style={[styles.miniBtnText, { color: c.accent }]}>
                              {downloadPercent}%
                            </Text>
                          ) : (
                            <ActivityIndicator size="small" color={c.accent} />
                          )
                        ) : (
                          <Text style={[styles.miniBtnText, { color: c.accent }]}>Download</Text>
                        )}
                      </Pressable>
                    )}
                  </View>
                );
              })}

              {/* Custom GGUF URL downloader for experimenting with any HuggingFace model */}
              <View style={[styles.modelItem, { borderColor: c.border, backgroundColor: c.bg }]}>
                <View style={{ flex: 1, gap: 6 }}>
                  <Text style={[styles.subTitle, { color: c.textPrimary }]}>
                    Custom .gguf URL (Experiment)
                  </Text>
                  <View style={styles.rowGap}>
                    <TextInput
                      value={customGgufDraft}
                      onChangeText={setCustomGgufDraft}
                      autoCapitalize="none"
                      autoCorrect={false}
                      placeholder="https://huggingface.co/.../model.gguf"
                      placeholderTextColor={c.textMuted}
                      style={[
                        styles.input,
                        { flex: 1, borderColor: c.border, color: c.textPrimary },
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
                      style={[styles.miniBtn, { backgroundColor: c.accentSoft }]}
                    >
                      {downloadingId === 'custom' ? (
                        <ActivityIndicator size="small" color={c.accent} />
                      ) : (
                        <Text style={[styles.miniBtnText, { color: c.accent }]}>Fetch</Text>
                      )}
                    </Pressable>
                  </View>
                </View>
              </View>
            </View>
          )}

          {/* MODE 4: Opt-In Cloud LLM (Gemini / OpenAI / OpenRouter) */}
          {labs.mode === 'cloud-llm' && (
            <View style={[styles.subCard, { backgroundColor: c.surface, borderColor: c.border }]}>
              <Text style={[styles.subTitle, { color: c.textPrimary }]}>
                Cloud LLM Experiment (Opt-In API Key)
              </Text>
              <View style={styles.rowBetween}>
                <Text style={[styles.bodySmall, { flex: 1, color: labs.allowCloudRequests ? c.success : c.warning, fontWeight: '600' }]}>
                  {labs.allowCloudRequests
                    ? 'External lab requests enabled'
                    : 'External requests blocked (off by default)'}
                </Text>
                <Switch
                  value={Boolean(labs.allowCloudRequests)}
                  onValueChange={(val) => updateLabs({ allowCloudRequests: val })}
                />
              </View>
              <View style={styles.rowWrap}>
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
                          backgroundColor: active ? c.accent : c.bg,
                          borderColor: active ? c.accent : c.border,
                        },
                      ]}
                    >
                      <Text
                        style={[
                          styles.pillText,
                          {
                            color: active ? c.accentText : c.textSecondary,
                            textTransform: 'capitalize',
                          },
                        ]}
                      >
                        {vendor}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>

              <View style={styles.rowGap}>
                <TextInput
                  value={cloudModelDraft}
                  onChangeText={setCloudModelDraft}
                  autoCapitalize="none"
                  autoCorrect={false}
                  placeholder="Model ID (e.g. gemini-2.5-flash)"
                  placeholderTextColor={c.textMuted}
                  style={[styles.input, { flex: 1, borderColor: c.border, color: c.textPrimary }]}
                />
                <Pressable
                  onPress={async () => {
                    await updateLabs({ cloudLlmModel: cloudModelDraft.trim() });
                    setStatusMsg(`Cloud model set to ${cloudModelDraft.trim()}.`);
                  }}
                  style={[styles.miniBtn, { backgroundColor: c.accent }]}
                >
                  <Text style={[styles.miniBtnText, { color: c.accentText }]}>Save</Text>
                </Pressable>
              </View>

              <View style={styles.rowGap}>
                <TextInput
                  value={cloudKeyDraft}
                  onChangeText={setCloudKeyDraft}
                  secureTextEntry
                  autoCapitalize="none"
                  autoCorrect={false}
                  placeholder={hasCloudKey ? 'API key stored in Keystore ✓' : 'Paste provider API key'}
                  placeholderTextColor={c.textMuted}
                  style={[styles.input, { flex: 1, borderColor: c.border, color: c.textPrimary }]}
                />
                {hasCloudKey ? (
                  <Pressable
                    onPress={() =>
                      handleRemoveSecret(AI_LABS_SECRET_KEYS.cloudLlmApiKey, 'Cloud API key')
                    }
                    style={[styles.miniBtn, { backgroundColor: c.dangerSoft }]}
                  >
                    <Text style={[styles.miniBtnText, { color: c.danger }]}>Remove Key</Text>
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
                    style={[styles.miniBtn, { backgroundColor: c.accentSoft }]}
                  >
                    <Text style={[styles.miniBtnText, { color: c.accent }]}>Store Key</Text>
                  </Pressable>
                )}
              </View>
            </View>
          )}

          {statusMsg && (
            <Text style={[styles.bodySmall, { color: c.accent, fontWeight: '600' }]}>
              {statusMsg}
            </Text>
          )}

          {/* Zero-Trace Wipe Button */}
          <Pressable
            onPress={handleEraseAllLabs}
            style={[
              styles.wipeBtn,
              { backgroundColor: c.dangerSoft, borderColor: c.danger },
            ]}
          >
            <Ionicons name="shield-outline" size={14} color={c.danger} />
            <Text style={[styles.miniBtnText, { color: c.danger }]}>
              Erase All Labs Keys & Downloaded Models (Zero Trace)
            </Text>
          </Pressable>
        </View>
      )}
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    padding: 14,
    borderRadius: 14,
    borderWidth: 1,
    gap: 10,
  },
  subCard: {
    padding: 12,
    borderRadius: 12,
    borderWidth: 1,
    gap: 10,
  },
  cardTitle: {
    fontSize: 14,
    fontWeight: '600',
  },
  subTitle: {
    fontSize: 13,
    fontWeight: '600',
  },
  bodySmall: {
    fontSize: 12,
    lineHeight: 18,
  },
  rowBetween: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  rowGap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  rowWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  pill: {
    paddingVertical: 6,
    paddingHorizontal: 11,
    borderRadius: 999,
    borderWidth: 1,
  },
  pillText: {
    fontSize: 12,
    fontWeight: '600',
  },
  input: {
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 7,
    fontSize: 12,
  },
  miniBtn: {
    paddingVertical: 7,
    paddingHorizontal: 11,
    borderRadius: 999,
  },
  miniBtnText: {
    fontSize: 12,
    fontWeight: '600',
  },
  modelItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    borderWidth: 1,
    borderRadius: 10,
    padding: 10,
  },
  wipeBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 9,
    paddingHorizontal: 12,
    borderRadius: 999,
    borderWidth: 1,
  },
});
