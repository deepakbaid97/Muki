import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Animated,
  Easing,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { PrivacySettings } from '../../core/domain/types';
import { useMuki } from '../context/MukiContext';
import { AiLabsSubView } from './settings/AiLabsSubView';
import { SettingsOverviewView, SettingsSubRoute } from './settings/SettingsOverviewView';
import { SmartSearchSettingsView } from './settings/SmartSearchSettingsView';
import { VoiceTranscriptionSettingsView } from './settings/VoiceTranscriptionSettingsView';

export function PrivacySettingsModal() {
  const {
    settingsOpen,
    setSettingsOpen,
    replayOnboarding,
    privacySettings,
    lexiconEntries,
    service,
    theme,
    overlayState,
    refreshOverlayState,
    appUpdateSnapshot,
    checkForAppUpdate,
    openAppUpdateStore,
    refreshAll,
    showToast,
  } = useMuki();
  const insets = useSafeAreaInsets();

  const [route, setRoute] = useState<SettingsSubRoute>('overview');
  const fadeAnim = useRef(new Animated.Value(1)).current;
  const slideAnim = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    if (!settingsOpen) {
      setRoute('overview');
    }
  }, [settingsOpen]);

  const animateTransition = useCallback(
    (direction: 1 | -1) => {
      fadeAnim.setValue(0.4);
      slideAnim.setValue(direction * 14);
      Animated.parallel([
        Animated.timing(fadeAnim, {
          toValue: 1,
          duration: 210,
          easing: Easing.out(Easing.cubic),
          useNativeDriver: true,
        }),
        Animated.timing(slideAnim, {
          toValue: 0,
          duration: 210,
          easing: Easing.out(Easing.cubic),
          useNativeDriver: true,
        }),
      ]).start();
    },
    [fadeAnim, slideAnim]
  );

  const navigateTo = useCallback(
    (next: SettingsSubRoute) => {
      const direction: 1 | -1 = next === 'overview' ? -1 : 1;
      setRoute(next);
      animateTransition(direction);
    },
    [animateTransition]
  );

  const handleRequestClose = useCallback(() => {
    if (route !== 'overview') {
      navigateTo('overview');
      return;
    }
    setSettingsOpen(false);
  }, [navigateTo, route, setSettingsOpen]);

  const updateSettings = useCallback(
    async (patch: Partial<PrivacySettings>) => {
      await service.updatePrivacySettings(patch);
      await refreshAll();
    },
    [service, refreshAll]
  );

  if (!settingsOpen) return null;

  const c = theme.colors;
  const f = theme.fonts;

  return (
    <Modal
      visible={settingsOpen}
      animationType="slide"
      presentationStyle="pageSheet"
      onRequestClose={handleRequestClose}
    >
      <View
        style={[
          styles.root,
          {
            backgroundColor: c.bg,
            paddingTop: Math.max(insets.top, 12),
            paddingBottom: Math.max(insets.bottom, 12),
          },
        ]}
      >
        <View style={styles.frame}>
          {/* Root Header (only on Overview; sub-views render their own ‹ Settings header) */}
          {route === 'overview' && (
            <View style={styles.header}>
              <Text style={[styles.title, { color: c.textPrimary, fontFamily: f.serifMedium }]}>
                Settings
              </Text>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Close settings"
                onPress={() => setSettingsOpen(false)}
                style={({ pressed }) => [
                  styles.closeBtn,
                  { backgroundColor: c.surfaceElevated, opacity: pressed ? 0.75 : 1 },
                ]}
              >
                <Ionicons name="close" size={19} color={c.textPrimary} />
              </Pressable>
            </View>
          )}

          <ScrollView
            style={{ flex: 1 }}
            contentContainerStyle={styles.scrollBody}
            showsVerticalScrollIndicator={false}
            keyboardShouldPersistTaps="handled"
          >
            <Animated.View
              style={{
                opacity: fadeAnim,
                transform: [{ translateX: slideAnim }],
              }}
            >
              {route === 'overview' && (
                <SettingsOverviewView
                  theme={theme}
                  service={service}
                  privacySettings={privacySettings}
                  overlayState={overlayState}
                  refreshOverlayState={refreshOverlayState}
                  appUpdateSnapshot={appUpdateSnapshot}
                  onCheckForAppUpdate={checkForAppUpdate}
                  onOpenAppUpdateStore={openAppUpdateStore}
                  onUpdateSettings={updateSettings}
                  onNavigate={(sub) => navigateTo(sub)}
                  onReplayOnboarding={replayOnboarding}
                  onRefreshAll={refreshAll}
                  showToast={showToast}
                />
              )}

              {route === 'voice' && (
                <VoiceTranscriptionSettingsView
                  theme={theme}
                  service={service}
                  lexiconEntries={lexiconEntries}
                  privacySettings={privacySettings}
                  onUpdateSettings={updateSettings}
                  onRefreshAll={refreshAll}
                  onBack={() => navigateTo('overview')}
                  showToast={showToast}
                />
              )}

              {route === 'search' && (
                <SmartSearchSettingsView
                  theme={theme}
                  service={service}
                  privacySettings={privacySettings}
                  onUpdateSettings={updateSettings}
                  onBack={() => navigateTo('overview')}
                />
              )}

              {route === 'labs' && (
                <AiLabsSubView
                  theme={theme}
                  privacySettings={privacySettings}
                  onUpdateSettings={updateSettings}
                  onBack={() => navigateTo('overview')}
                  showToast={showToast}
                />
              )}
            </Animated.View>
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
  frame: {
    flex: 1,
    width: '100%',
    maxWidth: 560,
    alignSelf: 'center',
    paddingHorizontal: 22,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingTop: 10,
    paddingBottom: 14,
  },
  title: {
    fontSize: 30,
    lineHeight: 36,
    letterSpacing: -0.4,
  },
  closeBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
  },
  scrollBody: {
    paddingTop: 4,
    paddingBottom: 32,
  },
});
