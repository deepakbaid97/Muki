import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { AppState, Platform, useColorScheme } from 'react-native';
import * as Linking from 'expo-linking';
import * as Haptics from 'expo-haptics';
import {
  fetchAppUpdateCandidates,
  getCurrentUpdatePlatform,
  openAppStoreForUpdate,
} from '../../adapters/native/app-update-adapter';
import { getDeviceCapabilities } from '../../adapters/native/device-capabilities';
import {
  acknowledgePendingOverlayCapture,
  drainPendingOverlayCaptures,
  evaluateOverlayRecording,
  FloatingOverlayState,
  getFloatingOverlayState,
  PendingOverlayCapture,
  subscribeFloatingOverlayEvents,
} from '../../adapters/native/floating-overlay';
import {
  acknowledgeIosQuickRecordingSaved,
  cleanupIosQuickStaleRecordings,
  discardIosQuickRecordingTemp,
  endIosQuickLiveActivity,
  getIosQuickMicPermission,
  getIosQuickRecordingStatus,
  requestIosQuickMicPermission,
  startIosQuickRecording,
  stopIosQuickRecording,
  subscribeIosQuickRecordingEvents,
  toggleIosQuickRecordingPause,
} from '../../adapters/native/ios-quick-recording';
import {
  downloadEmbeddingModel,
  isEmbeddingModelDownloaded,
  isEmbeddingNativeAvailable,
} from '../../adapters/native/on-device-embeddings';
import { createMukiRuntime } from '../../adapters/native/runtime';
import {
  downloadWhisperModel,
  isWhisperModelDownloaded,
  isWhisperNativeAvailable,
} from '../../adapters/native/whisper-on-device';
import { APP_VERSION } from '../../core/domain/app-meta';
import {
  AssistantMessage,
  CaptureModality,
  CommitmentRecord,
  DailyPlanProposal,
  DEFAULT_PRIVACY_SETTINGS,
  LexiconEntry,
  Memory,
  MemoryRelation,
  PersonEntity,
  PrivacySettings,
  ProjectEntity,
  ReminderItem,
  SavedPlace,
  TaskItem,
  WeeklyOverview,
} from '../../core/domain/types';
import { buildContextualStrings } from '../../core/engines/lexicon-engine';
import {
  LocalModelRecommendation,
  recommendLocalModels,
} from '../../core/engines/model-recommender';
import {
  AppUpdateController,
  AppUpdateSnapshot,
  evaluateWhatsNewBanner,
  shouldShowUpdateBanner,
} from '../../core/usecases/app-update-checker';
import { CaptureOutcome, MukiService, VoiceCaptureInput } from '../../core/usecases/muki-service';
import {
  OfflineModelPackController,
  OfflinePackPlan,
  OfflinePackSnapshot,
  buildOfflinePackPlan,
} from '../../core/usecases/offline-model-pack';
import {
  QuickRecordingEntryPoint,
  QuickRecordingSessionController,
  QuickRecordingSnapshot,
} from '../../core/usecases/quick-recording-session';
import { shouldShowOnboarding } from '../../core/usecases/onboarding-flow';
import {
  downloadLabsModel,
  isLabsModelDownloaded,
  isOnDeviceLlmRuntimeAvailable,
} from '../../features/ai-labs/on-device-llm';
import { DARK_THEME, LIGHT_THEME, MukiTheme } from '../theme/tokens';

export type ActiveTab = 'now' | 'vault' | 'week';

interface MukiContextValue {
  readonly ready: boolean;
  readonly service: MukiService;
  readonly theme: MukiTheme;
  readonly activeTab: ActiveTab;
  readonly setActiveTab: (tab: ActiveTab) => void;
  readonly captureOpen: boolean;
  readonly captureMode: CaptureModality;
  readonly openCapture: (mode?: CaptureModality) => void;
  readonly closeCapture: () => void;
  readonly selectedMemoryId: string | null;
  readonly openMemoryDetail: (memoryId: string) => void;
  readonly closeMemoryDetail: () => void;
  readonly reviewSheetOpen: boolean;
  readonly setReviewSheetOpen: (open: boolean) => void;
  readonly settingsOpen: boolean;
  readonly setSettingsOpen: (open: boolean) => void;
  readonly onboardingOpen: boolean;
  readonly replayOnboarding: () => void;
  readonly closeOnboarding: () => void;
  readonly toastMessage: string | null;
  readonly showToast: (msg: string) => void;

