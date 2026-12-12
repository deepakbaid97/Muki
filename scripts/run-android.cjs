const { spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const env = { ...process.env };

if (process.platform === 'win32') {
  const defaultSdk = path.join(env.LOCALAPPDATA || '', 'Android', 'Sdk');
  const sdkRoot = env.ANDROID_HOME || env.ANDROID_SDK_ROOT || (fs.existsSync(defaultSdk) ? defaultSdk : '');

  if (sdkRoot && fs.existsSync(sdkRoot)) {
    env.ANDROID_HOME = sdkRoot;
    env.ANDROID_SDK_ROOT = sdkRoot;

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

const child = spawn('npx', ['expo', 'start', '--android', ...process.argv.slice(2)], {
  stdio: 'inherit',
  shell: true,
  env,
});

child.on('exit', (code) => process.exit(code ?? 0));
