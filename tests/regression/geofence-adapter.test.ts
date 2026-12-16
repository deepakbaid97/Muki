import { describe, expect, it, vi } from 'vitest';
import { nodeFs as fs, nodePath as path } from '../helpers/node-fs';
import { OfflineTranscriptionProvider } from '../../src/adapters/ai/provider-registry';
import {
  GeofenceLimitExceededError,
  GeofencePermissionDeniedError,
  GeofencePersistenceStore,
  GeofenceRegionSpec,
  GeofenceUnavailableError,
  NativeGeofenceAdapter,
  NativeGeofenceDriver,
} from '../../src/adapters/native/geofence-adapter';
import {
  FixedClock,
  InMemoryAudioVault,
  InMemoryNotificationAdapter,
  SequentialIdGenerator,
} from '../../src/adapters/native/test-adapters';
import { InMemoryMukiRepository } from '../../src/adapters/storage/in-memory-repository';
import { LocalNluExtractor } from '../../src/core/engines/local-nlu-extractor';
import { MukiService } from '../../src/core/usecases/muki-service';

vi.mock('react-native', () => ({
  Platform: { OS: 'android' },
}));

function createMockDriver(options?: { granted?: boolean; backgroundGranted?: boolean }) {
  let registered: GeofenceRegionSpec[] = [];
  const driver: NativeGeofenceDriver = {
    async requestPermissions() {
      return {
        granted: options?.granted ?? true,
        backgroundGranted: options?.backgroundGranted ?? true,
      };
    },
    async startGeofencing(regions) {
      registered = [...regions];
    },
    async stopGeofencing() {
      registered = [];
    },
    async getRegisteredIdentifiers() {
      return registered.map((r) => r.identifier);
    },
  };
  return {
    driver,
    getRegistered: () => registered,
  };
}

function createMemoryStore(): GeofencePersistenceStore {
  let persisted: readonly GeofenceRegionSpec[] = [];
  return {
    async load() {
      return persisted;
    },
    async save(regions) {
      persisted = [...regions];
    },
    async clear() {
      persisted = [];
    },
  };
}

