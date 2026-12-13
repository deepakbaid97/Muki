import { describe, expect, it } from 'vitest';
import { OfflineTranscriptionProvider } from '../../src/adapters/ai/provider-registry';
import { AudioAsset } from '../../src/core/domain/types';

const SAMPLE_ASSET: AudioAsset = {
  id: 'aud_1',
  memoryId: 'mem_1',
  uri: 'file:///data/user/0/app.muki/cache/rec_1.m4a',
  mimeType: 'audio/m4a',
  durationMs: 4200,
  sizeBytes: 34000,
  waveformSamples: [0.3, 0.7, 0.5],
  createdAt: '2026-12-12T10:00:00.000Z',
  deletedAt: null,
};

describe('OfflineTranscriptionProvider (100% On-Device + Manual Fallback)', () => {
  it('uses provided manual/live transcript immediately without network', async () => {
    const provider = new OfflineTranscriptionProvider();
    const out = await provider.transcribe(SAMPLE_ASSET, 'Remind me to call Rahul tomorrow at 10 AM');
    expect(out.transcript).toBe('Remind me to call Rahul tomorrow at 10 AM');
    expect(out.origin).toBe('local-offline');
  });

  it('uses on-device Whisper when voiceEngine is whisper-on-device', async () => {
    const provider = new OfflineTranscriptionProvider({
      getVoiceEngine: async () => 'whisper-on-device',
      onDeviceWhisperTranscribe: async () => ({
        transcript: 'Buy milk when I reach home.',
        confidence: 0.96,
      }),
    });

    const out = await provider.transcribe(SAMPLE_ASSET);
    expect(out.transcript).toBe('Buy milk when I reach home.');
    expect(out.origin).toBe('local-model');
    expect(out.confidence).toBe(0.96);
  });

  it('returns clear recoverable error when no on-device transcript is produced', async () => {
    const provider = new OfflineTranscriptionProvider({
      onDeviceTranscribeFile: async () => null,
    });

    await expect(provider.transcribe(SAMPLE_ASSET)).rejects.toThrow(/audio saved safely/i);
  });
});
