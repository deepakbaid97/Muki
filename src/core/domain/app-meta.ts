import pkg from '../../../package.json';

export const APP_NAME = 'Muki';
export const APP_VERSION: string = typeof pkg.version === 'string' && pkg.version ? pkg.version : '1.0.0';
export const ANDROID_PACKAGE_ID = 'app.muki.assistant';
export const IOS_APP_STORE_ID = '6848295208';
export const ANDROID_PLAY_STORE_URL = `https://play.google.com/store/apps/details?id=${ANDROID_PACKAGE_ID}`;
export const IOS_APP_STORE_URL = `https://apps.apple.com/app/id${IOS_APP_STORE_ID}`;
export const APP_UPDATE_MANIFEST_URL =
  'https://raw.githubusercontent.com/deepakbaid97/Muki/master/version.json';
export const IOS_ITUNES_LOOKUP_URL = `https://itunes.apple.com/lookup?id=${IOS_APP_STORE_ID}`;
export const PRIVACY_POLICY_URL =
  'https://fork-saw-6c6.notion.site/Muki-Privacy-Policy-435d06446f6480998d65c41fc81cc5a3';
export const SUPPORT_URL = 'https://github.com/deepakbaid97/Muki/issues';

export interface ReleaseNotesEntry {
  readonly version: string;
  readonly headline: string;
  readonly highlights: readonly string[];
}

export const CURRENT_RELEASE_NOTES: ReleaseNotesEntry = {
  version: APP_VERSION,
  headline: `What's new in Muki ${APP_VERSION}`,
  highlights: [
    '1-tap Offline Intelligence Pack downloads voice, search & AI models together',
    'Smarter multi-intent capture with instant edit sync and clearer reminders',
    'Reliable voice recording fallback when offline speech packs are missing',
  ],
};
