import React from 'react';
import { ActivityIndicator, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { useFonts } from 'expo-font';
import {
  Newsreader_400Regular,
  Newsreader_500Medium,
  Newsreader_600SemiBold,
} from '@expo-google-fonts/newsreader';
import {
  PlusJakartaSans_400Regular,
  PlusJakartaSans_500Medium,
  PlusJakartaSans_600SemiBold,
  PlusJakartaSans_700Bold,
} from '@expo-google-fonts/plus-jakarta-sans';
import { MukiProvider, useMuki } from './src/ui/context/MukiContext';
import { NowScreen } from './src/ui/screens/NowScreen';
import { VaultScreen } from './src/ui/screens/VaultScreen';
import { WeekScreen } from './src/ui/screens/WeekScreen';
import { QuickCaptureOverlay } from './src/ui/components/QuickCaptureOverlay';
import { MemoryDetailModal } from './src/ui/components/MemoryDetailModal';
import { ReviewSheetModal } from './src/ui/components/ReviewSheetModal';
import { PrivacySettingsModal } from './src/ui/components/PrivacySettingsModal';
import { CARD_SHADOW } from './src/ui/theme/tokens';

function MukiShell() {
  const {
    ready,
    theme,
    activeTab,
    setActiveTab,
    openCapture,
    toastMessage,
  } = useMuki();

  const c = theme.colors;
  const f = theme.fonts;

  if (!ready) {
    return (
      <View style={[styles.loader, { backgroundColor: c.bg }]}>
        <ActivityIndicator size="small" color={c.accent} />
      </View>
    );
  }

  return (
    <SafeAreaView style={[styles.root, { backgroundColor: c.bg }]}>
      <StatusBar style={theme.isDark ? 'light' : 'dark'} />

      {/* Main Content */}
      <View style={{ flex: 1 }}>
        {activeTab === 'now' && <NowScreen />}
        {activeTab === 'vault' && <VaultScreen />}
        {activeTab === 'week' && <WeekScreen />}
      </View>

      {/* Quiet Toast */}
      {toastMessage && (
        <View
          pointerEvents="none"
          style={[styles.toast, { backgroundColor: c.textPrimary }]}
        >
          <Text style={[styles.toastText, { color: c.bg, fontFamily: f.sansMedium }]}>
            {toastMessage}
          </Text>
        </View>
      )}

      {/* Floating Minimal Bottom Dock: Now | Mic Capture | Vault | Week */}
      <View pointerEvents="box-none" style={styles.dockOuter}>
        <View
          style={[
            styles.dockPill,
            CARD_SHADOW,
            { backgroundColor: c.surface, borderColor: c.border },
          ]}
        >
          {/* Now Tab */}
          <Pressable
            accessibilityRole="tab"
            accessibilityState={{ selected: activeTab === 'now' }}
            onPress={() => setActiveTab('now')}
            style={[
              styles.dockTab,
              activeTab === 'now' && { backgroundColor: c.accent },
            ]}
          >
            <Ionicons
              name={activeTab === 'now' ? 'sunny' : 'sunny-outline'}
              size={19}
              color={activeTab === 'now' ? c.accentText : c.textSecondary}
            />
            <Text
              style={[
                styles.dockLabel,
                {
                  color: activeTab === 'now' ? c.accentText : c.textSecondary,
                  fontFamily: f.sansMedium,
                },
              ]}
            >
              Now
            </Text>
          </Pressable>

          {/* Prominent Tactile Voice Capture Orb (Tap = Voice, Long-Press = Type) */}
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Capture voice thought. Long press to type."
            onPress={() => openCapture('voice')}
            onLongPress={() => openCapture('text')}
            style={[
              styles.micOrb,
              { backgroundColor: c.accent, shadowColor: c.accent },
            ]}
          >
            <Ionicons name="mic-outline" size={25} color={c.accentText} />
          </Pressable>

          {/* Vault Tab (Unified Ask + Memory) */}
          <Pressable
            accessibilityRole="tab"
            accessibilityState={{ selected: activeTab === 'vault' }}
            onPress={() => setActiveTab('vault')}
            style={[
              styles.dockTab,
              activeTab === 'vault' && { backgroundColor: c.accent },
            ]}
          >
            <Ionicons
              name={activeTab === 'vault' ? 'folder-open' : 'folder-open-outline'}
              size={19}
              color={activeTab === 'vault' ? c.accentText : c.textSecondary}
            />
            <Text
              style={[
                styles.dockLabel,
                {
                  color: activeTab === 'vault' ? c.accentText : c.textSecondary,
                  fontFamily: f.sansMedium,
                },
              ]}
            >
              Vault
            </Text>
          </Pressable>

          {/* Week Tab */}
          <Pressable
            accessibilityRole="tab"
            accessibilityState={{ selected: activeTab === 'week' }}
            onPress={() => setActiveTab('week')}
            style={[
              styles.dockTab,
              activeTab === 'week' && { backgroundColor: c.accent },
            ]}
          >
            <Ionicons
              name={activeTab === 'week' ? 'calendar' : 'calendar-outline'}
              size={19}
              color={activeTab === 'week' ? c.accentText : c.textSecondary}
            />
            <Text
              style={[
                styles.dockLabel,
                {
                  color: activeTab === 'week' ? c.accentText : c.textSecondary,
                  fontFamily: f.sansMedium,
                },
              ]}
            >
              Week
            </Text>
          </Pressable>
        </View>
      </View>

      {/* Serene Global Overlays */}
      <QuickCaptureOverlay />
      <MemoryDetailModal />
      <ReviewSheetModal />
      <PrivacySettingsModal />
    </SafeAreaView>
  );
}

export default function App() {
  useFonts({
    Newsreader_400Regular,
    Newsreader_500Medium,
    Newsreader_600SemiBold,
    PlusJakartaSans_400Regular,
    PlusJakartaSans_500Medium,
    PlusJakartaSans_600SemiBold,
    PlusJakartaSans_700Bold,
  });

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
  },
  toast: {
    position: 'absolute',
    bottom: 108,
    alignSelf: 'center',
    paddingVertical: 10,
    paddingHorizontal: 18,
    borderRadius: 999,
    zIndex: 25,
  },
  toastText: {
    fontSize: 13,
  },
  dockOuter: {
    position: 'absolute',
    left: 20,
    right: 20,
    bottom: Platform.OS === 'ios' ? 22 : 18,
    alignItems: 'center',
  },
  dockPill: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    width: '100%',
    maxWidth: 420,
    borderRadius: 999,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  dockTab: {
    width: 66,
    height: 54,
    borderRadius: 999,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 2,
  },
  dockLabel: {
    fontSize: 11,
  },
  micOrb: {
    width: 58,
    height: 58,
    borderRadius: 999,
    alignItems: 'center',
    justifyContent: 'center',
    marginVertical: -6,
    shadowOpacity: 0.24,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 5 },
    elevation: 6,
  },
});
