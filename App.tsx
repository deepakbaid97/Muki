import React, { useEffect } from 'react';
import { BackHandler, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import * as SplashScreen from 'expo-splash-screen';
import { SafeAreaProvider, SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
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
import { ActiveTab, MukiProvider, useMuki } from './src/ui/context/MukiContext';
import { NowScreen } from './src/ui/screens/NowScreen';
import { OnboardingScreen } from './src/ui/screens/OnboardingScreen';
import { VaultScreen } from './src/ui/screens/VaultScreen';
import { WeekScreen } from './src/ui/screens/WeekScreen';
import { QuickCaptureOverlay } from './src/ui/components/QuickCaptureOverlay';
import { QuickRecordingReviewModal } from './src/ui/components/QuickRecordingReviewModal';
import { MemoryDetailModal } from './src/ui/components/MemoryDetailModal';
import { ReviewSheetModal } from './src/ui/components/ReviewSheetModal';
import { PrivacySettingsModal } from './src/ui/components/PrivacySettingsModal';
import { BrandedSplashOverlay } from './src/ui/components/BrandedSplashOverlay';
import { AppErrorBoundary } from './src/ui/components/AppErrorBoundary';
import { CARD_SHADOW } from './src/ui/theme/tokens';

// Keep native splash visible until fonts and Muki's local database are ready.
SplashScreen.preventAutoHideAsync().catch(() => {});
try {
  SplashScreen.setOptions({ duration: 300, fade: true });
} catch {
  // Web or older runtime without setOptions
}

const NAV_ITEMS: {
  id: ActiveTab;
  label: string;
  icon: keyof typeof Ionicons.glyphMap;
  activeIcon: keyof typeof Ionicons.glyphMap;
}[] = [
  { id: 'now', label: 'Now', icon: 'sunny-outline', activeIcon: 'sunny' },
  { id: 'vault', label: 'Vault', icon: 'folder-open-outline', activeIcon: 'folder-open' },
  { id: 'week', label: 'Week', icon: 'calendar-outline', activeIcon: 'calendar' },
];

function MukiShell({ fontsReady }: { readonly fontsReady: boolean }) {
  const {
    ready,
    theme,
    activeTab,
    setActiveTab,
    openCapture,
    onboardingOpen,
    closeOnboarding,
    showToast,
    toastMessage,
  } = useMuki();
  const insets = useSafeAreaInsets();

  const appReady = ready && fontsReady;

  useEffect(() => {
    if (appReady) {
      SplashScreen.hideAsync().catch(() => {});
    }
  }, [appReady]);

  // Android hardware back button: return calmly to Now from secondary tabs before exiting
  useEffect(() => {
    if (Platform.OS !== 'android' || onboardingOpen) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (activeTab !== 'now') {
        setActiveTab('now');
        return true;
      }
      return false;
    });
    return () => sub.remove();
  }, [activeTab, setActiveTab, onboardingOpen]);

  const c = theme.colors;
  const f = theme.fonts;

  return (
    <SafeAreaView style={[styles.root, { backgroundColor: c.bg }]}>
      <StatusBar style={theme.isDark ? 'light' : 'dark'} />

      {ready && onboardingOpen && (
        <>
          <OnboardingScreen
            onFinish={(reason) => {
              closeOnboarding();
              setActiveTab('now');
              if (reason === 'completed-samples') {
                showToast('Sample memories ready to explore');
              } else if (reason === 'completed-capture') {
                showToast('Welcome to Muki');
              }
            }}
          />

          {/* Quiet Toast above onboarding */}
          {toastMessage && (
            <View
              pointerEvents="none"
              style={[
                styles.toast,
                {
                  backgroundColor: c.textPrimary,
                  bottom: Math.max(insets.bottom, 16) + 84,
                },
              ]}
            >
              <Text style={[styles.toastText, { color: c.bg, fontFamily: f.sansMedium }]}>
                {toastMessage}
              </Text>
            </View>
          )}

          {/* Keep QuickCaptureOverlay mounted so Screen 5 uses the real voice/text capture pipeline */}
          <QuickCaptureOverlay />
        </>
      )}

      {ready && !onboardingOpen && (
        <>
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
              style={[
                styles.toast,
                {
                  backgroundColor: c.textPrimary,
                  bottom: Math.max(insets.bottom, 16) + 84,
                },
              ]}
            >
              <Text style={[styles.toastText, { color: c.bg, fontFamily: f.sansMedium }]}>
                {toastMessage}
              </Text>
            </View>
          )}

          {/* Balanced Floating Bottom Bar: Symmetrical 3-Tab Pill + Dedicated Thumb Mic Orb */}
          <View
            pointerEvents="box-none"
            style={[
              styles.dockOuter,
              { bottom: Math.max(insets.bottom + 8, 18) },
            ]}
          >
            <View style={styles.dockRow}>
              <View
                style={[
                  styles.navPill,
                  CARD_SHADOW,
                  { backgroundColor: c.surface, borderColor: c.border },
                ]}
              >
                {NAV_ITEMS.map((item) => {
                  const active = activeTab === item.id;
                  return (
                    <Pressable
                      key={item.id}
                      accessibilityRole="tab"
                      accessibilityState={{ selected: active }}
                      onPress={() => setActiveTab(item.id)}
                      style={[
                        styles.navTab,
                        active && { backgroundColor: c.accentSoft },
                      ]}
                    >
                      <Ionicons
                        name={active ? item.activeIcon : item.icon}
                        size={18}
                        color={active ? c.accent : c.textSecondary}
                      />
                      <Text
                        style={[
                          styles.navLabel,
                          {
                            color: active ? c.accent : c.textSecondary,
                            fontFamily: active ? f.sansSemiBold : f.sansMedium,
                          },
                        ]}
                      >
                        {item.label}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>

              {/* Standalone Tactile Voice Capture Orb (Tap = Voice, Long-Press = Type) */}
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Capture voice thought. Long press to type."
                onPress={() => openCapture('voice')}
                onLongPress={() => openCapture('text')}
                style={[
                  styles.micOrb,
                  { backgroundColor: c.accent, shadowColor: '#000' },
                ]}
              >
                <Ionicons name="mic-outline" size={24} color={c.accentText} />
              </Pressable>
            </View>
          </View>

          {/* Serene Global Overlays */}
          <QuickCaptureOverlay />
          <QuickRecordingReviewModal />
          <MemoryDetailModal />
          <ReviewSheetModal />
          <PrivacySettingsModal />
        </>
      )}

      <BrandedSplashOverlay appReady={appReady} theme={theme} />
    </SafeAreaView>
  );
}

export default function App() {
  const [fontsLoaded, fontError] = useFonts({
    Newsreader_400Regular,
    Newsreader_500Medium,
    Newsreader_600SemiBold,
    PlusJakartaSans_400Regular,
    PlusJakartaSans_500Medium,
    PlusJakartaSans_600SemiBold,
    PlusJakartaSans_700Bold,
  });

  const fontsReady = fontsLoaded || Boolean(fontError);

  return (
    <AppErrorBoundary>
      <SafeAreaProvider>
        <MukiProvider>
          <MukiShell fontsReady={fontsReady} />
        </MukiProvider>
      </SafeAreaProvider>
    </AppErrorBoundary>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
  toast: {
    position: 'absolute',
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
    alignItems: 'center',
  },
  dockRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    width: '100%',
    maxWidth: 420,
  },
  navPill: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderRadius: 999,
    borderWidth: 1,
    padding: 6,
    gap: 4,
  },
  navTab: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    height: 46,
    borderRadius: 999,
    gap: 6,
  },
  navLabel: {
    fontSize: 13,
  },
  micOrb: {
    width: 58,
    height: 58,
    borderRadius: 999,
    alignItems: 'center',
    justifyContent: 'center',
    shadowOpacity: 0.22,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 5 },
    elevation: 6,
  },
});
