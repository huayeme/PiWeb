import { spawnSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const args = new Set(process.argv.slice(2));
const skipLayout = args.has('--skip-layout');

function run(label, command, commandArgs) {
  console.log(`\n==> ${label}`);
  const result = spawnSync(command, commandArgs, {
    cwd: root,
    stdio: 'inherit',
  });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    process.exit(result.status ?? 1);
  }
}

function checkVersionSync() {
  console.log('\n==> Checking package version consistency');
  const readJson = file => JSON.parse(readFileSync(join(root, file), 'utf8'));
  const pkg = readJson('package.json');
  const lock = readJson('package-lock.json');
  const version = pkg.version;
  if (typeof version !== 'string' || !/^\d+\.\d+\.\d+(?:[-+][\w.-]+)?$/.test(version)) {
    throw new Error(`Invalid package.json version: ${JSON.stringify(version)}`);
  }
  if (lock.version !== version || lock.packages?.['']?.version !== version) {
    throw new Error(
      `Version mismatch: package.json=${version}, package-lock.json=${lock.version}, packages[""]=${lock.packages?.['']?.version}`
    );
  }
  console.log(`Versions match: ${version}`);
}

checkVersionSync();

if (process.platform !== 'win32') {
  for (const script of ['deploy.sh', 'deploy/enable-updates.sh', 'deploy/start-managed.sh', 'start.sh']) {
    run(`Checking shell syntax: ${script}`, 'bash', ['-n', script]);
  }
  run('Checking release package manifest', 'bash', ['deploy.sh', '--check-package']);
}

run('Checking CSS rules', process.execPath, ['scripts/check-css.mjs']);
run('Checking architecture boundaries', process.execPath, ['scripts/check-architecture.mjs']);

const tscCmd = process.platform === 'win32' ? 'tsc.cmd' : 'tsc';
const tscProbe = spawnSync(tscCmd, ['--version'], { cwd: root, stdio: 'ignore' });
if (!tscProbe.error && tscProbe.status === 0) {
  run('Checking JSDoc contracts (jsconfig.json)', tscCmd, ['--noEmit', '-p', 'jsconfig.json']);
}

const testFiles = readdirSync(join(root, 'test'))
  .filter(name => name.endsWith('.test.mjs'))
  .sort()
  .map(name => join('test', name));

run(`Running unit and integration tests (${testFiles.length} files)`, process.execPath, ['--test', ...testFiles]);

if (!skipLayout) {
  run('Running workspace layout tests', process.execPath, ['--test', 'scripts/check-workspace-layout.mjs']);
}

console.log('\n==> All verification checks passed.');
