import { describe, expect, it } from 'vitest';
import type {
  LiveOnDeviceSpeechCallbacks,
  LiveOnDeviceSpeechHandle,
} from '../../src/adapters/native/on-device-speech';
import { buildWav, concatenateWavBuffers, parseWav } from '../../src/core/engines/wav-utils';
import { VoiceCaptureSessionController } from '../../src/core/usecases/voice-capture-session';

function makeTonePcm(durationMs: number, fillByte: number, sampleRate = 16000): Uint8Array {
  const bytesPerMs = (sampleRate * 2) / 1000;
  const pcm = new Uint8Array(Math.round(durationMs * bytesPerMs));
  pcm.fill(fillByte);
  return pcm;
}

interface MockSegment {
  readonly fileName: string;
  readonly uri: string;
  readonly callbacks: LiveOnDeviceSpeechCallbacks;
  stopDeferred?: { resolve: (uri: string | null) => void };
  aborted: boolean;
}

function createHarness(options?: { readonly deferStop?: boolean }) {
  const segments: MockSegment[] = [];
  const mergedCalls: string[][] = [];
  const deletedFiles: string[] = [];
  const stateHistory: string[] = [];
  const warnings: Array<string | null> = [];
  let latestTranscript = '';
  let clockMs = 1_700_000_000_000;

  const controller = new VoiceCaptureSessionController({
    now: () => clockMs,
    getOutputDirectory: () => 'file:///muki_audio',
    startSpeechSegment: async ({ outputDirectory, outputFileName, callbacks }) => {
      const uri = `${outputDirectory ?? 'file:///muki_audio'}/${outputFileName}`;
      const seg: MockSegment = {
        fileName: outputFileName,
        uri,
        callbacks,
        aborted: false,
      };
      segments.push(seg);

      const handle: LiveOnDeviceSpeechHandle = {
        stop: () => {
          if (options?.deferStop) {
            return new Promise<string | null>((resolve) => {
              seg.stopDeferred = { resolve };
            });
          }
          callbacks.onAudioSaved(uri);
          callbacks.onEnd();
          return Promise.resolve(uri);
        },
        abort: () => {
          seg.aborted = true;
          callbacks.onEnd();
        },
      };
      return handle;
    },
    mergeWavSegments: async (uris) => {
      mergedCalls.push([...uris]);
      return {
        uri: uris.length > 1 ? 'file:///muki_audio/merged.wav' : (uris[0] ?? 'file:///muki_audio/empty.wav'),
        durationMs: uris.length * 10_000,
        sizeBytes: uris.length * 320_000 + 44,
      };
    },
    deleteTempFiles: async (uris) => {
      deletedFiles.push(...uris);
    },
    onStateChange: (s) => stateHistory.push(s),
    onTranscriptChange: (t) => {
      latestTranscript = t;
    },
    onWarning: (w) => warnings.push(w),
  });

  return {
    controller,
    segments,
    mergedCalls,
    deletedFiles,
    stateHistory,
    warnings,
    getTranscript: () => latestTranscript,
    advanceClock: (ms: number) => {
      clockMs += ms;
    },
  };
}

