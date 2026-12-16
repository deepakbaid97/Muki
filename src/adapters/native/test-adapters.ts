import { AudioAsset, ReminderItem, SavedPlace } from '../../core/domain/types';
import {
  AudioVaultPort,
  ClockPort,
  GeofencePort,
  IdGeneratorPort,
  NotificationPort,
} from '../../core/ports/interfaces';

export class FixedClock implements ClockPort {
  constructor(private current: Date) {}
  now(): Date {
    return new Date(this.current.getTime());
  }
  nowIso(): string {
    return this.current.toISOString();
  }
  advanceMinutes(minutes: number): void {
    this.current = new Date(this.current.getTime() + minutes * 60_000);
  }
}

export class SystemClock implements ClockPort {
  now(): Date {
    return new Date();
  }
  nowIso(): string {
    return new Date().toISOString();
  }
}

export class SequentialIdGenerator implements IdGeneratorPort {
  private counter = 0;
  nextId(prefix: string): string {
    this.counter += 1;
    return `${prefix}_${this.counter}`;
  }
}

export class RandomIdGenerator implements IdGeneratorPort {
  nextId(prefix: string): string {
    const rand = Math.random().toString(36).slice(2, 10);
    return `${prefix}_${Date.now().toString(36)}_${rand}`;
  }
}

export class InMemoryAudioVault implements AudioVaultPort {
  private assets = new Map<string, AudioAsset>();
  public readonly fileBytes = new Map<string, Uint8Array>();

  constructor(
    private readonly ids: IdGeneratorPort,
    private readonly clock: ClockPort
  ) {}

  async saveAudioBlob(input: {
    memoryId: string;
    uri: string;
    mimeType: string;
    durationMs: number;
    sizeBytes: number;
    waveformSamples: readonly number[];
  }): Promise<AudioAsset> {
    const asset: AudioAsset = {
      id: this.ids.nextId('aud'),
      memoryId: input.memoryId,
      uri: input.uri,
      mimeType: input.mimeType,
      durationMs: input.durationMs,
      sizeBytes: input.sizeBytes,
      waveformSamples: [...input.waveformSamples],
      createdAt: this.clock.nowIso(),
      deletedAt: null,
    };
    this.assets.set(asset.id, asset);
    return asset;
  }

  async getAudioAsset(id: string): Promise<AudioAsset | null> {
    return this.assets.get(id) ?? null;
  }

  async deleteAudioFile(id: string, uri?: string | null): Promise<void> {
    const existing = this.assets.get(id);
    const targetUri = uri ?? existing?.uri;
    if (targetUri) {
      this.fileBytes.delete(targetUri);
    }
    if (!existing) return;
    this.assets.set(id, {
      ...existing,
      uri: '',
      deletedAt: this.clock.nowIso(),
    });
  }

  async readAudioBytes(uri: string): Promise<Uint8Array | null> {
    return this.fileBytes.get(uri) ?? null;
  }

  async importAudioBytes(input: {
    id: string;
    memoryId: string;
    ext: string;
    mimeType: string;
    bytes: Uint8Array;
    durationMs: number;
    waveformSamples: readonly number[];
    createdAt: string;
  }): Promise<AudioAsset> {
    const safeExt = input.ext.startsWith('.') ? input.ext : `.${input.ext}`;
    const uri = `file:///in-memory/muki_audio/${input.id}${safeExt}`;
    this.fileBytes.set(uri, new Uint8Array(input.bytes));
    const asset: AudioAsset = {
      id: input.id,
      memoryId: input.memoryId,
      uri,
      mimeType: input.mimeType,
      durationMs: input.durationMs,
      sizeBytes: input.bytes.byteLength,
      waveformSamples: [...input.waveformSamples],
      createdAt: input.createdAt,
      deletedAt: null,
    };
    this.assets.set(asset.id, asset);
    return asset;
  }

  async listAllAssets(): Promise<readonly AudioAsset[]> {
    return Array.from(this.assets.values());
  }

  async wipeAll(): Promise<void> {
    this.assets.clear();
    this.fileBytes.clear();
  }
}

export class InMemoryNotificationAdapter implements NotificationPort {
  public readonly scheduled = new Map<string, ReminderItem>();

  async scheduleReminder(reminder: ReminderItem): Promise<string | null> {
    this.scheduled.set(reminder.id, reminder);
    return `notif_${reminder.id}`;
  }

  async cancelReminder(reminderId: string): Promise<void> {
    this.scheduled.delete(reminderId);
  }

  async cancelAll(): Promise<void> {
    this.scheduled.clear();
  }
}

export class InMemoryGeofenceAdapter implements GeofencePort {
  public readonly active = new Map<string, { reminder: ReminderItem; place: SavedPlace }>();

  async registerPlaceReminder(reminder: ReminderItem, place: SavedPlace): Promise<void> {
    this.active.set(reminder.id, { reminder, place });
  }

  async unregisterPlaceReminder(reminderId: string): Promise<void> {
    this.active.delete(reminderId);
  }

  async unregisterAll(): Promise<void> {
    this.active.clear();
  }

  async getActiveGeofenceCount(): Promise<number> {
    return this.active.size;
  }
}