  // Live local data
  readonly memories: readonly Memory[];
  readonly tasks: readonly TaskItem[];
  readonly reminders: readonly ReminderItem[];
  readonly places: readonly SavedPlace[];
  readonly people: readonly PersonEntity[];
  readonly projects: readonly ProjectEntity[];
  readonly commitments: readonly CommitmentRecord[];
  readonly lexiconEntries: readonly LexiconEntry[];
  readonly vocabularyContextualStrings: readonly string[];
  readonly suggestedRelations: readonly MemoryRelation[];
  readonly privacySettings: PrivacySettings;
  readonly dailyPlan: DailyPlanProposal | null;
  readonly weeklyOverview: WeeklyOverview | null;
  readonly availableMinutes: number;
  readonly setAvailableMinutes: (minutes: number) => void;
  readonly assistantHistory: readonly AssistantMessage[];
  readonly sendAssistantQuestion: (question: string) => Promise<AssistantMessage | null>;
  readonly clearAssistantHistory: () => void;
  readonly captureVoiceInBackground: (input: VoiceCaptureInput) => Promise<void>;
  readonly regenerateMemoryInBackground: (
    memoryId: string,
    options?: { readonly retranscribe?: boolean }
  ) => Promise<CaptureOutcome>;
  readonly overlayState: FloatingOverlayState;
  readonly refreshOverlayState: () => Promise<FloatingOverlayState>;
  readonly offlinePackRecommendation: LocalModelRecommendation;
  readonly offlinePackPlan: OfflinePackPlan;
  readonly offlinePackSnapshot: OfflinePackSnapshot;
  readonly startOfflinePack: () => void;
  readonly appUpdateSnapshot: AppUpdateSnapshot;
  readonly showUpdateBanner: boolean;
  readonly whatsNewVisible: boolean;
  readonly checkForAppUpdate: (options?: { readonly force?: boolean }) => Promise<AppUpdateSnapshot>;
  readonly openAppUpdateStore: () => Promise<void>;
  readonly dismissAppUpdate: () => Promise<void>;
  readonly dismissWhatsNew: () => Promise<void>;
  readonly quickRecordingSnapshot: QuickRecordingSnapshot;
  readonly startQuickRecording: (entryPoint: QuickRecordingEntryPoint) => Promise<QuickRecordingSnapshot>;
  readonly togglePauseQuickRecording: () => Promise<QuickRecordingSnapshot>;
  readonly stopQuickRecording: () => Promise<QuickRecordingSnapshot>;
  readonly saveQuickRecording: () => Promise<QuickRecordingSnapshot>;
  readonly discardQuickRecording: () => Promise<QuickRecordingSnapshot>;
  readonly dismissQuickRecordingTerminalState: () => void;
  readonly refreshAll: () => Promise<void>;
}

const MukiContext = createContext<MukiContextValue | null>(null);

