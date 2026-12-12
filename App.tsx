import React from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { ActiveTab, MukiProvider, useMuki } from './src/ui/context/MukiContext';
import { TodayScreen } from './src/ui/screens/TodayScreen';
import { InboxScreen } from './src/ui/screens/InboxScreen';
import { AssistantScreen } from './src/ui/screens/AssistantScreen';
import { MemoryScreen } from './src/ui/screens/MemoryScreen';
import { PlanScreen } from './src/ui/screens/PlanScreen';
import { QuickCaptureOverlay } from './src/ui/components/QuickCaptureOverlay';
import { MemoryDetailModal } from './src/ui/components/MemoryDetailModal';
import { PrivacySettingsModal } from './src/ui/components/PrivacySettingsModal';

const TABS: {
  id: ActiveTab;
  label: string;
  icon: keyof typeof Ionicons.glyphMap;
  activeIcon: keyof typeof Ionicons.glyphMap;
}[] = [
  { id: 'today', label: 'Today', icon: 'sunny-outline', activeIcon: 'sunny' },
  { id: 'inbox', label: 'Inbox', icon: 'file-tray-outline', activeIcon: 'file-tray' },
  { id: 'assistant', label: 'Ask', icon: 'chatbubble-ellipses-outline', activeIcon: 'chatbubble-ellipses' },
  { id: 'memory', label: 'Memory', icon: 'book-outline', activeIcon: 'book' },
  { id: 'plan', label: 'Plan', icon: 'calendar-outline', activeIcon: 'calendar' },
];

function MukiShell() {
  const {
    ready,
    theme,
    activeTab,
    setActiveTab,
    openCapture,
    setSettingsOpen,
    privacySettings,
    memories,
    suggestedRelations,
    toastMessage,
  } = useMuki();

  const c = theme.colors;

  if (!ready) {
    return (
      <View style={[styles.loader, { backgroundColor: c.bg }]}>
        <ActivityIndicator size="small" color={c.accent} />
        <Text style={[styles.loaderText, { color: c.textSecondary }]}>Opening local vault…</Text>
      </View>
    );
  }

  const inboxCount =
    memories.filter((m) => m.processingStatus === 'failed' || m.needsReview).length +
    suggestedRelations.length;

  return (
    <SafeAreaView style={[styles.root, { backgroundColor: c.bg }]}>
      <StatusBar style={theme.isDark ? 'light' : 'dark'} />

      {/* Minimal Top Bar */}
      <View style={[styles.topBar, { borderBottomColor: c.border, backgroundColor: c.bg }]}>
        <View style={styles.brandRow}>
          <View style={[styles.brandMark, { backgroundColor: c.accent }]}>
            <Text style={[styles.brandLetter, { color: c.accentText }]}>M</Text>
          </View>
          <Text style={[styles.brandName, { color: c.textPrimary }]}>Muki</Text>
        </View>

        <View style={styles.topRight}>
          <Pressable
            onPress={() => setSettingsOpen(true)}
            style={[styles.statusPill, { backgroundColor: c.surface, borderColor: c.border }]}
          >
            <View
              style={[
                styles.statusDot,
                { backgroundColor: privacySettings.cloudAiEnabled ? c.warning : c.success },
              ]}
            />
            <Text style={[styles.statusText, { color: c.textSecondary }]}>
              {privacySettings.cloudAiEnabled ? 'Cloud Opt-In' : 'Local Offline'}
            </Text>
          </Pressable>

          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Privacy and settings"
            onPress={() => setSettingsOpen(true)}
            style={[styles.iconBtn, { backgroundColor: c.surface, borderColor: c.border }]}
          >
            <Ionicons name="shield-outline" size={18} color={c.textPrimary} />
          </Pressable>
        </View>
      </View>

      {/* Main Content */}
      <View style={{ flex: 1 }}>
        {activeTab === 'today' && <TodayScreen />}
        {activeTab === 'inbox' && <InboxScreen />}
        {activeTab === 'assistant' && <AssistantScreen />}
        {activeTab === 'memory' && <MemoryScreen />}
        {activeTab === 'plan' && <PlanScreen />}
      </View>

      {/* Subtle Toast Confirmation */}
      {toastMessage && (
        <View
          pointerEvents="none"
          style={[styles.toast, { backgroundColor: c.textPrimary }]}
        >
          <Text style={[styles.toastText, { color: c.bg }]}>{toastMessage}</Text>
        </View>
      )}

      {/* Floating Quick Capture Trigger */}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Open quick capture"
        onPress={() => openCapture('voice')}
        onLongPress={() => openCapture('text')}
        style={[
          styles.fab,
          {
            backgroundColor: c.accent,
            shadowColor: '#000',
          },
        ]}
      >
        <Ionicons name="add" size={26} color={c.accentText} />
      </Pressable>

      {/* Calm Bottom Navigation Bar */}
      <View style={[styles.tabBar, { backgroundColor: c.surface, borderTopColor: c.border }]}>
        <View style={styles.tabInner}>
          {TABS.map((t) => {
            const active = activeTab === t.id;
            return (
              <Pressable
                key={t.id}
                accessibilityRole="tab"
                accessibilityState={{ selected: active }}
                onPress={() => setActiveTab(t.id)}
                style={styles.tabBtn}
              >
                <View style={styles.tabIconWrap}>
                  <Ionicons
                    name={active ? t.activeIcon : t.icon}
                    size={20}
                    color={active ? c.accent : c.textMuted}
                  />
                  {t.id === 'inbox' && inboxCount > 0 && (
                    <View style={[styles.badge, { backgroundColor: c.warning }]}>
                      <Text style={styles.badgeText}>{inboxCount > 9 ? '9+' : inboxCount}</Text>
                    </View>
                  )}
                </View>
                <Text
                  style={[
                    styles.tabLabel,
                    { color: active ? c.accent : c.textMuted, fontWeight: active ? '700' : '500' },
                  ]}
                >
                  {t.label}
                </Text>
              </Pressable>
            );
          })}
        </View>
      </View>

      {/* Global Overlays */}
      <QuickCaptureOverlay />
      <MemoryDetailModal />
      <PrivacySettingsModal />
    </SafeAreaView>
  );
}

