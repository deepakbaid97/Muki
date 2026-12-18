import {
  ANDROID_PACKAGE_ID,
  ANDROID_PLAY_STORE_URL,
  APP_UPDATE_MANIFEST_URL,
  IOS_APP_STORE_URL,
  IOS_ITUNES_LOOKUP_URL,
} from '../domain/app-meta';

export type UpdatePlatform = 'android' | 'ios' | 'web';

export interface RemoteVersionCandidate {
  readonly version: string;
  readonly storeUrl: string;
  readonly releaseNotes: readonly string[];
  readonly source: 'manifest' | 'itunes';
}

export interface AppUpdateInfo {
  readonly currentVersion: string;
  readonly latestVersion: string;
  readonly storeUrl: string;
  readonly releaseNotes: readonly string[];
  readonly source: 'manifest' | 'itunes';
}

export type AppUpdateCheckStatus =
  | 'idle'
  | 'checking'
  | 'up_to_date'
  | 'update_available'
  | 'error';

export interface AppUpdateSnapshot {
  readonly status: AppUpdateCheckStatus;
  readonly update: AppUpdateInfo | null;
  readonly lastCheckedAtMs: number | null;
  readonly errorMessage: string | null;
}

export const DEFAULT_UPDATE_CHECK_COOLDOWN_MS = 12 * 60 * 60 * 1000; // 12 hours

const ALLOWED_HTTPS_HOSTS = new Set([
  'play.google.com',
  'apps.apple.com',
  'testflight.apple.com',
]);

/**
 * Strictly parses a numeric semantic version (`major.minor` or `major.minor.patch`,
 * with optional leading `v`). Rejects malformed or non-numeric strings.
 */
export function parseSemver(raw: string | null | undefined): readonly [number, number, number] | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim().replace(/^v/i, '');
  const match = /^(\d{1,5})\.(\d{1,5})(?:\.(\d{1,5}))?(?:[-+][0-9A-Za-z.-]+)?$/.exec(trimmed);
  if (!match) return null;
  const major = Number(match[1]);
  const minor = Number(match[2]);
  const patch = match[3] !== undefined ? Number(match[3]) : 0;
  if (!Number.isInteger(major) || !Number.isInteger(minor) || !Number.isInteger(patch)) {
    return null;
  }
  return [major, minor, patch];
}

/**
 * Compares two semantic versions.
 * Returns `1` if `a > b`, `-1` if `a < b`, or `0` if equal or either is invalid.
 */
export function compareSemver(a: string | null | undefined, b: string | null | undefined): -1 | 0 | 1 {
  const pa = parseSemver(a);
  const pb = parseSemver(b);
  if (!pa || !pb) return 0;
  for (let i = 0; i < 3; i += 1) {
    if (pa[i]! > pb[i]!) return 1;
    if (pa[i]! < pb[i]!) return -1;
  }
  return 0;
}

/**
 * Default canonical store destination for each platform.
 */
export function getDefaultStoreUrl(platform: UpdatePlatform): string {
  if (platform === 'ios') return IOS_APP_STORE_URL;
  return ANDROID_PLAY_STORE_URL;
}

/**
 * Strict URL allowlist so remote update metadata can NEVER redirect users to
 * arbitrary or phishing destinations.
 */
export function isAllowedUpdateStoreUrl(rawUrl: string | null | undefined): boolean {
  if (typeof rawUrl !== 'string') return false;
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > 512) return false;

  if (trimmed.startsWith('market://details?id=app.muki.assistant')) {
    return true;
  }
  if (trimmed.startsWith('itms-apps://')) {
    return !trimmed.includes('@') && !/[\r\n\s]/.test(trimmed);
  }

  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:') return false;
    if (parsed.username || parsed.password) return false;
    const host = parsed.hostname.toLowerCase();
    if (ALLOWED_HTTPS_HOSTS.has(host)) {
      return true;
    }
    if (host === 'github.com' && parsed.pathname.startsWith('/deepakbaid97/Muki')) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