export function MukiProvider({ children }: { children: React.ReactNode }) {
  const systemScheme = useColorScheme();
  const serviceRef = useRef<MukiService | null>(null);
  if (!serviceRef.current) {
    serviceRef.current = createMukiRuntime();
  }
  const service = serviceRef.current;

  const [ready, setReady] = useState(false);
  const [activeTab, setActiveTab] = useState<ActiveTab>('now');
  const [captureOpen, setCaptureOpen] = useState(false);
  const [captureMode, setCaptureMode] = useState<CaptureModality>('voice');
  const [selectedMemoryId, setSelectedMemoryId] = useState<string | null>(null);
  const [reviewSheetOpen, setReviewSheetOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [onboardingOpen, setOnboardingOpen] = useState(false);
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Serializes background Whisper + on-device LLM jobs so back-to-back captures
  // never contend for native inference contexts.
  const backgroundQueueRef = useRef<Promise<void>>(Promise.resolve());
  const processedOverlayIdsRef = useRef<Set<string>>(new Set());
  const overlayDrainActiveRef = useRef(false);
  const [overlayState, setOverlayState] = useState<FloatingOverlayState>({
    supported: false,
    hasOverlayPermission: false,
    hasMicrophonePermission: false,
    running: false,
    recording: false,
  });

  const [memories, setMemories] = useState<readonly Memory[]>([]);
  const [tasks, setTasks] = useState<readonly TaskItem[]>([]);
  const [reminders, setReminders] = useState<readonly ReminderItem[]>([]);
  const [places, setPlaces] = useState<readonly SavedPlace[]>([]);
  const [people, setPeople] = useState<readonly PersonEntity[]>([]);
  const [projects, setProjects] = useState<readonly ProjectEntity[]>([]);
  const [commitments, setCommitments] = useState<readonly CommitmentRecord[]>([]);
  const [lexiconEntries, setLexiconEntries] = useState<readonly LexiconEntry[]>([]);
  const [suggestedRelations, setSuggestedRelations] = useState<readonly MemoryRelation[]>([]);
  const [privacySettings, setPrivacySettings] = useState<PrivacySettings>(DEFAULT_PRIVACY_SETTINGS);
  const privacySettingsRef = useRef<PrivacySettings>(privacySettings);
  privacySettingsRef.current = privacySettings;
  const [availableMinutes, setAvailableMinutes] = useState(180);
  const [dailyPlan, setDailyPlan] = useState<DailyPlanProposal | null>(null);
  const [weeklyOverview, setWeeklyOverview] = useState<WeeklyOverview | null>(null);
  const [assistantHistory, setAssistantHistory] = useState<readonly AssistantMessage[]>([]);
  const [whatsNewVisible, setWhatsNewVisible] = useState(false);
  const seededWhatsNewVersionRef = useRef(false);

  const appUpdateControllerRef = useRef<AppUpdateController | null>(null);
  if (!appUpdateControllerRef.current) {
    appUpdateControllerRef.current = new AppUpdateController({
      currentVersion: APP_VERSION,
      platform: getCurrentUpdatePlatform(),
      fetchCandidates: (platform) => fetchAppUpdateCandidates(platform),
      onSnapshotChange: (nextSnap) => {
        setAppUpdateSnapshot(nextSnap);
      },
    });
  }
  const [appUpdateSnapshot, setAppUpdateSnapshot] = useState<AppUpdateSnapshot>(() =>
    appUpdateControllerRef.current!.getSnapshot()
  );

  const quickRecordingControllerRef = useRef<QuickRecordingSessionController | null>(null);
  if (!quickRecordingControllerRef.current) {
    quickRecordingControllerRef.current = new QuickRecordingSessionController({
      getMicrophonePermission: () => getIosQuickMicPermission(),
      requestMicrophonePermission: () => requestIosQuickMicPermission(),
      startNativeRecording: (entryPoint) => startIosQuickRecording(entryPoint),
      stopNativeRecording: () => stopIosQuickRecording(),
      togglePauseNativeRecording: () => toggleIosQuickRecordingPause(),
      endLiveActivity: () => endIosQuickLiveActivity(),
      getNativeStatus: () => getIosQuickRecordingStatus(),
      deleteTemporaryRecording: (id) => discardIosQuickRecordingTemp(id),
      acknowledgeTemporaryRecordingSaved: (id) => acknowledgeIosQuickRecordingSaved(id),
      cleanupStaleTempRecordings: (maxAgeMs) => cleanupIosQuickStaleRecordings(maxAgeMs),
      saveVoiceDraft: async (recording) => {
        const { memory } = await service.saveVoiceDraft({
          uri: recording.uri,
          mimeType: recording.mimeType || 'audio/wav',
          durationMs: Math.max(1000, Math.round(recording.durationMs || 1000)),
          sizeBytes: Math.max(12_000, Math.round(recording.sizeBytes || 12_000)),
          waveformSamples:
            recording.waveformSamples.length > 0
              ? recording.waveformSamples
              : [0.24, 0.44, 0.62, 0.48, 0.32, 0.5, 0.36],
        });
        await refreshAllRef.current();
        return { memoryId: memory.id };
      },
      processSavedVoiceDraft: async (memoryId) => {
        const job = backgroundQueueRef.current
          .catch(() => {})
          .then(async () => {
            await service.processVoiceDraft(memoryId);
            await refreshAllRef.current();
          });
        backgroundQueueRef.current = job.then(
          () => undefined,
          () => undefined
        );
        await job;
      },
      onSnapshotChange: (nextSnap) => {
        setQuickRecordingSnapshot(nextSnap);
      },
    });
  }
  const [quickRecordingSnapshot, setQuickRecordingSnapshot] = useState<QuickRecordingSnapshot>(() =>
    quickRecordingControllerRef.current!.getSnapshot()
  );

  const startQuickRecording = useCallback(
    async (entryPoint: QuickRecordingEntryPoint) =>
      quickRecordingControllerRef.current!.startRecording(entryPoint),
    []
  );
  const togglePauseQuickRecording = useCallback(
    async () => quickRecordingControllerRef.current!.togglePauseRecording(),
    []
  );
  const stopQuickRecording = useCallback(
    async () => quickRecordingControllerRef.current!.stopRecording(),
    []
  );
  const saveQuickRecording = useCallback(
    async () => quickRecordingControllerRef.current!.saveRecording(),
    []
  );
  const discardQuickRecording = useCallback(
    async () => quickRecordingControllerRef.current!.discardRecording(),
    []
  );
  const dismissQuickRecordingTerminalState = useCallback(() => {
    quickRecordingControllerRef.current!.acknowledgeTerminalState();
  }, []);

  const autoSavedQuickIdRef = useRef<string | null>(null);
  useEffect(() => {
    const pending = quickRecordingSnapshot.pendingRecording;
    if (
      quickRecordingSnapshot.state === 'AwaitingReview' &&
      pending?.autoSave &&
      autoSavedQuickIdRef.current !== pending.id
    ) {
      autoSavedQuickIdRef.current = pending.id;
      saveQuickRecording().catch(() => {});
    }
    if (quickRecordingSnapshot.state === 'Completed') {
      dismissQuickRecordingTerminalState();
    }
  }, [
    quickRecordingSnapshot.state,
    quickRecordingSnapshot.pendingRecording,
    saveQuickRecording,
    dismissQuickRecordingTerminalState,
  ]);

  const showToast = useCallback((msg: string) => {
    setToastMessage(msg);
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => setToastMessage(null), 2600);
  }, []);

  const refreshAll = useCallback(async () => {
    const [
      settings,
      mems,
      tsks,
      rems,
      plcs,
      ppls,
      prjs,
      cmts,
      lex,
      rels,
      plan,
      weekly,
    ] = await Promise.all([
      service.getPrivacySettings(),
      service.listMemories(),
      service.listTasks(),
      service.listReminders(),
      service.listPlaces(),
      service.listPeople(),
      service.listProjects(),
      service.listCommitments(),
      service.listLexiconEntries(),
      service.listSuggestedRelations(),
      service.getDailyPlan(availableMinutes),
      service.getWeeklyOverview(),
    ]);
    setPrivacySettings(settings);
    setMemories(mems);
    setTasks(tsks);
    setReminders(rems);
    setPlaces(plcs);
    setPeople(ppls);
    setProjects(prjs);
    setCommitments(cmts);
    setLexiconEntries(lex);
    setSuggestedRelations(rels);
    setDailyPlan(plan);
    setWeeklyOverview(weekly);
  }, [service, availableMinutes]);

  useEffect(() => {
    let active = true;
    (async () => {
      await service.initialize();
      if (!active) return;
      const [settings, allMems] = await Promise.all([
        service.getPrivacySettings(),
        service.listMemories({ includeDemo: true }),
      ]);
      if (!active) return;
      const showIntro = shouldShowOnboarding({
        hasCompletedOnboarding: Boolean(settings.hasCompletedOnboarding),
        existingMemoryCount: allMems.length,
      });
      // Silently mark upgraders with existing memories as onboarded
      if (!settings.hasCompletedOnboarding && allMems.length > 0) {
        await service.updatePrivacySettings({ hasCompletedOnboarding: true }).catch(() => {});
      }
      if (!active) return;
      await refreshAll();
      if (active) {
        setOnboardingOpen(showIntro);
        setReady(true);
      }
    })();
    return () => {
      active = false;
    };
  }, [service, refreshAll]);

  const replayOnboarding = useCallback(() => {
    setSettingsOpen(false);
    setOnboardingOpen(true);
  }, []);

  const closeOnboarding = useCallback(() => {
    setOnboardingOpen(false);
  }, []);

  useEffect(() => {
    if (!ready) return;
    service.getDailyPlan(availableMinutes).then(setDailyPlan).catch(() => {});
  }, [ready, availableMinutes, service, tasks]);

  const openCapture = useCallback((mode: CaptureModality = 'voice') => {
    if (Platform.OS !== 'web') {
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    }
    setCaptureMode(mode);
    setCaptureOpen(true);
  }, []);

  const closeCapture = useCallback(() => {
    setCaptureOpen(false);
  }, []);

  // OS Quick Capture deep link listener: muki://capture?mode=voice|text & muki://overlay-setup
  useEffect(() => {
    const handleUrl = (url: string | null) => {
      if (!url) return;
      const parsed = Linking.parse(url);
      if (parsed.path === 'capture' || parsed.hostname === 'capture') {
        const mode = parsed.queryParams?.mode === 'text' ? 'text' : 'voice';
        setOnboardingOpen(false);
        openCapture(mode);
      } else if (parsed.path === 'overlay-setup' || parsed.hostname === 'overlay-setup') {
        setOnboardingOpen(false);
        setSettingsOpen(true);
        showToast('Enable Floating Voice Badge permissions below');
      } else if (parsed.path === 'quick-recording' || parsed.hostname === 'quick-recording') {
        const action = typeof parsed.queryParams?.action === 'string' ? parsed.queryParams.action : 'review';
        const rawSource = typeof parsed.queryParams?.source === 'string' ? parsed.queryParams.source : 'lock_screen';
        const entryPoint: QuickRecordingEntryPoint =
          rawSource === 'control_center' ||
          rawSource === 'lock_screen' ||
          rawSource === 'action_button' ||
          rawSource === 'app'
            ? rawSource
            : 'lock_screen';
        setOnboardingOpen(false);
        if (action === 'start') {
          startQuickRecording(entryPoint).catch(() => {});
        } else if (action === 'stop') {
          stopQuickRecording().catch(() => {});
        } else {
          quickRecordingControllerRef.current?.reconcileOnLaunch().catch(() => {});
        }
      }
    };
    Linking.getInitialURL().then(handleUrl).catch(() => {});
    const sub = Linking.addEventListener('url', (event) => handleUrl(event.url));
    return () => sub.remove();
  }, [openCapture, showToast, startQuickRecording, stopQuickRecording]);

  // Web/tablet keyboard shortcut: Ctrl+K or Cmd+K opens Quick Capture
  useEffect(() => {
    if (Platform.OS !== 'web' || typeof window === 'undefined') return;
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        openCapture('text');
      } else if (e.key === 'Escape' && captureOpen) {
        closeCapture();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [openCapture, closeCapture, captureOpen]);

  const sendAssistantQuestion = useCallback(
    async (question: string): Promise<AssistantMessage | null> => {
      const trimmed = question.trim();
      if (!trimmed) return null;
      const userMsg: AssistantMessage = {
        id: `usr_${Date.now()}`,
        role: 'user',
        text: trimmed,
        confirmedFacts: [],
        inferredInsights: [],
        citations: [],
        processingOrigin: 'local-offline',
        insufficientEvidence: false,
        createdAt: new Date().toISOString(),
      };
      const nextHistory = [...assistantHistory, userMsg];
      setAssistantHistory(nextHistory);
      const reply = await service.askAssistant(trimmed, assistantHistory);
      setAssistantHistory([...nextHistory, reply]);
      return reply;
    },
    [assistantHistory, service]
  );

  const clearAssistantHistory = useCallback(() => {
    setAssistantHistory([]);
  }, []);

  const captureVoiceInBackground = useCallback(
    async (input: VoiceCaptureInput) => {
      const { memory } = await service.saveVoiceDraft(input);
      await refreshAll();

      backgroundQueueRef.current = backgroundQueueRef.current
        .catch(() => {})
        .then(async () => {
          try {
            const outcome = await service.processVoiceDraft(
              memory.id,
              input.liveTranscriptHint
            );
            await refreshAll();
            if (Platform.OS !== 'web') {
              Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
            }
            const catLabel =
              outcome.memory.category.charAt(0).toUpperCase() +
              outcome.memory.category.slice(1);
            showToast(
              outcome.memory.processingStatus === 'failed'
                ? 'Audio saved · ready to process'
                : `Saved · ${catLabel}`
            );
          } catch (err) {
            await refreshAll().catch(() => {});
            showToast(
              err instanceof Error ? err.message : 'Saved audio · tap to retry'
            );
          }
        });
    },
    [service, refreshAll, showToast]
  );

  const regenerateMemoryInBackground = useCallback(
    async (
      memoryId: string,
      options?: { readonly retranscribe?: boolean }
    ): Promise<CaptureOutcome> => {
      const job = backgroundQueueRef.current
        .catch(() => {})
        .then(async () => {
          try {
            const outcome = await service.regenerateMemory(memoryId, options);
            await refreshAll();
            if (Platform.OS !== 'web') {
              Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
            }
            const catLabel =
              outcome.memory.category.charAt(0).toUpperCase() +
              outcome.memory.category.slice(1);
            showToast(`Regenerated · ${catLabel}`);
            return outcome;
          } catch (err) {
            await refreshAll().catch(() => {});
            const message =
              err instanceof Error ? err.message : 'Could not regenerate note right now.';
            showToast(message);
            throw err;
          }
        });

      backgroundQueueRef.current = job.then(
        () => undefined,
        () => undefined
      );
      return job;
    },
    [service, refreshAll, showToast]
  );

  const refreshOverlayState = useCallback(async (): Promise<FloatingOverlayState> => {
    const next = await getFloatingOverlayState();
    setOverlayState(next);
    return next;
  }, []);

  const ingestOverlayCapture = useCallback(
    async (capture: PendingOverlayCapture) => {
      // Defense-in-depth accidental tap guard: ignore ultra-short clips (< 1.3s)
      const verdict = evaluateOverlayRecording({ durationMs: capture.durationMs || 0 });
      if (!verdict.keep) {
        return;
      }
      await captureVoiceInBackground({
        uri: capture.uri,
        mimeType: capture.mimeType || 'audio/wav',
        durationMs: Math.max(1000, Math.round(capture.durationMs || 1000)),
        sizeBytes: Math.max(12_000, Math.round(capture.sizeBytes || 12_000)),
        waveformSamples:
          capture.waveformSamples && capture.waveformSamples.length > 0
            ? capture.waveformSamples
            : [0.24, 0.44, 0.62, 0.48, 0.32, 0.5, 0.36],
      });
    },
    [captureVoiceInBackground]
  );

  const drainOverlayQueue = useCallback(async () => {
    if (overlayDrainActiveRef.current) return;
    overlayDrainActiveRef.current = true;
    try {
      const count = await drainPendingOverlayCaptures({
        processedIds: processedOverlayIdsRef.current,
        onCapture: ingestOverlayCapture,
      });
      if (count > 0) {
        showToast(
          count === 1
            ? 'Floating badge recording queued · processing…'
            : `${count} floating badge recordings queued · processing…`
        );
      }
    } finally {
      overlayDrainActiveRef.current = false;
    }
  }, [ingestOverlayCapture, showToast]);

  const checkForAppUpdate = useCallback(
    async (options?: { readonly force?: boolean }): Promise<AppUpdateSnapshot> => {
      const ctrl = appUpdateControllerRef.current!;
      return ctrl.checkForUpdate({
        force: options?.force,
        autoCheckEnabled: privacySettingsRef.current.autoCheckUpdates !== false,
      });
    },
    []
  );

  const openAppUpdateStore = useCallback(async () => {
    const storeUrl = appUpdateSnapshot.update?.storeUrl;
    const opened = await openAppStoreForUpdate(storeUrl);
    if (!opened) {
      showToast('Could not open the app store right now');
    }
  }, [appUpdateSnapshot.update?.storeUrl, showToast]);

  const dismissAppUpdate = useCallback(async () => {
    const version = appUpdateSnapshot.update?.latestVersion;
    if (!version) return;
    await service.updatePrivacySettings({ dismissedUpdateVersion: version });
    await refreshAll();
  }, [appUpdateSnapshot.update?.latestVersion, service, refreshAll]);

  const dismissWhatsNew = useCallback(async () => {
    setWhatsNewVisible(false);
    await service.updatePrivacySettings({ lastSeenAppVersion: APP_VERSION });
    await refreshAll();
  }, [service, refreshAll]);

  const showUpdateBanner = useMemo(
    () =>
      shouldShowUpdateBanner(
        appUpdateSnapshot.update,
        privacySettings.dismissedUpdateVersion
      ),
    [appUpdateSnapshot.update, privacySettings.dismissedUpdateVersion]
  );

  // Check for app updates (throttled every 12h) & evaluate offline What's New card
  useEffect(() => {
    if (!ready || onboardingOpen) return;

    const whatsNew = evaluateWhatsNewBanner({
      currentVersion: APP_VERSION,
      lastSeenAppVersion: privacySettingsRef.current.lastSeenAppVersion,
      hasCompletedOnboarding: Boolean(privacySettingsRef.current.hasCompletedOnboarding),
    });
    if (whatsNew.shouldShow) {
      setWhatsNewVisible(true);
    } else if (whatsNew.shouldSeedSilently && !seededWhatsNewVersionRef.current) {
      seededWhatsNewVersionRef.current = true;
      service
        .updatePrivacySettings({ lastSeenAppVersion: APP_VERSION })
        .then(() => refreshAllRef.current())
        .catch(() => {});
    }

    checkForAppUpdate().catch(() => {});
  }, [ready, onboardingOpen, checkForAppUpdate, service]);

  // Listen for Android Floating Voice Badge recordings & drain durable queue on launch/resume
  useEffect(() => {
    if (!ready) return;

    refreshOverlayState().catch(() => {});
    drainOverlayQueue().catch(() => {});
    service.backfillSemanticIndex().catch(() => {});
    if (Platform.OS === 'ios') {
      quickRecordingControllerRef.current?.reconcileOnLaunch().catch(() => {});
    }

    const unsubIosQuick =
      Platform.OS === 'ios'
        ? subscribeIosQuickRecordingEvents({
            onStateChanged: () => {
              quickRecordingControllerRef.current?.reconcileOnLaunch().catch(() => {});
            },
            onAwaitingReview: () => {
              quickRecordingControllerRef.current?.reconcileOnLaunch().catch(() => {});
            },
            onPermissionRequired: () => {
              quickRecordingControllerRef.current?.reconcileOnLaunch().catch(() => {});
            },
          })
        : () => {};

    const unsubOverlay = subscribeFloatingOverlayEvents({
      onRecordingReady: (capture) => {
        if (processedOverlayIdsRef.current.has(capture.id)) {
          acknowledgePendingOverlayCapture(capture.id).catch(() => {});
          return;
        }
        processedOverlayIdsRef.current.add(capture.id);
        ingestOverlayCapture(capture)
          .then(() => acknowledgePendingOverlayCapture(capture.id))
          .catch(() => {
            processedOverlayIdsRef.current.delete(capture.id);
          });
      },
      onStateChanged: ({ running, recording }) => {
        setOverlayState((prev) => ({ ...prev, running, recording }));
      },
    });

    const appStateSub = AppState.addEventListener('change', (nextState) => {
      if (nextState === 'active') {
        service
          .reconcileRecurringReminders()
          .then((changed) => {
            if (changed > 0) {
              return refreshAll();
            }
            return undefined;
          })
          .catch(() => {});
        refreshOverlayState().catch(() => {});
        drainOverlayQueue().catch(() => {});
        if (Platform.OS === 'ios') {
          quickRecordingControllerRef.current?.reconcileOnLaunch().catch(() => {});
        }
        if (!onboardingOpen) {
          checkForAppUpdate().catch(() => {});
        }
      }
    });

    return () => {
      unsubOverlay();
      unsubIosQuick();
      appStateSub.remove();
    };
  }, [ready, onboardingOpen, refreshOverlayState, drainOverlayQueue, ingestOverlayCapture, checkForAppUpdate]);

  const theme = useMemo(() => {
    if (privacySettings.themePreference === 'dark') return DARK_THEME;
    if (privacySettings.themePreference === 'light') return LIGHT_THEME;
    return systemScheme === 'dark' ? DARK_THEME : LIGHT_THEME;
  }, [privacySettings.themePreference, systemScheme]);

  const vocabularyContextualStrings = useMemo(
    () =>
      buildContextualStrings({
        lexiconEntries,
        people,
        projects,
        places,
      }),
    [lexiconEntries, people, projects, places]
  );

  const refreshAllRef = useRef<() => Promise<void>>(refreshAll);
  refreshAllRef.current = refreshAll;

  const offlinePackRecommendation = useMemo(
    () => recommendLocalModels(getDeviceCapabilities()),
    []
  );
  const offlinePackPlan = useMemo(
    () =>
      buildOfflinePackPlan({
        recommendation: offlinePackRecommendation,
        nativeSupport: {
          whisper: isWhisperNativeAvailable(),
          embedding: isEmbeddingNativeAvailable(),
          llm: isOnDeviceLlmRuntimeAvailable(),
        },
        downloaded: {
          whisper: isWhisperModelDownloaded(offlinePackRecommendation.recommendedWhisperId),
          embedding: isEmbeddingModelDownloaded(offlinePackRecommendation.recommendedEmbeddingId),
          llm: offlinePackRecommendation.recommendedLlmId
            ? isLabsModelDownloaded(offlinePackRecommendation.recommendedLlmId)
            : false,
        },
      }),
    [offlinePackRecommendation]
  );

  const offlinePackControllerRef = useRef<OfflineModelPackController | null>(null);
  if (!offlinePackControllerRef.current) {
    const cur = privacySettingsRef.current;
    const allActivated =
      offlinePackPlan.items.length > 0 &&
      offlinePackPlan.items.every((item) => {
        if (item.id === 'whisper') return cur.voiceEngine === 'whisper-on-device';
        if (item.id === 'embedding') return cur.semanticSearchModelId !== 'off';
        return Boolean(cur.aiLabs?.enabled && cur.aiLabs.mode === 'on-device-llm');
      });
    offlinePackControllerRef.current = new OfflineModelPackController({
      plan: offlinePackPlan,
      allActivated,
      getCurrentAiLabs: () => privacySettingsRef.current.aiLabs,
      downloadWhisper: (onProgress) =>
        downloadWhisperModel(offlinePackRecommendation.recommendedWhisperId, onProgress),
      downloadEmbedding: (onProgress) =>
        downloadEmbeddingModel(offlinePackRecommendation.recommendedEmbeddingId, onProgress),
      downloadLlm: (modelId, onProgress) => downloadLabsModel(modelId, undefined, onProgress),
      updateSettings: async (patch) => {
        await service.updatePrivacySettings(patch);
        await refreshAllRef.current();
      },
      onBackfillSemanticIndex: () => {
        service.backfillSemanticIndex().catch(() => {});
      },
      onSnapshotChange: (nextPack) => {
        setOfflinePackSnapshot(nextPack);
      },
    });
  }
  const [offlinePackSnapshot, setOfflinePackSnapshot] = useState<OfflinePackSnapshot>(() =>
    offlinePackControllerRef.current!.getSnapshot()
  );

  const startOfflinePack = useCallback(() => {
    if (Platform.OS !== 'web') {
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    }
    void offlinePackControllerRef.current?.start().catch(() => {});
  }, []);

  const value = useMemo<MukiContextValue>(
    () => ({
      ready,
      service,
      theme,
      activeTab,
      setActiveTab,
      captureOpen,
      captureMode,
      openCapture,
      closeCapture,
      selectedMemoryId,
      openMemoryDetail: (id: string) => setSelectedMemoryId(id),
      closeMemoryDetail: () => setSelectedMemoryId(null),
      reviewSheetOpen,
      setReviewSheetOpen,
      settingsOpen,
      setSettingsOpen,
      onboardingOpen,
      replayOnboarding,
      closeOnboarding,
      toastMessage,
      showToast,
      memories,
      tasks,
      reminders,
      places,
      people,
      projects,
      commitments,
      lexiconEntries,
      vocabularyContextualStrings,
      suggestedRelations,
      privacySettings,
      dailyPlan,
      weeklyOverview,
      availableMinutes,
      setAvailableMinutes,
      assistantHistory,
      sendAssistantQuestion,
      clearAssistantHistory,
      captureVoiceInBackground,
      regenerateMemoryInBackground,
      overlayState,
      refreshOverlayState,
      offlinePackRecommendation,
      offlinePackPlan,
      offlinePackSnapshot,
      startOfflinePack,
      appUpdateSnapshot,
      showUpdateBanner,
      whatsNewVisible,
      checkForAppUpdate,
      openAppUpdateStore,
      dismissAppUpdate,
      dismissWhatsNew,
      quickRecordingSnapshot,
      startQuickRecording,
      togglePauseQuickRecording,
      stopQuickRecording,
      saveQuickRecording,
      discardQuickRecording,
      dismissQuickRecordingTerminalState,
      refreshAll,
    }),
    [
      ready,
      service,
      theme,
      activeTab,
      captureOpen,
      captureMode,
      openCapture,
      closeCapture,
      selectedMemoryId,
      reviewSheetOpen,
      settingsOpen,
      onboardingOpen,
      replayOnboarding,
      closeOnboarding,
      toastMessage,
      showToast,
      memories,
      tasks,
      reminders,
      places,
      people,
      projects,
      commitments,
      lexiconEntries,
      vocabularyContextualStrings,
      suggestedRelations,
      privacySettings,
      dailyPlan,
      weeklyOverview,
      availableMinutes,
      assistantHistory,
      sendAssistantQuestion,
      clearAssistantHistory,
      captureVoiceInBackground,
      regenerateMemoryInBackground,
      overlayState,
      refreshOverlayState,
      offlinePackRecommendation,
      offlinePackPlan,
      offlinePackSnapshot,
      startOfflinePack,
      appUpdateSnapshot,
      showUpdateBanner,
      whatsNewVisible,
      checkForAppUpdate,
      openAppUpdateStore,
      dismissAppUpdate,
      dismissWhatsNew,
      quickRecordingSnapshot,
      startQuickRecording,
      togglePauseQuickRecording,
      stopQuickRecording,
      saveQuickRecording,
      discardQuickRecording,
      dismissQuickRecordingTerminalState,
      refreshAll,
    ]
  );

  return <MukiContext.Provider value={value}>{children}</MukiContext.Provider>;
}

export function useMuki(): MukiContextValue {
  const ctx = useContext(MukiContext);
  if (!ctx) throw new Error('useMuki must be used inside MukiProvider');
  return ctx;
}
