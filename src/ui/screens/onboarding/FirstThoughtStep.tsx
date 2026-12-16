import React, { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Animated,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { CaptureModality } from '../../../core/domain/types';
import {
  ONBOARDING_SAMPLE_THOUGHTS,
  OnboardingFirstCapturePreview,
  OnboardingScreen5Mode,
} from '../../../core/usecases/onboarding-flow';
import { CARD_SHADOW, MukiTheme } from '../../theme/tokens';
import { onboardingStyles as shared } from './onboardingStyles';

interface FirstThoughtStepProps {
  readonly theme: MukiTheme;
  readonly ringColor: string;
  readonly orbPulse: Animated.Value;
  readonly mode: OnboardingScreen5Mode;
  readonly selectedSampleIndex: number;
  readonly preview: OnboardingFirstCapturePreview | null;
  readonly onOpenCapture: (mode: CaptureModality) => void;
  readonly onSelectSample: (index: number) => void;
  readonly onEditCapturedTitle: (memoryId: string, nextTitle: string) => Promise<void>;
}

/**
 * Screen 5 — Capture your first thought.
 * Supports four clear states:
 * 1. Ready-to-speak central microphone hero + example prompt
 * 2. Minimal local processing state while transcribing/organising
 * 3. Rewarding first-capture result state with inline confirm/edit
 * 4. Interactive sample-thoughts preview state for users who prefer exploring first
 */
export function FirstThoughtStep({
  theme,
  ringColor,
  orbPulse,
  mode,
  selectedSampleIndex,
  preview,
  onOpenCapture,
  onSelectSample,
  onEditCapturedTitle,
}: FirstThoughtStepProps) {
  const c = theme.colors;
  const f = theme.fonts;

  const [editing, setEditing] = useState(false);
  const [draftTitle, setDraftTitle] = useState('');
  const [savingEdit, setSavingEdit] = useState(false);

  const extractedHeadline =
    preview?.primaryReminderTitle || preview?.primaryTaskTitle || preview?.title || '';

  useEffect(() => {
    setEditing(false);
    setDraftTitle(extractedHeadline);
  }, [preview?.memoryId, extractedHeadline]);

  const handleSaveEdit = async () => {
    if (!preview) return;
    const cleaned = draftTitle.trim();
    if (!cleaned) return;
    setSavingEdit(true);
    try {
      await onEditCapturedTitle(preview.memoryId, cleaned);
      setEditing(false);
    } finally {
      setSavingEdit(false);
    }
  };

  // STATE 2: Processing captured thought
  if (
    preview &&
    (preview.processingStatus === 'pending' ||
      preview.processingStatus === 'transcribing' ||
      preview.processingStatus === 'extracting')
  ) {
    return (
      <View style={shared.welcomeStage}>
        <View style={[styles.livePill, { backgroundColor: c.terracottaSoft }]}>
          <View style={[styles.liveDot, { backgroundColor: c.terracotta }]} />
          <Text style={[styles.livePillText, { color: c.terracotta, fontFamily: f.sansSemiBold }]}>
            {preview.processingStatus === 'transcribing'
              ? 'Transcribing locally'
              : 'Organising your thought'}
          </Text>
        </View>

        {preview.spokenText.length > 0 && (
          <Text
            style={[
              styles.processingQuote,
              { color: c.textPrimary, fontFamily: f.serifRegular },
            ]}
          >
            “{preview.spokenText}”
          </Text>
        )}

        <View
          style={[
            styles.processingCard,
            CARD_SHADOW,
            { backgroundColor: c.surface, borderColor: c.border },
          ]}
        >
          <View style={[styles.processingIconWrap, { backgroundColor: c.accentSoft }]}>
            <ActivityIndicator size="small" color={c.accent} />
          </View>
          <View style={{ flex: 1, gap: 2 }}>
            <Text style={[shared.rowTitle, { color: c.textPrimary, fontFamily: f.sansSemiBold }]}>
              {preview.processingStatus === 'transcribing'
                ? 'Listening & transcribing…'
                : 'Understanding your thought…'}
            </Text>
            <Text style={[styles.processingSub, { color: c.textSecondary, fontFamily: f.sansRegular }]}>
              Detecting reminders, tasks &amp; notes on your phone
            </Text>
          </View>
        </View>
      </View>
    );
  }

  // STATE 3: Rewarding first-capture result state with inline confirm/edit
  if (preview) {
    const resultBadgeLabel =
      preview.reminderCount > 0
        ? 'REMINDER CREATED'
        : preview.taskCount > 0
          ? 'TASK CREATED'
          : 'MEMORY SAVED';
    const resultBadgeIcon =
      preview.reminderCount > 0
        ? ('notifications-outline' as const)
        : preview.taskCount > 0
          ? ('checkbox-outline' as const)
          : ('bookmark-outline' as const);

    return (
      <View style={shared.leftStage}>
        <View style={styles.resultHeader}>
          <View
            style={[
              styles.capturedPill,
              {
                backgroundColor: c.successSoft,
                borderColor: theme.isDark ? c.border : '#D5E4DC',
              },
            ]}
          >
            <Ionicons name="checkmark-circle-outline" size={15} color={c.success} />
            <Text style={[styles.capturedPillText, { color: c.success, fontFamily: f.sansSemiBold }]}>
              First thought captured
            </Text>
          </View>
          <Text style={[shared.headlineLeft, { color: c.textPrimary, fontFamily: f.serifMedium }]}>
            Ready and organised.
          </Text>
          <Text style={[shared.subtitleLeft, { color: c.textSecondary, fontFamily: f.sansRegular }]}>
            Review or edit what Muki extracted — everything stays private on your phone.
          </Text>
        </View>

        {/* Recognised spoken thought */}
        {preview.spokenText.length > 0 && (
          <View
            style={[
              styles.spokenSummaryCard,
              { backgroundColor: c.surfaceElevated, borderColor: c.border },
            ]}
          >
            <View style={styles.spokenEyebrowRow}>
              <Ionicons name="pulse-outline" size={14} color={c.terracotta} />
              <Text
                style={[styles.spokenEyebrow, { color: c.textMuted, fontFamily: f.sansBold }]}
              >
                YOU SAID
              </Text>
            </View>
            <Text
              style={[
                styles.spokenSummaryQuote,
                { color: c.textPrimary, fontFamily: f.serifRegular },
              ]}
            >
              “{preview.spokenText}”
            </Text>
          </View>
        )}

        {/* Delicate vertical stem */}
        <View style={styles.resultStemWrap} accessible={false}>
          <View
            style={[
              styles.resultStem,
              {
                backgroundColor: theme.isDark
                  ? 'rgba(107, 193, 155, 0.35)'
                  : 'rgba(47, 111, 85, 0.32)',
              },
            ]}
          />
        </View>

        {/* Extracted Result Card */}
        <View
          style={[
            styles.resultCard,
            CARD_SHADOW,
            { backgroundColor: c.surface, borderColor: c.border },
          ]}
        >
          <View style={styles.resultTopRow}>
            <View style={[styles.resultBadge, { backgroundColor: c.successSoft }]}>
              <Ionicons name={resultBadgeIcon} size={14} color={c.success} />
              <Text style={[styles.resultBadgeText, { color: c.success, fontFamily: f.sansBold }]}>
                {resultBadgeLabel}
              </Text>
            </View>

            {!editing && (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Edit extracted thought"
                onPress={() => {
                  setDraftTitle(extractedHeadline);
                  setEditing(true);
                }}
                style={({ pressed }) => [
                  styles.editBtn,
                  { backgroundColor: c.surfaceElevated, opacity: pressed ? 0.75 : 1 },
                ]}
              >
                <Ionicons name="pencil-outline" size={13} color={c.textSecondary} />
                <Text
                  style={[styles.editBtnText, { color: c.textSecondary, fontFamily: f.sansSemiBold }]}
                >
                  Edit
                </Text>
              </Pressable>
            )}
          </View>

          {editing ? (
            <View style={styles.editBlock}>
              <TextInput
                value={draftTitle}
                onChangeText={setDraftTitle}
                autoFocus
                placeholder="Edit title"
                placeholderTextColor={c.textMuted}
                style={[
                  styles.editInput,
                  {
                    color: c.textPrimary,
                    backgroundColor: c.bg,
                    borderColor: c.accent,
                    fontFamily: f.sansMedium,
                  },
                ]}
              />
              <View style={styles.editActionsRow}>
                <Pressable
                  accessibilityRole="button"
                  onPress={() => setEditing(false)}
                  style={[styles.editActionPill, { backgroundColor: c.surfaceElevated }]}
                >
                  <Text
                    style={[
                      styles.editActionText,
                      { color: c.textSecondary, fontFamily: f.sansMedium },
                    ]}
                  >
                    Cancel
                  </Text>
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  disabled={savingEdit || draftTitle.trim().length === 0}
                  onPress={handleSaveEdit}
                  style={[
                    styles.editActionPill,
                    {
                      backgroundColor: c.accent,
                      opacity: savingEdit || draftTitle.trim().length === 0 ? 0.6 : 1,
                    },
                  ]}
                >
                  <Text
                    style={[
                      styles.editActionText,
                      { color: c.accentText, fontFamily: f.sansSemiBold },
                    ]}
                  >
                    {savingEdit ? 'Saving…' : 'Save'}
                  </Text>
                </Pressable>
              </View>
            </View>
          ) : (
            <Text
              style={[styles.resultTitle, { color: c.textPrimary, fontFamily: f.sansSemiBold }]}
            >
              {extractedHeadline}
            </Text>
          )}

          {preview.primaryReminderLabel && (
            <View style={styles.resultTimeRow}>
              <Ionicons name="time-outline" size={17} color={c.accent} />
              <Text style={[styles.resultTimeText, { color: c.accent, fontFamily: f.sansMedium }]}>
                {preview.primaryReminderLabel}
              </Text>
            </View>
          )}

          {preview.primaryTaskTitle &&
            preview.primaryReminderTitle &&
            preview.primaryTaskTitle !== preview.primaryReminderTitle && (
              <View style={[styles.secondaryTaskRow, { backgroundColor: c.terracottaSoft }]}>
                <View style={[styles.secondaryTaskDot, { backgroundColor: c.terracotta }]} />
                <Text
                  numberOfLines={1}
                  style={[
                    styles.secondaryTaskText,
                    { color: c.terracotta, fontFamily: f.sansSemiBold },
                  ]}
                >
                  Task: {preview.primaryTaskTitle}
                </Text>
              </View>
            )}

          <View style={[styles.resultFooterRow, { borderTopColor: c.border }]}>
            <View style={styles.savedLocalRow}>
              <View style={[styles.savedDot, { backgroundColor: c.accent }]} />
              <Text
                style={[
                  styles.savedLocalText,
                  { color: c.textSecondary, fontFamily: f.sansRegular },
                ]}
              >
                Saved to your local memories
              </Text>
            </View>
            <Text style={[styles.confirmedText, { color: c.success, fontFamily: f.sansMedium }]}>
              Confirmed
            </Text>
          </View>
        </View>
      </View>
    );
  }

  // STATE 4: Explore with sample thoughts
  if (mode === 'samples') {
    return (
      <View style={shared.leftStage}>
        <View style={styles.sampleHeaderBlock}>
          <View style={[styles.sampleEyebrowPill, { backgroundColor: c.surfaceElevated }]}>
            <Ionicons name="book-outline" size={13} color={c.accent} />
            <Text
              style={[
                styles.sampleEyebrowText,
                { color: c.textSecondary, fontFamily: f.sansBold },
              ]}
            >
              SAMPLE PREVIEW
            </Text>
          </View>
          <Text style={[shared.headlineLeft, { color: c.textPrimary, fontFamily: f.serifMedium }]}>
            Explore with{'\n'}sample thoughts.
          </Text>
          <Text style={[shared.subtitleLeft, { color: c.textSecondary, fontFamily: f.sansRegular }]}>
            See how Muki organises everyday notes before you record your own.
          </Text>
        </View>

        <View style={styles.sampleList}>
          {ONBOARDING_SAMPLE_THOUGHTS.map((sample, idx) => {
            const selected = idx === selectedSampleIndex;
            return (
              <Pressable
                key={sample.id}
                accessibilityRole="button"
                accessibilityState={{ selected }}
                onPress={() => onSelectSample(idx)}
                style={[
                  styles.sampleCard,
                  selected && CARD_SHADOW,
                  {
                    backgroundColor: selected ? c.surface : c.surfaceElevated,
                    borderColor: selected ? c.accent : c.border,
                    borderWidth: selected ? 1.5 : 1,
                  },
                ]}
              >
                <View style={styles.sampleTopRow}>
                  <Text
                    style={[
                      styles.sampleQuote,
                      { color: c.textPrimary, fontFamily: f.serifRegular },
                    ]}
                  >
                    “{sample.quote}”
                  </Text>
                  {selected && (
                    <Ionicons
                      name="checkmark-circle"
                      size={19}
                      color={c.accent}
                      style={{ marginTop: 2 }}
                    />
                  )}
                </View>

                {selected ? (
                  <View style={[styles.sampleChipsRow, { borderTopColor: c.border }]}>
                    {sample.extractedChips.map((chip) => {
                      const bg =
                        chip.tone === 'sage'
                          ? c.successSoft
                          : chip.tone === 'terracotta'
                            ? c.terracottaSoft
                            : chip.tone === 'teal'
                              ? c.accentSoft
                              : c.surfaceElevated;
                      const fg =
                        chip.tone === 'sage'
                          ? c.success
                          : chip.tone === 'terracotta'
                            ? c.terracotta
                            : chip.tone === 'teal'
                              ? c.accent
                              : c.textSecondary;
                      return (
                        <View key={chip.label} style={[styles.sampleExtractedChip, { backgroundColor: bg }]}>
                          {chip.icon && <Ionicons name={chip.icon} size={13} color={fg} />}
                          <Text
                            style={[
                              styles.sampleExtractedText,
                              { color: fg, fontFamily: f.sansSemiBold },
                            ]}
                          >
                            {chip.label}
                          </Text>
                        </View>
                      );
                    })}
                  </View>
                ) : (
                  <View style={styles.sampleSummaryRow}>
                    {sample.summaryBadges.map((badge) => (
                      <View
                        key={badge}
                        style={[
                          styles.sampleSummaryChip,
                          { backgroundColor: c.surface, borderColor: c.border },
                        ]}
                      >
                        <Text
                          style={[
                            styles.sampleSummaryText,
                            { color: c.textSecondary, fontFamily: f.sansMedium },
                          ]}
                        >
                          {badge}
                        </Text>
                      </View>
                    ))}
                  </View>
                )}
              </Pressable>
            );
          })}
        </View>
      </View>
    );
  }

  // STATE 1: Ready to speak — Large Central Microphone Hero
  return (
    <View style={shared.welcomeStage}>
      <View style={styles.readyHeroHeader}>
        <Text style={[shared.headlineCentered, { color: c.textPrimary, fontFamily: f.serifMedium }]}>
          What's on your mind?
        </Text>
        <Text
          style={[shared.subtitleCentered, { color: c.textSecondary, fontFamily: f.sansRegular }]}
        >
          Say whatever is on your mind. Muki will figure out the rest.
        </Text>
      </View>

      {/* Large Central Tactile Mic Orb */}
      <View style={styles.captureOrbStage}>
        <Animated.View
          style={[
            styles.orbRippleOuter,
            {
              borderColor: ringColor,
              backgroundColor: theme.isDark
                ? 'rgba(123, 168, 184, 0.03)'
                : 'rgba(239, 236, 229, 0.45)',
              transform: [{ scale: orbPulse }],
            },
          ]}
        />
        <Animated.View
          style={[
            styles.orbRippleMid,
            {
              borderColor: ringColor,
              backgroundColor: theme.isDark
                ? 'rgba(123, 168, 184, 0.05)'
                : 'rgba(239, 236, 229, 0.65)',
              transform: [{ scale: orbPulse }],
            },
          ]}
        />
        <Animated.View
          style={[
            styles.orbRippleInner,
            CARD_SHADOW,
            {
              borderColor: ringColor,
              backgroundColor: c.surface,
              transform: [{ scale: orbPulse }],
            },
          ]}
        />
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Tap to speak your first thought. Long press to type."
          onPress={() => onOpenCapture('voice')}
          onLongPress={() => onOpenCapture('text')}
          style={({ pressed }) => [
            styles.captureOrb,
            {
              backgroundColor: c.accent,
              transform: [{ scale: pressed ? 0.95 : 1 }],
            },
          ]}
        >
          <Ionicons name="mic-outline" size={38} color={c.accentText} />
        </Pressable>
      </View>

      <Text style={[styles.tapToSpeakLabel, { color: c.accent, fontFamily: f.sansMedium }]}>
        Tap to speak
      </Text>

      {/* Example Prompt Card */}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Try saying: Remind me tomorrow at 10 to call Alex about the trip"
        onPress={() => onOpenCapture('voice')}
        style={({ pressed }) => [
          styles.promptCard,
          {
            backgroundColor: c.surfaceElevated,
            borderColor: c.border,
            opacity: pressed ? 0.85 : 1,
          },
        ]}
      >
        <Ionicons
          name="sparkles-outline"
          size={17}
          color={c.terracotta}
          style={{ marginTop: 2 }}
        />
        <Text style={[styles.promptText, { color: c.textPrimary, fontFamily: f.sansRegular }]}>
          <Text style={{ color: c.textSecondary }}>Try saying: </Text>
          “Remind me tomorrow at 10 to call Alex about the trip.”
        </Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  readyHeroHeader: {
    alignItems: 'center',
    gap: 8,
  },
  captureOrbStage: {
    width: 204,
    height: 204,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 12,
    marginBottom: 4,
  },
  orbRippleOuter: {
    position: 'absolute',
    width: 200,
    height: 200,
    borderRadius: 100,
    borderWidth: 1,
  },
  orbRippleMid: {
    position: 'absolute',
    width: 162,
    height: 162,
    borderRadius: 81,
    borderWidth: 1,
  },
  orbRippleInner: {
    position: 'absolute',
    width: 124,
    height: 124,
    borderRadius: 62,
    borderWidth: 1,
  },
  captureOrb: {
    width: 96,
    height: 96,
    borderRadius: 48,
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#234C5A',
    shadowOpacity: 0.22,
    shadowRadius: 20,
    shadowOffset: { width: 0, height: 10 },
    elevation: 6,
  },
  tapToSpeakLabel: {
    fontSize: 14,
    marginTop: -4,
    marginBottom: 8,
  },
  promptCard: {
    width: '100%',
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 11,
    borderRadius: 18,
    borderWidth: 1,
    paddingVertical: 14,
    paddingHorizontal: 16,
  },
  promptText: {
    flex: 1,
    fontSize: 13.5,
    lineHeight: 20,
  },
  // Processing state
  livePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingVertical: 6,
    paddingHorizontal: 14,
    borderRadius: 999,
  },
  liveDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  livePillText: {
    fontSize: 12,
  },
  processingQuote: {
    fontSize: 22,
    lineHeight: 32,
    fontStyle: 'italic',
    textAlign: 'center',
    paddingHorizontal: 10,
  },
  processingCard: {
    width: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    borderRadius: 18,
    borderWidth: 1,
    padding: 15,
    marginTop: 8,
  },
  processingIconWrap: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
  },
  processingSub: {
    fontSize: 12.5,
  },
  // First-capture result state
  resultHeader: {
    gap: 6,
  },
  capturedPill: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    gap: 6,
    paddingVertical: 5,
    paddingHorizontal: 12,
    borderRadius: 999,
    borderWidth: 1,
    marginBottom: 4,
  },
  capturedPillText: {
    fontSize: 12,
  },
  spokenSummaryCard: {
    borderRadius: 20,
    borderWidth: 1,
    padding: 16,
    gap: 8,
  },
  spokenEyebrowRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  spokenEyebrow: {
    fontSize: 10.5,
    letterSpacing: 0.7,
  },
  spokenSummaryQuote: {
    fontSize: 17.5,
    lineHeight: 25,
    fontStyle: 'italic',
  },
  resultStemWrap: {
    alignItems: 'center',
    marginVertical: -14,
  },
  resultStem: {
    width: 1.5,
    height: 22,
  },
  resultCard: {
    borderRadius: 22,
    borderWidth: 1,
    padding: 18,
    gap: 12,
  },
  resultTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  resultBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingVertical: 5,
    paddingHorizontal: 10,
    borderRadius: 999,
  },
  resultBadgeText: {
    fontSize: 10.5,
    letterSpacing: 0.5,
  },
  editBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingVertical: 5,
    paddingHorizontal: 11,
    borderRadius: 999,
  },
  editBtnText: {
    fontSize: 12,
  },
  resultTitle: {
    fontSize: 18,
    lineHeight: 24,
  },
  resultTimeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
  },
  resultTimeText: {
    fontSize: 14,
  },
  secondaryTaskRow: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    gap: 7,
    paddingVertical: 5,
    paddingHorizontal: 10,
    borderRadius: 999,
  },
  secondaryTaskDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  secondaryTaskText: {
    fontSize: 12,
  },
  resultFooterRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingTop: 12,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  savedLocalRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
  },
  savedDot: {
    width: 7,
    height: 7,
    borderRadius: 3.5,
  },
  savedLocalText: {
    fontSize: 12.5,
  },
  confirmedText: {
    fontSize: 12.5,
  },
  editBlock: {
    gap: 10,
  },
  editInput: {
    borderWidth: 1.5,
    borderRadius: 14,
    paddingHorizontal: 13,
    paddingVertical: 10,
    fontSize: 15,
  },
  editActionsRow: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    gap: 8,
  },
  editActionPill: {
    paddingVertical: 7,
    paddingHorizontal: 14,
    borderRadius: 999,
  },
  editActionText: {
    fontSize: 12.5,
  },
  // Sample thoughts explorer state
  sampleHeaderBlock: {
    gap: 6,
    marginBottom: 4,
  },
  sampleEyebrowPill: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    gap: 6,
    paddingVertical: 5,
    paddingHorizontal: 10,
    borderRadius: 999,
    marginBottom: 2,
  },
  sampleEyebrowText: {
    fontSize: 10.5,
    letterSpacing: 0.6,
  },
  sampleList: {
    gap: 11,
  },
  sampleCard: {
    borderRadius: 20,
    padding: 15,
    gap: 10,
  },
  sampleTopRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: 8,
  },
  sampleQuote: {
    flex: 1,
    fontSize: 16,
    lineHeight: 22.5,
    fontStyle: 'italic',
  },
  sampleChipsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    paddingTop: 10,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  sampleExtractedChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingVertical: 5,
    paddingHorizontal: 10,
    borderRadius: 999,
  },
  sampleExtractedText: {
    fontSize: 11.5,
  },
  sampleSummaryRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 7,
  },
  sampleSummaryChip: {
    paddingVertical: 4,
    paddingHorizontal: 10,
    borderRadius: 999,
    borderWidth: 1,
  },
  sampleSummaryText: {
    fontSize: 11.5,
  },
});
