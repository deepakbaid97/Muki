const { execFileSync, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const projectRoot = path.resolve(__dirname, '..');
const credentialsDir = path.join(projectRoot, 'credentials');
const configPath = path.join(credentialsDir, 'android-upload.json');
const versionStatePath = path.join(credentialsDir, 'version-code.json');
const distDir = path.join(projectRoot, 'dist');

function ensureSpaceFreeSdkPath(rawSdk) {
  if (process.platform !== 'win32' || !rawSdk || !rawSdk.includes(' ')) {
    return rawSdk;
  }
  // Keep the space-free SDK junction outside the repo root so Expo prebuild/tinyglobby
  // never scans the entire Android SDK/NDK tree when running on Windows.
  const junctionPath = path.join(path.parse(projectRoot).root, 'muki-sdk');
  if (!fs.existsSync(junctionPath)) {
    execFileSync('cmd.exe', ['/c', 'mklink', '/J', junctionPath, rawSdk], {
      stdio: 'ignore',
    });
  }
  return fs.existsSync(junctionPath) ? junctionPath : rawSdk;
}

function configureWindowsAndroidEnv() {
  const env = { ...process.env };
  if (process.platform !== 'win32') return env;

  const defaultSdk = path.join(env.LOCALAPPDATA || '', 'Android', 'Sdk');
  const rawSdk =
    env.ANDROID_HOME || env.ANDROID_SDK_ROOT || (fs.existsSync(defaultSdk) ? defaultSdk : '');
  const sdkRoot = ensureSpaceFreeSdkPath(rawSdk);

  if (sdkRoot && fs.existsSync(sdkRoot)) {
    env.ANDROID_HOME = sdkRoot;
    env.ANDROID_SDK_ROOT = sdkRoot;

    const localProps = path.join(projectRoot, 'android', 'local.properties');
    if (fs.existsSync(path.dirname(localProps))) {
      const escaped = sdkRoot.replace(/\\/g, '\\\\').replace(/:/g, '\\:');
      fs.writeFileSync(localProps, `sdk.dir=${escaped}\n`, 'utf8');
    }

    const extraPaths = [
      path.join(sdkRoot, 'platform-tools'),
      path.join(sdkRoot, 'cmdline-tools', 'latest', 'bin'),
    ].filter((p) => fs.existsSync(p));

    const studioJbr = 'C:\\Program Files\\Android\\Android Studio\\jbr';
    if (!env.JAVA_HOME && fs.existsSync(path.join(studioJbr, 'bin', 'java.exe'))) {
      env.JAVA_HOME = studioJbr;
      extraPaths.push(path.join(studioJbr, 'bin'));
    }

    const currentPath = env.PATH || env.Path || '';
    const mergedPath = [...extraPaths, currentPath].join(path.delimiter);
    env.PATH = mergedPath;
    env.Path = mergedPath;
  }
  return env;
}

function parseVersionCodeArg() {
  const args = process.argv.slice(2);
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--version-code' && args[i + 1]) {
      const n = Number(args[i + 1]);
      if (Number.isInteger(n) && n >= 1) return n;
    }
    if (args[i].startsWith('--version-code=')) {
      const n = Number(args[i].split('=')[1]);
      if (Number.isInteger(n) && n >= 1) return n;
    }
  }
  return null;
}

function readNextVersionCode() {
  const explicit = parseVersionCodeArg();
  if (explicit !== null) return explicit;
  try {
    if (fs.existsSync(versionStatePath)) {
      const parsed = JSON.parse(fs.readFileSync(versionStatePath, 'utf8'));
      if (typeof parsed.lastVersionCode === 'number' && parsed.lastVersionCode >= 1) {
        return parsed.lastVersionCode + 1;
      }
    }
  } catch {
    // default below
  }
  // EAS build #1 already used versionCode 1, so start local builds at 2 by default
  return 2;
}

function writeVersionCode(vc) {
  fs.mkdirSync(credentialsDir, { recursive: true });
  fs.writeFileSync(
    versionStatePath,
    JSON.stringify({ lastVersionCode: vc, updatedAt: new Date().toISOString() }, null, 2) + '\n',
    'utf8'
  );
}

