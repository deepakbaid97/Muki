import React from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useMuki } from '../context/MukiContext';
import { CARD_SHADOW } from '../theme/tokens';

/**
 * Replaces the heavy 5th Inbox tab with a serene, focused Review Sheet
 * opened from the quiet "1 link to review ›" pill on Now.
 */
export function ReviewSheetModal() {
  const {
    reviewSheetOpen,
    setReviewSheetOpen,
    theme,
    memories,
    reminders,
    suggestedRelations,
    openMemoryDetail,
    service,
    refreshAll,
    showToast,
  } = useMuki();

  if (!reviewSheetOpen) return null;

  const c = theme.colors;
  const f = theme.fonts;

  const unprocessed = memories.filter(
    (m) => m.processingStatus === 'failed' || m.processingStatus === 'pending'
  );
  const clarifications = reminders.filter((r) => r.status === 'needs_clarification');
  const nounSuggestions = memories.flatMap((m) =>
    (m.nounCorrections ?? [])
      .filter((nc) => nc.status === 'suggested')
      .map((nc) => ({ memory: m, correction: nc }))
  );

  const handleReviewRelation = async (relId: string, decision: 'accepted' | 'rejected') => {
    await service.reviewRelation(relId, decision);
    await refreshAll();
    showToast(decision === 'accepted' ? 'Linked' : 'Dismissed');
  };

  const handleResolveNoun = async (
    memoryId: string,
    correctionId: string,
    decision: 'accept' | 'dismiss',
    canonical?: string
  ) => {
    await service.resolveNounCorrection(memoryId, correctionId, decision, canonical);
    await refreshAll();
    showToast(decision === 'accept' ? `Learned "${canonical ?? ''}"` : 'Kept original spelling');
  };

  const handleDismissReminder = async (reminderId: string) => {
    await service.completeReminder(reminderId);
    await refreshAll();
    showToast('Reminder marked done');
  };

  return (
    <Modal
      visible={reviewSheetOpen}
      transparent
      animationType="slide"
      onRequestClose={() => setReviewSheetOpen(false)}
    >
      <View style={[styles.backdrop, { backgroundColor: c.overlayBackdrop }]}>
        <Pressable style={StyleSheet.absoluteFill} onPress={() => setReviewSheetOpen(false)} />
        <View
          style={[
            styles.sheet,
            CARD_SHADOW,
            { backgroundColor: c.surface, borderColor: c.border },
          ]}
        >
          <View style={[styles.dragHandle, { backgroundColor: c.borderStrong }]} />

          <View style={styles.header}>
            <Text style={[styles.title, { color: c.textPrimary, fontFamily: f.serifMedium }]}>
              Quick review
            </Text>
            <Pressable onPress={() => setReviewSheetOpen(false)} hitSlop={8}>
              <Ionicons name="close" size={21} color={c.textSecondary} />
            </Pressable>
          </View>

          <ScrollView contentContainerStyle={styles.body} showsVerticalScrollIndicator={false}>
            {unprocessed.map((m) => (
              <Pressable
                key={m.id}
                onPress={() => {
                  setReviewSheetOpen(false);
                  openMemoryDetail(m.id);
                }}
                style={[styles.rowCard, { backgroundColor: c.bg, borderColor: c.border }]}
              >
                <Ionicons name="mic-outline" size={18} color={c.terracotta} />
                <View style={{ flex: 1 }}>
                  <Text style={[styles.rowTitle, { color: c.textPrimary, fontFamily: f.sansMedium }]}>
                    {m.title}
                  </Text>
                  <Text style={[styles.rowSub, { color: c.textSecondary, fontFamily: f.sansRegular }]}>
                    Audio saved · tap to transcribe
                  </Text>
                </View>
                <Ionicons name="chevron-forward" size={16} color={c.textMuted} />
              </Pressable>
            ))}

            {nounSuggestions.map(({ memory, correction }) => {
              const target = correction.candidates?.[0] ?? correction.corrected;
              return (
                <View
                  key={`${memory.id}_${correction.id}`}
                  style={[styles.rowCard, { backgroundColor: c.bg, borderColor: c.border }]}
                >
                  <Ionicons name="text-outline" size={18} color={c.accent} />
                  <View style={{ flex: 1 }}>
                    <Text
                      style={[styles.rowTitle, { color: c.textPrimary, fontFamily: f.sansMedium }]}
                    >
                      “{correction.original}” → “{target}”?
                    </Text>
                    <Text
                      numberOfLines={1}
                      style={[styles.rowSub, { color: c.textSecondary, fontFamily: f.sansRegular }]}
                    >
                      In “{memory.title}”
                    </Text>
                  </View>
                  <View style={styles.actions}>
                    <Pressable
                      onPress={() =>
                        handleResolveNoun(memory.id, correction.id, 'accept', target)
                      }
                      style={[styles.circleBtn, { backgroundColor: c.successSoft }]}
                    >
                      <Ionicons name="checkmark" size={16} color={c.success} />
                    </Pressable>
                    <Pressable
                      onPress={() => handleResolveNoun(memory.id, correction.id, 'dismiss')}
                      style={[styles.circleBtn, { backgroundColor: c.surfaceElevated }]}
                    >
                      <Ionicons name="close" size={16} color={c.textSecondary} />
                    </Pressable>
                  </View>
                </View>
              );
            })}

            {clarifications.map((rem) => (
              <View
                key={rem.id}
                style={[styles.rowCard, { backgroundColor: c.bg, borderColor: c.border }]}
              >
                <Ionicons name="location-outline" size={18} color={c.terracotta} />
                <View style={{ flex: 1 }}>
                  <Text style={[styles.rowTitle, { color: c.textPrimary, fontFamily: f.sansMedium }]}>
                    {rem.title}
                  </Text>
                  <Text style={[styles.rowSub, { color: c.textSecondary, fontFamily: f.sansRegular }]}>
                    {rem.clarificationPrompt ?? `Note for ${rem.placeLabel ?? 'Home'}`}
                  </Text>
                </View>
                {rem.triggerType === 'location' && (
                  <Pressable
                    onPress={() => handleDismissReminder(rem.id)}
                    style={[styles.smallPill, { backgroundColor: c.accent }]}
                  >
                    <Text style={[styles.smallPillText, { color: c.accentText, fontFamily: f.sansSemiBold }]}>
                      Done
                    </Text>
                  </Pressable>
                )}
              </View>
            ))}

            {suggestedRelations.map((rel) => {
              const src = memories.find((m) => m.id === rel.sourceMemoryId);
              const dst = memories.find((m) => m.id === rel.targetMemoryId);
              if (!src || !dst) return null;
              return (
                <View
                  key={rel.id}
                  style={[styles.rowCard, { backgroundColor: c.bg, borderColor: c.border }]}
                >
                  <View style={{ flex: 1 }}>
                    <Text style={[styles.rowTitle, { color: c.textPrimary, fontFamily: f.sansMedium }]}>
                      Link “{src.title}” ↔ “{dst.title}”?
                    </Text>
                    <Text style={[styles.rowSub, { color: c.textSecondary, fontFamily: f.sansRegular }]}>
                      {rel.reason}
                    </Text>
                  </View>
                  <View style={styles.actions}>
                    <Pressable
                      onPress={() => handleReviewRelation(rel.id, 'accepted')}
                      style={[styles.circleBtn, { backgroundColor: c.successSoft }]}
                    >
                      <Ionicons name="checkmark" size={16} color={c.success} />
                    </Pressable>
                    <Pressable
                      onPress={() => handleReviewRelation(rel.id, 'rejected')}
                      style={[styles.circleBtn, { backgroundColor: c.surfaceElevated }]}
                    >
                      <Ionicons name="close" size={16} color={c.textSecondary} />
                    </Pressable>
                  </View>
                </View>
              );
            })}

            {unprocessed.length === 0 &&
              nounSuggestions.length === 0 &&
              clarifications.length === 0 &&
              suggestedRelations.length === 0 && (
                <Text style={[styles.empty, { color: c.textMuted, fontFamily: f.sansRegular }]}>
                  All caught up.
                </Text>
              )}
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    justifyContent: 'flex-end',
    padding: 16,
    paddingBottom: 24,
  },
  sheet: {
    width: '100%',
    maxWidth: 520,
    maxHeight: '72%',
    alignSelf: 'center',
    borderRadius: 28,
    borderWidth: 1,
    paddingHorizontal: 22,
    paddingTop: 12,
    paddingBottom: 24,
  },
  dragHandle: {
    width: 38,
    height: 4,
    borderRadius: 99,
    alignSelf: 'center',
    marginBottom: 14,
    opacity: 0.45,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 14,
  },
  title: {
    fontSize: 24,
  },
  body: {
    gap: 10,
  },
  rowCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    padding: 14,
    borderRadius: 16,
    borderWidth: 1,
  },
  rowTitle: {
    fontSize: 14,
  },
  rowSub: {
    fontSize: 12,
    marginTop: 2,
  },
  actions: {
    flexDirection: 'row',
    gap: 8,
  },
  circleBtn: {
    width: 34,
    height: 34,
    borderRadius: 99,
    alignItems: 'center',
    justifyContent: 'center',
  },
  smallPill: {
    paddingVertical: 7,
    paddingHorizontal: 12,
    borderRadius: 999,
  },
  smallPillText: {
    fontSize: 12,
  },
  empty: {
    fontSize: 14,
    paddingVertical: 16,
    textAlign: 'center',
  },
});
