import React, { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { AudioPlayer, createAudioPlayer, setAudioModeAsync } from 'expo-audio';
import * as Haptics from 'expo-haptics';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  AudioAsset,
  MEMORY_CATEGORIES,
  Memory,
  MemoryCategory,
  MemoryRelation,
  NounCorrectionRecord,
  TaskItem,
} from '../../core/domain/types';
import type { LearnedNounUpdate } from '../../core/usecases/muki-service';
import { useMuki } from '../context/MukiContext';
import { CARD_SHADOW } from '../theme/tokens';
import { NoteWidgetsSection } from '../widgets/NoteWidgetsSection';

function formatSecs(ms: number): string {
  const s = Math.max(1, Math.round(ms / 1000));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${m}:${String(rem).padStart(2, '0')}`;
}

export function MemoryDetailModal() {
  const {
    selectedMemoryId,
    closeMemoryDetail,
    service,
    memories,
    tasks,
    theme,
    regenerateMemoryInBackground,
    refreshAll,
    showToast,
  } = useMuki();

  const insets = useSafeAreaInsets();
  const [memory, setMemory] = useState<Memory | null>(null);
  const [audio, setAudio] = useState<AudioAsset | null>(null);
  const [relations, setRelations] = useState<readonly MemoryRelation[]>([]);
  const [titleDraft, setTitleDraft] = useState('');
  const [contentDraft, setContentDraft] = useState('');
  const [categoryDraft, setCategoryDraft] = useState<MemoryCategory>('note');
  const [retryTranscript, setRetryTranscript] = useState('');
  const [isPlaying, setIsPlaying] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const [regenerating, setRegenerating] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [categoryPickerOpen, setCategoryPickerOpen] = useState(false);
  const [inlineNotice, setInlineNotice] = useState<{
    kind: 'info' | 'error' | 'success';
    text: string;
  } | null>(null);
  const [learnedBanner, setLearnedBanner] = useState<{
    readonly updates: readonly LearnedNounUpdate[];
    readonly matchingOtherMemoryIds: readonly string[];
  } | null>(null);
  const [regenerateSuggestion, setRegenerateSuggestion] = useState<{
    readonly prompt: string;
  } | null>(null);

  const playerRef = useRef<AudioPlayer | null>(null);

  const stopAndReleasePlayer = () => {
    if (playerRef.current) {
      try {
        playerRef.current.pause();
        playerRef.current.remove();
      } catch {
        // ignore
      }
      playerRef.current = null;
    }
    setIsPlaying(false);
  };

  const load = async (id: string) => {
    const m = await service.getMemory(id);
    setMemory(m);
    if (!m) return;
    setTitleDraft(m.title);
    setContentDraft(m.content);
    setCategoryDraft(m.category);
    setRetryTranscript(m.content);
    const [a, rels] = await Promise.all([
      m.audioAssetId ? service.getAudioAsset(m.audioAssetId) : Promise.resolve(null),
      service.listRelationsForMemory(m.id),
    ]);
    setAudio(a);
    setRelations(rels);
  };

  const latestSelectedMemory = selectedMemoryId
    ? memories.find((m) => m.id === selectedMemoryId) ?? null
    : null;
  const latestUpdatedAt = latestSelectedMemory?.updatedAt ?? null;
  const latestStatus = latestSelectedMemory?.processingStatus ?? null;

  useEffect(() => {
    stopAndReleasePlayer();
    setInlineNotice(null);
    setLearnedBanner(null);
    setRegenerateSuggestion(null);
    setMenuOpen(false);
    setCategoryPickerOpen(false);
    if (selectedMemoryId) {
      load(selectedMemoryId);
    } else {
      setMemory(null);
      setAudio(null);
      setRelations([]);
    }
    return () => {
      stopAndReleasePlayer();
    };
  }, [selectedMemoryId]);

  // Refresh detail view automatically when background transcription/classification finishes
  useEffect(() => {
    if (!selectedMemoryId || !latestUpdatedAt) return;
    if (memory && memory.updatedAt === latestUpdatedAt && memory.processingStatus === latestStatus) {
      return;
    }
    load(selectedMemoryId);
  }, [selectedMemoryId, latestUpdatedAt, latestStatus]);

  if (!selectedMemoryId || !memory) return null;

  const c = theme.colors;
  const f = theme.fonts;

  const isDirty =
    titleDraft.trim() !== memory.title ||
    contentDraft.trim() !== memory.content ||
    categoryDraft !== memory.category;

  const canRetranscribeAudio = Boolean(
    memory.modality === 'voice' &&
      audio &&
      audio.deletedAt === null &&
      audio.uri &&
      !audio.uri.startsWith('local://')
  );
  const isProcessingNow =
    regenerating ||
    memory.processingStatus === 'transcribing' ||
    memory.processingStatus === 'extracting';

  const linkedTasks: TaskItem[] = tasks.filter(
    (t) => t.sourceMemoryId === memory.id && t.status !== 'cancelled'
  );
  const activeRelations = relations.filter((r) => r.status !== 'rejected');

  const handleTogglePlay = async () => {
    if (!audio || audio.deletedAt !== null) return;
    if (isPlaying && playerRef.current) {
      playerRef.current.pause();
      setIsPlaying(false);
      return;
    }
    if (!audio.uri || audio.uri.startsWith('local://')) {
      setInlineNotice({
        kind: 'info',
        text: 'Audio file is unavailable for this older sample capture.',
      });
      return;
    }
    try {
      await setAudioModeAsync({ allowsRecording: false, playsInSilentMode: true });
      if (!playerRef.current) {
        const player = createAudioPlayer(audio.uri);
        player.addListener('playbackStatusUpdate', (st) => {
          if (st.didJustFinish) setIsPlaying(false);
        });
        playerRef.current = player;
      }
      await playerRef.current.seekTo(0);
      playerRef.current.play();
      setIsPlaying(true);
      setInlineNotice(null);
    } catch (err) {
      setInlineNotice({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Playback unavailable.',
      });
      setIsPlaying(false);
    }
  };

  const handleSaveEdits = async () => {
    try {
      const outcome = await service.editMemoryWithLearning(memory.id, {
        title: titleDraft,
        content: contentDraft || memory.content || 'Untitled',
        category: categoryDraft,
        needsReview: false,
      });
      await refreshAll();
      await load(memory.id);

      if (outcome.sync.shouldSuggestRegenerate && outcome.sync.regeneratePrompt) {
        setRegenerateSuggestion({ prompt: outcome.sync.regeneratePrompt });
      } else {
        setRegenerateSuggestion(null);
      }

      const syncedParts: string[] = [];
      if (outcome.sync.updatedTaskCount > 0) {
        syncedParts.push(
          `${outcome.sync.updatedTaskCount} task${outcome.sync.updatedTaskCount === 1 ? '' : 's'}`
        );
      }
      if (outcome.sync.updatedReminderCount > 0) {
        syncedParts.push(
          `${outcome.sync.updatedReminderCount} reminder${outcome.sync.updatedReminderCount === 1 ? '' : 's'}`
        );
      }
      if (outcome.sync.updatedWidgetCount > 0) {
        syncedParts.push(
          `${outcome.sync.updatedWidgetCount} list${outcome.sync.updatedWidgetCount === 1 ? '' : 's'}`
        );
      }
      const savedMessage =
        syncedParts.length > 0 ? `Saved · updated ${syncedParts.join(', ')}` : 'Saved';

      if (outcome.learned.length > 0) {
        setLearnedBanner({
          updates: outcome.learned,
          matchingOtherMemoryIds: outcome.matchingOtherMemoryIds,
        });
        setInlineNotice(syncedParts.length > 0 ? { kind: 'success', text: savedMessage } : null);
      } else {
        setLearnedBanner(null);
        setInlineNotice({ kind: 'success', text: savedMessage });
      }
    } catch (err) {
      setInlineNotice({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Save failed',
      });
    }
  };

  const handleUndoLearned = async () => {
    if (!learnedBanner) return;
    for (const item of learnedBanner.updates) {
      if (item.createdNewEntry) {
        await service.deleteLexiconEntry(item.entry.id);
      } else if (item.alias) {
        await service.removeLexiconAlias(item.entry.id, item.alias);
      }
    }
    setLearnedBanner(null);
    await refreshAll();
    setInlineNotice({ kind: 'info', text: 'Removed from personal vocabulary' });
  };

  const handleRippleFixLearned = async () => {
    if (!learnedBanner) return;
    const primary = learnedBanner.updates.find((u) => u.alias.length >= 3);
    if (!primary) return;
    const fixed = await service.applyCorrectionToMemories(
      primary.alias,
      primary.canonical,
      learnedBanner.matchingOtherMemoryIds
    );
    setLearnedBanner((prev) => (prev ? { ...prev, matchingOtherMemoryIds: [] } : null));
    await refreshAll();
    showToast(`Updated ${fixed} older note${fixed === 1 ? '' : 's'}`);
  };

  const handleResolveNounCorrection = async (
    correction: NounCorrectionRecord,
    decision: 'accept' | 'revert' | 'dismiss',
    chosenCanonical?: string
  ) => {
    if (Platform.OS !== 'web') {
      Haptics.selectionAsync().catch(() => {});
    }
    const res = await service.resolveNounCorrection(
      memory.id,
      correction.id,
      decision,
      chosenCanonical
    );
    await refreshAll();
    await load(memory.id);
    if (decision === 'accept') {
      const target = chosenCanonical ?? correction.corrected;
      if (res.learnedEntry && res.matchingOtherMemoryIds.length > 0) {
        setLearnedBanner({
          updates: [
            {
              entry: res.learnedEntry,
              alias: correction.original,
              canonical: target,
              createdNewEntry: false,
            },
          ],
          matchingOtherMemoryIds: res.matchingOtherMemoryIds,
        });
      } else {
        setInlineNotice({ kind: 'success', text: `Learned "${target}"` });
      }
    } else if (decision === 'revert') {
      setInlineNotice({ kind: 'info', text: `Reverted to "${correction.original}"` });
    } else {
      setInlineNotice({ kind: 'info', text: `Kept "${correction.original}"` });
    }
  };

  const handleRetry = async () => {
    if (retrying) return;
    setRetrying(true);
    setInlineNotice({
      kind: 'info',
      text: retryTranscript.trim() ? 'Organizing locally…' : 'Transcribing on-device…',
    });
    try {
      const res = await service.retryProcessing(
        memory.id,
        retryTranscript.trim() || undefined
      );
      await refreshAll();
      await load(memory.id);
      if (res.memory.processingStatus === 'processed') {
        setInlineNotice({ kind: 'success', text: `Processed · ${res.memory.category}` });
      } else {
        setInlineNotice({
          kind: 'error',
          text: res.memory.processingError ?? 'Type a quick transcript above to process offline.',
        });
      }
    } finally {
      setRetrying(false);
    }
  };

  const handleRegenerate = async (retranscribe: boolean) => {
    if (isProcessingNow || retrying) return;
    setMenuOpen(false);
    setRegenerateSuggestion(null);
    stopAndReleasePlayer();
    setRegenerating(true);
    if (Platform.OS !== 'web') {
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    }
    setInlineNotice({
      kind: 'info',
      text: retranscribe
        ? 'Re-transcribing audio & regenerating title, tasks…'
        : 'Re-analyzing title, tasks & links…',
    });
    try {
      if (!retranscribe && contentDraft.trim().length > 0 && contentDraft.trim() !== memory.content) {
        await service.editMemory(memory.id, { content: contentDraft });
      }
      const outcome = await regenerateMemoryInBackground(memory.id, { retranscribe });
      await load(memory.id);
      setInlineNotice({
        kind: 'success',
        text: retranscribe
          ? `Regenerated · ${outcome.memory.category}`
          : `Re-analyzed · ${outcome.memory.category}`,
      });
    } catch (err) {
      await load(memory.id);
      setInlineNotice({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Could not regenerate note.',
      });
    } finally {
      setRegenerating(false);
    }
  };

  const handleDeleteAudioOnly = async () => {
    setMenuOpen(false);
    stopAndReleasePlayer();
    await service.deleteAudioOnly(memory.id);
    await refreshAll();
    await load(memory.id);
    setInlineNotice({ kind: 'info', text: 'Audio deleted · transcript kept.' });
  };

  const handleDeleteMemory = async () => {
    setMenuOpen(false);
    stopAndReleasePlayer();
    await service.deleteMemory(memory.id);
    await refreshAll();
    closeMemoryDetail();
    showToast('Memory deleted');
  };

  const handleRelationDecision = async (relId: string, decision: 'accepted' | 'rejected') => {
    if (Platform.OS !== 'web') {
      Haptics.selectionAsync().catch(() => {});
    }
    await service.reviewRelation(relId, decision);
    await refreshAll();
    await load(memory.id);
  };

  const handleToggleLinkedTask = async (task: TaskItem) => {
    const next = task.status === 'completed' ? 'todo' : 'completed';
    await service.updateTaskStatus(task.id, next);
    await refreshAll();
  };

  const waveBars =
    audio && audio.waveformSamples.length >= 16
      ? audio.waveformSamples.slice(0, 22)
      : [0.3, 0.5, 0.7, 0.4, 0.85, 0.6, 0.35, 0.5, 0.9, 0.5, 0.4, 0.75, 0.55, 0.3, 0.45, 0.6, 0.35, 0.25];

  return (
    <Modal
      visible={Boolean(selectedMemoryId)}
      animationType="slide"
      presentationStyle="pageSheet"
      onRequestClose={closeMemoryDetail}
    >
      <View
        style={[
          styles.screen,
          {
            backgroundColor: c.bg,
            paddingTop: Math.max(insets.top + 8, Platform.OS === 'android' ? 44 : 16),
          },
        ]}
      >
        {/* Minimal Editorial Top Bar: Back | Category Pill | Overflow ... */}
        <View style={styles.topBar}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Back"
            onPress={closeMemoryDetail}
            hitSlop={10}
            style={styles.topIconBtn}
          >
            <Ionicons name="arrow-back" size={22} color={c.textPrimary} />
          </Pressable>

          <Pressable
            onPress={() => setCategoryPickerOpen((v) => !v)}
            style={[styles.centerPill, { backgroundColor: c.surfaceElevated }]}
          >
            <Text style={[styles.centerPillText, { color: c.textSecondary, fontFamily: f.sansMedium }]}>
              {categoryDraft.charAt(0).toUpperCase() + categoryDraft.slice(1)} ·{' '}
              {memory.processingOrigin === 'cloud-opt-in'
                ? 'Cloud'
                : memory.processingOrigin === 'local-model'
                  ? 'On-device AI'
                  : 'On-device'}
            </Text>
          </Pressable>

          <Pressable
            accessibilityRole="button"
            accessibilityLabel="More options"
            onPress={() => setMenuOpen((v) => !v)}
            hitSlop={10}
            style={styles.topIconBtn}
          >
            <Ionicons name="ellipsis-horizontal" size={22} color={c.textPrimary} />
          </Pressable>
        </View>

        {/* Quiet Overflow Popover (Destructive options tucked out of sight!) */}
        {menuOpen && (
          <View
            style={[
              styles.overflowMenu,
              CARD_SHADOW,
              { backgroundColor: c.surface, borderColor: c.border },
            ]}
          >
            <Pressable
              onPress={() => {
                setMenuOpen(false);
                setCategoryPickerOpen((v) => !v);
              }}
              style={styles.menuItem}
            >
              <Ionicons name="pricetag-outline" size={16} color={c.textPrimary} />
              <Text style={[styles.menuText, { color: c.textPrimary, fontFamily: f.sansMedium }]}>
                Change category
              </Text>
            </Pressable>
            {canRetranscribeAudio && (
              <Pressable
                onPress={() => handleRegenerate(true)}
                disabled={isProcessingNow}
                style={[styles.menuItem, isProcessingNow && { opacity: 0.45 }]}
              >
                <Ionicons name="refresh-outline" size={16} color={c.accent} />
                <Text style={[styles.menuText, { color: c.textPrimary, fontFamily: f.sansMedium }]}>
                  Regenerate from audio
                </Text>
              </Pressable>
            )}
            <Pressable
              onPress={() => handleRegenerate(false)}
              disabled={isProcessingNow}
              style={[styles.menuItem, isProcessingNow && { opacity: 0.45 }]}
            >
              <Ionicons name="sparkles-outline" size={16} color={c.accent} />
              <Text style={[styles.menuText, { color: c.textPrimary, fontFamily: f.sansMedium }]}>
                {canRetranscribeAudio ? 'Re-analyze text only' : 'Regenerate title & tasks'}
              </Text>
            </Pressable>
            {audio && audio.deletedAt === null && (
              <Pressable onPress={handleDeleteAudioOnly} style={styles.menuItem}>
                <Ionicons name="volume-mute-outline" size={16} color={c.terracotta} />
                <Text style={[styles.menuText, { color: c.terracotta, fontFamily: f.sansMedium }]}>
                  Delete audio only
                </Text>
              </Pressable>
            )}
            <Pressable onPress={handleDeleteMemory} style={styles.menuItem}>
              <Ionicons name="trash-outline" size={16} color={c.danger} />
              <Text style={[styles.menuText, { color: c.danger, fontFamily: f.sansMedium }]}>
                Delete memory
              </Text>
            </Pressable>
          </View>
        )}

        <ScrollView
          contentContainerStyle={styles.body}
          showsVerticalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
        >
          {/* Optional Category Picker Strip */}
          {categoryPickerOpen && (
            <View style={styles.catWrap}>
              {MEMORY_CATEGORIES.map((cat) => {
                const active = categoryDraft === cat;
                return (
                  <Pressable
                    key={cat}
                    onPress={async () => {
                      setCategoryDraft(cat);
                      setCategoryPickerOpen(false);
                      const outcome = await service.editMemoryWithLearning(memory.id, {
                        category: cat,
                      });
                      await refreshAll();
                      await load(memory.id);
                      if (outcome.sync.shouldSuggestRegenerate && outcome.sync.regeneratePrompt) {
                        setRegenerateSuggestion({ prompt: outcome.sync.regeneratePrompt });
                      }
                    }}
                    style={[
                      styles.catPill,
                      { backgroundColor: active ? c.accent : c.surfaceElevated },
                    ]}
                  >
                    <Text
                      style={[
                        styles.catText,
                        { color: active ? c.accentText : c.textPrimary, fontFamily: f.sansMedium },
                      ]}
                    >
                      {cat}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          )}

          {/* Inline Notice */}
          {inlineNotice && (
            <View
              style={[
                styles.noticePill,
                {
                  backgroundColor:
                    inlineNotice.kind === 'error'
                      ? c.dangerSoft
                      : inlineNotice.kind === 'success'
                        ? c.successSoft
                        : c.surfaceElevated,
                },
              ]}
            >
              <Text
                style={[
                  styles.noticeText,
                  {
                    color:
                      inlineNotice.kind === 'error'
                        ? c.danger
                        : inlineNotice.kind === 'success'
                          ? c.success
                          : c.textSecondary,
                    fontFamily: f.sansMedium,
                  },
                ]}
              >
                {inlineNotice.text}
              </Text>
            </View>
          )}

          {/* Editorial Title + Quiet Timestamp */}
          <View style={styles.titleBlock}>
            <TextInput
              value={titleDraft}
              onChangeText={setTitleDraft}
              multiline
              style={[
                styles.editorialTitle,
                { color: c.textPrimary, fontFamily: f.serifMedium },
              ]}
            />
            <Text style={[styles.timestamp, { color: c.textSecondary, fontFamily: f.sansRegular }]}>
              Captured{' '}
              {new Date(memory.createdAt).toLocaleDateString('en-US', {
                month: 'short',
                day: 'numeric',
              })}{' '}
              ·{' '}
              {new Date(memory.createdAt).toLocaleTimeString('en-US', {
                hour: 'numeric',
                minute: '2-digit',
              })}
            </Text>
          </View>

          {/* Compact Tactile Audio Player Pill */}
          {audio && audio.deletedAt === null && (
            <View
              style={[
                styles.audioPill,
                CARD_SHADOW,
                { backgroundColor: c.surface, borderColor: c.border },
              ]}
            >
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={isPlaying ? 'Pause audio' : 'Play audio'}
                onPress={handleTogglePlay}
                style={[styles.playCircle, { backgroundColor: c.accent }]}
              >
                <Ionicons
                  name={isPlaying ? 'pause' : 'play'}
                  size={17}
                  color={c.accentText}
                />
              </Pressable>

              <View style={styles.miniWaveRow}>
                {waveBars.map((v, i) => (
                  <View
                    key={i}
                    style={[
                      styles.miniBar,
                      {
                        height: Math.max(6, Math.round(v * 26)),
                        backgroundColor: i < 6 || isPlaying ? c.accent : c.borderStrong,
                      },
                    ]}
                  />
                ))}
              </View>

              <Text style={[styles.audioDur, { color: c.textSecondary, fontFamily: f.sansMedium }]}>
                {formatSecs(audio.durationMs)}
              </Text>
            </View>
          )}

          {/* One-tap Regenerate Pill for voice notes with preserved audio */}
          {canRetranscribeAudio && (
            <View style={styles.audioActionRow}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Regenerate transcription, title, and tasks from audio"
                onPress={() => handleRegenerate(true)}
                disabled={isProcessingNow}
                style={[
                  styles.regenPill,
                  {
                    backgroundColor: c.surfaceElevated,
                    borderColor: c.border,
                    opacity: isProcessingNow ? 0.55 : 1,
                  },
                ]}
              >
                {isProcessingNow ? (
                  <ActivityIndicator size="small" color={c.accent} />
                ) : (
                  <Ionicons name="refresh-outline" size={15} color={c.accent} />
                )}
                <Text
                  style={[
                    styles.regenPillText,
                    { color: c.textPrimary, fontFamily: f.sansMedium },
                  ]}
                >
                  {isProcessingNow ? 'Regenerating…' : 'Regenerate'}
                </Text>
              </Pressable>
            </View>
          )}

          {/* Background Processing Banner (Non-blocking voice transcription / LLM classification) */}
          {(memory.processingStatus === 'transcribing' ||
            memory.processingStatus === 'extracting') && (
            <View
              style={[
                styles.noticePill,
                {
                  backgroundColor: c.accentSoft,
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: 10,
                },
              ]}
            >
              <ActivityIndicator size="small" color={c.accent} />
              <Text style={[styles.noticeText, { color: c.accent, fontFamily: f.sansMedium }]}>
                {memory.processingStatus === 'transcribing'
                  ? 'Transcribing audio on-device…'
                  : 'Organizing and classifying on-device…'}
              </Text>
            </View>
          )}

          {/* Pending / Failed Processing Block (Only shown when needed) */}
          {memory.processingStatus === 'failed' && (
            <View
              style={[
                styles.retryCard,
                { backgroundColor: c.terracottaSoft, borderColor: c.border },
              ]}
            >
              <Text style={[styles.retrySub, { color: c.textSecondary, fontFamily: f.sansRegular }]}>
                {memory.processingError ?? 'Audio saved safely. Add a note or retry transcription.'}
              </Text>
              <TextInput
                value={retryTranscript}
                onChangeText={setRetryTranscript}
                placeholder="Type transcript to process now…"
                placeholderTextColor={c.textMuted}
                multiline
                style={[
                  styles.retryInput,
                  { backgroundColor: c.surface, borderColor: c.border, color: c.textPrimary, fontFamily: f.sansRegular },
                ]}
              />
              <Pressable
                onPress={handleRetry}
                disabled={retrying}
                style={[styles.retryBtn, { backgroundColor: c.accent }]}
              >
                {retrying && <ActivityIndicator size="small" color={c.accentText} />}
                <Text style={[styles.retryBtnText, { color: c.accentText, fontFamily: f.sansSemiBold }]}>
                  {retrying
                    ? 'Processing…'
                    : retryTranscript.trim()
                      ? 'Process'
                      : 'Retry transcription'}
                </Text>
              </Pressable>
            </View>
          )}

          {/* Adaptive Companion Micro-Widgets (Checklists, Recurring Schedules, Timers) */}
          <NoteWidgetsSection
            memory={memory}
            theme={theme}
            service={service}
            onMutated={async (msg) => {
              await refreshAll();
              await load(memory.id);
              if (msg) showToast(msg);
            }}
          />

          {/* Spacious Editable Transcript Prose */}
          <TextInput
            value={contentDraft}
            onChangeText={setContentDraft}
            multiline
            placeholder="Write or refine your note…"
            placeholderTextColor={c.textMuted}
            style={[
              styles.proseBody,
              { color: c.textPrimary, fontFamily: f.sansRegular },
            ]}
          />

          {/* Show Save Pill ONLY when user edited text */}
          {isDirty && (
            <Pressable
              onPress={handleSaveEdits}
              style={[styles.saveEditsPill, { backgroundColor: c.accent }]}
            >
              <Text style={[styles.saveEditsText, { color: c.accentText, fontFamily: f.sansSemiBold }]}>
                Save changes
              </Text>
            </Pressable>
          )}

          {/* Smart Re-analyze Suggestion Banner (shown only on schedule/list/category/major edits) */}
          {regenerateSuggestion && !isProcessingNow && (
            <View
              style={[
                styles.nounCard,
                { backgroundColor: c.accentSoft, borderColor: c.border },
              ]}
            >
              <View style={styles.nounCardTop}>
                <Ionicons name="sparkles-outline" size={15} color={c.accent} />
                <Text
                  style={[
                    styles.nounCardText,
                    { color: c.textPrimary, fontFamily: f.sansMedium },
                  ]}
                >
                  {regenerateSuggestion.prompt}
                </Text>
              </View>
              <View style={styles.nounActionRow}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Re-analyze tasks and reminders"
                  onPress={() => handleRegenerate(false)}
                  style={[styles.nounChipBtn, { backgroundColor: c.accent }]}
                >
                  <Text
                    style={[
                      styles.nounChipBtnText,
                      { color: c.accentText, fontFamily: f.sansSemiBold },
                    ]}
                  >
                    Re-analyze
                  </Text>
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Dismiss re-analyze suggestion"
                  onPress={() => setRegenerateSuggestion(null)}
                  style={[styles.nounChipBtn, { backgroundColor: c.surface }]}
                >
                  <Text
                    style={[
                      styles.nounChipBtnText,
                      { color: c.textSecondary, fontFamily: f.sansMedium },
                    ]}
                  >
                    Not now
                  </Text>
                </Pressable>
              </View>
            </View>
          )}

          {/* Passive Learning Feedback Banner (Learned noun + Undo + optional retroactive ripple fix) */}
          {learnedBanner && learnedBanner.updates.length > 0 && (
            <View
              style={[
                styles.nounCard,
                { backgroundColor: c.successSoft, borderColor: c.border },
              ]}
            >
              <View style={styles.nounCardTop}>
                <Ionicons name="sparkles-outline" size={15} color={c.success} />
                <Text
                  style={[
                    styles.nounCardText,
                    { color: c.textPrimary, fontFamily: f.sansMedium },
                  ]}
                >
                  Learned “{learnedBanner.updates.map((u) => u.canonical).join(', ')}” for future
                  captures
                </Text>
              </View>
              <View style={styles.nounActionRow}>
                {learnedBanner.matchingOtherMemoryIds.length > 0 && (
                  <Pressable
                    onPress={handleRippleFixLearned}
                    style={[styles.nounChipBtn, { backgroundColor: c.accent }]}
                  >
                    <Text
                      style={[
                        styles.nounChipBtnText,
                        { color: c.accentText, fontFamily: f.sansSemiBold },
                      ]}
                    >
                      Fix {learnedBanner.matchingOtherMemoryIds.length} older note
                      {learnedBanner.matchingOtherMemoryIds.length === 1 ? '' : 's'}
                    </Text>
                  </Pressable>
                )}
                <Pressable
                  onPress={handleUndoLearned}
                  style={[styles.nounChipBtn, { backgroundColor: c.surface }]}
                >
                  <Text
                    style={[
                      styles.nounChipBtnText,
                      { color: c.textSecondary, fontFamily: f.sansMedium },
                    ]}
                  >
                    Undo
                  </Text>
                </Pressable>
              </View>
            </View>
          )}

          {/* Inline Proper-Noun Auto-Fix & "Did you mean?" Chips */}
          {(memory.nounCorrections ?? [])
            .filter((nc) => nc.status === 'auto_applied' || nc.status === 'suggested')
            .map((nc) =>
              nc.status === 'auto_applied' ? (
                <View
                  key={nc.id}
                  style={[
                    styles.autoFixPill,
                    { backgroundColor: c.surfaceElevated, borderColor: c.border },
                  ]}
                >
                  <Ionicons name="checkmark-circle-outline" size={15} color={c.accent} />
                  <Text
                    style={[
                      styles.autoFixText,
                      { color: c.textSecondary, fontFamily: f.sansRegular },
                    ]}
                  >
                    Fixed “{nc.original}” → “{nc.corrected}”
                  </Text>
                  <Pressable
                    onPress={() => handleResolveNounCorrection(nc, 'revert')}
                    hitSlop={6}
                  >
                    <Text
                      style={[
                        styles.autoFixAction,
                        { color: c.accent, fontFamily: f.sansSemiBold },
                      ]}
                    >
                      Revert
                    </Text>
                  </Pressable>
                </View>
              ) : (
                <View
                  key={nc.id}
                  style={[
                    styles.nounCard,
                    { backgroundColor: c.terracottaSoft, borderColor: c.border },
                  ]}
                >
                  <View style={styles.nounCardTop}>
                    <Ionicons name="help-circle-outline" size={16} color={c.terracotta} />
                    <Text
                      style={[
                        styles.nounCardText,
                        { color: c.textPrimary, fontFamily: f.sansMedium },
                      ]}
                    >
                      Did you mean{' '}
                      {(nc.candidates && nc.candidates.length > 0
                        ? nc.candidates
                        : [nc.corrected]
                      )
                        .map((cand) => `“${cand}”`)
                        .join(' or ')}{' '}
                      instead of “{nc.original}”?
                    </Text>
                  </View>
                  <View style={styles.nounActionRow}>
                    {(nc.candidates && nc.candidates.length > 0
                      ? nc.candidates
                      : [nc.corrected]
                    ).map((cand) => (
                      <Pressable
                        key={cand}
                        onPress={() => handleResolveNounCorrection(nc, 'accept', cand)}
                        style={[styles.nounChipBtn, { backgroundColor: c.accent }]}
                      >
                        <Text
                          style={[
                            styles.nounChipBtnText,
                            { color: c.accentText, fontFamily: f.sansSemiBold },
                          ]}
                        >
                          Use “{cand}”
                        </Text>
                      </Pressable>
                    ))}
                    <Pressable
                      onPress={() => handleResolveNounCorrection(nc, 'dismiss')}
                      style={[styles.nounChipBtn, { backgroundColor: c.surface }]}
                    >
                      <Text
                        style={[
                          styles.nounChipBtnText,
                          { color: c.textSecondary, fontFamily: f.sansMedium },
                        ]}
                      >
                        Keep “{nc.original}”
                      </Text>
                    </Pressable>
                  </View>
                </View>
              )
            )}

          {/* Original unmodified quote (only if user edited transcript) */}
          {memory.rawText.length > 0 && memory.rawText !== memory.content && (
            <View style={[styles.originalNoteBox, { borderLeftColor: c.borderStrong }]}>
              <Text style={[styles.originalLabel, { color: c.textMuted, fontFamily: f.sansMedium }]}>
                Original capture
              </Text>
              <Text style={[styles.originalText, { color: c.textSecondary, fontFamily: f.sansRegular }]}>
                “{memory.rawText}”
              </Text>
            </View>
          )}

          {/* Compact "Muki found" Footer */}
          {(linkedTasks.length > 0 || activeRelations.length > 0) && (
            <View style={styles.foundSection}>
              <Text style={[styles.foundLabel, { color: c.textSecondary, fontFamily: f.sansMedium }]}>
                Muki found
              </Text>

              {linkedTasks.map((task) => {
                const done = task.status === 'completed';
                return (
                  <Pressable
                    key={task.id}
                    onPress={() => handleToggleLinkedTask(task)}
                    style={[
                      styles.foundCard,
                      { backgroundColor: c.surface, borderColor: c.border },
                    ]}
                  >
                    <View
                      style={[
                        styles.foundCircle,
                        {
                          borderColor: done ? c.success : c.accent,
                          backgroundColor: done ? c.success : 'transparent',
                        },
                      ]}
                    >
                      {done && <Ionicons name="checkmark" size={12} color="#FFFFFF" />}
                    </View>
                    <Text
                      style={[
                        styles.foundText,
                        {
                          color: done ? c.textMuted : c.textPrimary,
                          textDecorationLine: done ? 'line-through' : 'none',
                          fontFamily: f.sansMedium,
                        },
                      ]}
                    >
                      {task.title}
                      {task.dueDate ? ` · ${task.dueDate}` : ''}
                    </Text>
                  </Pressable>
                );
              })}

              {activeRelations.map((rel) => {
                const otherId =
                  rel.sourceMemoryId === memory.id ? rel.targetMemoryId : rel.sourceMemoryId;
                const other = memories.find((m) => m.id === otherId);
                if (!other) return null;
                return (
                  <View
                    key={rel.id}
                    style={[
                      styles.foundCard,
                      { backgroundColor: c.surface, borderColor: c.border },
                    ]}
                  >
                    <Text
                      numberOfLines={1}
                      style={[styles.foundText, { color: c.textPrimary, fontFamily: f.sansMedium }]}
                    >
                      {rel.status === 'accepted'
                        ? `Linked: ${other.title}`
                        : `Link to ${other.title}?`}
                    </Text>
                    <View style={styles.relActions}>
                      {rel.status === 'suggested' && (
                        <Pressable
                          accessibilityLabel="Accept link"
                          onPress={() => handleRelationDecision(rel.id, 'accepted')}
                          style={[styles.circleAction, { backgroundColor: c.successSoft }]}
                        >
                          <Ionicons name="checkmark" size={15} color={c.success} />
                        </Pressable>
                      )}
                      <Pressable
                        accessibilityLabel="Reject link"
                        onPress={() => handleRelationDecision(rel.id, 'rejected')}
                        style={[styles.circleAction, { backgroundColor: c.surfaceElevated }]}
                      >
                        <Ionicons name="close" size={15} color={c.textSecondary} />
                      </Pressable>
                    </View>
                  </View>
                );
              })}
            </View>
          )}
        </ScrollView>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    paddingTop: Platform.OS === 'android' ? 16 : 12,
  },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 20,
    paddingVertical: 12,
  },
  topIconBtn: {
    padding: 6,
  },
  centerPill: {
    paddingVertical: 6,
    paddingHorizontal: 14,
    borderRadius: 999,
  },
  centerPillText: {
    fontSize: 12,
  },
  overflowMenu: {
    position: 'absolute',
    top: 96,
    right: 20,
    borderRadius: 16,
    borderWidth: 1,
    paddingVertical: 6,
    minWidth: 190,
    zIndex: 30,
  },
  menuItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 11,
    paddingHorizontal: 16,
  },
  menuText: {
    fontSize: 14,
  },
  body: {
    paddingHorizontal: 24,
    paddingTop: 12,
    paddingBottom: 48,
    gap: 20,
    maxWidth: 580,
    width: '100%',
    alignSelf: 'center',
  },
  catWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  catPill: {
    paddingVertical: 6,
    paddingHorizontal: 12,
    borderRadius: 999,
  },
  catText: {
    fontSize: 12,
    textTransform: 'capitalize',
  },
  noticePill: {
    paddingVertical: 10,
    paddingHorizontal: 14,
    borderRadius: 12,
  },
  noticeText: {
    fontSize: 13,
  },
  titleBlock: {
    gap: 6,
  },
  editorialTitle: {
    fontSize: 30,
    lineHeight: 36,
    letterSpacing: -0.5,
    padding: 0,
  },
  timestamp: {
    fontSize: 13,
  },
  audioPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    borderRadius: 999,
    borderWidth: 1,
    paddingVertical: 10,
    paddingHorizontal: 12,
    paddingRight: 18,
  },
  playCircle: {
    width: 40,
    height: 40,
    borderRadius: 99,
    alignItems: 'center',
    justifyContent: 'center',
  },
  miniWaveRow: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 3,
    height: 28,
  },
  miniBar: {
    width: 3,
    borderRadius: 99,
  },
  audioDur: {
    fontSize: 13,
    fontVariant: ['tabular-nums'],
  },
  audioActionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end',
    marginTop: -10,
  },
  regenPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingVertical: 7,
    paddingHorizontal: 14,
    borderRadius: 999,
    borderWidth: 1,
  },
  regenPillText: {
    fontSize: 12,
  },
  retryCard: {
    borderRadius: 16,
    borderWidth: 1,
    padding: 14,
    gap: 10,
  },
  retrySub: {
    fontSize: 13,
    lineHeight: 19,
  },
  retryInput: {
    borderWidth: 1,
    borderRadius: 12,
    padding: 10,
    fontSize: 14,
  },
  retryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    alignSelf: 'flex-start',
    paddingVertical: 9,
    paddingHorizontal: 16,
    borderRadius: 999,
  },
  retryBtnText: {
    fontSize: 13,
  },
  proseBody: {
    fontSize: 17,
    lineHeight: 28,
    minHeight: 110,
    textAlignVertical: 'top',
    padding: 0,
  },
  saveEditsPill: {
    alignSelf: 'flex-start',
    paddingVertical: 9,
    paddingHorizontal: 18,
    borderRadius: 999,
  },
  saveEditsText: {
    fontSize: 13,
  },
  autoFixPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    alignSelf: 'flex-start',
    paddingVertical: 7,
    paddingHorizontal: 12,
    borderRadius: 999,
    borderWidth: 1,
  },
  autoFixText: {
    fontSize: 12.5,
  },
  autoFixAction: {
    fontSize: 12.5,
  },
  nounCard: {
    borderRadius: 16,
    borderWidth: 1,
    padding: 13,
    gap: 10,
  },
  nounCardTop: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  nounCardText: {
    flex: 1,
    fontSize: 13.5,
    lineHeight: 19,
  },
  nounActionRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  nounChipBtn: {
    paddingVertical: 7,
    paddingHorizontal: 13,
    borderRadius: 999,
  },
  nounChipBtnText: {
    fontSize: 12.5,
  },
  originalNoteBox: {
    borderLeftWidth: 2,
    paddingLeft: 12,
    gap: 3,
  },
  originalLabel: {
    fontSize: 11,
  },
  originalText: {
    fontSize: 13,
    lineHeight: 19,
  },
  foundSection: {
    marginTop: 12,
    gap: 10,
  },
  foundLabel: {
    fontSize: 13,
  },
  foundCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    borderRadius: 16,
    borderWidth: 1,
    paddingVertical: 14,
    paddingHorizontal: 16,
  },
  foundCircle: {
    width: 20,
    height: 20,
    borderRadius: 99,
    borderWidth: 1.75,
    alignItems: 'center',
    justifyContent: 'center',
  },
  foundText: {
    flex: 1,
    fontSize: 14,
    lineHeight: 20,
  },
  relActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  circleAction: {
    width: 32,
    height: 32,
    borderRadius: 99,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
