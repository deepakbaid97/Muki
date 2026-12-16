import React from 'react';
import { Animated, Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { CaptureModality } from '../../../core/domain/types';
import { OnboardingFirstCapturePreview } from '../../../core/usecases/onboarding-flow';
import { CARD_SHADOW, MukiTheme } from '../../theme/tokens';
import { onboardingStyles as shared } from './onboardingStyles';

interface FirstThoughtStepProps {
  readonly theme: MukiTheme;
  readonly ringColor: string;
  readonly orbPulse: Animated.Value;
  readonly preview: OnboardingFirstCapturePreview | null;
  readonly onOpenCapture: (mode: CaptureModality) => void;
}

export function FirstThoughtStep({
  theme,
  ringColor,
  orbPulse,
  preview,
  onOpenCapture,
}: FirstThoughtStepProps) {
  const c = theme.colors;
  const f = theme.fonts;
  const isProcessing =
    preview?.processingStatus === 'transcribing' || preview?.processingStatus === 'extracting';

  return (
    <View style={shared.welcomeStage}>
      <Text style={[shared.headlineCentered, { color: c.textPrimary, fontFamily: f.serifMedium }]}>
        Try your first thought.
      </Text>
      <Text
        style={[shared.subtitleCentered, { color: c.textSecondary, fontFamily: f.sansRegular }]}
      >
        Say whatever is on your mind — watch Muki organize it instantly.
      </Text>

      {/* Central Tactile Mic Orb */}
      <View style={styles.captureOrbStage}>
        <Animated.View
          style={[
            styles.orbRippleOuter,
            { borderColor: ringColor, transform: [{ scale: orbPulse }] },
          ]}
        />
        <Animated.View
          style={[
            styles.orbRippleMid,
            { borderColor: ringColor, transform: [{ scale: orbPulse }] },
          ]}
        />
        <Animated.View
          style={[
            styles.orbRippleInner,
            { borderColor: ringColor, transform: [{ scale: orbPulse }] },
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
          <Ionicons name="mic-outline" size={34} color={c.accentText} />
        </Pressable>
      </View>

      <Text style={[styles.tapToSpeakLabel, { color: c.accent, fontFamily: f.sansSemiBold }]}>
        {preview ? 'Tap to capture another' : 'Tap to speak'}
      </Text>

      {/* Prompt Suggestion Card */}
      <Pressable
        onPress={() => onOpenCapture('voice')}
        style={[styles.promptCard, { backgroundColor: c.surfaceElevated }]}
      >
        <Ionicons
          name="sparkles-outline"
          size={16}
          color={c.terracotta}
          style={{ marginTop: 2 }}
        />
        <Text style={[styles.promptText, { color: c.textPrimary, fontFamily: f.sansRegular }]}>
          Try saying: “Remind me tomorrow at 10 to call Alex about the trip”
        </Text>
      </Pressable>

      {/* Dashed Placeholder -> Live Extracted Preview Card */}
      {preview ? (
        <View
          style={[
            styles.livePreviewCard,
            CARD_SHADOW,
            { backgroundColor: c.surface, borderColor: c.accent },
          ]}
        >
          <View style={styles.livePreviewTop}>
            <View
              style={[
                shared.tagChip,
                { backgroundColor: isProcessing ? c.accentSoft : c.successSoft },
              ]}
            >
              <Text
                style={[
                  shared.tagChipText,
                  { color: isProcessing ? c.accent : c.success, fontFamily: f.sansBold },
                ]}
              >
                {preview.processingStatus === 'transcribing'
                  ? 'TRANSCRIBING ON-DEVICE…'
                  : preview.processingStatus === 'extracting'
                    ? 'ORGANIZING…'
                    : 'CAPTURED & ORGANIZED'}
              </Text>
            </View>
            <View style={[shared.microBadge, { backgroundColor: c.surfaceElevated }]}>
              <Text
                style={[shared.microBadgeText, { color: c.textSecondary, fontFamily: f.sansBold }]}
              >
                {preview.category.toUpperCase()}
              </Text>
            </View>
          </View>

          <Text
            style={[styles.livePreviewTitle, { color: c.textPrimary, fontFamily: f.serifMedium }]}
          >
            {preview.title}
          </Text>

          {(preview.primaryTaskTitle || preview.primaryReminderLabel) && (
            <View style={styles.livePreviewChips}>
              {preview.primaryTaskTitle && (
                <View style={[shared.tagChip, { backgroundColor: c.terracottaSoft }]}>
                  <Text
                    numberOfLines={1}
                    style={[
                      shared.tagChipText,
                      { color: c.terracotta, fontFamily: f.sansSemiBold },
                    ]}
                  >
                    Task: {preview.primaryTaskTitle}
                  </Text>
                </View>
              )}
              {preview.primaryReminderLabel && (
                <View style={[shared.tagChip, { backgroundColor: c.successSoft }]}>
                  <Text
                    numberOfLines={1}
                    style={[
                      shared.tagChipText,
                      { color: c.success, fontFamily: f.sansSemiBold },
                    ]}
                  >
                    Reminder: {preview.primaryReminderLabel}
                  </Text>
                </View>
              )}
            </View>
          )}
        </View>
      ) : (
        <View
          style={[
            styles.dashedPreviewCard,
            { backgroundColor: c.surface, borderColor: c.borderStrong },
          ]}
        >
          <Text
            style={[
              styles.dashedPreviewText,
              { color: c.textSecondary, fontFamily: f.sansRegular },
            ]}
          >
            Your extracted task, reminder, and memory will appear right here.
          </Text>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  captureOrbStage: {
    width: 196,
    height: 196,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 6,
  },
  orbRippleOuter: {
    position: 'absolute',
    width: 192,
    height: 192,
    borderRadius: 96,
    borderWidth: 1.25,
  },
  orbRippleMid: {
    position: 'absolute',
    width: 154,
    height: 154,
    borderRadius: 77,
    borderWidth: 1.25,
  },
  orbRippleInner: {
    position: 'absolute',
    width: 118,
    height: 118,
    borderRadius: 59,
    borderWidth: 1.25,
  },
  captureOrb: {
    width: 84,
    height: 84,
    borderRadius: 42,
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#191816',
    shadowOpacity: 0.16,
    shadowRadius: 16,
    shadowOffset: { width: 0, height: 8 },
    elevation: 6,
  },
  tapToSpeakLabel: {
    fontSize: 13.5,
    marginTop: -6,
  },
  promptCard: {
    width: '100%',
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
    borderRadius: 18,
    paddingVertical: 14,
    paddingHorizontal: 16,
    marginTop: 4,
  },
  promptText: {
    flex: 1,
    fontSize: 13.5,
    lineHeight: 20,
  },
  dashedPreviewCard: {
    width: '100%',
    borderRadius: 20,
    borderWidth: 1.25,
    borderStyle: 'dashed',
    paddingVertical: 20,
    paddingHorizontal: 18,
    alignItems: 'center',
  },
  dashedPreviewText: {
    fontSize: 13.5,
    lineHeight: 20,
    textAlign: 'center',
  },
  livePreviewCard: {
    width: '100%',
    borderRadius: 20,
    borderWidth: 1.5,
    padding: 16,
    gap: 10,
  },
  livePreviewTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  livePreviewTitle: {
    fontSize: 19,
    lineHeight: 25,
  },
  livePreviewChips: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
});