export default function App() {
  return (
    <SafeAreaProvider>
      <MukiProvider>
        <MukiShell />
      </MukiProvider>
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
  loader: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
  },
  loaderText: {
    fontSize: 14,
  },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 20,
    paddingVertical: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  brandRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  brandMark: {
    width: 28,
    height: 28,
    borderRadius: 9,
    alignItems: 'center',
    justifyContent: 'center',
  },
  brandLetter: {
    fontSize: 15,
    fontWeight: '700',
  },
  brandName: {
    fontSize: 18,
    fontWeight: '700',
    letterSpacing: -0.3,
  },
  topRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  statusPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingVertical: 6,
    paddingHorizontal: 11,
    borderRadius: 999,
    borderWidth: 1,
  },
  statusDot: {
    width: 7,
    height: 7,
    borderRadius: 99,
  },
  statusText: {
    fontSize: 12,
    fontWeight: '600',
  },
  iconBtn: {
    width: 34,
    height: 34,
    borderRadius: 99,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  toast: {
    position: 'absolute',
    bottom: 86,
    alignSelf: 'center',
    paddingVertical: 10,
    paddingHorizontal: 18,
    borderRadius: 999,
    zIndex: 20,
    shadowColor: '#000',
    shadowOpacity: 0.16,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 4 },
    elevation: 6,
  },
  toastText: {
    fontSize: 13,
    fontWeight: '600',
  },
  fab: {
    position: 'absolute',
    right: 22,
    bottom: 84,
    width: 54,
    height: 54,
    borderRadius: 99,
    alignItems: 'center',
    justifyContent: 'center',
    shadowOpacity: 0.2,
    shadowRadius: 14,
    shadowOffset: { width: 0, height: 6 },
    elevation: 8,
    zIndex: 15,
  },
  tabBar: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    borderTopWidth: 1,
    paddingVertical: 8,
    paddingBottom: 12,
  },
  tabInner: {
    flexDirection: 'row',
    justifyContent: 'space-around',
    maxWidth: 680,
    width: '100%',
    alignSelf: 'center',
  },
  tabBtn: {
    alignItems: 'center',
    justifyContent: 'center',
    gap: 3,
    paddingHorizontal: 12,
    paddingVertical: 2,
  },
  tabIconWrap: {
    position: 'relative',
  },
  badge: {
    position: 'absolute',
    top: -5,
    right: -10,
    minWidth: 16,
    height: 16,
    borderRadius: 99,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 4,
  },
  badgeText: {
    color: '#FFFFFF',
    fontSize: 9,
    fontWeight: '700',
  },
  tabLabel: {
    fontSize: 11,
  },
});
