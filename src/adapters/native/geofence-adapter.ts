import { Platform } from 'react-native';
import { ReminderItem, SavedPlace } from '../../core/domain/types';
import { GeofencePort } from '../../core/ports/interfaces';

export interface GeofenceRegionSpec {
  readonly identifier: string;
  readonly latitude: number;
  readonly longitude: number;
  readonly radiusMeters: number;
  readonly notifyOnEnter: boolean;
  readonly notifyOnExit: boolean;
  readonly reminderTitle: string;
  readonly placeLabel: string;
}

export interface GeofencePermissionResult {
  readonly granted: boolean;
  readonly backgroundGranted: boolean;
  readonly reason?: string;
}

/**
 * Native OS geofencing driver seam (e.g., future opt-in `expo-location` + `expo-task-manager`
 * module or deterministic unit-test driver).
 */
export interface NativeGeofenceDriver {
  requestPermissions(): Promise<GeofencePermissionResult>;
  startGeofencing(regions: readonly GeofenceRegionSpec[]): Promise<void>;
  stopGeofencing(): Promise<void>;
  getRegisteredIdentifiers(): Promise<readonly string[]>;
}

/**
 * Durable key-value seam for persisting registered geofence regions across restarts/reboots.
 */
export interface GeofencePersistenceStore {
  load(): Promise<readonly GeofenceRegionSpec[]>;
  save(regions: readonly GeofenceRegionSpec[]): Promise<void>;
  clear(): Promise<void>;
}

export class GeofenceUnavailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'GeofenceUnavailableError';
  }
}

export class GeofencePermissionDeniedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'GeofencePermissionDeniedError';
  }
}

export class GeofenceLimitExceededError extends Error {
  constructor(limit: number) {
    super(`Platform geofence registration limit reached (${limit} active regions).`);
    this.name = 'GeofenceLimitExceededError';
  }
}

export interface NativeGeofenceAdapterOptions {
  /** Native OS driver, or `null` when background location/geofencing is not installed in this build. */
  readonly driver: NativeGeofenceDriver | null;
  readonly platform?: 'android' | 'ios' | 'web';
  readonly store?: GeofencePersistenceStore;
  readonly unavailableReason?: string;
}

const DEFAULT_UNAVAILABLE_REASON =
  'Location triggers are unavailable in this privacy-first build (background location permissions are intentionally not enabled).';

/**
 * Production GeofencePort adapter.
 *
 * - Never fakes geofencing support: when no native background-location driver is present
 *   (Muki's current privacy-first build intentionally omits `expo-location`, `expo-task-manager`,
 *   and `ACCESS_BACKGROUND_LOCATION`), `isSupported()` returns `false` and `registerPlaceReminder()`
 *   fails honestly with `GeofenceUnavailableError`.
 * - When a native driver IS supplied, enforces background permissions, iOS (20) / Android (100)
 *   region limits, durable persistence, restart/reboot restoration, and clean unregistration.
 */
export class NativeGeofenceAdapter implements GeofencePort {
  private readonly driver: NativeGeofenceDriver | null;
  private readonly platform: 'android' | 'ios' | 'web';
  private readonly store?: GeofencePersistenceStore;
  private readonly unavailableReason: string;
  private regions = new Map<string, GeofenceRegionSpec>();
  private hydrated = false;

  constructor(options: NativeGeofenceAdapterOptions) {
    this.driver = options.driver;
    this.platform =
      options.platform ??
      (Platform.OS === 'ios' ? 'ios' : Platform.OS === 'android' ? 'android' : 'web');
    this.store = options.store;
    this.unavailableReason =
      options.unavailableReason ??
      (this.platform === 'web'
        ? 'Location geofencing is not supported in web browsers.'
        : DEFAULT_UNAVAILABLE_REASON);
  }

  private getPlatformRegionLimit(): number {
    return this.platform === 'ios' ? 20 : 100;
  }

  isSupported(): boolean {
    return this.driver !== null && this.platform !== 'web';
  }

  getAvailabilityReason(): string | null {
    return this.isSupported() ? null : this.unavailableReason;
  }

  private async ensureHydrated(): Promise<void> {
    if (this.hydrated) return;
    this.hydrated = true;
    if (!this.store) return;
    const saved = await this.store.load();
    this.regions.clear();
    for (const r of saved) {
      this.regions.set(r.identifier, r);
    }
  }

