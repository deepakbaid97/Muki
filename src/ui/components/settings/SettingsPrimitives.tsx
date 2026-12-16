import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { CARD_SHADOW, MukiTheme } from '../../theme/tokens';

interface SettingsSectionProps {
  readonly theme: MukiTheme;
  readonly title?: string;
  readonly children: React.ReactNode;
}

/**
 * Grouped editorial card container with optional uppercase section eyebrow
 * and automatic hairline dividers between non-null children.
 */
export function SettingsSection({ theme, title, children }: SettingsSectionProps) {
  const c = theme.colors;
  const f = theme.fonts;
  const items = React.Children.toArray(children).filter(Boolean);
  if (items.length === 0) return null;

  return (
    <View style={styles.sectionBlock}>
      {title && (
        <Text style={[styles.eyebrow, { color: c.textSecondary, fontFamily: f.sansSemiBold }]}>
          {title}
        </Text>
      )}
      <View
        style={[
          styles.groupCard,
          CARD_SHADOW,
          { backgroundColor: c.surface, borderColor: c.border },
        ]}
      >
        {items.map((child, idx) => (
          <View
            key={idx}
            style={
              idx > 0
                ? { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: c.border }
                : undefined
            }
          >
            {child}
          </View>
        ))}
      </View>
    </View>
  );
}

interface SettingsRowProps {
  readonly theme: MukiTheme;
  readonly icon?: keyof typeof Ionicons.glyphMap;
  readonly iconColor?: string;
  readonly label: string;
  readonly subtitle?: string;
  readonly value?: string;
  readonly chevron?: 'forward' | 'external' | 'none';
  readonly danger?: boolean;
  readonly rightElement?: React.ReactNode;
  readonly onPress?: () => void;
  readonly accessibilityLabel?: string;
}

export function SettingsRow({
  theme,
  icon,
  iconColor,
  label,
  subtitle,
  value,
  chevron = 'none',
  danger = false,
  rightElement,
  onPress,
  accessibilityLabel,
}: SettingsRowProps) {
  const c = theme.colors;
  const f = theme.fonts;
  const labelTint = danger ? c.danger : c.textPrimary;
  const resolvedIconTint = iconColor ?? (danger ? c.danger : c.textPrimary);

  const content = (
    <View style={styles.row}>
      {icon && (
        <Ionicons
          name={icon}
          size={19}
          color={resolvedIconTint}
          style={styles.rowIcon}
        />
      )}
      <View style={styles.rowTextWrap}>
        <Text
          numberOfLines={1}
          style={[styles.rowLabel, { color: labelTint, fontFamily: f.sansMedium }]}
        >
          {label}
        </Text>
        {subtitle && (
          <Text
            numberOfLines={2}
            style={[styles.rowSubtitle, { color: c.textSecondary, fontFamily: f.sansRegular }]}
          >
            {subtitle}
          </Text>
        )}
      </View>

      {rightElement ? (
        <View style={styles.rowRight}>{rightElement}</View>
      ) : (
        (value || chevron !== 'none') && (
          <View style={styles.rowTrailing}>
            {value && (
              <Text
                numberOfLines={1}
                ellipsizeMode="tail"
                style={[styles.rowValue, { color: c.textSecondary, fontFamily: f.sansRegular }]}
              >
                {value}
              </Text>
            )}
            {chevron === 'forward' && (
              <Ionicons
                name="chevron-forward"
                size={16}
                color={c.textMuted}
                style={styles.chevronIcon}
              />
            )}
            {chevron === 'external' && (
              <Ionicons
                name="arrow-up-outline"
                size={15}
                color={c.textMuted}
                style={[styles.chevronIcon, styles.externalArrow]}
              />
            )}
          </View>
        )
      )}
    </View>
  );

  if (!onPress) return content;

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      onPress={onPress}
      style={({ pressed }) => [
        pressed && { backgroundColor: c.surfaceElevated },
      ]}
    >
      {content}
    </Pressable>
  );
}

interface SettingsSubHeaderProps {
  readonly theme: MukiTheme;
  readonly title: string;
  readonly subtitle: string;
  readonly onBack: () => void;
}

