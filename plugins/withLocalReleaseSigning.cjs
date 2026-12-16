const { withAppBuildGradle } = require('expo/config-plugins');

/**
 * CNG-safe local release signing & versionCode override support for Android.
 *
 * Reads signing credentials ONLY from Gradle properties / ORG_GRADLE_PROJECT_* env vars
 * when explicitly provided (e.g. via `npm run aab:local`):
 *   - MUKI_UPLOAD_STORE_FILE
 *   - MUKI_UPLOAD_STORE_PASSWORD
 *   - MUKI_UPLOAD_KEY_ALIAS
 *   - MUKI_UPLOAD_KEY_PASSWORD
 *   - MUKI_VERSION_CODE (optional integer override)
 *
 * When those properties are absent (e.g. `npm run pixel` local test APK or EAS Cloud builds
 * where EAS manages signing itself), gradle falls back cleanly to the default configuration.
 */
module.exports = function withLocalReleaseSigning(config) {
  return withAppBuildGradle(config, (mod) => {
    let contents = mod.modResults.contents;

    // 1. Allow optional MUKI_VERSION_CODE override in defaultConfig
    if (!contents.includes('MUKI_VERSION_CODE')) {
      contents = contents.replace(
        /versionCode\s+\d+/,
        "versionCode (findProperty('MUKI_VERSION_CODE')?.toString()?.toInteger() ?: 1)"
      );
    }

    // 2. Add conditional release signingConfig alongside debug signingConfig
    if (!contents.includes('MUKI_UPLOAD_STORE_FILE')) {
      const debugSigningEnd =
        "            keyAlias 'androiddebugkey'\n            keyPassword 'android'\n        }";
      if (contents.includes(debugSigningEnd)) {
        const releaseSigningBlock =
          debugSigningEnd +
          '\n        release {\n' +
          "            def storeFileProp = findProperty('MUKI_UPLOAD_STORE_FILE')\n" +
          '            if (storeFileProp) {\n' +
          '                storeFile file(storeFileProp)\n' +
          "                storePassword findProperty('MUKI_UPLOAD_STORE_PASSWORD')?.toString() ?: ''\n" +
          "                keyAlias findProperty('MUKI_UPLOAD_KEY_ALIAS')?.toString() ?: ''\n" +
          "                keyPassword findProperty('MUKI_UPLOAD_KEY_PASSWORD')?.toString() ?: ''\n" +
          '            }\n' +
          '        }';
        contents = contents.replace(debugSigningEnd, releaseSigningBlock);
      }

      // 3. Use signingConfigs.release automatically when MUKI_UPLOAD_STORE_FILE is provided
      const releaseSigningAssign =
        '        release {\n' +
        '            // Caution! In production, you need to generate your own keystore file.\n' +
        '            // see https://reactnative.dev/docs/signed-apk-android.\n' +
        '            signingConfig signingConfigs.debug';
      if (contents.includes(releaseSigningAssign)) {
        contents = contents.replace(
          releaseSigningAssign,
          '        release {\n' +
            "            signingConfig findProperty('MUKI_UPLOAD_STORE_FILE') ? signingConfigs.release : signingConfigs.debug"
        );
      }
    }

    mod.modResults.contents = contents;
    return mod;
  });
};
