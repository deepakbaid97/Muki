import { Platform } from 'react-native';
import * as Notifications from 'expo-notifications';
import { LocalNluExtractor } from '../../core/engines/local-nlu-extractor';
import { MukiService } from '../../core/usecases/muki-service';
import { ReminderItem } from '../../core/domain/types';
import { NotificationPort } from '../../core/ports/interfaces';
import {
  DEFAULT_AI_LABS_CONFIG,
  LabsExtractionProvider,
  classifyWithOnDeviceLlm,
  createAiLabsSecureVault,
} from '../../features/ai-labs';
import { OfflineTranscriptionProvider } from '../ai/provider-registry';
import { createPlatformAudioVault } from './audio-vault';
import { createPlatformRepository, createPlatformVectorIndex } from './create-repository';
import { LlamaRnEmbeddingProvider } from './on-device-embeddings';
import { transcribeAudioFileOnDevice } from './on-device-speech';
import { transcribeAudioWithOnDeviceWhisper } from './whisper-on-device';
import {
  InMemoryGeofenceAdapter,
  InMemoryNotificationAdapter,
  RandomIdGenerator,
  SystemClock,
} from './test-adapters';

import {
  REMINDER_CHANNEL_ID,
  buildNotificationTriggerInput,
  reminderNotificationId,
} from './notification-helpers';

export {
  REMINDER_CHANNEL_ID,
  buildNotificationTriggerInput,
  reminderNotificationId,
} from './notification-helpers';

let notificationHandlerConfigured = false;

function ensureNotificationHandlerConfigured(): void {
  if (Platform.OS === 'web' || notificationHandlerConfigured) return;
  notificationHandlerConfigured = true;
  try {
    Notifications.setNotificationHandler({
      handleNotification: async () => ({
        shouldShowBanner: true,
        shouldShowList: true,
        shouldPlaySound: true,
        shouldSetBadge: false,
      }),
    });
  } catch {
    // Ignore in environments without native notifications module
  }
}

export async function ensureNotificationPermissionAsync(): Promise<boolean> {
  if (Platform.OS === 'web') return false;
  try {
    const { status } = await Notifications.getPermissionsAsync();
    if (status === 'granted') return true;
    const req = await Notifications.requestPermissionsAsync();
    return req.status === 'granted';
  } catch {
    return false;
  }
}

class ExpoNotificationAdapter implements NotificationPort {
  private channelReady = false;

  private async ensureAndroidChannel(): Promise<void> {
    if (Platform.OS !== 'android' || this.channelReady) return;
    try {
      await Notifications.setNotificationChannelAsync(REMINDER_CHANNEL_ID, {
        name: 'Muki Reminders',
        description: 'Time-based reminders created from your captured thoughts.',
        importance: Notifications.AndroidImportance.HIGH,
        vibrationPattern: [0, 200, 120, 200],
        lightColor: '#234C5A',
      });
      this.channelReady = true;
    } catch {
      // Ignore if channel registration fails
    }
  }

