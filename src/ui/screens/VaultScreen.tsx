import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { startLiveOnDeviceSpeech } from '../../adapters/native/on-device-speech';
import { AssistantMessage, MemoryCategory, SearchHit } from '../../core/domain/types';
import { formatRecurrenceBadge } from '../../core/engines/recurrence-engine';
import { VoiceSearchController, VoiceSearchState } from '../../core/usecases/voice-search-controller';
import { getActiveWidgets } from '../../core/widgets';
import { useMuki } from '../context/MukiContext';
import { CARD_SHADOW } from '../theme/tokens';

type VaultFilterId = 'all' | 'lists' | MemoryCategory;

const QUICK_FILTERS: { id: VaultFilterId; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'lists', label: 'Lists' },
  { id: 'idea', label: 'Ideas' },
  { id: 'commitment', label: 'Promises' },
  { id: 'fact', label: 'Facts' },
  { id: 'decision', label: 'Decisions' },
  { id: 'task', label: 'Tasks' },
  { id: 'project', label: 'Projects' },
  { id: 'person', label: 'People' },
  { id: 'note', label: 'Notes' },
];

function categoryDotColor(cat: MemoryCategory, colors: ReturnType<typeof useMuki>['theme']['colors']): string {
  if (cat === 'idea') return colors.terracotta;
  if (cat === 'decision' || cat === 'fact') return colors.success;
  if (cat === 'commitment' || cat === 'reminder') return colors.warning;
  return colors.accent;
}

function isQuestionLike(q: string): boolean {
  const lower = q.trim().toLowerCase();
  if (lower.endsWith('?')) return true;
  return /^(what|what's|whats|when|who|where|where's|why|how|how's|am\s+i|did|do|should|summarize|tell\s+me|show\s+me|check|find|i\s+have\s+)/.test(
    lower
  );
}

