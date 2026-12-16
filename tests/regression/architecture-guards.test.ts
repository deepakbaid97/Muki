import { describe, expect, it } from 'vitest';
import pkg from '../../package.json';

interface FsLike {
  readFileSync(filePath: string, encoding: 'utf8'): string;
}

interface PathLike {
  resolve(...paths: string[]): string;
  join(...paths: string[]): string;
}

function readRepoFile(relPath: string): string {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const fs = require('node:fs') as FsLike;
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const path = require('node:path') as PathLike;
  const cwd = (globalThis as unknown as { process?: { cwd?: () => string } }).process?.cwd?.() ?? '.';
  return fs.readFileSync(path.join(path.resolve(cwd), relPath), 'utf8');
}

describe('Architecture & Regression Guards', () => {
  it('QuickCaptureOverlay delegates live voice lifecycle to VoiceCaptureSessionController (no single-URI overwrite)', () => {
    const src = readRepoFile('src/ui/components/QuickCaptureOverlay.tsx');
    expect(src).toContain('VoiceCaptureSessionController');
    expect(src).toContain('mergeWavSegmentFiles');
    expect(src).not.toContain('onDeviceAudioUriRef');
  });

  it('Whisper adapter holds a busy governor lease and rejects aborted/truncated transcripts', () => {
    const src = readRepoFile('src/adapters/native/whisper-on-device.ts');
    expect(src).toContain("beginBusy?.('whisper')");
    expect(src).toContain("endBusy?.('whisper')");
    expect(src).toContain('isAborted');
    expect(src).not.toMatch(/temperatureInc\s*:\s*0(?:\.0+)?\s*(?:,|\}|$)/m);
  });

  it('On-device file speech recognition uses dynamic duration timeout (never a hardcoded 20s cutoff)', () => {
    const src = readRepoFile('src/adapters/native/on-device-speech.ts');
    expect(src).toContain('computeFileTranscriptionTimeoutMs');
    expect(src).not.toContain('20_000');
  });

  it('package.json defines a single `verify` gate script combining typecheck and tests', () => {
    expect(typeof pkg.scripts?.verify).toBe('string');
    expect(typeof pkg.scripts?.typecheck).toBe('string');
    expect(typeof pkg.scripts?.test).toBe('string');
  });
});
