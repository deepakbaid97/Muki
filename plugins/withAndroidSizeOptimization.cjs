const fs = require('fs');
const path = require('path');
const { withAppBuildGradle, withDangerousMod } = require('expo/config-plugins');

/**
 * CNG-safe Android bundle size optimizer for Muki.
 *
 * `llama.rn` bundles 7 separate ARM64 CPU/GPU builds of llama.cpp (~102 MB raw)
 * plus 5 Qualcomm Hexagon HTP DSP libraries (~9.6 MB raw) in `assets/ggml-hexagon`.
 *
 * Because Muki runs on-device embeddings and experimental GGUF models CPU-only
 * (`n_gpu_layers: 0`) and `RNLlama.java` safely falls through missing variants
 * via `tryLoadLibrary(...)`, we keep:
 *   - `librnllama_v8_2_dotprod.so` (+ JNI) — fast SIMD on virtually all 2019+ ARM64 phones
 *   - `librnllama.so` (+ JNI) — mandatory base library & universal ARM64 fallback
 *
 * And exclude the 5 redundant CPU/OpenCL/Hexagon variants + unused Hexagon HTP assets,
 * cutting ARM64 app size by ~80 MB uncompressed (~36 MB compressed download).
 */
const EXCLUDED_LLAMA_LIBS = [
  '**/librnllama_v8.so',
  '**/librnllama_jni_v8.so',
  '**/librnllama_v8_2.so',
  '**/librnllama_jni_v8_2.so',
  '**/librnllama_v8_2_i8mm.so',
  '**/librnllama_jni_v8_2_i8mm.so',
  '**/librnllama_v8_2_dotprod_i8mm.so',
  '**/librnllama_jni_v8_2_dotprod_i8mm.so',
  '**/librnllama_v8_2_dotprod_i8mm_hexagon_opencl.so',
  '**/librnllama_jni_v8_2_dotprod_i8mm_hexagon_opencl.so',
];

const MARKER = '// MUKI_ANDROID_SIZE_OPT';

module.exports = function withAndroidSizeOptimization(config) {
  config = withAppBuildGradle(config, (mod) => {
    let contents = mod.modResults.contents;

    if (!contents.includes(MARKER)) {
      // 1. Exclude redundant llama.rn JNI .so variants inside packagingOptions.jniLibs
      const jniAnchor = 'useLegacyPackaging enableLegacyPackaging.toBoolean()';
      const jniIdx = contents.indexOf(jniAnchor);
      if (jniIdx !== -1) {
        const lineEnd = contents.indexOf('\n', jniIdx);
        const excludesLines = EXCLUDED_LLAMA_LIBS.map((p) => `                "${p}",`).join('\n');
        const injection =
          `\n            ${MARKER}\n` +
          '            excludes += [\n' +
          `${excludesLines}\n` +
          '            ]';
        contents = contents.slice(0, lineEnd) + injection + contents.slice(lineEnd);
      }

      // 2. Prevent llama.rn's syncRNLlamaHtpAssets Gradle task from copying unused Hexagon DSP .so assets
      const disableHtpBlock =
        `\n${MARKER}_HTP\n` +
        'tasks.matching { it.name == "syncRNLlamaHtpAssets" }.configureEach {\n' +
        '    enabled = false\n' +
        '}\n';
      contents = contents + disableHtpBlock;
    }

    // 3. Also ignore ggml-hexagon in androidResources in case assets were previously synced
    if (
      contents.includes("ignoreAssetsPattern '") &&
      !contents.includes('!ggml-hexagon')
    ) {
      contents = contents.replace(
        /ignoreAssetsPattern '([^']+)'/,
        "ignoreAssetsPattern '$1:!ggml-hexagon'"
      );
    }

    mod.modResults.contents = contents;
    return mod;
  });

  // Remove any previously synced ggml-hexagon folder from android/app/src/main/assets
  config = withDangerousMod(config, [
    'android',
    async (mod) => {
      const htpDir = path.join(
        mod.modRequest.platformProjectRoot,
        'app',
        'src',
        'main',
        'assets',
        'ggml-hexagon'
      );
      if (fs.existsSync(htpDir)) {
        fs.rmSync(htpDir, { recursive: true, force: true });
      }
      return mod;
    },
  ]);

  return config;
};