export function SettingsSubHeader({
  theme,
  title,
  subtitle,
  onBack,
}: SettingsSubHeaderProps) {
  const c = theme.colors;
  const f = theme.fonts;

  return (
    <View style={styles.subHeader}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Back to Settings"
        onPress={onBack}
        style={({ pressed }) => [
          styles.backPill,
          { backgroundColor: c.surfaceElevated, opacity: pressed ? 0.8 : 1 },
        ]}
      >
        <Ionicons name="chevron-back" size={16} color={c.accent} />
        <Text style={[styles.backPillText, { color: c.accent, fontFamily: f.sansSemiBold }]}>
          Settings
        </Text>
      </Pressable>

      <Text style={[styles.subTitle, { color: c.textPrimary, fontFamily: f.serifMedium }]}>
        {title}
      </Text>
      <Text style={[styles.subSubtitle, { color: c.textSecondary, fontFamily: f.sansRegular }]}>
        {subtitle}
      </Text>
    </View>
  );
}

interface SegmentedOption<T extends string> {
  readonly id: T;
  readonly label: string;
}

interface SegmentedPillProps<T extends string> {
  readonly theme: MukiTheme;
  readonly options: readonly SegmentedOption<T>[];
  readonly value: T;
  readonly onChange: (value: T) => void;
  readonly compact?: boolean;
  readonly fullWidth?: boolean;
}

export function SegmentedPill<T extends string>({
  theme,
  options,
  value,
  onChange,
  compact = false,
  fullWidth = false,
}: SegmentedPillProps<T>) {
  const c = theme.colors;
  const f = theme.fonts;

  return (
    <View
      style={[
        styles.segTrack,
        { backgroundColor: c.surfaceElevated },
        fullWidth && { width: '100%' },
      ]}
    >
      {options.map((opt) => {
        const active = opt.id === value;
        return (
          <Pressable
            key={opt.id}
            accessibilityRole="button"
            accessibilityState={{ selected: active }}
            onPress={() => onChange(opt.id)}
            style={[
              styles.segOption,
              compact ? styles.segOptionCompact : styles.segOptionRegular,
              fullWidth && { flex: 1 },
              active && [{ backgroundColor: c.surface }, CARD_SHADOW],
            ]}
          >
            <Text
              numberOfLines={1}
              style={[
                compact ? styles.segTextCompact : styles.segTextRegular,
                {
                  color: active ? c.textPrimary : c.textSecondary,
                  fontFamily: active ? f.sansSemiBold : f.sansMedium,
                },
              ]}
            >
              {opt.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  sectionBlock: {
    gap: 8,
  },
  eyebrow: {
    fontSize: 11,
    letterSpacing: 0.9,
    paddingHorizontal: 4,
  },
  groupCard: {
    borderRadius: 20,
    borderWidth: 1,
    overflow: 'hidden',
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 15,
    paddingHorizontal: 16,
  },
  rowIcon: {
    width: 22,
    textAlign: 'center',
  },
  rowTextWrap: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  rowLabel: {
    fontSize: 15,
    lineHeight: 20,
  },
  rowSubtitle: {
    fontSize: 12.5,
    lineHeight: 17,
  },
  rowRight: {
    alignItems: 'flex-end',
    justifyContent: 'center',
  },
  rowTrailing: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end',
    flexShrink: 1,
    gap: 6,
    maxWidth: '46%',
  },
  rowValue: {
    fontSize: 14,
    flexShrink: 1,
    textAlign: 'right',
  },
  chevronIcon: {
    flexShrink: 0,
  },
  externalArrow: {
    transform: [{ rotate: '45deg' }],
  },
  subHeader: {
    gap: 6,
    marginBottom: 4,
  },
  backPill: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    gap: 4,
    paddingVertical: 7,
    paddingHorizontal: 12,
    borderRadius: 999,
    marginBottom: 8,
  },
  backPillText: {
    fontSize: 13.5,
  },
  subTitle: {
    fontSize: 27,
    lineHeight: 33,
    letterSpacing: -0.3,
  },
  subSubtitle: {
    fontSize: 14,
    lineHeight: 20,
  },
  segTrack: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: 999,
    padding: 3,
    gap: 2,
  },
  segOption: {
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 999,
  },
  segOptionCompact: {
    paddingVertical: 6,
    paddingHorizontal: 11,
  },
  segOptionRegular: {
    paddingVertical: 10,
    paddingHorizontal: 16,
  },
  segTextCompact: {
    fontSize: 12.5,
  },
  segTextRegular: {
    fontSize: 13.5,
  },
});