describe('Regression: WAV Parsing & Multi-Segment Lossless Stitching', () => {
  it('concatenates pre-pause and post-pause WAV buffers in exact byte order with exact duration', () => {
    const seg1Pcm = makeTonePcm(12_000, 0x11);
    const seg2Pcm = makeTonePcm(8_000, 0x22);
    const wav1 = buildWav(seg1Pcm);
    const wav2 = buildWav(seg2Pcm);

    const stitched = concatenateWavBuffers([wav1, wav2]);
    expect(stitched).not.toBeNull();
    expect(stitched!.mergedSegmentCount).toBe(2);
    expect(stitched!.durationMs).toBe(20_000);
    expect(stitched!.sampleRate).toBe(16000);

    const reparsed = parseWav(stitched!.wavBytes);
    expect(reparsed).not.toBeNull();
    expect(reparsed!.durationMs).toBe(20_000);
    expect(reparsed!.pcmData.byteLength).toBe(seg1Pcm.byteLength + seg2Pcm.byteLength);
    // Verify pre-pause bytes come first and post-pause bytes follow intact
    expect(reparsed!.pcmData[0]).toBe(0x11);
    expect(reparsed!.pcmData[seg1Pcm.byteLength - 1]).toBe(0x11);
    expect(reparsed!.pcmData[seg1Pcm.byteLength]).toBe(0x22);
    expect(reparsed!.pcmData[reparsed!.pcmData.byteLength - 1]).toBe(0x22);
  });

  it('skips empty/corrupt segments and stitches remaining valid WAVs cleanly', () => {
    const emptyWav = buildWav(new Uint8Array(0));
    const valid1 = buildWav(makeTonePcm(3_000, 0x33));
    const valid2 = buildWav(makeTonePcm(4_000, 0x44));
    const corrupt = new Uint8Array([1, 2, 3, 4]);

    const stitched = concatenateWavBuffers([corrupt, valid1, emptyWav, valid2]);
    expect(stitched).not.toBeNull();
    expect(stitched!.mergedSegmentCount).toBe(2);
    expect(stitched!.durationMs).toBe(7_000);
  });

  it('parses WAV files that include extra metadata chunks before the data chunk', () => {
    const pcm = makeTonePcm(2_000, 0x55);
    const base = buildWav(pcm);
    // Insert a 12-byte JUNK chunk (4 id + 4 size + 4 payload) between fmt and data (at byte 36)
    const junk = new Uint8Array(12);
    junk.set([0x4a, 0x55, 0x4e, 0x4b, 0x04, 0x00, 0x00, 0x00, 0, 0, 0, 0]);
    const withJunk = new Uint8Array(base.byteLength + junk.byteLength);
    withJunk.set(base.subarray(0, 36), 0);
    withJunk.set(junk, 36);
    withJunk.set(base.subarray(36), 48);
    // Patch RIFF size
    new DataView(withJunk.buffer).setUint32(4, withJunk.byteLength - 8, true);

    const parsed = parseWav(withJunk);
    expect(parsed).not.toBeNull();
    expect(parsed!.durationMs).toBe(2_000);
    expect(parsed!.pcmData[0]).toBe(0x55);
  });
});