export function VaultScreen() {
  const {
    theme,
    memories,
    people,
    projects,
    lexiconEntries,
    vocabularyContextualStrings,
    service,
    openMemoryDetail,
    setSettingsOpen,
    sendAssistantQuestion,
    clearAssistantHistory,
    showToast,
  } = useMuki();

  const [query, setQuery] = useState('');
  const [selectedFilter, setSelectedFilter] = useState<VaultFilterId>('all');
  const [searchHits, setSearchHits] = useState<SearchHit[] | null>(null);
  const [activeAnswer, setActiveAnswer] = useState<AssistantMessage | null>(null);
  const [asking, setAsking] = useState(false);
  const [voiceState, setVoiceState] = useState<VoiceSearchState>('idle');

  const contextualStringsRef = useRef(vocabularyContextualStrings);
  contextualStringsRef.current = vocabularyContextualStrings;
  const lexiconEntriesRef = useRef(lexiconEntries);
  lexiconEntriesRef.current = lexiconEntries;
  const askSubmitRef = useRef<(override?: string) => Promise<void>>(async () => {});
  const showToastRef = useRef(showToast);
  showToastRef.current = showToast;

  const voiceSearchRef = useRef<VoiceSearchController | null>(null);
  if (!voiceSearchRef.current) {
    voiceSearchRef.current = new VoiceSearchController({
      startListening: ({ contextualStrings, persistRecording, continuous, callbacks }) =>
        startLiveOnDeviceSpeech({
          contextualStrings,
          persistRecording,
          continuous,
          callbacks,
        }),
      getContextualStrings: () => contextualStringsRef.current,
      getLexiconEntries: () => lexiconEntriesRef.current,
      onStateChange: setVoiceState,
      onQueryChange: (spoken) => setQuery(spoken),
      onFinalQuery: (spoken) => {
        if (isQuestionLike(spoken) || spoken.split(/\s+/).length >= 3) {
          void askSubmitRef.current(spoken);
        }
      },
      onError: (msg) => showToastRef.current(msg),
    });
  }

  useEffect(() => {
    return () => {
      voiceSearchRef.current?.cancel();
    };
  }, []);

  const c = theme.colors;
  const f = theme.fonts;

  // Instant Leg 2 lexical search on every keystroke + debounced Leg 3 semantic fusion (180ms)
  useEffect(() => {
    const trimmed = query.trim();
    if (!trimmed) {
      setSearchHits(null);
      setActiveAnswer(null);
      return;
    }
    let cancelled = false;
    service
      .search(trimmed, { includeSemantic: false })
      .then((hits) => {
        if (!cancelled) setSearchHits(hits);
      })
      .catch(() => {});

    const semanticTimer = setTimeout(() => {
      service
        .search(trimmed, { includeSemantic: true })
        .then((hits) => {
          if (!cancelled) setSearchHits(hits);
        })
        .catch(() => {});
    }, 180);

    return () => {
      cancelled = true;
      clearTimeout(semanticTimer);
    };
  }, [query, memories, service]);

  const handleAskSubmit = async (override?: string) => {
    const q = (override ?? query).trim();
    if (!q || asking) return;
    if (override) setQuery(override);
    setAsking(true);
    try {
      const reply = await sendAssistantQuestion(q);
      setActiveAnswer(reply);
    } finally {
      setAsking(false);
    }
  };
  askSubmitRef.current = handleAskSubmit;

  const handleToggleVoiceSearch = async () => {
    if (Platform.OS !== 'web') {
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    }
    await voiceSearchRef.current?.toggle();
  };

  // Auto-answer natural questions smoothly after a brief pause
  useEffect(() => {
    const trimmed = query.trim();
    if (!trimmed || !isQuestionLike(trimmed) || trimmed.length < 8) return;
    const t = setTimeout(() => {
      service.askAssistant(trimmed, []).then(setActiveAnswer).catch(() => {});
    }, 350);
    return () => clearTimeout(t);
  }, [query, service]);

  const counts = useMemo(() => {
    const map: Record<string, number> = { all: memories.length, lists: 0 };
    for (const m of memories) {
      map[m.category] = (map[m.category] ?? 0) + 1;
      const hasChecklist = getActiveWidgets(m.widgets).some((w) => w.type === 'checklist');
      if (hasChecklist) {
        map.lists = (map.lists ?? 0) + 1;
      }
    }
    return map;
  }, [memories]);

  const hitByMemoryId = useMemo(() => {
    const map = new Map<string, SearchHit>();
    if (searchHits) {
      for (const h of searchHits) {
        map.set(h.memory.id, h);
      }
    }
    return map;
  }, [searchHits]);

  const displayedMemories = useMemo(() => {
    if (searchHits !== null) {
      return searchHits.map((h) => h.memory);
    }
    if (selectedFilter === 'all') return memories;
    if (selectedFilter === 'lists') {
      return memories.filter((m) =>
        getActiveWidgets(m.widgets).some((w) => w.type === 'checklist')
      );
    }
    return memories.filter((m) => m.category === selectedFilter);
  }, [searchHits, selectedFilter, memories]);

  // Split grounded answer into concise headline + scannable detail lines (for day-shape & living lists)
  const answerParts = useMemo(() => {
    if (!activeAnswer) return { headline: '', details: [] as string[] };
    const lines = activeAnswer.text
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean);
    if (lines.length === 0) return { headline: '', details: [] as string[] };
    if (lines.length === 1) return { headline: lines[0]!, details: [] as string[] };
    if (lines[0]!.endsWith(':')) {
      return { headline: lines[0]!.slice(0, -1), details: lines.slice(1, 6) };
    }
    return { headline: lines[0]!, details: lines.slice(1, 6) };
  }, [activeAnswer]);

  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: c.bg }}
      contentContainerStyle={styles.container}
      showsVerticalScrollIndicator={false}
      keyboardShouldPersistTaps="handled"
    >
      {/* Minimal Top Bar */}
      <View style={styles.topBar}>
        <Ionicons name="lock-closed-outline" size={18} color={c.textSecondary} />
        <Text style={[styles.brand, { color: c.textPrimary, fontFamily: f.sansBold }]}>Muki</Text>
        <Pressable onPress={() => setSettingsOpen(true)} hitSlop={8}>
          <Ionicons name="shield-outline" size={19} color={c.textPrimary} />
        </Pressable>
      </View>

      {/* Unified Ask + Search Pill */}
      <View
        style={[
          styles.searchPill,
          CARD_SHADOW,
          {
            backgroundColor: c.surface,
            borderColor: voiceState === 'listening' ? c.terracotta : c.border,
          },
        ]}
      >
        <Ionicons
          name="search-outline"
          size={18}
          color={voiceState === 'listening' ? c.terracotta : c.textSecondary}
        />
        <TextInput
          value={query}
          onChangeText={(text) => {
            if (voiceState === 'listening') {
              voiceSearchRef.current?.cancel();
            }
            setQuery(text);
          }}
          onSubmitEditing={() => handleAskSubmit()}
          returnKeyType="search"
          placeholder={
            voiceState === 'listening'
              ? 'Listening… ask or search'
              : 'Ask or search anything…'
          }
          placeholderTextColor={voiceState === 'listening' ? c.terracotta : c.textMuted}
          style={[
            styles.searchInput,
            { color: c.textPrimary, fontFamily: f.sansRegular },
          ]}
        />
        {query.length > 0 && voiceState !== 'listening' && (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Clear search"
            onPress={() => {
              voiceSearchRef.current?.cancel();
              setQuery('');
              setActiveAnswer(null);
              clearAssistantHistory();
            }}
            hitSlop={8}
          >
            <Ionicons name="close" size={18} color={c.textSecondary} />
          </Pressable>
        )}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={
            voiceState === 'listening' ? 'Stop voice search' : 'Voice search'
          }
          onPress={handleToggleVoiceSearch}
          hitSlop={8}
          style={
            voiceState === 'listening'
              ? [styles.listeningMicPill, { backgroundColor: c.terracottaSoft }]
              : undefined
          }
        >
          <Ionicons
            name={voiceState === 'listening' ? 'stop-circle' : 'mic-outline'}
            size={voiceState === 'listening' ? 20 : 18}
            color={voiceState === 'listening' ? c.terracotta : c.accent}
          />
        </Pressable>
      </View>

      {/* Grounded Answer Hero Card (Appears cleanly when asking a question) */}
      {activeAnswer && (
        <View
          style={[
            styles.answerCard,
            CARD_SHADOW,
            { backgroundColor: c.surface, borderColor: c.border },
          ]}
        >
          <View
            style={[
              styles.answerBadge,
              {
                backgroundColor: activeAnswer.insufficientEvidence
                  ? c.terracottaSoft
                  : c.successSoft,
              },
            ]}
          >
            <View
              style={[
                styles.smallDot,
                {
                  backgroundColor: activeAnswer.insufficientEvidence
                    ? c.terracotta
                    : c.success,
                },
              ]}
            />
            <Text
              style={[
                styles.answerBadgeText,
                {
                  color: activeAnswer.insufficientEvidence ? c.terracotta : c.success,
                  fontFamily: f.sansSemiBold,
                },
              ]}
            >
              {activeAnswer.insufficientEvidence
                ? 'Not found in memory'
                : 'Confirmed from memory'}
            </Text>
          </View>

          <Text
            style={[
              styles.answerHeadline,
              { color: c.textPrimary, fontFamily: f.serifMedium },
            ]}
          >
            {answerParts.headline}
          </Text>

          {answerParts.details.length > 0 && (
            <View style={styles.answerDetailList}>
              {answerParts.details.map((line, idx) => (
                <Text
                  key={`${idx}_${line.slice(0, 12)}`}
                  style={[
                    styles.answerDetailLine,
                    { color: c.textPrimary, fontFamily: f.sansRegular },
                  ]}
                >
                  {line}
                </Text>
              ))}
            </View>
          )}

          {activeAnswer.citations[0] && (
            <>
              {answerParts.details.length === 0 && (
                <Text
                  numberOfLines={2}
                  style={[
                    styles.answerQuote,
                    { color: c.textSecondary, fontFamily: f.sansRegular },
                  ]}
                >
                  “{activeAnswer.citations[0].excerpt}”
                </Text>
              )}
              <View style={styles.citationRow}>
                {activeAnswer.citations.slice(0, 3).map((cit) => (
                  <Pressable
                    key={cit.memoryId}
                    onPress={() => openMemoryDetail(cit.memoryId)}
                    style={[styles.sourceChip, { backgroundColor: c.surfaceElevated }]}
                  >
                    <Text
                      style={[
                        styles.sourceChipText,
                        { color: c.textPrimary, fontFamily: f.sansMedium },
                      ]}
                    >
                      {cit.title.length > 26 ? `${cit.title.slice(0, 24)}…` : cit.title} →
                    </Text>
                  </Pressable>
                ))}
              </View>
            </>
          )}
        </View>
      )}

      {/* Minimal Category Pills with Counts */}
      {!query.trim() && (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.filterRow}
        >
          {QUICK_FILTERS.filter((item) => item.id === 'all' || (counts[item.id] ?? 0) > 0).map(
            (item) => {
              const active = selectedFilter === item.id;
              const count = counts[item.id] ?? 0;
              return (
                <Pressable
                  key={item.id}
                  onPress={() => setSelectedFilter(item.id)}
                  style={[
                    styles.filterPill,
                    {
                      backgroundColor: active ? c.accent : c.surfaceElevated,
                    },
                  ]}
                >
                  <Text
                    style={[
                      styles.filterText,
                      {
                        color: active ? c.accentText : c.textPrimary,
                        fontFamily: f.sansMedium,
                      },
                    ]}
                  >
                    {item.label}
                    {item.id !== 'all' ? ` ${count}` : ''}
                  </Text>
                </Pressable>
              );
            }
          )}
        </ScrollView>
      )}

      {/* Quiet Starter Query Suggestions + Entity Jump Chips (only when not searching) */}
      {!query.trim() && selectedFilter === 'all' && memories.length > 0 && (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.entityRow}
        >
          <Pressable
            onPress={() => handleAskSubmit("What's my day like tomorrow?")}
            style={[styles.entityChip, { backgroundColor: c.surface, borderColor: c.border }]}
          >
            <Ionicons name="calendar-outline" size={12} color={c.accent} />
            <Text style={[styles.entityText, { color: c.textPrimary, fontFamily: f.sansMedium }]}>
              Tomorrow&apos;s day?
            </Text>
          </Pressable>
          {people.slice(0, 4).map((p) => (
            <Pressable
              key={p.id}
              onPress={() => handleAskSubmit(`What did I promise ${p.name}?`)}
              style={[styles.entityChip, { backgroundColor: c.surface, borderColor: c.border }]}
            >
              <Ionicons name="person-outline" size={12} color={c.accent} />
              <Text style={[styles.entityText, { color: c.textPrimary, fontFamily: f.sansMedium }]}>
                {p.name}
              </Text>
            </Pressable>
          ))}
          {projects.slice(0, 3).map((p) => (
            <Pressable
              key={p.id}
              onPress={() => setQuery(p.name)}
              style={[styles.entityChip, { backgroundColor: c.surface, borderColor: c.border }]}
            >
              <Ionicons name="layers-outline" size={12} color={c.terracotta} />
              <Text style={[styles.entityText, { color: c.textPrimary, fontFamily: f.sansMedium }]}>
                {p.name}
              </Text>
            </Pressable>
          ))}
        </ScrollView>
      )}

      {/* Airy Scannable Memory Cards */}
      <View style={styles.listGap}>
        {displayedMemories.length === 0 ? (
          <View style={[styles.emptyCard, { backgroundColor: c.surface, borderColor: c.border }]}>
            <Text style={[styles.emptyText, { color: c.textSecondary, fontFamily: f.sansRegular }]}>
              {query.trim()
                ? 'No matching memories yet.'
                : 'Your vault is empty. Tap the mic to capture your first thought.'}
            </Text>
          </View>
        ) : (
          displayedMemories.map((m) => {
            const hit = hitByMemoryId.get(m.id);
            const matchBadgeLabel =
              hit?.matchMode === 'semantic'
                ? 'Semantic'
                : hit?.matchMode === 'hybrid'
                  ? 'Hybrid'
                  : hit?.matchMode === 'keyword'
                    ? 'Exact'
                    : null;
            return (
              <Pressable
                key={m.id}
                onPress={() => openMemoryDetail(m.id)}
                style={[
                  styles.memCard,
                  CARD_SHADOW,
                  { backgroundColor: c.surface, borderColor: c.border },
                ]}
              >
                <View style={styles.memTitleRow}>
                  <Text
                    numberOfLines={1}
                    style={[styles.memTitle, { flex: 1, color: c.textPrimary, fontFamily: f.sansSemiBold }]}
                  >
                    {m.title}
                  </Text>
                  {matchBadgeLabel && (
                    <View
                      style={[
                        styles.matchBadge,
                        {
                          backgroundColor:
                            hit?.matchMode === 'semantic'
                              ? c.accentSoft
                              : hit?.matchMode === 'hybrid'
                                ? c.successSoft
                                : c.surfaceElevated,
                        },
                      ]}
                    >
                      <Text
                        style={[
                          styles.matchBadgeText,
                          {
                            color:
                              hit?.matchMode === 'semantic'
                                ? c.accent
                                : hit?.matchMode === 'hybrid'
                                  ? c.success
                                  : c.textSecondary,
                            fontFamily: f.sansSemiBold,
                          },
                        ]}
                      >
                        {matchBadgeLabel}
                      </Text>
                    </View>
                  )}
                </View>
                {hit?.snippet && (
                  <Text
                    numberOfLines={2}
                    style={[styles.memSnippet, { color: c.textSecondary, fontFamily: f.sansRegular }]}
                  >
                    {hit.snippet}
                  </Text>
                )}
                <View style={styles.memMetaRow}>
                  <View
                    style={[
                      styles.catDot,
                      { backgroundColor: categoryDotColor(m.category, c) },
                    ]}
                  />
                  <Text
                    style={[styles.memMeta, { color: c.textSecondary, fontFamily: f.sansRegular }]}
                  >
                    {m.processingStatus === 'transcribing'
                      ? 'Transcribing…'
                      : m.processingStatus === 'extracting'
                        ? 'Organizing…'
                        : m.category.charAt(0).toUpperCase() + m.category.slice(1)}
                    {m.modality === 'voice' ? ' · Voice' : ''}
                    {m.processingStatus === 'failed' ? ' · Pending' : ''}
                    {m.isDemoData ? ' · Sample' : ''}
                    {(() => {
                      const activeW = getActiveWidgets(m.widgets);
                      const cl = activeW.find((w) => w.type === 'checklist');
                      const sch = activeW.find((w) => w.type === 'schedule');
                      const badges: string[] = [];
                      if (cl && cl.type === 'checklist') {
                        const done = cl.data.items.filter((it) => it.checked).length;
                        badges.push(`☐ ${done}/${cl.data.items.length}`);
                      }
                      if (sch && sch.type === 'schedule') {
                        const rb = formatRecurrenceBadge(sch.data.recurrence, sch.data.triggerAt);
                        if (rb) badges.push(`↻ ${rb}`);
                      }
                      return badges.length > 0 ? ` · ${badges.join(' · ')}` : '';
                    })()}
                  </Text>
                </View>
              </Pressable>
            );
          })
        )}
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: {
    paddingHorizontal: 24,
    paddingTop: 14,
    paddingBottom: 132,
    gap: 16,
    maxWidth: 580,
    width: '100%',
    alignSelf: 'center',
  },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 2,
  },
  brand: {
    fontSize: 16,
    letterSpacing: -0.2,
  },
  searchPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 16,
    paddingVertical: 12,
  },
  searchInput: {
    flex: 1,
    fontSize: 15,
    paddingVertical: 0,
  },
  listeningMicPill: {
    width: 30,
    height: 30,
    borderRadius: 99,
    alignItems: 'center',
    justifyContent: 'center',
  },
  answerCard: {
    borderRadius: 22,
    borderWidth: 1,
    padding: 20,
    gap: 12,
  },
  answerBadge: {
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingVertical: 4,
    paddingHorizontal: 10,
    borderRadius: 999,
  },
  smallDot: {
    width: 6,
    height: 6,
    borderRadius: 99,
  },
  answerBadgeText: {
    fontSize: 11,
  },
  answerHeadline: {
    fontSize: 23,
    lineHeight: 29,
    letterSpacing: -0.3,
  },
  answerDetailList: {
    gap: 6,
  },
  answerDetailLine: {
    fontSize: 14,
    lineHeight: 20,
  },
  answerQuote: {
    fontSize: 13,
    lineHeight: 19,
  },
  citationRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginTop: 2,
  },
  sourceChip: {
    paddingVertical: 6,
    paddingHorizontal: 12,
    borderRadius: 999,
  },
  sourceChipText: {
    fontSize: 12,
  },
  filterRow: {
    gap: 8,
    paddingVertical: 2,
  },
  filterPill: {
    paddingVertical: 7,
    paddingHorizontal: 14,
    borderRadius: 999,
  },
  filterText: {
    fontSize: 13,
  },
  entityRow: {
    gap: 8,
  },
  entityChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingVertical: 6,
    paddingHorizontal: 11,
    borderRadius: 999,
    borderWidth: 1,
  },
  entityText: {
    fontSize: 12,
  },
  listGap: {
    gap: 12,
  },
  memCard: {
    borderRadius: 18,
    borderWidth: 1,
    paddingVertical: 17,
    paddingHorizontal: 18,
    gap: 6,
  },
  memTitle: {
    fontSize: 15,
  },
  memTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  matchBadge: {
    paddingVertical: 2,
    paddingHorizontal: 8,
    borderRadius: 999,
  },
  matchBadgeText: {
    fontSize: 10,
    letterSpacing: 0.2,
  },
  memSnippet: {
    fontSize: 13,
    lineHeight: 18,
  },
  memMetaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
  },
  catDot: {
    width: 6,
    height: 6,
    borderRadius: 99,
  },
  memMeta: {
    fontSize: 13,
  },
  emptyCard: {
    borderRadius: 18,
    borderWidth: 1,
    padding: 20,
  },
  emptyText: {
    fontSize: 14,
    lineHeight: 20,
  },
});
