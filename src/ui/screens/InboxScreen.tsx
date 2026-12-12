import React from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useMuki } from '../context/MukiContext';

export function InboxScreen() {
  const {
    theme,
    memories,
    suggestedRelations,
    openMemoryDetail,
    service,
    refreshAll,
    showToast,
  } = useMuki();

  const c = theme.colors;
  const unprocessed = memories.filter(
    (m) => m.processingStatus === 'failed' || m.processingStatus === 'pending'
  );
  const reviewQueue = memories.filter(
    (m) => m.needsReview && m.processingStatus === 'processed'
  );
  const recentAll = memories.slice(0, 12);

  const handleReviewRelation = async (relId: string, decision: 'accepted' | 'rejected') => {
    await service.reviewRelation(relId, decision);
    await refreshAll();
    showToast(
      decision === 'accepted'
        ? 'Connection confirmed'
        : 'Connection rejected · Muki will remember not to suggest this'
    );
  };

  const handleMarkReviewed = async (memoryId: string) => {
    await service.markMemoryReviewed(memoryId);
    await refreshAll();
    showToast('Marked as reviewed');
  };

  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: c.bg }}
      contentContainerStyle={styles.container}
      showsVerticalScrollIndicator={false}
    >
      <View style={styles.headerBlock}>
        <Text style={[styles.title, { color: c.textPrimary }]}>Inbox</Text>
        <Text style={[styles.subtitle, { color: c.textSecondary }]}>
          Unprocessed recordings, suggested connections, and recently captured thoughts.
        </Text>
      </View>

      {/* Unprocessed / Failed Recovery Queue */}
      {unprocessed.length > 0 && (
        <View style={[styles.sectionCard, { backgroundColor: c.warningSoft, borderColor: c.warning }]}>
          <Text style={[styles.eyebrow, { color: c.warning }]}>
            AWAITING PROCESSING ({unprocessed.length})
          </Text>
          {unprocessed.map((m) => (
            <Pressable
              key={m.id}
              onPress={() => openMemoryDetail(m.id)}
              style={[styles.rowCard, { backgroundColor: c.surface, borderColor: c.border }]}
            >
              <View style={{ flex: 1 }}>
                <Text style={[styles.itemTitle, { color: c.textPrimary }]}>
                  {m.title} ({m.modality})
                </Text>
                <Text style={[styles.itemMeta, { color: c.textSecondary }]}>
                  {m.processingError ?? 'Saved safely offline · tap to retry or transcribe'}
                </Text>
              </View>
              <View style={[styles.chip, { backgroundColor: c.accentSoft }]}>
                <Text style={[styles.chipText, { color: c.accent }]}>Inspect / Retry</Text>
              </View>
            </Pressable>
          ))}
        </View>
      )}

      {/* Suggested Connections requiring user approval */}
      {suggestedRelations.length > 0 && (
        <View style={[styles.sectionCard, { backgroundColor: c.surface, borderColor: c.border }]}>
          <Text style={[styles.eyebrow, { color: c.textMuted }]}>
            SUGGESTED CONNECTIONS ({suggestedRelations.length})
          </Text>
          <Text style={[styles.helperText, { color: c.textSecondary }]}>
            Muki suggests possible links without making assumptions. Confirm or reject below.
          </Text>
          {suggestedRelations.map((rel) => {
            const src = memories.find((m) => m.id === rel.sourceMemoryId);
            const dst = memories.find((m) => m.id === rel.targetMemoryId);
            if (!src || !dst) return null;
            return (
              <View
                key={rel.id}
                style={[styles.relationCard, { backgroundColor: c.bg, borderColor: c.border }]}
              >
                <Text style={[styles.itemTitle, { color: c.textPrimary }]}>
                  {src.title} ↔ {dst.title}
                </Text>
                <Text style={[styles.itemMeta, { color: c.textSecondary }]}>
                  {rel.relationType.replace(/_/g, ' ')} · {rel.reason}
                </Text>
                <View style={styles.rowGap}>
                  <Pressable
                    onPress={() => handleReviewRelation(rel.id, 'accepted')}
                    style={[styles.chip, { backgroundColor: c.successSoft }]}
                  >
                    <Ionicons name="checkmark" size={14} color={c.success} />
                    <Text style={[styles.chipText, { color: c.success }]}>Accept</Text>
                  </Pressable>
                  <Pressable
                    onPress={() => handleReviewRelation(rel.id, 'rejected')}
                    style={[styles.chip, { backgroundColor: c.dangerSoft }]}
                  >
                    <Ionicons name="close" size={14} color={c.danger} />
                    <Text style={[styles.chipText, { color: c.danger }]}>Reject</Text>
                  </Pressable>
                </View>
              </View>
            );
          })}
        </View>
      )}

      {/* Newly Extracted Items for Quick Review */}
      {reviewQueue.length > 0 && (
        <View style={[styles.sectionCard, { backgroundColor: c.surface, borderColor: c.border }]}>
          <Text style={[styles.eyebrow, { color: c.textMuted }]}>
            FOR YOUR REVIEW ({reviewQueue.length})
          </Text>
          {reviewQueue.map((m) => (
            <View
              key={m.id}
              style={[styles.rowCard, { backgroundColor: c.bg, borderColor: c.border }]}
            >
              <Pressable style={{ flex: 1 }} onPress={() => openMemoryDetail(m.id)}>
                <View style={styles.rowGap}>
                  <Text style={[styles.catBadge, { color: c.accent }]}>{m.category}</Text>
                  {m.isDemoData && (
                    <Text style={[styles.catBadge, { color: c.textMuted }]}>SAMPLE</Text>
                  )}
                </View>
                <Text style={[styles.itemTitle, { color: c.textPrimary }]}>{m.title}</Text>
                <Text numberOfLines={2} style={[styles.itemMeta, { color: c.textSecondary }]}>
                  {m.content}
                </Text>
              </Pressable>
              <Pressable
                onPress={() => handleMarkReviewed(m.id)}
                style={[styles.chip, { backgroundColor: c.successSoft }]}
              >
                <Text style={[styles.chipText, { color: c.success }]}>Looks good</Text>
              </Pressable>
            </View>
          ))}
        </View>
      )}

      {/* Recent Captures */}
      <View style={[styles.sectionCard, { backgroundColor: c.surface, borderColor: c.border }]}>
        <Text style={[styles.eyebrow, { color: c.textMuted }]}>RECENTLY CAPTURED</Text>
        {recentAll.length === 0 ? (
          <Text style={[styles.helperText, { color: c.textMuted }]}>
            Your inbox is clear. Tap the capture button anytime a thought arrives.
          </Text>
        ) : (
          recentAll.map((m) => (
            <Pressable
              key={m.id}
              onPress={() => openMemoryDetail(m.id)}
              style={[styles.simpleRow, { borderBottomColor: c.border }]}
            >
              <Ionicons
                name={m.modality === 'voice' ? 'mic-outline' : 'document-text-outline'}
                size={16}
                color={c.textMuted}
              />
              <View style={{ flex: 1 }}>
                <Text style={[styles.itemTitle, { color: c.textPrimary }]}>{m.title}</Text>
                <Text numberOfLines={1} style={[styles.itemMeta, { color: c.textSecondary }]}>
                  {m.content || 'Original audio preserved'}
                </Text>
              </View>
              <Text style={[styles.catBadge, { color: c.textMuted }]}>{m.category}</Text>
            </Pressable>
          ))
        )}
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: {
    padding: 20,
    paddingBottom: 110,
    gap: 16,
    maxWidth: 780,
    width: '100%',
    alignSelf: 'center',
  },
  headerBlock: {
    gap: 4,
  },
  title: {
    fontSize: 26,
    fontWeight: '700',
    letterSpacing: -0.4,
  },
  subtitle: {
    fontSize: 14,
  },
  sectionCard: {
    borderRadius: 18,
    borderWidth: 1,
    padding: 16,
    gap: 10,
  },
  eyebrow: {
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.9,
  },
  helperText: {
    fontSize: 13,
    lineHeight: 19,
  },
  rowCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    padding: 12,
    borderRadius: 12,
    borderWidth: 1,
  },
  relationCard: {
    padding: 12,
    borderRadius: 12,
    borderWidth: 1,
    gap: 6,
  },
  simpleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  itemTitle: {
    fontSize: 14,
    fontWeight: '600',
  },
  itemMeta: {
    fontSize: 12,
    marginTop: 2,
    lineHeight: 17,
  },
  catBadge: {
    fontSize: 11,
    fontWeight: '700',
    textTransform: 'uppercase',
    letterSpacing: 0.6,
  },
  rowGap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginTop: 4,
  },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingVertical: 6,
    paddingHorizontal: 11,
    borderRadius: 999,
  },
  chipText: {
    fontSize: 12,
    fontWeight: '600',
  },
});
