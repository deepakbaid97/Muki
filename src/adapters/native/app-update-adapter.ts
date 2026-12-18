import { Linking, Platform } from 'react-native';
import {
  UpdatePlatform,
  fetchAppUpdateCandidates,
  openVerifiedUpdateStore,
} from '../../core/usecases/app-update-checker';

export { fetchAppUpdateCandidates };

export function getCurrentUpdatePlatform(): UpdatePlatform {
  if (Platform.OS === 'android') return 'android';
  if (Platform.OS === 'ios') return 'ios';
  return 'web';
}

export async function openAppStoreForUpdate(
  storeUrl: string | null | undefined,
  platform: UpdatePlatform = getCurrentUpdatePlatform()
): Promise<boolean> {
  return openVerifiedUpdateStore(storeUrl, platform, Linking);
}