function sanitizeNotes(raw: unknown): readonly string[] {
  if (Array.isArray(raw)) {
    return raw
      .filter((item): item is string => typeof item === 'string')
      .map((s) => s.replace(/[\u0000-\u001F\u007F]/g, '').trim())
      .filter((s) => s.length > 0)
      .slice(0, 4)
      .map((s) => (s.length > 160 ? `${s.slice(0, 157)}…` : s));
  }
  if (typeof raw === 'string') {
    return raw
      .split(/\r?\n/)
      .map((line) => line.replace(/^[-•*]\s*/, '').replace(/[\u0000-\u001F\u007F]/g, '').trim())
      .filter((line) => line.length > 0)
      .slice(0, 4)
      .map((s) => (s.length > 160 ? `${s.slice(0, 157)}…` : s));
  }
  return [];
}

/**
 * Parses Muki's static `version.json` manifest with per-platform overrides
 * (`android` / `ios`) and strict URL/semver validation.
 */
export function parseRemoteUpdateManifest(
  raw: unknown,
  platform: UpdatePlatform
): RemoteVersionCandidate | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const platformObj =
    platform !== 'web' && obj[platform] && typeof obj[platform] === 'object'
      ? (obj[platform] as Record<string, unknown>)
      : null;

  const rawVersion =
    (typeof platformObj?.latestVersion === 'string' && platformObj.latestVersion) ||
    (typeof obj.latestVersion === 'string' && obj.latestVersion) ||
    null;

  if (!rawVersion || !parseSemver(rawVersion)) return null;

  const rawStoreUrl =
    (typeof platformObj?.storeUrl === 'string' && platformObj.storeUrl) ||
    (typeof obj.storeUrl === 'string' && obj.storeUrl) ||
    null;

  const storeUrl =
    rawStoreUrl && isAllowedUpdateStoreUrl(rawStoreUrl)
      ? rawStoreUrl.trim()
      : getDefaultStoreUrl(platform);

  const platformNotes = sanitizeNotes(platformObj?.releaseNotes);
  const rootNotes = sanitizeNotes(obj.releaseNotes);

  return {
    version: rawVersion.trim().replace(/^v/i, ''),
    storeUrl,
    releaseNotes: platformNotes.length > 0 ? platformNotes : rootNotes,
    source: 'manifest',
  };
}

/**
 * Parses Apple's public read-only iTunes Lookup API payload for iOS App Store releases.
 */
export function parseItunesLookupResponse(raw: unknown): RemoteVersionCandidate | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  if (!Array.isArray(obj.results) || obj.results.length === 0) return null;
  const first = obj.results[0];
  if (!first || typeof first !== 'object') return null;
  const entry = first as Record<string, unknown>;

  const rawVersion = typeof entry.version === 'string' ? entry.version : null;
  if (!rawVersion || !parseSemver(rawVersion)) return null;

  const rawUrl = typeof entry.trackViewUrl === 'string' ? entry.trackViewUrl : null;
  const storeUrl =
    rawUrl && isAllowedUpdateStoreUrl(rawUrl) ? rawUrl.trim() : IOS_APP_STORE_URL;

  return {
    version: rawVersion.trim().replace(/^v/i, ''),
    storeUrl,
    releaseNotes: sanitizeNotes(entry.releaseNotes),
    source: 'itunes',
  };
}

/**
 * Picks the highest valid remote version strictly greater than `currentVersion`.
 */
export function pickBestUpdateCandidate(
  currentVersion: string,
  candidates: readonly (RemoteVersionCandidate | null)[]
): AppUpdateInfo | null {
  let best: RemoteVersionCandidate | null = null;
  for (const candidate of candidates) {
    if (!candidate) continue;
    if (compareSemver(candidate.version, currentVersion) <= 0) continue;
    if (!best || compareSemver(candidate.version, best.version) > 0) {
      best = candidate;
    }
  }
  if (!best) return null;
  return {
    currentVersion,
    latestVersion: best.version,
    storeUrl: best.storeUrl,
    releaseNotes: best.releaseNotes,
    source: best.source,
  };
}

/**
 * Pure visibility predicate: shows the calm in-app update banner only when a newer
 * version exists and hasn't been explicitly dismissed by the user.
 */
export function shouldShowUpdateBanner(
  update: AppUpdateInfo | null,
  dismissedUpdateVersion?: string | null
): boolean {
  if (!update) return false;
  if (dismissedUpdateVersion && compareSemver(update.latestVersion, dismissedUpdateVersion) <= 0) {
    return false;
  }
  return compareSemver(update.latestVersion, update.currentVersion) > 0;
}

