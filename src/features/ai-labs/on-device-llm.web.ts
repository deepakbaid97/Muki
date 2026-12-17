import { StructuredIntentPlan } from '../../core/intent';
import { OnDeviceLlmModelId } from './types';

export interface OnDeviceLlmModelSpec {
  readonly id: Exclude<OnDeviceLlmModelId, 'custom'>;
  readonly label: string;
  readonly sizeLabel: string;
  readonly description: string;
  readonly filename: string;
  readonly url: string;
}

export const ON_DEVICE_LLM_MODELS: readonly OnDeviceLlmModelSpec[] = [
  {
    id: 'qwen2.5-0.5b',
    label: 'Qwen 2.5 0.5B (Fastest)',
    sizeLabel: '395 MB',
    description: 'Tiny, fast on-device intent engine for tasks, lists, reminders, and ideas.',
    filename: 'qwen2.5-0.5b-instruct-q4_k_m.gguf',
    url: 'https://huggingface.co/Qwen/Qwen2.5-0.5B-Instruct-GGUF/resolve/main/qwen2.5-0.5b-instruct-q4_k_m.gguf',
  },
  {
    id: 'gemma3-1b',
    label: 'Gemma 3 1B (Balanced)',
    sizeLabel: '720 MB',
    description: 'Strong everyday understanding & multi-intent extraction on-device.',
    filename: 'gemma-3-1b-it-Q4_K_M.gguf',
    url: 'https://huggingface.co/bartowski/google_gemma-3-1b-it-GGUF/resolve/main/google_gemma-3-1b-it-Q4_K_M.gguf',
  },
  {
    id: 'qwen2.5-1.5b',
    label: 'Qwen 2.5 1.5B (Multilingual)',
    sizeLabel: '985 MB',
    description: 'Best offline accuracy for casual speech & Hinglish; uses more RAM.',
    filename: 'qwen2.5-1.5b-instruct-q4_k_m.gguf',
    url: 'https://huggingface.co/Qwen/Qwen2.5-1.5B-Instruct-GGUF/resolve/main/qwen2.5-1.5b-instruct-q4_k_m.gguf',
  },
];

export function registerOnDeviceLlmRuntime(): void {}

export function isOnDeviceLlmRuntimeAvailable(): boolean {
  return false;
}

export function isLabsModelDownloaded(): boolean {
  return false;
}

export async function downloadLabsModel(
  _id?: OnDeviceLlmModelId,
  _customUrl?: string,
  _onProgress?: (percent: number | null) => void
): Promise<{ ok: boolean; message: string }> {
  return { ok: false, message: 'On-device GGUF models run in the native Android/iOS app.' };
}

export async function deleteLabsModel(): Promise<void> {}

export async function eraseAllLabsModels(): Promise<void> {}

export async function releaseCachedLabsLlm(): Promise<void> {}

export async function classifyWithOnDeviceLlm(): Promise<StructuredIntentPlan | null> {
  return null;
}
