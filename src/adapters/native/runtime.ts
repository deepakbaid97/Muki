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

class ExpoNotificationAdapter implements NotificationPort {
  private scheduledIds = new Map<string, string>();

  async scheduleReminder(reminder: ReminderItem): Promise<string | null> {
    if (Platform.OS === 'web' || !reminder.triggerAt) return null;
    try {
      const targetDate = new Date(reminder.triggerAt);
      if (Number.isNaN(targetDate.getTime()) || targetDate.getTime() <= Date.now()) {
        return null;
      }
      const { status } = await Notifications.getPermissionsAsync();
      if (status !== 'granted') {
        const req = await Notifications.requestPermissionsAsync();
        if (req.status !== 'granted') return null;
      }
      const notifId = await Notifications.scheduleNotificationAsync({
        content: {
          title: 'Muki Reminder',
          body: reminder.title,
        },
        trigger: {
          type: Notifications.SchedulableTriggerInputTypes.DATE,
          date: targetDate,
        },
      });
      this.scheduledIds.set(reminder.id, notifId);
      return notifId;
    } catch {
      return null;
    }
  }

  async cancelReminder(reminderId: string): Promise<void> {
    const notifId = this.scheduledIds.get(reminderId);
    if (!notifId || Platform.OS === 'web') return;
    try {
      await Notifications.cancelScheduledNotificationAsync(notifId);
      this.scheduledIds.delete(reminderId);
    } catch {
      // Ignore cancellation errors gracefully
    }
  }

  async cancelAll(): Promise<void> {
    if (Platform.OS === 'web') return;
    try {
      await Notifications.cancelAllScheduledNotificationsAsync();
      this.scheduledIds.clear();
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
    onDeviceWhisperTranscribe: async (uri: string) => {
      const settings = await repo.getPrivacySettings();
      return transcribeAudioWithOnDeviceWhisper(uri, settings.whisperModelId ?? 'base');
    },
    onDeviceTranscribeFile: transcribeAudioFileOnDevice,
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