  private async syncNativeRegions(): Promise<void> {
    if (!this.driver) return;
    const list = Array.from(this.regions.values());
    if (this.store) {
      await this.store.save(list);
    }
    if (list.length === 0) {
      await this.driver.stopGeofencing();
    } else {
      await this.driver.startGeofencing(list);
    }
  }

  async registerPlaceReminder(reminder: ReminderItem, place: SavedPlace): Promise<void> {
    if (!this.isSupported() || !this.driver) {
      throw new GeofenceUnavailableError(this.unavailableReason);
    }

    await this.ensureHydrated();

    const perm = await this.driver.requestPermissions();
    if (!perm.granted || !perm.backgroundGranted) {
      throw new GeofencePermissionDeniedError(
        perm.reason ?? 'Background location permission is required for location reminders.'
      );
    }

    const limit = this.getPlatformRegionLimit();
    if (!this.regions.has(reminder.id) && this.regions.size >= limit) {
      throw new GeofenceLimitExceededError(limit);
    }

    const spec: GeofenceRegionSpec = {
      identifier: reminder.id,
      latitude: place.latitude,
      longitude: place.longitude,
      radiusMeters: Math.max(50, Math.min(10_000, place.radiusMeters || 150)),
      notifyOnEnter: reminder.locationEvent !== 'leave',
      notifyOnExit: reminder.locationEvent === 'leave',
      reminderTitle: reminder.title,
      placeLabel: place.label,
    };

    this.regions.set(reminder.id, spec);
    try {
      await this.syncNativeRegions();
    } catch (err) {
      this.regions.delete(reminder.id);
      throw err;
    }
  }

  async unregisterPlaceReminder(reminderId: string): Promise<void> {
    if (!this.isSupported() || !this.driver) {
      return;
    }
    await this.ensureHydrated();
    if (!this.regions.has(reminderId)) {
      return;
    }
    this.regions.delete(reminderId);
    await this.syncNativeRegions();
  }

  async unregisterAll(): Promise<void> {
    this.regions.clear();
    if (this.store) {
      await this.store.clear();
    }
    if (this.driver) {
      await this.driver.stopGeofencing();
    }
  }

  async getActiveGeofenceCount(): Promise<number> {
    if (!this.isSupported() || !this.driver) return 0;
    await this.ensureHydrated();
    return this.regions.size;
  }

  /**
   * Rebuilds native OS geofence registrations strictly from currently active
   * reminders + saved places (used on app startup or after device reboot).
   * Automatically drops any deleted, completed, or cancelled reminders.
   */
  async restoreRegistrations(
    reminders: readonly ReminderItem[],
    places: readonly SavedPlace[]
  ): Promise<number> {
    if (!this.isSupported() || !this.driver) {
      return 0;
    }

    const placeById = new Map(places.map((p) => [p.id, p]));
    const activeLocationReminders = reminders.filter(
      (r) =>
        !r.isDemoData &&
        r.triggerType === 'location' &&
        r.status === 'active' &&
        r.savedPlaceId !== null &&
        placeById.has(r.savedPlaceId)
    );

    if (activeLocationReminders.length === 0) {
      await this.unregisterAll();
      return 0;
    }

    const perm = await this.driver.requestPermissions();
    if (!perm.granted || !perm.backgroundGranted) {
      this.regions.clear();
      return 0;
    }

    const limit = this.getPlatformRegionLimit();
    this.regions.clear();
    for (const rem of activeLocationReminders.slice(0, limit)) {
      const place = placeById.get(rem.savedPlaceId!)!;
      this.regions.set(rem.id, {
        identifier: rem.id,
        latitude: place.latitude,
        longitude: place.longitude,
        radiusMeters: Math.max(50, Math.min(10_000, place.radiusMeters || 150)),
        notifyOnEnter: rem.locationEvent !== 'leave',
        notifyOnExit: rem.locationEvent === 'leave',
        reminderTitle: rem.title,
        placeLabel: place.label,
      });
    }
    this.hydrated = true;
    await this.syncNativeRegions();
    return this.regions.size;
  }
}

/**
 * Production geofence adapter factory.
 * Muki intentionally does not bundle `expo-location` / `ACCESS_BACKGROUND_LOCATION`
 * so the app maintains a strict zero-location-tracking privacy footprint.
 */
export function createPlatformGeofenceAdapter(): GeofencePort {
  return new NativeGeofenceAdapter({ driver: null });
}
