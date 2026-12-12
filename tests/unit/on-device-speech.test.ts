import { describe, expect, it } from 'vitest';
import { OfflineTranscriptionProvider } from '../../src/adapters/ai/provider-registry';
import { AudioAsset } from '../../src/core/domain/types';

const PIXEL_AUDIO: AudioAsset = {
  id: 'aud_pixel_1',
  memoryId: 'mem_pixel_1',
  uri: 'file:///data/user/0/app.muki.assistant/files/muki_audio/voice_1.wav',
  mimeType: 'audio/wav',
  durationMs: 5200,
  sizeBytes: 166400,
  waveformSamples: [0.2, 0.7, 0.9, 0.4],
  createdAt: '2026-12-12T11:00:00.000Z',
  deletedAt: null,
};

describe('On-Device Pixel Transcription (Zero PC, Zero Cloud)', () => {
  it('transcribes saved phone audio directly on-device without touching network or PC', async () => {
    let fetchCalled = false;
    const fakeFetch = (async () => {
      fetchCalled = true;
      throw new Error('Network must not be called when on-device STT succeeds');
    }) as unknown as typeof fetch;

    const provider = new OfflineTranscriptionProvider({
      onDeviceTranscribeFile: async (uri: string) => {
        expect(uri).toBe(PIXEL_AUDIO.uri);
        return {
          transcript: 'Remind me to call Rahul tomorrow at 10 AM.',
          confidence: 0.95,
        };
      },
      getLocalSttUrl: async () => 'http://10.0.2.2:8787',
      fetchImpl: fakeFetch,
    });

    const out = await provider.transcribe(PIXEL_AUDIO);
    expect(out.transcript).toBe('Remind me to call Rahul tomorrow at 10 AM.');
    expect(out.origin).toBe('local-offline');
    expect(fetchCalled).toBe(false);
  });

  it('preserves audio with clear message if on-device recognition finds no speech', async () => {
    const provider = new OfflineTranscriptionProvider({
      onDeviceTranscribeFile: async () => null,
    });

    await expect(provider.transcribe(PIXEL_AUDIO)).rejects.toThrow(/audio saved safely/i);
  });
});