function loadSigningCredentials() {
  if (!fs.existsSync(configPath)) {
    console.error('\n[Muki] Missing local upload keystore config: credentials/android-upload.json\n');
    console.error('To download your existing EAS Upload Keystore (so local & cloud builds match):');
    console.error('  1. Run: npx eas-cli@latest credentials --platform android');
    console.error('  2. Choose: production -> Keystore -> Download existing keystore');
    console.error('  3. Move the downloaded .jks file into credentials/muki-upload.jks');
    console.error('  4. Create credentials/android-upload.json with:');
    console.error('     {');
    console.error('       "keystorePath": "credentials/muki-upload.jks",');
    console.error('       "keystorePassword": "<from EAS>",');
    console.error('       "keyAlias": "<from EAS>",');
    console.error('       "keyPassword": "<from EAS>"');
    console.error('     }\n');
    process.exit(1);
  }

  const creds = JSON.parse(fs.readFileSync(configPath, 'utf8'));
  const resolvedKeystore = path.isAbsolute(creds.keystorePath)
    ? creds.keystorePath
    : path.resolve(projectRoot, creds.keystorePath);

  if (!fs.existsSync(resolvedKeystore)) {
    console.error(`[Muki] Keystore file not found: ${resolvedKeystore}`);
    process.exit(1);
  }
  if (!creds.keystorePassword || !creds.keyAlias || !creds.keyPassword) {
    console.error('[Muki] credentials/android-upload.json must define keystorePassword, keyAlias, and keyPassword.');
    process.exit(1);
  }

  return {
    storeFile: resolvedKeystore,
    storePassword: String(creds.keystorePassword),
    keyAlias: String(creds.keyAlias),
    keyPassword: String(creds.keyPassword),
  };
}

function main() {
  if (!process.argv.slice(2).includes('--skip-verify')) {
    const verifyRes = spawnSync(process.execPath, [path.join(__dirname, 'verify.cjs')], {
      cwd: projectRoot,
      stdio: 'inherit',
    });
    if (verifyRes.status !== 0) {
      process.exit(verifyRes.status ?? 1);
    }
  }

  const creds = loadSigningCredentials();
  const androidDir = path.join(projectRoot, 'android');
  if (!fs.existsSync(path.join(androidDir, 'gradlew.bat')) && !fs.existsSync(path.join(androidDir, 'gradlew'))) {
    console.error('[Muki] android/ project is missing. Run prebuild first.');
    process.exit(1);
  }

  const pkg = JSON.parse(fs.readFileSync(path.join(projectRoot, 'package.json'), 'utf8'));
  const versionName = pkg.version || '1.0.0';
  const versionCode = readNextVersionCode();

  const env = configureWindowsAndroidEnv();
  // Pass signing secrets via Gradle's native ORG_GRADLE_PROJECT_* env vars
  // so passwords never appear in process command lines.
  env.ORG_GRADLE_PROJECT_MUKI_UPLOAD_STORE_FILE = creds.storeFile;
  env.ORG_GRADLE_PROJECT_MUKI_UPLOAD_STORE_PASSWORD = creds.storePassword;
  env.ORG_GRADLE_PROJECT_MUKI_UPLOAD_KEY_ALIAS = creds.keyAlias;
  env.ORG_GRADLE_PROJECT_MUKI_UPLOAD_KEY_PASSWORD = creds.keyPassword;
  env.ORG_GRADLE_PROJECT_MUKI_VERSION_CODE = String(versionCode);

  console.log(`[Muki] Building signed Play Store .aab locally (v${versionName}, versionCode ${versionCode})...`);
  console.log('[Muki] Keystore:', creds.storeFile);
  console.log('[Muki] ANDROID_HOME:', env.ANDROID_HOME || '(not found)');
  console.log('[Muki] JAVA_HOME:', env.JAVA_HOME || '(not found)');

  const gradlew = process.platform === 'win32' ? 'gradlew.bat' : './gradlew';
  const startedAt = Date.now();
  const res = spawnSync(gradlew, [':app:bundleRelease', '--no-daemon'], {
    cwd: androidDir,
    stdio: 'inherit',
    shell: process.platform === 'win32',
    env,
  });

  if (res.status !== 0) {
    process.exit(res.status ?? 1);
  }

  const builtAab = path.join(androidDir, 'app', 'build', 'outputs', 'bundle', 'release', 'app-release.aab');
  if (!fs.existsSync(builtAab)) {
    console.error('[Muki] Build finished, but app-release.aab was not found at:', builtAab);
    process.exit(1);
  }

  fs.mkdirSync(distDir, { recursive: true });
  const outName = `muki-v${versionName}-vc${versionCode}.aab`;
  const outPath = path.join(distDir, outName);
  fs.copyFileSync(builtAab, outPath);
  writeVersionCode(versionCode);

  const elapsedSec = Math.round((Date.now() - startedAt) / 1000);
  const sizeMb = (fs.statSync(outPath).size / (1024 * 1024)).toFixed(2);
  console.log(`\n[Muki] Signed Play Store .aab ready in ${elapsedSec}s!`);
  console.log(`[Muki] File: ${outPath} (${sizeMb} MB)`);
  console.log(`[Muki] Version: ${versionName} (versionCode ${versionCode})\n`);
}

main();
