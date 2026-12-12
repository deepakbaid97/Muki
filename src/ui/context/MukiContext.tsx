import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { Platform, useColorScheme } from 'react-native';
import * as Linking from 'expo-linking';
import * as Haptics from 'expo-haptics';
import { createMukiRuntime } from '../../adapters/native/runtime';
import {
  AssistantMessage,
  CaptureModality,
  CommitmentRecord,
  DailyPlanProposal,
  DEFAULT_PRIVACY_SETTINGS,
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
import { MukiService } from '../../core/usecases/muki-service';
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
  readonly suggestedRelations: readonly MemoryRelation[];
  readonly privacySettings: PrivacySettings;
  readonly dailyPlan: DailyPlanProposal | null;
  readonly weeklyOverview: WeeklyOverview | null;
  readonly availableMinutes: number;
  readonly setAvailableMinutes: (minutes: number) => void;
  readonly assistantHistory: readonly AssistantMessage[];
  readonly sendAssistantQuestion: (question: string) => Promise<AssistantMessage | null>;
  readonly clearAssistantHistory: () => void;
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
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [memories, setMemories] = useState<readonly Memory[]>([]);
  const [tasks, setTasks] = useState<readonly TaskItem[]>([]);
  const [reminders, setReminders] = useState<readonly ReminderItem[]>([]);
  const [places, setPlaces] = useState<readonly SavedPlace[]>([]);
  const [people, setPeople] = useState<readonly PersonEntity[]>([]);
  const [projects, setProjects] = useState<readonly ProjectEntity[]>([]);
  const [commitments, setCommitments] = useState<readonly CommitmentRecord[]>([]);
  const [suggestedRelations, setSuggestedRelations] = useState<readonly MemoryRelation[]>([]);
  const [privacySettings, setPrivacySettings] = useState<PrivacySettings>(DEFAULT_PRIVACY_SETTINGS);
  const [availableMinutes, setAvailableMinutes] = useState(180);
  const [dailyPlan, setDailyPlan] = useState<DailyPlanProposal | null>(null);
  const [weeklyOverview, setWeeklyOverview] = useState<WeeklyOverview | null>(null);
  const [assistantHistory, setAssistantHistory] = useState<readonly AssistantMessage[]>([]);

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
    setSuggestedRelations(rels);
    setDailyPlan(plan);
    setWeeklyOverview(weekly);
  }, [service, availableMinutes]);

  useEffect(() => {
    let active = true;
    (async () => {
      await service.initialize();
      if (!active) return;
      await refreshAll();
      if (active) setReady(true);
    })();
    return () => {
      active = false;
    };
  }, [service, refreshAll]);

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

  // OS Quick Capture deep link listener: muki://capture?mode=voice|text
  useEffect(() => {
    const handleUrl = (url: string | null) => {
      if (!url) return;
      const parsed = Linking.parse(url);
      if (parsed.path === 'capture' || parsed.hostname === 'capture') {
        const mode = parsed.queryParams?.mode === 'text' ? 'text' : 'voice';
        openCapture(mode);
      }
    };
    Linking.getInitialURL().then(handleUrl).catch(() => {});
    const sub = Linking.addEventListener('url', (event) => handleUrl(event.url));
    return () => sub.remove();
  }, [openCapture]);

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

  const theme = useMemo(() => {
    if (privacySettings.themePreference === 'dark') return DARK_THEME;
    if (privacySettings.themePreference === 'light') return LIGHT_THEME;
    return systemScheme === 'dark' ? DARK_THEME : LIGHT_THEME;
  }, [privacySettings.themePreference, systemScheme]);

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
      toastMessage,
      showToast,
      memories,
      tasks,
      reminders,
      places,
      people,
      projects,
      commitments,
      suggestedRelations,
      privacySettings,
      dailyPlan,
      weeklyOverview,
      availableMinutes,
      setAvailableMinutes,
      assistantHistory,
      sendAssistantQuestion,
      clearAssistantHistory,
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
      toastMessage,
      showToast,
      memories,
      tasks,
      reminders,
      places,
      people,
      projects,
      commitments,
      suggestedRelations,
      privacySettings,
      dailyPlan,
      weeklyOverview,
      availableMinutes,
      assistantHistory,
      sendAssistantQuestion,
      clearAssistantHistory,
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