  async scheduleReminder(reminder: ReminderItem): Promise<string | null> {
    if (Platform.OS === 'web' || !reminder.triggerAt) return null;
    try {
      const platform = Platform.OS === 'ios' ? 'ios' : 'android';
      const triggerSpec = buildNotificationTriggerInput(reminder, platform);
      if (!triggerSpec) {
        return null;
      }
      ensureNotificationHandlerConfigured();
      const granted = await ensureNotificationPermissionAsync();
      if (!granted) return null;
      await this.ensureAndroidChannel();

      const identifier = reminderNotificationId(reminder.id);
      // Cancel any prior schedule for this reminder ID before re-scheduling
      await Notifications.cancelScheduledNotificationAsync(identifier).catch(() => {});

      const trigger: Notifications.SchedulableNotificationTriggerInput =
        triggerSpec.type === 'daily'
          ? {
              type: Notifications.SchedulableTriggerInputTypes.DAILY,
              hour: triggerSpec.hour,
              minute: triggerSpec.minute,
              channelId: triggerSpec.channelId,
            }
          : triggerSpec.type === 'weekly'
            ? {
                type: Notifications.SchedulableTriggerInputTypes.WEEKLY,
                weekday: triggerSpec.weekday,
                hour: triggerSpec.hour,
                minute: triggerSpec.minute,
                channelId: triggerSpec.channelId,
              }
            : triggerSpec.type === 'monthly'
              ? {
                  type: Notifications.SchedulableTriggerInputTypes.MONTHLY,
                  day: triggerSpec.day,
                  hour: triggerSpec.hour,
                  minute: triggerSpec.minute,
                  channelId: triggerSpec.channelId,
                }
              : {
                  type: Notifications.SchedulableTriggerInputTypes.DATE,
                  date: triggerSpec.date,
                  channelId: triggerSpec.channelId,
                };

      const notifId = await Notifications.scheduleNotificationAsync({
        identifier,
        content: {
          title: reminder.recurrence !== 'none' ? 'Muki Routine' : 'Muki Reminder',
          body: reminder.title,
          sound: 'default',
        },
        trigger,
      });
      return notifId;
    } catch {
      return null;
    }
  }

  async cancelReminder(reminderId: string): Promise<void> {
    if (Platform.OS === 'web') return;
    try {
      await Notifications.cancelScheduledNotificationAsync(
        reminderNotificationId(reminderId)
      );
    } catch {
      // Ignore cancellation errors gracefully
    }
  }

  async cancelAll(): Promise<void> {
    if (Platform.OS === 'web') return;
    try {
      await Notifications.cancelAllScheduledNotificationsAsync();
    } catch {
      // Ignore gracefully
    }
  }
}

export function createMukiRuntime(): MukiService {
  const clock = new SystemClock();
  const ids = new RandomIdGenerator();
  const repo = createPlatformRepository();
  const vectorIndex = createPlatformVectorIndex(repo);
  const embeddingProvider = new LlamaRnEmbeddingProvider({
    getActiveModelId: async () => {
      const settings = await repo.getPrivacySettings();
      return settings.semanticSearchModelId ?? 'off';
    },
  });
  const audioVault = createPlatformAudioVault(ids, clock);
  const notifications =
    Platform.OS === 'web'
      ? new InMemoryNotificationAdapter()
      : new ExpoNotificationAdapter();
  const geofences = new InMemoryGeofenceAdapter();
  const transcriptionProvider = new OfflineTranscriptionProvider({
    getVoiceEngine: async () => {
      const settings = await repo.getPrivacySettings();
      return settings.voiceEngine ?? 'device-builtin';
    },
    onDeviceWhisperTranscribe: async (uri, vocabularyHints) => {
      const settings = await repo.getPrivacySettings();
      return transcribeAudioWithOnDeviceWhisper(uri, settings.whisperModelId ?? 'base', {
        prompt: vocabularyHints?.whisperPrompt,
      });
    },
    onDeviceTranscribeFile: (uri, durationMs, vocabularyHints) =>
      transcribeAudioFileOnDevice(uri, {
        durationMs,
        contextualStrings: vocabularyHints?.contextualStrings,
      }),
  });
  const baselineExtractor = new LocalNluExtractor();
  const extractionProvider = new LabsExtractionProvider({
    baseline: baselineExtractor,
    getLabsConfig: async () => {
      const settings = await repo.getPrivacySettings();
      return { ...DEFAULT_AI_LABS_CONFIG, ...(settings.aiLabs ?? {}) };
    },
    secureVault: createAiLabsSecureVault(),
    onDeviceLlmClassify: classifyWithOnDeviceLlm,
  });

  return new MukiService({
    repo,
    audioVault,
    notifications,
    geofences,
    transcriptionProvider,
    extractionProvider,
    clock,
    ids,
    embeddingProvider,
    vectorIndex,
  });
}
