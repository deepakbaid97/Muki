import { describe, expect, it } from 'vitest';
import {
  AtomicDownloadFileLike,
  atomicDownloadModelFile,
} from '../../src/adapters/native/model-download-manager';

class FakeFile implements AtomicDownloadFileLike {
  exists: boolean;
  size: number;
  deletedCount = 0;
  movedTo: FakeFile | null = null;

  constructor(
    public readonly name: string,
    opts?: { exists?: boolean; size?: number }
  ) {
    this.exists = opts?.exists ?? false;
    this.size = opts?.size ?? 0;
  }

  delete(): void {
    this.exists = false;
    this.size = 0;
    this.deletedCount += 1;
  }

  move(destination: AtomicDownloadFileLike): Promise<void> | void {
    const dest = destination as FakeFile;
    dest.exists = this.exists;
    dest.size = this.size;
    this.exists = false;
    this.size = 0;
    this.movedTo = dest;
  }
}

/**
 * Mirrors Expo SDK 58 `File.move()` which is an AsyncFunction returning `Promise<void>`
 * on both Android (`Dispatchers.IO`) and iOS (async native queue), and mutates the
 * source `File` handle's URI to point to the destination upon completion.
 */
class AsyncFakeFile extends FakeFile {
  private readonly delayMs: number;
  private readonly failMoveWith?: Error;

  constructor(
    name: string,
    opts?: { exists?: boolean; size?: number; delayMs?: number; failMoveWith?: Error }
  ) {
    super(name, opts);
    this.delayMs = opts?.delayMs ?? 10;
    this.failMoveWith = opts?.failMoveWith;
  }

  override move(destination: AtomicDownloadFileLike): Promise<void> {
    const dest = destination as FakeFile;
    return new Promise<void>((resolve, reject) => {
      setTimeout(() => {
        if (this.failMoveWith) {
          reject(this.failMoveWith);
          return;
        }
        dest.exists = this.exists;
        dest.size = this.size;
        this.exists = false;
        this.size = 0;
        this.movedTo = dest;
        resolve();
      }, this.delayMs);
    });
  }
}

describe('Regression (TDD): Atomic .part model downloads & concurrency lock', () => {
  it('streams to a .part temp file and atomically promotes to target only after passing minValidBytes', async () => {
    const target = new FakeFile('gemma-3-1b.gguf');
    const part = new FakeFile('gemma-3-1b.gguf.part');
    let downloadedInto: string | null = null;

    const res = await atomicDownloadModelFile({
      key: 'llm:gemma3-1b-atomic-1',
      label: 'Gemma 3 1B',
      url: 'https://example.com/gemma.gguf',
      target,
      part,
      minValidBytes: 550_000_000,
      downloadToFile: async (_url, dest, onProgress) => {
        downloadedInto = (dest as FakeFile).name;
        // During download, target must NOT exist yet!
        expect(target.exists).toBe(false);
        (dest as FakeFile).exists = true;
        (dest as FakeFile).size = 720_000_000;
        onProgress?.(100);
      },
    });

    expect(res.ok).toBe(true);
    expect(downloadedInto).toBe('gemma-3-1b.gguf.part');
    expect(target.exists).toBe(true);
    expect(target.size).toBe(720_000_000);
    expect(part.exists).toBe(false);
  });

  it('rejects and deletes truncated/partial files instead of leaving a poisoned target on disk', async () => {
    const target = new FakeFile('gemma-3-1b.gguf', { exists: true, size: 15_000_000 });
    const part = new FakeFile('gemma-3-1b.gguf.part');

    const res = await atomicDownloadModelFile({
      key: 'llm:gemma3-1b-trunc',
      label: 'Gemma 3 1B',
      url: 'https://example.com/gemma.gguf',
      target,
      part,
      minValidBytes: 550_000_000,
      downloadToFile: async (_url, dest) => {
        (dest as FakeFile).exists = true;
        (dest as FakeFile).size = 25_000_000; // truncated 25 MB of 720 MB!
      },
    });

    expect(res.ok).toBe(false);
    expect(target.exists).toBe(false);
    expect(part.exists).toBe(false);
  });

  it('coalesces concurrent downloads for the same model key so Onboarding and Settings never race on the same file', async () => {
    const target = new FakeFile('ggml-base.bin');
    const part = new FakeFile('ggml-base.bin.part');
    let networkCalls = 0;
    let resolveDownload!: () => void;

    const downloadPromise = new Promise<void>((resolve) => {
      resolveDownload = resolve;
    });

    const p1 = atomicDownloadModelFile({
      key: 'whisper:base-race',
      label: 'Whisper Base',
      url: 'https://example.com/whisper.bin',
      target,
      part,
      minValidBytes: 45_000_000,
      downloadToFile: async (_url, dest) => {
        networkCalls += 1;
        await downloadPromise;
        (dest as FakeFile).exists = true;
        (dest as FakeFile).size = 60_000_000;
      },
    });

    const p2 = atomicDownloadModelFile({
      key: 'whisper:base-race',
      label: 'Whisper Base',
      url: 'https://example.com/whisper.bin',
      target,
      part,
      minValidBytes: 45_000_000,
      downloadToFile: async () => {
        networkCalls += 1;
      },
    });

    resolveDownload();
    const [r1, r2] = await Promise.all([p1, p2]);
    expect(networkCalls).toBe(1);
    expect(r1.ok).toBe(true);
    expect(r2.ok).toBe(true);
    expect(target.size).toBe(60_000_000);
  });

  it('awaits async File.move() (Expo SDK 58) before verifying target so first download never falsely fails', async () => {
    const target = new AsyncFakeFile('ggml-base-q5_1.bin');
    const part = new AsyncFakeFile('ggml-base-q5_1.bin.part', { delayMs: 15 });

    const res = await atomicDownloadModelFile({
      key: 'whisper:base-async-move',
      label: 'Whisper Base',
      url: 'https://example.com/ggml-base-q5_1.bin',
      target,
      part,
      minValidBytes: 45_000_000,
      downloadToFile: async (_url, dest, onProgress) => {
        (dest as FakeFile).exists = true;
        (dest as FakeFile).size = 60_000_000;
        onProgress?.(100);
      },
    });

    expect(res.ok).toBe(true);
    expect(target.exists).toBe(true);
    expect(target.size).toBe(60_000_000);
    expect(part.exists).toBe(false);
  });

  it('cleans up .part and reports failure cleanly when async File.move() rejects', async () => {
    const target = new AsyncFakeFile('ggml-base-q5_1.bin');
    const part = new AsyncFakeFile('ggml-base-q5_1.bin.part', {
      delayMs: 5,
      failMoveWith: new Error('ENOSPC: no space left on device'),
    });

    const res = await atomicDownloadModelFile({
      key: 'whisper:base-async-move-fail',
      label: 'Whisper Base',
      url: 'https://example.com/ggml-base-q5_1.bin',
      target,
      part,
      minValidBytes: 45_000_000,
      downloadToFile: async (_url, dest) => {
        (dest as FakeFile).exists = true;
        (dest as FakeFile).size = 60_000_000;
      },
    });

    expect(res.ok).toBe(false);
    expect(res.message).toContain('ENOSPC');
    expect(target.exists).toBe(false);
    expect(part.exists).toBe(false);
  });
});
