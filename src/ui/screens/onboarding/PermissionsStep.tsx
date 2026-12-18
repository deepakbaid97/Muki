import React, { useEffect, useRef, useState } from 'react';
import { AppState, Linking, Platform, Pressable, StyleSheet, Switch, Text, View } from 'react-native';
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

type PermissionCheckState = 'undetermined' | 'granted' | 'denied';

interface PermissionsStepProps {
  readonly theme: MukiTheme;
  readonly overlayState: FloatingOverlayState;
  readonly refreshOverlayState: () => Promise<FloatingOverlayState>;
  readonly onMicGrantedChange?: (granted: boolean) => void;
  readonly showToast: (msg: string) => void;
}

/**
 * Screen 3 — Capture anywhere.
 * Explains microphone, reminders, and the optional Android Floating Voice Badge
 * WITHOUT prematurely prompting for OS permissions on mount.
 * - Microphone permission is deferred until the user first records (or shows a
 *   calm inline recovery path if previously denied in system settings).
 * - Notification permission is deferred until the user creates a reminder.
 * - Floating Voice Badge is strictly optional and toggleable here or later in Settings.
 */
export function PermissionsStep({
  theme,
  overlayState,
  refreshOverlayState,
  onMicGrantedChange,
  showToast,
}: PermissionsStepProps) {
  const [micStatus, setMicStatus] = useState<PermissionCheckState>('undetermined');
  const [micRequesting, setMicRequesting] = useState(false);
  const [notifGranted, setNotifGranted] = useState(false);
  const [overlayBusy, setOverlayBusy] = useState(false);
  const pendingOverlayAutoStartRef = useRef(false);

  useEffect(() => {
    let mounted = true;

    const inspectPassivePermissions = async () => {
      try {
        const mic = await getRecordingPermissionsAsync();
        if (mounted) {
          if (mic.granted) {
            setMicStatus('granted');
            onMicGrantedChange?.(true);
          } else if (mic.status === 'denied' && mic.canAskAgain === false) {
            setMicStatus('denied');
            onMicGrantedChange?.(false);
          } else {
            setMicStatus('undetermined');
            onMicGrantedChange?.(false);
          }
        }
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
    };

    inspectPassivePermissions();

    const appSub = AppState.addEventListener('change', async (nextState) => {
      if (nextState !== 'active') return;
      await inspectPassivePermissions();
      if (Platform.OS !== 'android') return;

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

  const handleRequestMicrophone = async () => {
    if (micRequesting) return;
    setMicRequesting(true);
    try {
      const perm = await requestRecordingPermissionsAsync();
      if (perm.granted) {
        setMicStatus('granted');
        onMicGrantedChange?.(true);
        showToast('Microphone ready');
      } else {
        setMicStatus(perm.canAskAgain === false ? 'denied' : 'undetermined');
        onMicGrantedChange?.(false);
        showToast(
          Platform.OS === 'ios'
            ? 'You can allow Microphone anytime when you record, or in iOS Settings'
            : 'Microphone permission is required to continue'
        );
      }
    } catch {
      showToast('Could not request microphone access');
    } finally {
      setMicRequesting(false);
    }
  };

  const handleOpenSettings = async () => {
    try {
      await Linking.openSettings();
    } catch {
      showToast('Open your device Settings to manage Muki permissions');
    }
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
        showToast('Floating Voice Badge is available in the standalone Android app');
        return;
      }

      if (!fresh.hasMicrophonePermission) {
        const micPerm = await requestRecordingPermissionsAsync();
        setMicStatus(micPerm.granted ? 'granted' : 'denied');
        onMicGrantedChange?.(micPerm.granted);
        if (!micPerm.granted) {
          showToast('Microphone access is needed for the floating badge — typing still works');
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
  const isIos = Platform.OS === 'ios';
  const micDenied = micStatus === 'denied';
  const overlaySupportedAndroid = Platform.OS === 'android' && overlayState.supported;
  const overlayRunning = overlaySupportedAndroid && overlayState.running;

  return (
    <View style={shared.leftStage}>
      <View style={styles.headerBlock}>
        <Text style={[shared.headlineLeft, { color: c.textPrimary, fontFamily: f.serifMedium }]}>
          Capture the moment{'\n'}it arrives.
        </Text>
        <Text style={[shared.subtitleLeft, { color: c.textSecondary, fontFamily: f.sansRegular }]}>
          {isIos
            ? 'Microphone access is requested when you first record. Reminders and quick shortcuts are optional.'
            : 'Allow microphone access so Muki can hear your thoughts. Reminders and the floating badge are optional.'}
        </Text>
      </View>

      {/* Card 1: Microphone — CORE (Just-in-time or calm denied recovery) */}
      <View
        style={[
          styles.permCard,
          CARD_SHADOW,
          {
            backgroundColor: c.surface,
            borderColor: micDenied
              ? theme.isDark
                ? c.terracotta
                : '#E8D5CC'
              : c.border,
          },
        ]}
      >
        <View style={styles.cardRow}>
          <View
            style={[
              shared.iconCircle,
              { backgroundColor: micDenied ? c.terracottaSoft : c.accentSoft },
            ]}
          >
            <Ionicons
              name={micDenied ? 'mic-off-outline' : 'mic-outline'}
              size={20}
              color={micDenied ? c.terracotta : c.accent}
            />
          </View>
          <View style={styles.cardBody}>
            <View style={shared.cardHeaderInline}>
              <Text style={[shared.rowTitle, { color: c.textPrimary, fontFamily: f.sansSemiBold }]}>
                Microphone
              </Text>
              <View
                style={[
                  shared.microBadge,
                  { backgroundColor: micDenied ? c.terracottaSoft : c.accentSoft },
                ]}
              >
                <Text
                  style={[
                    shared.microBadgeText,
                    {
                      color: micDenied ? c.terracotta : c.accent,
                      fontFamily: f.sansBold,
                    },
                  ]}
                >
                  {micDenied ? 'NOT ALLOWED' : isIos ? 'WHEN RECORDING' : 'REQUIRED'}
                </Text>
              </View>
            </View>

            {micDenied ? (
              <>
                <Text
                  style={[shared.bodyDesc, { color: c.textSecondary, fontFamily: f.sansRegular }]}
                >
                  {isIos
                    ? 'Microphone access is off in iOS Settings. Enable it there anytime to record voice thoughts — typing always works.'
                    : 'Microphone permission is required to continue voice setup. Enable microphone access for Muki in Settings, then return here.'}
                </Text>
                <View style={styles.recoveryActions}>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Open device settings"
                    onPress={handleOpenSettings}
                    style={[styles.inlineActionPill, { backgroundColor: c.accent }]}
                  >
                    <Text
                      style={[
                        styles.inlineActionText,
                        { color: c.accentText, fontFamily: f.sansSemiBold },
                      ]}
                    >
                      Open Settings
                    </Text>
                  </Pressable>
                </View>
              </>
            ) : (
              <>
                <Text
                  style={[shared.bodyDesc, { color: c.textSecondary, fontFamily: f.sansRegular }]}
                >
                  Needed to capture voice thoughts. Never listens in the background.
                </Text>
                {micStatus === 'granted' ? (
                  <View
                    style={[
                      styles.metaPill,
                      { backgroundColor: c.successSoft },
                    ]}
                  >
                    <Ionicons
                      name="checkmark-circle-outline"
                      size={14}
                      color={c.success}
                    />
                    <Text
                      style={[
                        styles.metaPillText,
                        { color: c.success, fontFamily: f.sansMedium },
                      ]}
                    >
                      Ready to record
                    </Text>
                  </View>
                ) : (
                  <View style={styles.recoveryActions}>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel="Allow microphone access"
                      disabled={micRequesting}
                      onPress={handleRequestMicrophone}
                      style={[
                        styles.inlineActionPill,
                        {
                          backgroundColor: c.accent,
                          opacity: micRequesting ? 0.6 : 1,
                        },
                      ]}
                    >
                      <Text
                        style={[
                          styles.inlineActionText,
                          { color: c.accentText, fontFamily: f.sansSemiBold },
                        ]}
                      >
                        {micRequesting ? 'Requesting…' : 'Allow Microphone'}
                      </Text>
                    </Pressable>
                  </View>
                )}
              </>
            )}
          </View>
        </View>
      </View>

      {/* Card 2: Reminders & Alerts — OPTIONAL (Deferred until first reminder) */}
      <View
        style={[
          styles.permCard,
          CARD_SHADOW,
          { backgroundColor: c.surface, borderColor: c.border },
        ]}
      >
        <View style={styles.cardRow}>
          <View style={[shared.iconCircle, { backgroundColor: c.successSoft }]}>
            <Ionicons name="notifications-outline" size={20} color={c.success} />
          </View>
          <View style={styles.cardBody}>
            <View style={shared.cardHeaderInline}>
              <Text style={[shared.rowTitle, { color: c.textPrimary, fontFamily: f.sansSemiBold }]}>
                Reminders &amp; Alerts
              </Text>
              <View style={[shared.microBadge, { backgroundColor: c.surfaceElevated }]}>
                <Text
                  style={[
                    shared.microBadgeText,
                    { color: c.textSecondary, fontFamily: f.sansBold },
                  ]}
                >
                  OPTIONAL
                </Text>
              </View>
            </View>
            <Text style={[shared.bodyDesc, { color: c.textSecondary, fontFamily: f.sansRegular }]}>
              Get notifications when your reminders and tasks are due.
            </Text>
            <View
              style={[
                styles.metaPill,
                { backgroundColor: notifGranted ? c.successSoft : c.surfaceElevated },
              ]}
            >
              <Ionicons
                name={notifGranted ? 'checkmark-circle-outline' : 'time-outline'}
                size={14}
                color={c.success}
              />
              <Text
                style={[
                  styles.metaPillText,
                  {
                    color: notifGranted ? c.success : c.textSecondary,
                    fontFamily: f.sansMedium,
                  },
                ]}
              >
                {notifGranted ? 'Alerts enabled' : 'Asked when you set a reminder'}
              </Text>
            </View>
          </View>
        </View>
      </View>

      {/* Card 3: Quick Capture — iOS Control Center & Action Button OR Android Floating Badge */}
      {isIos ? (
        <View
          style={[
            styles.permCard,
            CARD_SHADOW,
            { backgroundColor: c.surface, borderColor: c.border },
          ]}
        >
          <View style={styles.cardRow}>
            <View style={[shared.iconCircle, { backgroundColor: c.accentSoft }]}>
              <Ionicons name="mic-circle-outline" size={20} color={c.accent} />
            </View>
            <View style={styles.cardBody}>
              <View style={shared.cardHeaderInline}>
                <Text style={[shared.rowTitle, { color: c.textPrimary, fontFamily: f.sansSemiBold }]}>
                  Control Center &amp; Action Button
                </Text>
                <View style={[shared.microBadge, { backgroundColor: c.surfaceElevated }]}>
                  <Text
                    style={[
                      shared.microBadgeText,
                      { color: c.textSecondary, fontFamily: f.sansBold },
                    ]}
                  >
                    OPTIONAL
                  </Text>
                </View>
              </View>
              <Text style={[shared.bodyDesc, { color: c.textSecondary, fontFamily: f.sansRegular }]}>
                On iOS 18+, start background recording from Control Center, Lock Screen controls, or
                the Action Button with Dynamic Island. On iOS 16–17, the Lock Screen widget and
                Siri shortcut open Muki straight into recording.
              </Text>
              <Text
                style={[styles.optionalNote, { color: c.textMuted, fontFamily: f.sansRegular }]}
              >
                No setup needed now — discover the 2-step guide anytime in Settings.
              </Text>
            </View>
          </View>
        </View>
      ) : (
        <View
          style={[
            styles.permCard,
            CARD_SHADOW,
            {
              backgroundColor: c.surface,
              borderColor: overlayRunning ? c.accent : c.border,
            },
          ]}
        >
          <View style={styles.cardRow}>
            <View
              style={[
                shared.iconCircle,
                { backgroundColor: overlayRunning ? c.accentSoft : c.terracottaSoft },
              ]}
            >
              <Ionicons
                name="layers-outline"
                size={20}
                color={overlayRunning ? c.accent : c.terracotta}
              />
            </View>
            <View style={styles.cardBody}>
              <View style={shared.cardHeaderInline}>
                <Text style={[shared.rowTitle, { color: c.textPrimary, fontFamily: f.sansSemiBold }]}>
                  Floating Voice Badge
                </Text>
                <View
                  style={[
                    shared.microBadge,
                    { backgroundColor: overlayRunning ? c.successSoft : c.terracottaSoft },
                  ]}
                >
                  <Text
                    style={[
                      shared.microBadgeText,
                      {
                        color: overlayRunning ? c.success : c.terracotta,
                        fontFamily: f.sansBold,
                      },
                    ]}
                  >
                    {overlayRunning ? 'ON' : 'ANDROID'}
                  </Text>
                </View>
              </View>
              <Text style={[shared.bodyDesc, { color: c.textSecondary, fontFamily: f.sansRegular }]}>
                Record from anywhere using a floating shortcut. Also accessible through Quick
                Settings.
              </Text>
              {!overlayRunning && (
                <Text
                  style={[styles.optionalNote, { color: c.textMuted, fontFamily: f.sansRegular }]}
                >
                  {overlaySupportedAndroid
                    ? 'Optional — enable now or anytime in Settings.'
                    : 'Optional on Android — enable anytime in Settings.'}
                </Text>
              )}
            </View>
            {overlaySupportedAndroid && (
              <Switch
                value={overlayRunning}
                disabled={overlayBusy}
                onValueChange={handleToggleFloatingOverlay}
                trackColor={{ false: c.borderStrong, true: c.accent }}
                accessibilityLabel="Enable Floating Voice Badge"
              />
            )}
          </View>

          {overlayRunning && (
            <View
              style={[
                styles.overlayActiveBar,
                { borderTopColor: c.border },
              ]}
            >
              <Ionicons name="checkmark-circle-outline" size={15} color={c.success} />
              <Text style={[styles.overlayActiveText, { color: c.success, fontFamily: f.sansMedium }]}>
                Overlay active · Turn off anytime in Settings
              </Text>
            </View>
          )}
        </View>
      )}

      <Text style={[styles.helperFootnote, { color: c.textSecondary, fontFamily: f.sansRegular }]}>
        {micDenied
          ? 'You can adjust any permission later in Settings.'
          : 'No permissions requested now — typing always works.'}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  headerBlock: {
    gap: 6,
    marginBottom: 4,
  },
  permCard: {
    borderRadius: 20,
    borderWidth: 1,
    padding: 17,
    gap: 10,
  },
  cardRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 13,
  },
  cardBody: {
    flex: 1,
    gap: 5,
  },
  metaPill: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    gap: 6,
    paddingVertical: 5,
    paddingHorizontal: 10,
    borderRadius: 999,
    marginTop: 4,
  },
  metaPillText: {
    fontSize: 11.5,
  },
  recoveryActions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginTop: 6,
  },
  inlineActionPill: {
    paddingVertical: 7,
    paddingHorizontal: 13,
    borderRadius: 999,
  },
  inlineActionText: {
    fontSize: 12,
  },
  optionalNote: {
    fontSize: 11.5,
    lineHeight: 16,
    marginTop: 3,
  },
  overlayActiveBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    paddingTop: 10,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  overlayActiveText: {
    fontSize: 12,
  },
  helperFootnote: {
    fontSize: 12.5,
    textAlign: 'center',
    marginTop: 4,
  },
});