describe('Regression: Pause / Resume Never Loses Pre-Pause Audio or Transcript', () => {
  it('Pause -> Resume -> Save preserves BOTH pre-pause and post-pause audio and transcript', async () => {
    const h = createHarness();
    expect(await h.controller.start()).toBe(true);

    // Speak before pause
    h.segments[0]!.callbacks.onPartial('Before pause I wanted to note');
    h.segments[0]!.callbacks.onFinal('Before pause I wanted to note the budget.');
    h.advanceClock(5_000);

    // Pause
    await h.controller.pause();
    expect(h.controller.getState()).toBe('paused');
    expect(h.controller.getSegmentUris()).toEqual([h.segments[0]!.uri]);

    // Resume and speak after pause
    h.advanceClock(3_000);
    expect(await h.controller.resume()).toBe(true);
    expect(h.controller.getState()).toBe('recording');
    h.segments[1]!.callbacks.onPartial('After pause also call Priya tomorrow.');
    h.segments[1]!.callbacks.onFinal('After pause also call Priya tomorrow.');

    // Save
    const result = await h.controller.finish(10_000);
    expect(result.segmentCount).toBe(2);
    expect(h.mergedCalls).toEqual([[h.segments[0]!.uri, h.segments[1]!.uri]]);
    expect(result.audioUri).toBe('file:///muki_audio/merged.wav');
    expect(result.durationMs).toBe(20_000);
    expect(result.transcript).toBe(
      'Before pause I wanted to note the budget. After pause also call Priya tomorrow.'
    );
  });

  it('multiple Pause -> Resume cycles stitch all 3 segments in exact chronological order', async () => {
    const h = createHarness();
    await h.controller.start();
    h.segments[0]!.callbacks.onFinal('Part one.');
    await h.controller.pause();

    await h.controller.resume();
    h.segments[1]!.callbacks.onFinal('Part two.');
    await h.controller.pause();

    await h.controller.resume();
    h.segments[2]!.callbacks.onFinal('Part three.');

    const res = await h.controller.finish(15_000);
    expect(res.segmentCount).toBe(3);
    expect(h.mergedCalls).toEqual([
      [h.segments[0]!.uri, h.segments[1]!.uri, h.segments[2]!.uri],
    ]);
    expect(res.transcript).toBe('Part one. Part two. Part three.');
  });

  it('Pause -> Save (without resuming) preserves pre-pause audio and trailing partial', async () => {
    const h = createHarness();
    await h.controller.start();
    h.segments[0]!.callbacks.onPartial('Remember to buy coffee beans');

    await h.controller.pause();
    const res = await h.controller.finish(4_000);

    expect(res.segmentCount).toBe(1);
    expect(h.mergedCalls).toEqual([[h.segments[0]!.uri]]);
    expect(res.transcript).toBe('Remember to buy coffee beans');
  });

  it('does NOT duplicate the last phrase if Android emits a late onFinal during pause()', async () => {
    const h = createHarness({ deferStop: true });
    await h.controller.start();
    h.segments[0]!.callbacks.onFinal('First sentence.');
    h.segments[0]!.callbacks.onPartial('Second sentence');

    // User presses Pause; Android emits late onFinal BEFORE stop() resolves
    const pausePromise = h.controller.pause();
    await Promise.resolve();
    h.segments[0]!.callbacks.onFinal('Second sentence.');
    h.segments[0]!.callbacks.onAudioSaved(h.segments[0]!.uri);
    h.segments[0]!.callbacks.onEnd();
    h.segments[0]!.stopDeferred!.resolve(h.segments[0]!.uri);
    await pausePromise;

    expect(h.controller.getTranscript()).toBe('First sentence. Second sentence.');
  });

  it('seamlessly auto-continues if Android SpeechRecognizer ends early mid-recording', async () => {
    const h = createHarness();
    await h.controller.start();
    h.segments[0]!.callbacks.onFinal('First 30 seconds of a long voice note.');
    h.segments[0]!.callbacks.onPartial('And then I started talking about');
    h.advanceClock(30_000);

    // Simulate Android ending the segmented session unexpectedly after 30s
    h.segments[0]!.callbacks.onAudioSaved(h.segments[0]!.uri);
    h.segments[0]!.callbacks.onEnd();

    // Wait for queued auto-restart
    await Promise.resolve();
    await Promise.resolve();

    expect(h.controller.getState()).toBe('recording');
    expect(h.segments.length).toBe(2);

    // User continues speaking in segment 2
    h.segments[1]!.callbacks.onFinal('the reminder for my dentist appointment.');
    const res = await h.controller.finish(60_000);

    expect(res.segmentCount).toBe(2);
    expect(h.mergedCalls).toEqual([[h.segments[0]!.uri, h.segments[1]!.uri]]);
    expect(res.transcript).toBe(
      'First 30 seconds of a long voice note. And then I started talking about the reminder for my dentist appointment.'
    );
  });

  it('serializes finish() called while pause() is still flushing WAV so zero segments are dropped', async () => {
    const h = createHarness({ deferStop: true });
    await h.controller.start();
    h.segments[0]!.callbacks.onFinal('Pre-pause thought.');

    const pausePromise = h.controller.pause();
    const finishPromise = h.controller.finish(5_000);

    await Promise.resolve();
    h.segments[0]!.callbacks.onAudioSaved(h.segments[0]!.uri);
    h.segments[0]!.callbacks.onEnd();
    h.segments[0]!.stopDeferred!.resolve(h.segments[0]!.uri);

    await pausePromise;
    const res = await finishPromise;

    expect(res.segmentCount).toBe(1);
    expect(h.mergedCalls).toEqual([[h.segments[0]!.uri]]);
    expect(res.transcript).toBe('Pre-pause thought.');
  });

  it('cancel() deletes all accumulated temporary segment files', async () => {
    const h = createHarness();
    await h.controller.start();
    await h.controller.pause();
    await h.controller.resume();
    await h.controller.pause();

    const accumulated = h.controller.getSegmentUris();
    expect(accumulated.length).toBe(2);

    await h.controller.cancel();
    expect(h.controller.getState()).toBe('idle');
    expect(h.deletedFiles).toEqual(accumulated);
  });
});
