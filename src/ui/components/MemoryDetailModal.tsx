import React, { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { AudioPlayer, createAudioPlayer, setAudioModeAsync } from 'expo-audio';
import {
  AudioAsset,
  MEMORY_CATEGORIES,
  Memory,
  MemoryCategory,
  MemoryRelation,
} from '../../core/domain/types';
import { useMuki } from '../context/MukiContext';

export function MemoryDetailModal() {
  const {
    selectedMemoryId,
    closeMemoryDetail,
    service,
    memories,
    theme,
    refreshAll,
    showToast,
  } = useMuki();

  const [memory, setMemory] = useState<Memory | null>(null);
  const [audio, setAudio] = useState<AudioAsset | null>(null);
  const [relations, setRelations] = useState<readonly MemoryRelation[]>([]);
  const [titleDraft, setTitleDraft] = useState('');
  const [contentDraft, setContentDraft] = useState('');
  const [categoryDraft, setCategoryDraft] = useState<MemoryCategory>('note');
  const [retryTranscript, setRetryTranscript] = useState('');
  const [isPlaying, setIsPlaying] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const [inlineFeedback, setInlineFeedback] = useState<{
    kind: 'info' | 'error' | 'success';
    text: string;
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

  useEffect(() => {
    stopAndReleasePlayer();
    setInlineFeedback(null);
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

  if (!selectedMemoryId || !memory) return null;

  const c = theme.colors;

  const handleTogglePlay = async () => {
    if (!audio || audio.deletedAt !== null) return;

    if (isPlaying && playerRef.current) {
      playerRef.current.pause();
      setIsPlaying(false);
      return;
    }

    if (!audio.uri || audio.uri.startsWith('local://')) {
      setInlineFeedback({
        kind: 'info',
        text: 'This older recording was captured before native audio recording was enabled. Record a new voice note to play it back.',
      });
      return;
    }

    try {
      await setAudioModeAsync({ allowsRecording: false, playsInSilentMode: true });
      if (!playerRef.current) {
        const player = createAudioPlayer(audio.uri);
        player.addListener('playbackStatusUpdate', (st) => {
          if (st.didJustFinish) {
            setIsPlaying(false);
          }
        });
        playerRef.current = player;
      }
      await playerRef.current.seekTo(0);
      playerRef.current.play();
      setIsPlaying(true);
      setInlineFeedback(null);
    } catch (err) {
      setInlineFeedback({
        kind: 'error',
        text: err instanceof Error ? `Playback error: ${err.message}` : 'Could not play audio file.',
      });
      setIsPlaying(false);
    }
  };

  const handleSave = async () => {
    try {
      await service.editMemory(memory.id, {
        title: titleDraft,
        content: contentDraft || memory.content || 'Untitled note',
        category: categoryDraft,
        needsReview: false,
      });
      await refreshAll();
      await load(memory.id);
      setInlineFeedback({ kind: 'success', text: 'Changes saved locally.' });
      showToast('Memory updated');
    } catch (err) {
      setInlineFeedback({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Update failed',
      });
    }
  };

  const handleRetry = async () => {
    if (retrying) return;
    setRetrying(true);
    setInlineFeedback({
      kind: 'info',
      text: retryTranscript.trim()
        ? 'Extracting tasks, reminders, and people locally…'
        : 'Contacting local Whisper transcription engine…',
    });
    try {
      const res = await service.retryProcessing(
        memory.id,
        retryTranscript.trim() || undefined
      );
      await refreshAll();
      await load(memory.id);
      if (res.memory.processingStatus === 'processed') {
        const parts: string[] = [`Categorized as ${res.memory.category}`];
        if (res.tasks.length > 0) parts.push(`${res.tasks.length} task`);
        if (res.reminders.length > 0) parts.push(`${res.reminders.length} reminder`);
        setInlineFeedback({
          kind: 'success',
          text: `Processed locally: ${parts.join(' · ')}.`,
        });
        showToast('Processed successfully');
      } else {
        setInlineFeedback({
          kind: 'error',
          text:
            res.memory.processingError ??
            'Local Whisper server is not running yet. Run "npm run stt" on your PC or type a transcript above.',
        });
      }
    } catch (err) {
      setInlineFeedback({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Retry failed.',
      });
    } finally {
      setRetrying(false);
    }
  };

  const handleDeleteAudioOnly = async () => {
    stopAndReleasePlayer();
    await service.deleteAudioOnly(memory.id);
    await refreshAll();
    await load(memory.id);
    setInlineFeedback({ kind: 'info', text: 'Original audio deleted. Transcript preserved.' });
    showToast('Original audio deleted · transcript kept');
  };

  const handleDeleteMemory = async () => {
    stopAndReleasePlayer();
    await service.deleteMemory(memory.id);
    await refreshAll();
    closeMemoryDetail();
    showToast('Memory permanently deleted');
  };

  const handleRelationDecision = async (relId: string, decision: 'accepted' | 'rejected') => {
    await service.reviewRelation(relId, decision);
    await refreshAll();
    await load(memory.id);
    setInlineFeedback({
      kind: 'success',
      text: decision === 'accepted' ? 'Connection confirmed.' : 'Connection rejected.',
    });
  };

  return (
    <Modal
      visible={Boolean(selectedMemoryId)}
      transparent
      animationType="fade"
      onRequestClose={closeMemoryDetail}
    >
      <View style={[styles.backdrop, { backgroundColor: c.overlayBackdrop }]}>
        <Pressable style={StyleSheet.absoluteFill} onPress={closeMemoryDetail} />
        <View style={[styles.sheet, { backgroundColor: c.surface, borderColor: c.border }]}>
          <View style={styles.header}>
            <View style={{ flex: 1 }}>
              <Text style={[styles.eyebrow, { color: c.textMuted }]}>
                {memory.modality === 'voice' ? 'VOICE MEMORY' : 'TEXT MEMORY'} ·{' '}
                {memory.processingOrigin === 'cloud-opt-in' ? 'CLOUD (OPT-IN)' : 'LOCAL OFFLINE'}
                {memory.isDemoData ? ' · SAMPLE' : ''}
              </Text>
              <Text style={[styles.timestamp, { color: c.textSecondary }]}>
                {new Date(memory.createdAt).toLocaleString()}
              </Text>
            </View>
            <Pressable onPress={closeMemoryDetail} style={{ padding: 6 }}>
              <Ionicons name="close" size={22} color={c.textSecondary} />
            </Pressable>
          </View>

          <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={styles.body}>
            {/* Inline visible feedback banner (never hidden behind Modal!) */}
            {inlineFeedback && (
              <View
                style={[
                  styles.card,
                  {
                    backgroundColor:
                      inlineFeedback.kind === 'error'
                        ? c.dangerSoft
                        : inlineFeedback.kind === 'success'
                          ? c.successSoft
                          : c.accentSoft,
                    borderColor:
                      inlineFeedback.kind === 'error'
                        ? c.danger
                        : inlineFeedback.kind === 'success'
                          ? c.success
                          : c.accent,
                  },
                ]}
              >
                <Text
                  style={[
                    styles.bodySmall,
                    {
                      color:
                        inlineFeedback.kind === 'error'
                          ? c.danger
                          : inlineFeedback.kind === 'success'
                            ? c.success
                            : c.accent,
                      fontWeight: '600',
                    },
                  ]}
                >
                  {inlineFeedback.text}
                </Text>
              </View>
            )}

            {/* Original audio bar */}
            {audio && (
              <View style={[styles.card, { backgroundColor: c.surfaceElevated, borderColor: c.border }]}>
                <View style={styles.rowBetween}>
                  <View style={styles.rowGap}>
                    <Ionicons name="musical-notes-outline" size={16} color={c.accent} />
                    <Text style={[styles.cardTitle, { color: c.textPrimary }]}>
                      Original Audio ({Math.round(audio.durationMs / 1000)}s)
                    </Text>
                  </View>
                  {audio.deletedAt === null ? (
                    <View style={styles.rowGap}>
                      <Pressable
                        onPress={handleTogglePlay}
                        style={[styles.smallChip, { backgroundColor: c.accentSoft }]}
                      >
                        <Ionicons
                          name={isPlaying ? 'pause' : 'play'}
                          size={13}
                          color={c.accent}
                        />
                        <Text style={[styles.smallChipText, { color: c.accent }]}>
                          {isPlaying ? 'Pause' : 'Play'}
                        </Text>
                      </Pressable>
                      <Pressable
                        onPress={handleDeleteAudioOnly}
                        style={[styles.smallChip, { backgroundColor: c.dangerSoft }]}
                      >
                        <Text style={[styles.smallChipText, { color: c.danger }]}>
                          Delete Audio Only
                        </Text>
                      </Pressable>
                    </View>
                  ) : (
                    <Text style={[styles.mutedSmall, { color: c.textMuted }]}>
                      Audio deleted · transcript preserved
                    </Text>
                  )}
                </View>
              </View>
            )}

            {/* Failed processing retry block */}
            {memory.processingStatus === 'failed' && (
              <View style={[styles.card, { backgroundColor: c.warningSoft, borderColor: c.warning }]}>
                <Text style={[styles.cardTitle, { color: c.warning }]}>
                  Processing Pending Retry
                </Text>
                <Text style={[styles.bodySmall, { color: c.textSecondary }]}>
                  {memory.processingError ??
                    'Your original audio is saved safely. Start local Whisper ("npm run stt") and tap Retry, or type the transcript below.'}
                </Text>
                <TextInput
                  value={retryTranscript}
                  onChangeText={setRetryTranscript}
                  placeholder="Optional: type transcript to process offline right now…"
                  placeholderTextColor={c.textMuted}
                  multiline
                  style={[
                    styles.input,
                    { backgroundColor: c.surface, borderColor: c.border, color: c.textPrimary },
                  ]}
                />
                <Pressable
                  onPress={handleRetry}
                  disabled={retrying}
                  style={[
                    styles.primaryBtn,
                    {
                      backgroundColor: c.accent,
                      alignSelf: 'flex-start',
                      flexDirection: 'row',
                      alignItems: 'center',
                      gap: 8,
                      opacity: retrying ? 0.7 : 1,
                    },
                  ]}
                >
                  {retrying && <ActivityIndicator size="small" color={c.accentText} />}
                  <Text style={[styles.primaryBtnText, { color: c.accentText }]}>
                    {retrying
                      ? 'Processing…'
                      : retryTranscript.trim()
                        ? 'Process Transcript'
                        : 'Retry Auto-Transcription'}
                  </Text>
                </Pressable>
              </View>
            )}

            {/* Title */}
            <View style={styles.field}>
              <Text style={[styles.label, { color: c.textSecondary }]}>Title</Text>
              <TextInput
                value={titleDraft}
                onChangeText={setTitleDraft}
                style={[
                  styles.input,
                  { backgroundColor: c.bg, borderColor: c.border, color: c.textPrimary },
                ]}
              />
            </View>

            {/* Editable Transcript / Content */}
            <View style={styles.field}>
              <Text style={[styles.label, { color: c.textSecondary }]}>
                Transcript / Note (Editable)
              </Text>
              <TextInput
                value={contentDraft}
                onChangeText={setContentDraft}
                multiline
                style={[
                  styles.input,
                  styles.multiline,
                  { backgroundColor: c.bg, borderColor: c.border, color: c.textPrimary },
                ]}
              />
            </View>

            {/* Distinction: Immutable Original Capture vs AI Summary */}
            {memory.rawText.length > 0 && memory.rawText !== memory.content && (
              <View style={[styles.card, { backgroundColor: c.bg, borderColor: c.border }]}>
                <Text style={[styles.label, { color: c.textMuted }]}>
                  Original Captured Words (Unmodified)
                </Text>
                <Text style={[styles.bodySmall, { color: c.textSecondary }]}>
                  “{memory.rawText}”
                </Text>
              </View>
            )}

            {memory.aiSummary && (
              <View style={[styles.card, { backgroundColor: c.accentSoft, borderColor: c.border }]}>
                <Text style={[styles.label, { color: c.accent }]}>
                  AI Inferred Summary (
                  {memory.categorySource === 'user' ? 'Category verified by you' : 'Auto-categorized'})
                </Text>
                <Text style={[styles.bodySmall, { color: c.textPrimary }]}>
                  {memory.aiSummary}
                </Text>
              </View>
            )}

            {/* Category selector */}
            <View style={styles.field}>
              <Text style={[styles.label, { color: c.textSecondary }]}>Category</Text>
              <View style={styles.categoryWrap}>
                {MEMORY_CATEGORIES.map((cat) => {
                  const selected = categoryDraft === cat;
                  return (
                    <Pressable
                      key={cat}
                      onPress={() => setCategoryDraft(cat)}
                      style={[
                        styles.catChip,
                        {
                          backgroundColor: selected ? c.accent : c.surfaceElevated,
                          borderColor: selected ? c.accent : c.border,
                        },
                      ]}
                    >
                      <Text
                        style={[
                          styles.catChipText,
                          { color: selected ? c.accentText : c.textSecondary },
                        ]}
                      >
                        {cat}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            </View>

            {/* Related Memories */}
            {relations.filter((r) => r.status !== 'rejected').length > 0 && (
              <View style={styles.field}>
                <Text style={[styles.label, { color: c.textSecondary }]}>Connections</Text>
                {relations
                  .filter((r) => r.status !== 'rejected')
                  .map((rel) => {
                    const otherId =
                      rel.sourceMemoryId === memory.id ? rel.targetMemoryId : rel.sourceMemoryId;
                    const other = memories.find((m) => m.id === otherId);
                    if (!other) return null;
                    return (
                      <View
                        key={rel.id}
                        style={[
                          styles.card,
                          { backgroundColor: c.bg, borderColor: c.border },
                        ]}
                      >
                        <Text style={[styles.cardTitle, { color: c.textPrimary }]}>
                          {other.title}
                        </Text>
                        <Text style={[styles.mutedSmall, { color: c.textSecondary }]}>
                          {rel.status === 'accepted' ? 'Confirmed' : 'Suggested'} · {rel.reason}
                        </Text>
                        <View style={[styles.rowGap, { marginTop: 8 }]}>
                          {rel.status === 'suggested' && (
                            <Pressable
                              onPress={() => handleRelationDecision(rel.id, 'accepted')}
                              style={[styles.smallChip, { backgroundColor: c.successSoft }]}
                            >
                              <Text style={[styles.smallChipText, { color: c.success }]}>
                                Accept
                              </Text>
                            </Pressable>
                          )}
                          <Pressable
                            onPress={() => handleRelationDecision(rel.id, 'rejected')}
                            style={[styles.smallChip, { backgroundColor: c.dangerSoft }]}
                          >
                            <Text style={[styles.smallChipText, { color: c.danger }]}>
                              {rel.status === 'accepted' ? 'Remove Link' : 'Reject'}
                            </Text>
                          </Pressable>
                        </View>
                      </View>
                    );
                  })}
              </View>
            )}
          </ScrollView>

          <View style={[styles.footer, { borderTopColor: c.border }]}>
            <Pressable
              onPress={handleDeleteMemory}
              style={[
                styles.smallChip,
                { backgroundColor: c.dangerSoft, paddingVertical: 10, paddingHorizontal: 14 },
              ]}
            >
              <Ionicons name="trash-outline" size={15} color={c.danger} />
              <Text style={[styles.smallChipText, { color: c.danger }]}>Delete Memory</Text>
            </Pressable>

            <Pressable
              onPress={handleSave}
              style={[styles.primaryBtn, { backgroundColor: c.accent }]}
            >
              <Text style={[styles.primaryBtnText, { color: c.accentText }]}>Save Changes</Text>
            </Pressable>
          </View>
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
    maxWidth: 620,
    maxHeight: '88%',
    borderRadius: 22,
    borderWidth: 1,
    overflow: 'hidden',
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 20,
    paddingBottom: 12,
  },
  eyebrow: {
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.8,
  },
  timestamp: {
    fontSize: 12,
    marginTop: 2,
  },
  body: {
    paddingHorizontal: 20,
    paddingBottom: 20,
    gap: 14,
  },
  card: {
    padding: 14,
    borderRadius: 14,
    borderWidth: 1,
    gap: 6,
  },
  cardTitle: {
    fontSize: 14,
    fontWeight: '600',
  },
  field: {
    gap: 6,
  },
  label: {
    fontSize: 12,
    fontWeight: '600',
  },
  input: {
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 14,
  },
  multiline: {
    minHeight: 96,
    textAlignVertical: 'top',
    lineHeight: 21,
  },
  bodySmall: {
    fontSize: 13,
    lineHeight: 19,
  },
  mutedSmall: {
    fontSize: 12,
  },
  categoryWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  catChip: {
    paddingVertical: 6,
    paddingHorizontal: 12,
    borderRadius: 999,
    borderWidth: 1,
  },
  catChipText: {
    fontSize: 12,
    fontWeight: '600',
    textTransform: 'capitalize',
  },
  rowBetween: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: 8,
  },
  rowGap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  smallChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingVertical: 6,
    paddingHorizontal: 10,
    borderRadius: 999,
  },
  smallChipText: {
    fontSize: 12,
    fontWeight: '600',
  },
  footer: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: 16,
    paddingHorizontal: 20,
    borderTopWidth: 1,
  },
  primaryBtn: {
    paddingVertical: 10,
    paddingHorizontal: 18,
    borderRadius: 999,
  },
  primaryBtnText: {
    fontSize: 14,
    fontWeight: '600',
  },
});
