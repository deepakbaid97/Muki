const { spawnSync } = require('node:child_process');
const path = require('node:path');

const projectRoot = path.resolve(__dirname, '..');
const args = process.argv.slice(2);
const isLive = args.includes('--live');
const isUpdateBaseline = args.includes('--update-baseline');

const env = {
  ...process.env,
  MUKI_EVAL_REPORT: isLive ? '0' : '1',
  MUKI_EVAL_LIVE: isLive ? '1' : '0',
  MUKI_EVAL_UPDATE_BASELINE: isUpdateBaseline ? '1' : '0',
};

const label = isLive
  ? 'Live LLM A/B Evaluation'
  : isUpdateBaseline
    ? 'Offline Evaluation Scorecard (updating baseline.json)'
    : 'Offline Evaluation Scorecard';

console.log(`\n[Muki Eval] Running ${label}...\n`);

const res = spawnSync('npx', ['vitest', 'run', 'tests/evaluation/eval-report.test.ts'], {
  cwd: projectRoot,
  stdio: 'inherit',
  shell: process.platform === 'win32',
  env,
});

process.exit(res.status ?? 0);
