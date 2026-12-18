import * as Device from 'expo-device';
import { Paths } from 'expo-file-system';
import { Platform } from 'react-native';
import { DeviceCapabilitySnapshot } from '../../core/engines/model-recommender';

let testOverride: DeviceCapabilitySnapshot | null = null;

/**
 * Injectable test seam (per AGENTS.md native/JS contract guidelines).
 */
export function setDeviceCapabilitiesOverrideForTests(
  snapshot: DeviceCapabilitySnapshot | null
): void {
  testOverride = snapshot;
}

/**
 * Reads physical RAM (expo-device) and available internal storage (expo-file-system)
 * safely across Android, iOS, and Web without throwing if a native module is unavailable.
 */
export function getDeviceCapabilities(): DeviceCapabilitySnapshot {
  if (testOverride) {
    return testOverride;
  }

  let totalRamBytes: number | null = null;
  let availableDiskBytes: number | null = null;

  if (Platform.OS !== 'web') {
    try {
      const mem = Device.totalMemory;
      if (typeof mem === 'number' && Number.isFinite(mem) && mem > 0) {
        totalRamBytes = mem;
      }
    } catch {
      totalRamBytes = null;
    }

    try {
      const disk = Paths.availableDiskSpace;
      if (typeof disk === 'number' && Number.isFinite(disk) && disk > 0) {
        availableDiskBytes = disk;
      }
    } catch {
      availableDiskBytes = null;
    }
  }

  return {
    platform: Platform.OS === 'ios' ? 'ios' : Platform.OS === 'android' ? 'android' : 'web',
    totalRamBytes,
    availableDiskBytes,
  };
}
