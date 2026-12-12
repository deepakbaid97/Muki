import { describe, expect, it } from 'vitest';
import { OfflineTranscriptionProvider } from '../../src/adapters/ai/provider-registry';
import { AudioAsset } from '../../src/core/domain/types';

const WAV_AUDIO: AudioAsset = {
  id: 'aud_w1',
  memoryId: 'mem_w1',
  uri: 'file:///data/user/0/app.muki.assistant/files/muki_audio/voice_1.wav',
  mimeType: 'audio/wav',
  durationMs: 6000,
  sizeBytes: 192000,
  waveformSamples: [0.3, 0.7, 0.5],
  createdAt: '2026-12-13T00:15:00.000Z',
  deletedAt: null,
};

describe('Toggleable On-Device Whisper Provider', () => {
  it('uses On-Device Whisper over noisy live hint when whisper-on-device is toggled ON', async () => {
    let whisperCalled = false;
    const provider = new OfflineTranscriptionProvider({
      getVoiceEngine: async () => 'whisper-on-device',
      onDeviceWhisperTranscribe: async (uri: string) => {
        whisperCalled = true;
        expect(uri).toBe(WAV_AUDIO.uri);
        return {
          transcript: 'Meet my neighbor tomorrow at 10 AM to discuss marketing strategies for tappedIt.',
          confidence: 0.96,
        };
      },
    });

    const out = await provider.transcribe(
      WAV_AUDIO,
      'I want to meet my neighbor, Uh, tomorrow, at 10:00 a.m. tapped it'
    );
    expect(whisperCalled).toBe(true);
    expect(out.origin).toBe('local-model');
    expect(out.transcript).toBe(
      'Meet my neighbor tomorrow at 10 AM to discuss marketing strategies for tappedIt.'
    );
  });

  it('skips Whisper and uses instant live preview when device-builtin is selected', async () => {
    let whisperCalled = false;
    const provider = new OfflineTranscriptionProvider({
      getVoiceEngine: async () => 'device-builtin',
      onDeviceWhisperTranscribe: async () => {
        whisperCalled = true;
        return { transcript: 'Should not run', confidence: 0.99 };
      },
    });

    const out = await provider.transcribe(WAV_AUDIO, 'Buy milk when I reach home.');
    expect(whisperCalled).toBe(false);
    expect(out.origin).toBe('local-offline');
    expect(out.transcript).toBe('Buy milk when I reach home.');
  });

  it('gracefully falls back to live preview if Whisper is enabled but model is not yet downloaded', async () => {
    const provider = new OfflineTranscriptionProvider({
      getVoiceEngine: async () => 'whisper-on-device',
      onDeviceWhisperTranscribe: async () => null,
    });

    const out = await provider.transcribe(WAV_AUDIO, 'Remind me to call Rahul tomorrow at 10 AM.');
    expect(out.origin).toBe('local-offline');
    expect(out.transcript).toBe('Remind me to call Rahul tomorrow at 10 AM.');
  });
});
