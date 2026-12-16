const { execFileSync, spawn, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const env = { ...process.env };
const projectRoot = path.resolve(__dirname, '..');

const cliArgs = process.argv.slice(2);
const skipVerify = cliArgs.includes('--skip-verify');
const expoArgs = cliArgs.filter((arg) => arg !== '--skip-verify');

if (!skipVerify) {
  const verifyRes = spawnSync(process.execPath, [path.join(__dirname, 'verify.cjs')], {
    cwd: projectRoot,
    stdio: 'inherit',
  });
  if (verifyRes.status !== 0) {
    process.exit(verifyRes.status ?? 1);
  }
}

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

if (process.platform === 'win32') {
  const defaultSdk = path.join(env.LOCALAPPDATA || '', 'Android', 'Sdk');
  const rawSdk =
    env.ANDROID_HOME || env.ANDROID_SDK_ROOT || (fs.existsSync(defaultSdk) ? defaultSdk : '');
  const sdkRoot = ensureSpaceFreeSdkPath(rawSdk);

  if (sdkRoot && fs.existsSync(sdkRoot)) {
    env.ANDROID_HOME = sdkRoot;
    env.ANDROID_SDK_ROOT = sdkRoot;

    // Update android/local.properties if present so Gradle uses space-free SDK path
    const localProps = path.join(projectRoot, 'android', 'local.properties');
    if (fs.existsSync(path.dirname(localProps))) {
      const escaped = sdkRoot.replace(/\\/g, '\\\\').replace(/:/g, '\\:');
      fs.writeFileSync(localProps, `sdk.dir=${escaped}\n`, 'utf8');
    }

    const extraPaths = [
      path.join(sdkRoot, 'platform-tools'),
      path.join(sdkRoot, 'emulator'),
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
}

console.log('[Muki] Building standalone offline Release APK (arm64-v8a) for Pixel...');
console.log('[Muki] ANDROID_HOME:', env.ANDROID_HOME || '(not found)');
console.log('[Muki] JAVA_HOME:', env.JAVA_HOME || '(not found)');

const child = spawn(
  'npx',
  [
    'expo',
    'run:android',
    '--variant',
    'release',
    '--device',
    ...expoArgs,
  ],
  {
    stdio: 'inherit',
    shell: true,
    env,
  }
);

child.on('exit', (code) => process.exit(code ?? 0));
