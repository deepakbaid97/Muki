const { spawnSync } = require('node:child_process');
const path = require('node:path');

const projectRoot = path.resolve(__dirname, '..');

function runStep(label, cmd, args) {
  console.log(`\n[Muki Verify] ${label}...`);
  const res = spawnSync(cmd, args, {
    cwd: projectRoot,
    stdio: 'inherit',
    shell: process.platform === 'win32',
  });
  if (res.status !== 0) {
    console.error(`\n[Muki Verify] FAILED at step: ${label}\n`);
    process.exit(res.status ?? 1);
  }
}

const startedAt = Date.now();
runStep('TypeScript typecheck', 'npx', ['tsc', '--noEmit']);
runStep('Vitest unit, security, acceptance & regression suite', 'npx', ['vitest', 'run']);

const elapsedSec = ((Date.now() - startedAt) / 1000).toFixed(1);
console.log(`\n[Muki Verify] ALL GATES PASSED in ${elapsedSec}s.\n`);
