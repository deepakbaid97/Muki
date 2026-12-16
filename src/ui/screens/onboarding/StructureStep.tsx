import React, { useCallback, useEffect, useRef } from 'react';
import { Animated, Easing, Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { CARD_SHADOW, MukiTheme } from '../../theme/tokens';
import { onboardingStyles as shared } from './onboardingStyles';

interface StructureStepProps {
  readonly theme: MukiTheme;
}

/**
 * Screen 2 — See the magic.
 * Progressively reveals how one natural spoken thought transforms into
 * a structured Task, Reminder, and Idea without distracting navigation clutter.
 */
export function StructureStep({ theme }: StructureStepProps) {
  const c = theme.colors;
  const f = theme.fonts;

  const connectorAnim = useRef(new Animated.Value(0)).current;
  const item1Anim = useRef(new Animated.Value(0)).current;
  const item2Anim = useRef(new Animated.Value(0)).current;
  const item3Anim = useRef(new Animated.Value(0)).current;

  const runTransformation = useCallback(() => {
    connectorAnim.setValue(0);
    item1Anim.setValue(0);
    item2Anim.setValue(0);
    item3Anim.setValue(0);

    Animated.sequence([
      Animated.delay(180),
      Animated.timing(connectorAnim, {
        toValue: 1,
        duration: 280,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }),
      Animated.stagger(130, [
        Animated.timing(item1Anim, {
          toValue: 1,
          duration: 320,
          easing: Easing.out(Easing.cubic),
          useNativeDriver: true,
        }),
        Animated.timing(item2Anim, {
          toValue: 1,
          duration: 320,
          easing: Easing.out(Easing.cubic),
          useNativeDriver: true,
        }),
        Animated.timing(item3Anim, {
          toValue: 1,
          duration: 320,
          easing: Easing.out(Easing.cubic),
          useNativeDriver: true,
        }),
      ]),
    ]).start();
  }, [connectorAnim, item1Anim, item2Anim, item3Anim]);

  useEffect(() => {
    runTransformation();
  }, [runTransformation]);

  const connectorLineColor = theme.isDark
    ? 'rgba(123, 168, 184, 0.34)'
    : 'rgba(35, 76, 90, 0.28)';
  const connectorBranchColor = theme.isDark
    ? 'rgba(123, 168, 184, 0.22)'
    : 'rgba(35, 76, 90, 0.18)';

  const makeRowStyle = (anim: Animated.Value) => ({
    opacity: anim,
    transform: [
      {
        translateY: anim.interpolate({
          inputRange: [0, 1],
          outputRange: [8, 0],
        }),
      },
    ],
  });

  return (
    <View style={shared.leftStage}>
      <View style={styles.headerBlock}>
        <Text style={[shared.headlineLeft, { color: c.textPrimary, fontFamily: f.serifMedium }]}>
          One thought in.{'\n'}Calm clarity out.
        </Text>
        <Text style={[shared.subtitleLeft, { color: c.textSecondary, fontFamily: f.sansRegular }]}>
          Talk naturally. Muki quietly sorts everything behind the scenes.
        </Text>
      </View>

      {/* Original Spoken Thought Card — tapping replays the calm transformation */}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Spoken thought example. Tap to replay transformation."
        onPress={runTransformation}
        style={[
          styles.quoteCard,
          { backgroundColor: c.surfaceElevated, borderColor: c.border },
        ]}
      >
        <View style={[styles.spokenPill, { backgroundColor: c.terracottaSoft }]}>
          <Ionicons name="pulse-outline" size={13} color={c.terracotta} />
          <Text style={[styles.spokenPillText, { color: c.terracotta, fontFamily: f.sansBold }]}>
            SPOKEN THOUGHT
          </Text>
        </View>
        <Text style={[styles.quoteText, { color: c.textPrimary, fontFamily: f.serifRegular }]}>
          “Remind me Friday at 5 to send Rahul the Q3 deck, and I had an idea for an onboarding
          flow.”
        </Text>
      </Pressable>

      {/* Delicate Transformation Flow Connector */}
      <Animated.View
        accessible={false}
        style={[
          styles.connectorWrap,
          {
            opacity: connectorAnim,
            transform: [
              {
                translateY: connectorAnim.interpolate({
                  inputRange: [0, 1],
                  outputRange: [-4, 0],
                }),
              },
            ],
          },
        ]}
      >
        <View style={[styles.stemLine, { backgroundColor: connectorLineColor }]} />
        <View
          style={[
            styles.connectorPill,
            { backgroundColor: c.bg, borderColor: connectorLineColor },
          ]}
        >
          <View style={[styles.connectorDot, { backgroundColor: c.accent }]} />
          <Text style={[styles.connectorText, { color: c.accent, fontFamily: f.sansMedium }]}>
            Understood &amp; organised
          </Text>
        </View>
        <View style={styles.branchArea}>
          <View style={[styles.branchCenterStem, { backgroundColor: connectorLineColor }]} />
          <View
            style={[
              styles.branchHorizontalBar,
              {
                borderTopColor: connectorBranchColor,
                borderLeftColor: connectorBranchColor,
                borderRightColor: connectorBranchColor,
              },
            ]}
          />
        </View>
      </Animated.View>

      {/* Structured Output Card */}
      <View
        style={[
          styles.structuredCard,
          CARD_SHADOW,
          { backgroundColor: c.surface, borderColor: c.border },
        ]}
      >
        {/* Extracted Task */}
        <Animated.View style={[styles.structRow, makeRowStyle(item1Anim)]}>
          <View style={[styles.terracottaBar, { backgroundColor: c.terracotta }]} />
          <View style={styles.structTextWrap}>
            <Text
              numberOfLines={1}
              style={[styles.structTitle, { color: c.textPrimary, fontFamily: f.sansSemiBold }]}
            >
              Send Q3 deck to Rahul
            </Text>
            <Text
              numberOfLines={1}
              style={[styles.structMeta, { color: c.textSecondary, fontFamily: f.sansRegular }]}
            >
              Added to your tasks
            </Text>
          </View>
          <View style={[shared.tagChip, { backgroundColor: c.terracottaSoft }]}>
            <Text style={[shared.tagChipText, { color: c.terracotta, fontFamily: f.sansBold }]}>
              TASK
            </Text>
          </View>
        </Animated.View>

        {/* Extracted Reminder */}
        <Animated.View
          style={[
            styles.structRow,
            { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: c.border },
            makeRowStyle(item2Anim),
          ]}
        >
          <View style={[styles.miniCircle, { backgroundColor: c.successSoft }]}>
            <Ionicons name="notifications-outline" size={15} color={c.success} />
          </View>
          <View style={styles.structTextWrap}>
            <Text
              numberOfLines={1}
              style={[styles.structTitle, { color: c.textPrimary, fontFamily: f.sansSemiBold }]}
            >
              Friday, 5:00 PM
            </Text>
            <Text
              numberOfLines={1}
              style={[styles.structMeta, { color: c.textSecondary, fontFamily: f.sansRegular }]}
            >
              Linked to Rahul &amp; Q3 deck
            </Text>
          </View>
          <View style={[shared.tagChip, { backgroundColor: c.successSoft }]}>
            <Text style={[shared.tagChipText, { color: c.success, fontFamily: f.sansBold }]}>
              REMINDER
            </Text>
          </View>
        </Animated.View>

        {/* Extracted Idea */}
        <Animated.View
          style={[
            styles.structRow,
            { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: c.border },
            makeRowStyle(item3Anim),
          ]}
        >
          <View style={[styles.miniCircle, { backgroundColor: c.accentSoft }]}>
            <Ionicons name="bulb-outline" size={15} color={c.accent} />
          </View>
          <View style={styles.structTextWrap}>
            <Text
              numberOfLines={1}
              style={[styles.structTitle, { color: c.textPrimary, fontFamily: f.sansSemiBold }]}
            >
              Onboarding flow idea
            </Text>
            <Text
              numberOfLines={1}
              style={[styles.structMeta, { color: c.textSecondary, fontFamily: f.sansRegular }]}
            >
              Saved to ideas &amp; notes
            </Text>
          </View>
          <View style={[shared.tagChip, { backgroundColor: c.accentSoft }]}>
            <Text style={[shared.tagChipText, { color: c.accent, fontFamily: f.sansBold }]}>
              IDEA
            </Text>
          </View>
        </Animated.View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  headerBlock: {
    gap: 6,
    marginBottom: 4,
  },
  quoteCard: {
    borderRadius: 22,
    borderWidth: 1,
    padding: 20,
    gap: 12,
  },
  spokenPill: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    gap: 6,
    paddingVertical: 5,
    paddingHorizontal: 10,
    borderRadius: 999,
  },
  spokenPillText: {
    fontSize: 10.5,
    letterSpacing: 0.7,
  },
  quoteText: {
    fontSize: 19,
    lineHeight: 28,
    fontStyle: 'italic',
  },
  connectorWrap: {
    alignItems: 'center',
    marginVertical: -6,
  },
  stemLine: {
    width: 1.5,
    height: 16,
  },
  connectorPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingVertical: 5,
    paddingHorizontal: 12,
    borderRadius: 999,
    borderWidth: 1,
  },
  connectorDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  connectorText: {
    fontSize: 11.5,
  },
  branchArea: {
    width: 170,
    height: 20,
    alignItems: 'center',
  },
  branchCenterStem: {
    width: 1.5,
    height: 20,
  },
  branchHorizontalBar: {
    position: 'absolute',
    bottom: 0,
    width: 152,
    height: 9,
    borderTopWidth: 1.25,
    borderLeftWidth: 1.25,
    borderRightWidth: 1.25,
    borderTopLeftRadius: 8,
    borderTopRightRadius: 8,
  },
  structuredCard: {
    borderRadius: 22,
    borderWidth: 1,
    paddingHorizontal: 18,
    paddingVertical: 4,
  },
  structRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 15,
  },
  terracottaBar: {
    width: 3.5,
    height: 26,
    borderRadius: 2,
    marginHorizontal: 12,
  },
  miniCircle: {
    width: 28,
    height: 28,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  structTextWrap: {
    flex: 1,
    gap: 2,
  },
  structTitle: {
    fontSize: 15,
    lineHeight: 20,
  },
  structMeta: {
    fontSize: 12.5,
    lineHeight: 17,
  },
});