describe('Regression: Production Geofence Adapter & Honest Unsupported Behavior', () => {
  it('production runtime.ts never imports or instantiates InMemoryGeofenceAdapter', () => {
    const runtimeSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/adapters/native/runtime.ts'),
      'utf8'
    );
    expect(runtimeSrc).not.toContain('InMemoryGeofenceAdapter');
    expect(runtimeSrc).toContain('createPlatformGeofenceAdapter');
  });

  it('registers, unregisters, restores across restart, and ensures deleted reminders cannot trigger', async () => {
    const { driver, getRegistered } = createMockDriver();
    const store = createMemoryStore();
    const repo = new InMemoryMukiRepository();
    const clock = new FixedClock(new Date('2026-12-16T10:00:00Z'));
    const ids = new SequentialIdGenerator();

    const makeService = () =>
      new MukiService({
        repo,
        audioVault: new InMemoryAudioVault(ids, clock),
        notifications: new InMemoryNotificationAdapter(),
        geofences: new NativeGeofenceAdapter({ driver, platform: 'android', store }),
        transcriptionProvider: new OfflineTranscriptionProvider(),
        extractionProvider: new LocalNluExtractor(),
        clock,
        ids,
      });

    // Session 1: save Home place and create a location reminder
    const service1 = makeService();
    await service1.initialize();
    await service1.savePlace({
      label: 'Home',
      kind: 'home',
      latitude: 12.9716,
      longitude: 77.5946,
      radiusMeters: 150,
      address: 'Indiranagar, Bengaluru',
    });

    const out = await service1.captureText('Remind me to water the plants when I get home.');
    expect(out.reminders.length).toBe(1);
    const remId = out.reminders[0]!.id;
    expect(out.reminders[0]!.status).toBe('active');
    expect(getRegistered().map((r) => r.identifier)).toEqual([remId]);

    // Simulate reboot clearing OS geofences, then app restart with fresh adapter/service
    await driver.stopGeofencing();
    expect(getRegistered().length).toBe(0);

    const service2 = makeService();
    await service2.initialize(); // Calls restoreGeofenceRegistrations()
    expect(getRegistered().map((r) => r.identifier)).toEqual([remId]);

    // Delete reminder -> unregisters geofence so deleted reminders can NEVER trigger
    await service2.deleteReminder(remId);
    expect(getRegistered().length).toBe(0);

    // Restarting again after deletion does NOT re-register the deleted reminder
    const service3 = makeService();
    await service3.initialize();
    expect(getRegistered().length).toBe(0);
  });

  it('handles background location permission denial honestly without marking reminder active', async () => {
    const { driver, getRegistered } = createMockDriver({ granted: true, backgroundGranted: false });
    const repo = new InMemoryMukiRepository();
    const clock = new FixedClock(new Date('2026-12-16T10:00:00Z'));
    const ids = new SequentialIdGenerator();
    const geofences = new NativeGeofenceAdapter({ driver, platform: 'android' });
    const service = new MukiService({
      repo,
      audioVault: new InMemoryAudioVault(ids, clock),
      notifications: new InMemoryNotificationAdapter(),
      geofences,
      transcriptionProvider: new OfflineTranscriptionProvider(),
      extractionProvider: new LocalNluExtractor(),
      clock,
      ids,
    });
    await service.initialize();

    const home = await service.savePlace({
      label: 'Home',
      kind: 'home',
      latitude: 12.97,
      longitude: 77.59,
      address: 'Home',
    });

    const out = await service.captureText('Remind me to check mail when I get home.');
    expect(out.reminders[0]!.status).toBe('needs_clarification');
    expect(out.reminders[0]!.clarificationPrompt).toMatch(/background location permission/i);
    expect(getRegistered().length).toBe(0);

    // Explicit resolution also throws GeofencePermissionDeniedError and never fakes active
    await expect(service.resolveLocationReminder(out.reminders[0]!.id, home.id)).rejects.toThrow(
      GeofencePermissionDeniedError
    );
    const recheck = (await service.listReminders()).find((r) => r.id === out.reminders[0]!.id)!;
    expect(recheck.status).toBe('needs_clarification');
  });

  it('enforces iOS 20-region geofence limit cleanly', async () => {
    const { driver } = createMockDriver();
    const adapter = new NativeGeofenceAdapter({ driver, platform: 'ios' });
    const place = {
      id: 'plc_1',
      label: 'Home',
      kind: 'home' as const,
      latitude: 37.33,
      longitude: -122.03,
      radiusMeters: 150,
      address: 'Cupertino',
      createdAt: '2026-12-16T00:00:00Z',
      updatedAt: '2026-12-16T00:00:00Z',
    };

    for (let i = 1; i <= 20; i++) {
      await adapter.registerPlaceReminder(
        {
          id: `rem_${i}`,
          title: `Reminder ${i}`,
          triggerType: 'location',
          triggerAt: null,
          recurrence: 'none',
          leadMinutes: 0,
          locationEvent: 'arrive',
          savedPlaceId: place.id,
          placeLabel: place.label,
          status: 'active',
          snoozedUntil: null,
          clarificationPrompt: null,
          sourceMemoryId: null,
          taskId: null,
          createdAt: '2026-12-16T00:00:00Z',
          updatedAt: '2026-12-16T00:00:00Z',
          isDemoData: false,
        },
        place
      );
    }
    expect(await adapter.getActiveGeofenceCount()).toBe(20);

    await expect(
      adapter.registerPlaceReminder(
        {
          id: 'rem_21',
          title: 'Overflow',
          triggerType: 'location',
          triggerAt: null,
          recurrence: 'none',
          leadMinutes: 0,
          locationEvent: 'arrive',
          savedPlaceId: place.id,
          placeLabel: place.label,
          status: 'active',
          snoozedUntil: null,
          clarificationPrompt: null,
          sourceMemoryId: null,
          taskId: null,
          createdAt: '2026-12-16T00:00:00Z',
          updatedAt: '2026-12-16T00:00:00Z',
          isDemoData: false,
        },
        place
      )
    ).rejects.toThrow(GeofenceLimitExceededError);
  });

  it('explicitly reports unavailable on unsupported platforms / privacy-first builds without faking active state', async () => {
    const adapter = new NativeGeofenceAdapter({ driver: null, platform: 'android' });
    expect(adapter.isSupported()).toBe(false);
    expect(adapter.getAvailabilityReason()).toMatch(/unavailable/i);
    expect(await adapter.getActiveGeofenceCount()).toBe(0);

    const repo = new InMemoryMukiRepository();
    const clock = new FixedClock(new Date('2026-12-16T10:00:00Z'));
    const ids = new SequentialIdGenerator();
    const service = new MukiService({
      repo,
      audioVault: new InMemoryAudioVault(ids, clock),
      notifications: new InMemoryNotificationAdapter(),
      geofences: adapter,
      transcriptionProvider: new OfflineTranscriptionProvider(),
      extractionProvider: new LocalNluExtractor(),
      clock,
      ids,
    });
    await service.initialize();
    expect(service.isLocationRemindersSupported()).toBe(false);

    const home = await service.savePlace({
      label: 'Home',
      kind: 'home',
      latitude: 12.97,
      longitude: 77.59,
      address: 'Home',
    });

    const out = await service.captureText('Remind me to unplug iron when I get home.');
    expect(out.reminders[0]!.status).toBe('needs_clarification');
    expect(out.reminders[0]!.clarificationPrompt).toMatch(/unavailable/i);

    await expect(service.resolveLocationReminder(out.reminders[0]!.id, home.id)).rejects.toThrow(
      GeofenceUnavailableError
    );
  });
});
