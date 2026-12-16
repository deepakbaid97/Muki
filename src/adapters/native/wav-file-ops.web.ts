export interface MergedWavFileResult {
  readonly uri: string;
  readonly durationMs: number;
  readonly sizeBytes: number;
}

export async function mergeWavSegmentFiles(): Promise<MergedWavFileResult | null> {
  return null;
}

export async function deleteTempAudioFiles(): Promise<void> {}