export interface WhatsNewEvaluation {
  readonly shouldShow: boolean;
  readonly shouldSeedSilently: boolean;
}

/**
 * Pure 100%-offline post-update "What's New" evaluator:
 * - Never interrupts onboarding.
 * - First run without `lastSeenAppVersion`: silently seeds current version (no spam).
 * - After upgrading to a newer semver: shows the 1-time "What's New" card until dismissed.
 */
export function evaluateWhatsNewBanner(input: {
  readonly currentVersion: string;
  readonly lastSeenAppVersion?: string | null;
  readonly hasCompletedOnboarding: boolean;
}): WhatsNewEvaluation {
  if (!input.hasCompletedOnboarding) {
    return { shouldShow: false, shouldSeedSilently: false };
  }
  if (!input.lastSeenAppVersion) {
    return { shouldShow: false, shouldSeedSilently: true };
  }
  if (compareSemver(input.currentVersion, input.lastSeenAppVersion) > 0) {
    return { shouldShow: true, shouldSeedSilently: false };
  }
  return { shouldShow: false, shouldSeedSilently: false };
}

export interface AppUpdateControllerDeps {
  readonly currentVersion: string;
  readonly platform: UpdatePlatform;
  readonly fetchCandidates: (
    platform: UpdatePlatform
  ) => Promise<readonly (RemoteVersionCandidate | null)[]>;
  readonly now?: () => number;
  readonly cooldownMs?: number;
  readonly onSnapshotChange?: (snapshot: AppUpdateSnapshot) => void;
}

/**
 * Headless, race-free controller for checking app updates on Android and iOS.
 * - Coalesces concurrent checks so launch + foreground + manual tap never stampede.
 * - Respects a 12-hour cooldown on background checks; manual checks bypass cooldown.
 * - Fails silently offline on background checks; surfaces a clear message only on manual check.
 */
export class AppUpdateController {
  private snapshot: AppUpdateSnapshot = {
    status: 'idle',
    update: null,
    lastCheckedAtMs: null,
    errorMessage: null,
  };
  private inFlight: Promise<AppUpdateSnapshot> | null = null;
  private readonly now: () => number;
  private readonly cooldownMs: number;

  constructor(private readonly deps: AppUpdateControllerDeps) {
    this.now = deps.now ?? (() => Date.now());
    this.cooldownMs = deps.cooldownMs ?? DEFAULT_UPDATE_CHECK_COOLDOWN_MS;
  }

  getSnapshot(): AppUpdateSnapshot {
    return this.snapshot;
  }

  private setSnapshot(next: AppUpdateSnapshot): AppUpdateSnapshot {
    this.snapshot = next;
    this.deps.onSnapshotChange?.(next);
    return next;
  }

  async checkForUpdate(options?: {
    readonly force?: boolean;
    readonly autoCheckEnabled?: boolean;
  }): Promise<AppUpdateSnapshot> {
    const force = Boolean(options?.force);

    if (this.deps.platform === 'web') {
      return this.snapshot;
    }

    if (!force && options?.autoCheckEnabled === false) {
      return this.snapshot;
    }

    if (this.inFlight) {
      return this.inFlight;
    }

    const nowMs = this.now();
    if (
      !force &&
      this.snapshot.lastCheckedAtMs !== null &&
      nowMs - this.snapshot.lastCheckedAtMs < this.cooldownMs
    ) {
      return this.snapshot;
    }

    this.setSnapshot({
      ...this.snapshot,
      status: 'checking',
      errorMessage: null,
    });

    const run = (async (): Promise<AppUpdateSnapshot> => {
      try {
        const candidates = await this.deps.fetchCandidates(this.deps.platform);
        const allFailed = candidates.length === 0 || candidates.every((c) => c === null);

        if (allFailed) {
          return this.setSnapshot({
            status: force ? 'error' : this.snapshot.update ? 'update_available' : 'idle',
            update: this.snapshot.update,
            lastCheckedAtMs: force ? this.snapshot.lastCheckedAtMs : this.now(),
            errorMessage: force ? 'Could not check for updates right now.' : null,
          });
        }

        const best = pickBestUpdateCandidate(this.deps.currentVersion, candidates);
        return this.setSnapshot({
          status: best ? 'update_available' : 'up_to_date',
          update: best,
          lastCheckedAtMs: this.now(),
          errorMessage: null,
        });
      } catch {
        return this.setSnapshot({
          status: force ? 'error' : this.snapshot.update ? 'update_available' : 'idle',
          update: this.snapshot.update,
          lastCheckedAtMs: force ? this.snapshot.lastCheckedAtMs : this.now(),
          errorMessage: force ? 'Could not check for updates right now.' : null,
        });
      } finally {
        this.inFlight = null;
      }
    })();

    this.inFlight = run;
    return run;
  }
}

