import React, { useState } from 'react';
import { Platform, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import type { ChecklistNoteWidget } from '../../core/widgets/types';
import type { MukiTheme } from '../theme/tokens';

export interface ChecklistWidgetCardProps {
  readonly widget: ChecklistNoteWidget;
  readonly theme: MukiTheme;
  readonly onToggleItem: (itemId: string) => Promise<void>;
  readonly onAddItem: (text: string) => Promise<void>;
  readonly onRemoveItem: (itemId: string) => Promise<void>;
  readonly onClearChecked: () => Promise<void>;
  readonly onSendToLivingList?: () => Promise<void>;
  readonly onDismiss: () => Promise<void>;
}

export function ChecklistWidgetCard({
  widget,
  theme,
  onToggleItem,
  onAddItem,
  onRemoveItem,
  onClearChecked,
  onSendToLivingList,
  onDismiss,
}: ChecklistWidgetCardProps) {
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);

  const c = theme.colors;
  const f = theme.fonts;
  const items = widget.data.items;
  const checkedCount = items.filter((it) => it.checked).length;

  const handleToggle = async (itemId: string) => {
    if (Platform.OS !== 'web') {
      Haptics.selectionAsync().catch(() => {});
    }
    await onToggleItem(itemId);
  };

  const handleAdd = async () => {
    const clean = draft.trim();
    if (!clean || busy) return;
    setBusy(true);
    try {
      await onAddItem(clean);
      setDraft('');
    } finally {
      setBusy(false);
    }
  };

  return (
    <View style={[styles.card, { backgroundColor: c.surface, borderColor: c.border }]}>
      <View style={styles.header}>
        <View style={styles.headerLeft}>
          <View style={[styles.iconBadge, { backgroundColor: c.accentSoft }]}>
            <Ionicons name="checkbox-outline" size={14} color={c.accent} />
          </View>
          <Text
            numberOfLines={1}
            style={[styles.title, { color: c.textPrimary, fontFamily: f.sansSemiBold }]}
          >
            {widget.data.listName}
          </Text>
          <View style={[styles.progressPill, { backgroundColor: c.surfaceElevated }]}>
            <Text style={[styles.progressText, { color: c.textSecondary, fontFamily: f.sansMedium }]}>
              {checkedCount}/{items.length}
            </Text>
          </View>
        </View>

        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Remove checklist widget"
          onPress={onDismiss}
          hitSlop={8}
        >
          <Ionicons name="close" size={16} color={c.textMuted} />
        </Pressable>
      </View>

      {items.length === 0 ? (
        <Text style={[styles.emptyText, { color: c.textMuted, fontFamily: f.sansRegular }]}>
          No items yet — add one below.
        </Text>
      ) : (
        <View style={styles.list}>
          {items.map((item, idx) => (
            <View
              key={item.id}
              style={[
                styles.row,
                idx > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: c.border },
              ]}
            >
              <Pressable
                accessibilityRole="checkbox"
                accessibilityState={{ checked: item.checked }}
                onPress={() => handleToggle(item.id)}
                style={styles.rowTap}
              >
                <View
                  style={[
                    styles.checkbox,
                    {
                      borderColor: item.checked ? c.success : c.borderStrong,
                      backgroundColor: item.checked ? c.success : 'transparent',
                    },
                  ]}
                >
                  {item.checked && <Ionicons name="checkmark" size={12} color="#FFFFFF" />}
                </View>
                <Text
                  style={[
                    styles.itemText,
                    {
                      color: item.checked ? c.textMuted : c.textPrimary,
                      fontFamily: f.sansRegular,
                    },
                    item.checked && styles.itemChecked,
                  ]}
                >
                  {item.text}
                </Text>
              </Pressable>

              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`Delete ${item.text}`}
                onPress={() => onRemoveItem(item.id)}
                hitSlop={8}
                style={styles.removeBtn}
              >
                <Ionicons name="close-outline" size={16} color={c.textMuted} />
              </Pressable>
            </View>
          ))}
        </View>
      )}

      {/* Inline Add Item */}
      <View style={[styles.addRow, { backgroundColor: c.bg, borderColor: c.border }]}>
        <TextInput
          value={draft}
          onChangeText={setDraft}
          onSubmitEditing={handleAdd}
          placeholder="Add item…"
          placeholderTextColor={c.textMuted}
          returnKeyType="done"
          style={[styles.addInput, { color: c.textPrimary, fontFamily: f.sansRegular }]}
        />
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Add checklist item"
          disabled={!draft.trim() || busy}
          onPress={handleAdd}
          style={[
            styles.addBtn,
            { backgroundColor: draft.trim() ? c.accent : c.surfaceElevated },
          ]}
        >
          <Ionicons
            name="add"
            size={16}
            color={draft.trim() ? c.accentText : c.textMuted}
          />
        </Pressable>
      </View>

      {/* Optional Footer Actions */}
      {(checkedCount > 0 || (!widget.data.isLivingList && onSendToLivingList)) && (
        <View style={styles.footerRow}>
          {checkedCount > 0 && (
            <Pressable
              onPress={onClearChecked}
              style={[styles.footerPill, { backgroundColor: c.surfaceElevated }]}
            >
              <Text
                style={[styles.footerPillText, { color: c.textSecondary, fontFamily: f.sansMedium }]}
              >
                Clear done ({checkedCount})
              </Text>
            </Pressable>
          )}
          {!widget.data.isLivingList && onSendToLivingList && (
            <Pressable
              onPress={onSendToLivingList}
              style={[styles.footerPill, { backgroundColor: c.accentSoft }]}
            >
              <Text style={[styles.footerPillText, { color: c.accent, fontFamily: f.sansSemiBold }]}>
                Send to {widget.data.listName} ↗
              </Text>
            </Pressable>
          )}
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    borderRadius: 18,
    borderWidth: 1,
    padding: 14,
    gap: 10,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  headerLeft: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  iconBadge: {
    width: 24,
    height: 24,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  title: {
    fontSize: 14,
    flexShrink: 1,
  },
  progressPill: {
    borderRadius: 99,
    paddingHorizontal: 8,
    paddingVertical: 2,
  },
  progressText: {
    fontSize: 11,
  },
  emptyText: {
    fontSize: 13,
    paddingVertical: 4,
  },
  list: {
    gap: 0,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 8,
    gap: 8,
  },
  rowTap: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  checkbox: {
    width: 20,
    height: 20,
    borderRadius: 6,
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  itemText: {
    flex: 1,
    fontSize: 14,
    lineHeight: 19,
  },
  itemChecked: {
    textDecorationLine: 'line-through',
  },
  removeBtn: {
    padding: 2,
    opacity: 0.7,
  },
  addRow: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: 12,
    borderWidth: 1,
    paddingLeft: 12,
    paddingRight: 4,
    paddingVertical: 4,
    gap: 8,
  },
  addInput: {
    flex: 1,
    fontSize: 13,
    paddingVertical: 4,
  },
  addBtn: {
    width: 28,
    height: 28,
    borderRadius: 9,
    alignItems: 'center',
    justifyContent: 'center',
  },
  footerRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  footerPill: {
    borderRadius: 99,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  footerPillText: {
    fontSize: 12,
  },
});
