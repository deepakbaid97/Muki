import { describe, expect, it } from 'vitest';
import versionManifest from '../../version.json';
import {
  ANDROID_PLAY_STORE_URL,
  IOS_APP_STORE_URL,
} from '../../src/core/domain/app-meta';
import {
  AppUpdateController,
  compareSemver,
  evaluateWhatsNewBanner,
  fetchAppUpdateCandidates,
  isAllowedUpdateStoreUrl,
  openVerifiedUpdateStore,
  parseItunesLookupResponse,
  parseRemoteUpdateManifest,
  parseSemver,
  pickBestUpdateCandidate,
  shouldShowUpdateBanner,
} from '../../src/core/usecases/app-update-checker';

describe('App Update Checker (Android + iOS)', () => {
  it('parses and compares semantic versions accurately while rejecting malformed inputs', () => {
    expect(parseSemver('1.1.0')).toEqual([1, 1, 0]);
    expect(parseSemver('v1.2.3')).toEqual([1, 2, 3]);
    expect(parseSemver('1.2')).toEqual([1, 2, 0]);
    expect(parseSemver('1.2.0-beta.1')).toEqual([1, 2, 0]);
    expect(parseSemver('not-a-version')).toBeNull();
    expect(parseSemver('')).toBeNull();

    expect(compareSemver('1.1.1', '1.1.0')).toBe(1);
    expect(compareSemver('1.10.0', '1.2.0')).toBe(1);
    expect(compareSemver('2.0.0', '1.9.9')).toBe(1);
    expect(compareSemver('1.1.0', '1.1.0')).toBe(0);
    expect(compareSemver('1.0.9', '1.1.0')).toBe(-1);
  });

  it('enforces strict store URL allowlist to prevent open-redirect or phishing links', () => {
    expect(isAllowedUpdateStoreUrl(ANDROID_PLAY_STORE_URL)).toBe(true);
    expect(isAllowedUpdateStoreUrl(IOS_APP_STORE_URL)).toBe(true);
    expect(isAllowedUpdateStoreUrl('https://testflight.apple.com/join/abcd1234')).toBe(true);
    expect(isAllowedUpdateStoreUrl('market://details?id=app.muki.assistant')).toBe(true);
    expect(isAllowedUpdateStoreUrl('itms-apps://apps.apple.com/app/id6848295208')).toBe(true);

    // Must block insecure, untrusted, or credentialed URLs
    expect(isAllowedUpdateStoreUrl('http://play.google.com/store/apps/details?id=app.muki.assistant')).toBe(false);
    expect(isAllowedUpdateStoreUrl('https://evil-phishing.example/muki.apk')).toBe(false);
    expect(isAllowedUpdateStoreUrl('javascript:alert(1)')).toBe(false);
    expect(isAllowedUpdateStoreUrl('https://user:pass@play.google.com/store')).toBe(false);
    expect(isAllowedUpdateStoreUrl('market://details?id=com.other.malware')).toBe(false);
  });

  it('parses repo version.json cleanly for both Android and iOS and supports per-platform overrides', () => {
    const androidFromRepo = parseRemoteUpdateManifest(versionManifest, 'android');
    const iosFromRepo = parseRemoteUpdateManifest(versionManifest, 'ios');
    expect(androidFromRepo?.version).toBe(versionManifest.android.latestVersion);
    expect(androidFromRepo?.storeUrl).toBe(ANDROID_PLAY_STORE_URL);
    expect(iosFromRepo?.version).toBe(versionManifest.ios.latestVersion);
    expect(iosFromRepo?.storeUrl).toBe(IOS_APP_STORE_URL);

    // Per-platform override with TestFlight link on iOS and hijacked URL rejected on Android
    const customManifest = {
      latestVersion: '1.1.0',
      android: {
        latestVersion: '1.2.0',
        storeUrl: 'https://evil.example/fake.apk',
      },
      ios: {
        latestVersion: '1.1.5',
        storeUrl: 'https://testflight.apple.com/join/mukiBeta',
      },
      releaseNotes: ['Faster downloads\u0000', 'Better reminders'],
    };
    const a = parseRemoteUpdateManifest(customManifest, 'android');
    const i = parseRemoteUpdateManifest(customManifest, 'ios');
    expect(a?.version).toBe('1.2.0');
    expect(a?.storeUrl).toBe(ANDROID_PLAY_STORE_URL); // tampered URL rejected -> canonical fallback
    expect(a?.releaseNotes).toEqual(['Faster downloads', 'Better reminders']);
    expect(i?.version).toBe('1.1.5');
    expect(i?.storeUrl).toBe('https://testflight.apple.com/join/mukiBeta');
  });

  it('parses Apple iTunes Lookup API payload and picks the highest semver candidate', () => {
    const itunes = parseItunesLookupResponse({
      resultCount: 1,
      results: [
        {
          version: '1.3.0',
          trackViewUrl: 'https://apps.apple.com/us/app/muki/id6848295208',
          releaseNotes: '- Instant offline sync\n- Smoother voice capture',
        },
      ],
    });
    expect(itunes?.version).toBe('1.3.0');
    expect(itunes?.releaseNotes).toEqual(['Instant offline sync', 'Smoother voice capture']);

    const manifest = parseRemoteUpdateManifest({ latestVersion: '1.2.0' }, 'ios');
    const best = pickBestUpdateCandidate('1.1.0', [manifest, itunes]);
    expect(best?.latestVersion).toBe('1.3.0');
    expect(best?.source).toBe('itunes');
  });

  it('respects per-version banner dismissal while automatically resurfacing newer versions', () => {
    const update120 = pickBestUpdateCandidate('1.1.0', [
      parseRemoteUpdateManifest({ latestVersion: '1.2.0' }, 'android'),
    ]);
    expect(shouldShowUpdateBanner(update120, null)).toBe(true);
    expect(shouldShowUpdateBanner(update120, '1.2.0')).toBe(false);

    const update121 = pickBestUpdateCandidate('1.1.0', [
      parseRemoteUpdateManifest({ latestVersion: '1.2.1' }, 'android'),
    ]);
    expect(shouldShowUpdateBanner(update121, '1.2.0')).toBe(true);
  });

  it('evaluates offline What\'s New card without spamming first-time users', () => {
    expect(
      evaluateWhatsNewBanner({
        currentVersion: '1.1.0',
        lastSeenAppVersion: null,
        hasCompletedOnboarding: false,
      })
    ).toEqual({ shouldShow: false, shouldSeedSilently: false });

    expect(
      evaluateWhatsNewBanner({
        currentVersion: '1.1.0',
        lastSeenAppVersion: null,
        hasCompletedOnboarding: true,
      })
    ).toEqual({ shouldShow: false, shouldSeedSilently: true });

    expect(
      evaluateWhatsNewBanner({
        currentVersion: '1.1.0',
        lastSeenAppVersion: '1.0.0',
        hasCompletedOnboarding: true,
      })
    ).toEqual({ shouldShow: true, shouldSeedSilently: false });

    expect(
      evaluateWhatsNewBanner({
        currentVersion: '1.1.0',
        lastSeenAppVersion: '1.1.0',
        hasCompletedOnboarding: true,
      })
    ).toEqual({ shouldShow: false, shouldSeedSilently: false });
  });

  it('coalesces checks, enforces 12h cooldown, honors opt-out, and fails silently offline', async () => {
    let clockMs = 1_000_000;
    let calls = 0;
    let shouldFail = false;
    let remoteVersion = '1.1.0';

    const ctrl = new AppUpdateController({
      currentVersion: '1.1.0',
      platform: 'android',
      now: () => clockMs,
      cooldownMs: 12 * 60 * 60 * 1000,
      fetchCandidates: async () => {
        calls += 1;
        if (shouldFail) throw new Error('Offline');
        return [parseRemoteUpdateManifest({ latestVersion: remoteVersion }, 'android')];
      },
    });

    // Respects opt-out for automatic background checks
    await ctrl.checkForUpdate({ autoCheckEnabled: false });
    expect(calls).toBe(0);

    // Concurrent checks coalesce into a single fetch
    const [s1, s2] = await Promise.all([ctrl.checkForUpdate(), ctrl.checkForUpdate()]);
    expect(calls).toBe(1);
    expect(s1.status).toBe('up_to_date');
    expect(s2.status).toBe('up_to_date');

    // Within 12h cooldown -> skipped automatically
    clockMs += 60 * 60 * 1000;
    remoteVersion = '1.2.0';
    await ctrl.checkForUpdate();
    expect(calls).toBe(1);

    // Manual force check bypasses cooldown and detects update
    const forced = await ctrl.checkForUpdate({ force: true, autoCheckEnabled: false });
    expect(calls).toBe(2);
    expect(forced.status).toBe('update_available');
    expect(forced.update?.latestVersion).toBe('1.2.0');

    // Background offline failure does not erase known update or set error
    clockMs += 13 * 60 * 60 * 1000;
    shouldFail = true;
    const offlineBg = await ctrl.checkForUpdate();
    expect(offlineBg.status).toBe('update_available');
    expect(offlineBg.errorMessage).toBeNull();

    // Explicit manual check while offline reports a friendly error
    const offlineManual = await ctrl.checkForUpdate({ force: true });
    expect(offlineManual.status).toBe('error');
    expect(offlineManual.errorMessage).toBeTruthy();
  });

  it('fetches zero-telemetry candidates and opens native market:// on Android with HTTPS fallback', async () => {
    const requestedUrls: string[] = [];
    const candidates = await fetchAppUpdateCandidates('ios', {
      fetchImpl: async (url, init) => {
        requestedUrls.push(url);
        expect(init?.credentials).toBe('omit');
        expect(init?.cache).toBe('no-store');
        if (url.includes('itunes.apple.com')) {
          return {
            ok: true,
            json: async () => ({ resultCount: 1, results: [{ version: '1.2.0' }] }),
          };
        }
        return {
          ok: true,
          json: async () => ({ latestVersion: '1.1.0' }),
        };
      },
    });
    expect(requestedUrls.length).toBe(2);
    expect(pickBestUpdateCandidate('1.1.0', candidates)?.latestVersion).toBe('1.2.0');

    // Android prefers market:// when available, otherwise falls back to HTTPS Play Store
    const openedUrls: string[] = [];
    await openVerifiedUpdateStore(ANDROID_PLAY_STORE_URL, 'android', {
      canOpenURL: async () => true,
      openURL: async (u) => {
        openedUrls.push(u);
      },
    });
    expect(openedUrls[0]).toBe('market://details?id=app.muki.assistant');

    await openVerifiedUpdateStore(ANDROID_PLAY_STORE_URL, 'android', {
      canOpenURL: async () => false,
      openURL: async (u) => {
        openedUrls.push(u);
      },
    });
    expect(openedUrls[1]).toBe(ANDROID_PLAY_STORE_URL);
  });
});
