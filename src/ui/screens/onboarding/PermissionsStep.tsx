import React, { useEffect, useRef, useState } from 'react';
import { AppState, Platform, Pressable, StyleSheet, Switch, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import * as Notifications from 'expo-notifications';
import {
  getRecordingPermissionsAsync,
  requestRecordingPermissionsAsync,
} from 'expo-audio';
import {
  FloatingOverlayState,
  requestFloatingOverlayPermission,
  startFloatingOverlay,
  stopFloatingOverlay,
} from '../../../adapters/native/floating-overlay';
import { ensureNotificationPermissionAsync } from '../../../adapters/native/runtime';
import { CARD_SHADOW, MukiTheme } from '../../theme/tokens';
import { onboardingStyles as shared } from './onboardingStyles';

interface PermissionsStepProps {
  readonly theme: MukiTheme;
  readonly overlayState: FloatingOverlayState;
  readonly refreshOverlayState: () => Promise<FloatingOverlayState>;
  readonly showToast: (msg: string) => void;
}

export function PermissionsStep({
  theme,
  overlayState,
  refreshOverlayState,
  showToast,
}: PermissionsStepProps) {
  const [micGranted, setMicGranted] = useState(false);
  const [notifGranted, setNotifGranted] = useState(false);
  const [overlayBusy, setOverlayBusy] = useState(false);
  const pendingOverlayAutoStartRef = useRef(false);

  useEffect(() => {
    let mounted = true;
    (async () => {
      try {
        const mic = await getRecordingPermissionsAsync();
        if (mounted) setMicGranted(Boolean(mic.granted));
      } catch {
        // Ignore on unsupported runtimes
      }
      if (Platform.OS !== 'web') {
        try {
          const notif = await Notifications.getPermissionsAsync();
          if (mounted) setNotifGranted(notif.status === 'granted');
        } catch {
          // Ignore
        }
      }
      if (Platform.OS === 'android') {
        await refreshOverlayState().catch(() => {});
      }
    })();

    if (Platform.OS !== 'android') {
      return () => {
        mounted = false;
      };
    }

    const appSub = AppState.addEventListener('change', async (nextState) => {
      if (nextState !== 'active') return;
      const fresh = await refreshOverlayState();
      if (
        pendingOverlayAutoStartRef.current &&
        fresh.hasOverlayPermission &&
        fresh.hasMicrophonePermission &&
        !fresh.running
      ) {
        pendingOverlayAutoStartRef.current = false;
        const started = await startFloatingOverlay();
        await refreshOverlayState();
        if (started) {
          showToast('Floating Voice Badge is active');
        }
      }
    });

    return () => {
      mounted = false;
      appSub.remove();
    };
  }, [refreshOverlayState, showToast]);

  const handleRequestMic = async () => {
    try {
      const res = await requestRecordingPermissionsAsync();
      setMicGranted(Boolean(res.granted));
      if (Platform.OS === 'android') {
        await refreshOverlayState().catch(() => {});
      }
      showToast(
        res.granted
          ? 'Microphone ready · only listens when you tap'
          : 'You can enable microphone anytime in Settings'
      );
    } catch {
      showToast('Microphone permission is unavailable on this device');
    }
  };

  const handleRequestNotifications = async () => {
    const granted = await ensureNotificationPermissionAsync();
    setNotifGranted(granted);
    showToast(
      granted
        ? 'Reminders & alerts enabled'
        : Platform.OS === 'web'
          ? 'Notifications are available in the mobile app'
          : 'You can enable notifications anytime in Settings'
    );
  };

  const handleToggleFloatingOverlay = async (enable: boolean) => {
    if (overlayBusy) return;
    setOverlayBusy(true);
    try {
      if (!enable) {
        pendingOverlayAutoStartRef.current = false;
        await stopFloatingOverlay();
        await refreshOverlayState();
        showToast('Floating Voice Badge hidden');
        return;
      }

      const fresh = await refreshOverlayState();
      if (!fresh.supported) {
        showToast('Floating Voice Badge requires the standalone Android app');
        return;
      }

      if (!fresh.hasMicrophonePermission) {
        const micPerm = await requestRecordingPermissionsAsync();
        setMicGranted(Boolean(micPerm.granted));
        if (!micPerm.granted) {
          showToast('Microphone permission is required for the badge');
          await refreshOverlayState();
          return;
        }
      }

      const afterMic = await refreshOverlayState();
      if (!afterMic.hasOverlayPermission) {
        pendingOverlayAutoStartRef.current = true;
        showToast("Allow 'Display over other apps' for Muki, then return here");
        await requestFloatingOverlayPermission();
        return;
      }

      const notifOk = await ensureNotificationPermissionAsync();
      if (notifOk) setNotifGranted(true);

      const started = await startFloatingOverlay();
      await refreshOverlayState();
      showToast(
        started
          ? 'Floating Voice Badge active on screen'
          : 'Could not start Floating Voice Badge'
      );
    } finally {
      setOverlayBusy(false);
    }
  };

  const c = theme.colors;
  const f = theme.fonts;

  return (
    <View style={shared.leftStage}>
      <Text style={[shared.headlineLeft, { color: c.textPrimary, fontFamily: f.serifMedium }]}>
        Capture the moment it arrives.
      </Text>
      <Text style={[shared.subtitleLeft, { color: c.textSecondary, fontFamily: f.sansRegular }]}>
        Grant only what you need — you can change this anytime.
      </Text>

      {/* Card 1: Microphone */}
      <View
        style={[
          styles.permCard,
          CARD_SHADOW,
          { backgroundColor: c.surface, borderColor: c.border },
        ]}
      >
        <View style={[shared.iconCircle, { backgroundColor: c.accentSoft }]}>
          <Ionicons name="mic-outline" size={19} color={c.accent} />
        </View>
        <View style={{ flex: 1, gap: 4 }}>
          <View style={shared.cardHeaderInline}>
            <Text style={[shared.rowTitle, { color: c.textPrimary, fontFamily: f.sansSemiBold }]}>
              Microphone
            </Text>
            <View style={[shared.microBadge, { backgroundColor: c.surfaceElevated }]}>
              <Text
                style={[shared.microBadgeText, { color: c.textSecondary, fontFamily: f.sansBold }]}
              >
                CORE
              </Text>
            </View>
          </View>
          <Text style={[shared.bodyDesc, { color: c.textSecondary, fontFamily: f.sansRegular }]}>
            Tap the orb to speak, or long-press to type. Never listens in the background.
          </Text>
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={micGranted ? 'Microphone allowed' : 'Allow microphone'}
          onPress={handleRequestMic}
          style={[
            styles.allowPill,
            { backgroundColor: micGranted ? c.successSoft : c.accentSoft },
          ]}
        >
          <Text
            style={[
              styles.allowPillText,
              { color: micGranted ? c.success : c.accent, fontFamily: f.sansSemiBold },
            ]}
          >
            {micGranted ? 'Allowed ✓' : 'Allow'}
          </Text>
        </Pressable>
      </View>

      {/* Card 2: Reminders & Alerts */}
      <View
        style={[
          styles.permCard,
          CARD_SHADOW,
          { backgroundColor: c.surface, borderColor: c.border },
        ]}
      >
        <View style={[shared.iconCircle, { backgroundColor: c.successSoft }]}>
          <Ionicons name="notifications-outline" size={19} color={c.success} />
        </View>
        <View style={{ flex: 1, gap: 4 }}>
          <View style={shared.cardHeaderInline}>
            <Text style={[shared.rowTitle, { color: c.textPrimary, fontFamily: f.sansSemiBold }]}>
              Reminders & Alerts
            </Text>
            <View style={[shared.microBadge, { backgroundColor: c.surfaceElevated }]}>
              <Text
                style={[shared.microBadgeText, { color: c.textSecondary, fontFamily: f.sansBold }]}
              >
                OPTIONAL
              </Text>
            </View>
          </View>
          <Text style={[shared.bodyDesc, { color: c.textSecondary, fontFamily: f.sansRegular }]}>
            Gentle notifications for time reminders and active recordings.
          </Text>
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={notifGranted ? 'Notifications allowed' : 'Allow notifications'}
          onPress={handleRequestNotifications}
          style={[
            styles.allowPill,
            { backgroundColor: notifGranted ? c.successSoft : c.surfaceElevated },
          ]}
        >
          <Text
            style={[
              styles.allowPillText,
              { color: notifGranted ? c.success : c.textPrimary, fontFamily: f.sansSemiBold },
            ]}
          >
            {notifGranted ? 'Allowed ✓' : 'Allow'}
          </Text>
        </Pressable>
      </View>

      {/* Card 3: Floating Voice Badge (Android only when supported) */}
      {Platform.OS === 'android' && overlayState.supported && (
        <View
          style={[
            styles.permCard,
            CARD_SHADOW,
            { backgroundColor: c.surface, borderColor: c.border },
          ]}
        >
          <View style={[shared.iconCircle, { backgroundColor: c.terracottaSoft }]}>
            <Ionicons name="layers-outline" size={19} color={c.terracotta} />
          </View>
          <View style={{ flex: 1, gap: 4 }}>
            <View style={shared.cardHeaderInline}>
              <Text style={[shared.rowTitle, { color: c.textPrimary, fontFamily: f.sansSemiBold }]}>
                Floating Voice Badge
              </Text>
              <View style={[shared.microBadge, { backgroundColor: c.surfaceElevated }]}>
                <Text
                  style={[
                    shared.microBadgeText,
                    { color: c.textSecondary, fontFamily: f.sansBold },
                  ]}
                >
                  ANDROID
                </Text>
              </View>
            </View>
            <Text style={[shared.bodyDesc, { color: c.textSecondary, fontFamily: f.sansRegular }]}>
              Floats over any app — tap once to record, tap again to save. Also works as a Quick
              Settings tile.
            </Text>
          </View>
          <Switch
            value={overlayState.running}
            disabled={overlayBusy}
            onValueChange={handleToggleFloatingOverlay}
            trackColor={{ false: c.borderStrong, true: c.accent }}
          />
        </View>
      )}

      <Text style={[styles.helperFootnote, { color: c.textSecondary, fontFamily: f.sansRegular }]}>
        All permissions are optional — typing always works.
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  permCard: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 12,
    borderRadius: 20,
    borderWidth: 1,
    padding: 16,
  },
  allowPill: {
    paddingVertical: 8,
    paddingHorizontal: 14,
    borderRadius: 999,
    alignSelf: 'center',
  },
  allowPillText: {
    fontSize: 13,
  },
  helperFootnote: {
    fontSize: 12.5,
    textAlign: 'center',
    marginTop: 8,
  },
});
