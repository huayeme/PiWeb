import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createMemoryLimit } from '../features/settings/memory-limit.mjs';

function temporary(t) {
  const dir = mkdtempSync(join(tmpdir(), 'piweb-memory-limit-'));
  writeFileSync(join(dir, 'piweb.config.json'), '{}');
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test('saving a memory limit does not change the active bound, and 0 removes the next bound', t => {
  const dir = temporary(t);
  const settings = createMemoryLimit(dir, { active: '0' });
  assert.deepEqual(settings.state(), { available: true, limitMiB: 0, activeMiB: 0, minMiB: 256, maxMiB: 999999 });
  assert.equal(settings.save(512).limitMiB, 512);
  assert.equal(settings.state().activeMiB, 0);
  assert.equal(JSON.parse(readFileSync(join(dir, 'piweb.config.json'), 'utf8')).memoryLimitMiB, 512);
  const restarted = createMemoryLimit(dir, { active: '512' });
  assert.equal(restarted.state().activeMiB, 512);
  assert.equal(restarted.save(0).limitMiB, 0);
  assert.equal(restarted.state().activeMiB, 512);
});

test('memory limit rejects invalid values and does not save on unsupported installations', t => {
  const dir = temporary(t);
  const supported = createMemoryLimit(dir, { active: '0' });
  for (const value of [undefined, null, true, '512', 255, 512.5, -1, 1e6]) {
    assert.throws(() => supported.save(value), { status: 400, code: 'memoryLimitInvalid' });
  }
  const unsupported = createMemoryLimit(dir, { active: '' });
  assert.equal(unsupported.state().available, false);
  assert.equal(unsupported.state().activeMiB, null);
  assert.throws(() => unsupported.save(512), { status: 409, code: 'memoryLimitUnavailable' });
  assert.equal(supported.state().limitMiB, 0);
});

test('managed start resolves piweb.config.json and enforces memory limit for user systemd piweb-<hash>.service', { skip: process.platform === 'win32' ? 'Linux systemd only' : false }, t => {
  const dir = temporary(t);
  const groups = join(dir, 'cgroup');
  const unit = join(groups, 'user.slice/user-1000.slice/user@1000.service/app.slice/piweb-a1b2c3d4.service');
  const membership = join(dir, 'membership');
  const wrapper = join(dir, 'wrapper');
  const rootDir = join(dir, 'my-piweb');
  const config = join(rootDir, 'data', 'config');
  mkdirSync(unit, { recursive: true });
  mkdirSync(config, { recursive: true });
  writeFileSync(membership, '0::/user.slice/user-1000.slice/user@1000.service/app.slice/piweb-a1b2c3d4.service\n');
  const script = readFileSync(new URL('../deploy/systemd-exec.sh', import.meta.url), 'utf8');
  writeFileSync(wrapper, script.replace('/proc/self/cgroup', `"${membership}"`).replace('/sys/fs/cgroup', `"${groups}"`));
  cpSync(new URL('../core', import.meta.url), join(rootDir, 'core'), { recursive: true });
  writeFileSync(join(rootDir, 'server.mjs'), 'console.log("started");');
  const start = () => spawnSync('bash', [
    wrapper, process.execPath, join(rootDir, 'server.mjs'),
  ], {
    encoding: 'utf8',
    env: { ...process.env, PIWEB_DATA_DIR: dir, PIWEB_ROOT: dir },
    timeout: 5000,
  });
  const writeLimit = memoryLimitMiB => writeFileSync(join(rootDir, 'piweb.config.json'), JSON.stringify({ memoryLimitMiB }));
  const controllers = join(unit, 'cgroup.controllers');
  const max = join(unit, 'runtime/memory.max');
  writeFileSync(controllers, 'cpu memory\n');
  writeLimit(512);
  const bounded = start();
  assert.equal(bounded.status, 0, bounded.stderr);
  assert.equal(bounded.stdout, 'started\n');
  assert.equal(readFileSync(max, 'utf8'), '536870912\n');
  assert.match(readFileSync(join(unit, 'runtime/cgroup.procs'), 'utf8'), /^\d+\n$/);
  assert.equal(readFileSync(join(unit, 'cgroup.subtree_control'), 'utf8'), '+memory\n');
  writeLimit(0);
  assert.equal(start().stdout, 'started\n');
  assert.equal(readFileSync(max, 'utf8'), 'max\n');
  writeFileSync(controllers, 'cpu\n');
  assert.equal(start().stdout, 'started\n');
  writeLimit(512);
  const unenforced = start();
  assert.equal(unenforced.status, 1);
  assert.match(unenforced.stderr, /could not enforce/);
  assert.match(unenforced.stderr, /Set memoryLimitMiB to 0 in piweb\.config\.json/);
  writeLimit('0256');
  assert.match(start().stderr, /Invalid memoryLimitMiB/);

  // Also honors custom dataDir configured in piweb.config.json!
  const customData = join(dir, 'external-data');
  const customConfig = join(customData, 'config');
  mkdirSync(customConfig, { recursive: true });
  writeFileSync(join(rootDir, 'piweb.config.json'), JSON.stringify({ dataDir: customData, memoryLimitMiB: 768 }));
  writeFileSync(controllers, 'cpu memory\n');
  const customRes = start();
  assert.equal(customRes.status, 0, customRes.stderr);
  assert.equal(customRes.stdout, 'started\n');
  assert.equal(readFileSync(max, 'utf8'), '805306368\n');
});