const FETCH_TIMEOUT_MS = 4500;

export type UpdateFetchLike = (
  input: string,
  init?: {
    readonly method?: string;
    readonly signal?: AbortSignal;
    readonly cache?: RequestCache;
    readonly credentials?: RequestCredentials;
  }
) => Promise<{ readonly ok: boolean; json(): Promise<unknown> }>;

async function fetchJsonWithTimeout(
  url: string,
  fetchImpl: UpdateFetchLike,
  timeoutMs: number = FETCH_TIMEOUT_MS
): Promise<unknown | null> {
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
  try {
    const res = await fetchImpl(url, {
      method: 'GET',
      cache: 'no-store',
      credentials: 'omit',
      signal: controller?.signal,
    });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/**
 * Fetches read-only version metadata with ZERO user data or device identifiers:
 * - Both Android & iOS: reads Muki's static `version.json` manifest (works for both
 *   TestFlight/Play Closed Testing and public store releases).
 * - iOS additional fallback: queries Apple's public iTunes Lookup API by App ID
 *   so public App Store updates are detected automatically even before `version.json` updates.
 */
export async function fetchAppUpdateCandidates(
  platform: UpdatePlatform,
  overrides?: {
    readonly fetchImpl?: UpdateFetchLike;
    readonly manifestUrl?: string;
    readonly itunesLookupUrl?: string;
    readonly timeoutMs?: number;
  }
): Promise<readonly (RemoteVersionCandidate | null)[]> {
  if (platform === 'web') return [];
  const fetchImpl: UpdateFetchLike =
    overrides?.fetchImpl ?? (globalThis.fetch as unknown as UpdateFetchLike);
  if (typeof fetchImpl !== 'function') return [];

  const manifestUrl = overrides?.manifestUrl ?? APP_UPDATE_MANIFEST_URL;
  const timeoutMs = overrides?.timeoutMs ?? FETCH_TIMEOUT_MS;

  const manifestPromise = fetchJsonWithTimeout(manifestUrl, fetchImpl, timeoutMs).then((json) =>
    parseRemoteUpdateManifest(json, platform)
  );

  if (platform === 'ios') {
    const itunesUrl = overrides?.itunesLookupUrl ?? IOS_ITUNES_LOOKUP_URL;
    const itunesPromise = fetchJsonWithTimeout(itunesUrl, fetchImpl, timeoutMs).then((json) =>
      parseItunesLookupResponse(json)
    );
    return Promise.all([manifestPromise, itunesPromise]);
  }

  return [await manifestPromise];
}

/**
 * Opens the verified store / TestFlight page using an injectable URL opener.
 * On Android, prefers `market://` for the canonical Play Store listing with HTTPS fallback.
 */
export async function openVerifiedUpdateStore(
  storeUrl: string | null | undefined,
  platform: UpdatePlatform,
  opener: {
    readonly canOpenURL: (url: string) => Promise<boolean>;
    readonly openURL: (url: string) => Promise<unknown>;
  }
): Promise<boolean> {
  const safeUrl =
    storeUrl && isAllowedUpdateStoreUrl(storeUrl)
      ? storeUrl.trim()
      : getDefaultStoreUrl(platform);

  if (platform === 'android' && safeUrl === ANDROID_PLAY_STORE_URL) {
    const marketUrl = `market://details?id=${ANDROID_PACKAGE_ID}`;
    try {
      const canOpenMarket = await opener.canOpenURL(marketUrl);
      if (canOpenMarket) {
        await opener.openURL(marketUrl);
        return true;
      }
    } catch {
      // Fall through to HTTPS Play Store URL
    }
  }

  try {
    await opener.openURL(safeUrl);
    return true;
  } catch {
    return false;
  }
}
