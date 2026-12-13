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

test('the memory limit editor distinguishes the running limit from the next configured value', t => {
  const dir = temporary(t);
  const file = join(dir, 'piweb.config.json');
  writeFileSync(file, JSON.stringify({host:'127.0.0.1', memoryLimitMiB:512}));
  const unsupported = createMemoryLimit(dir, undefined);
  assert.deepEqual(unsupported.state(), {available:false});
  assert.throws(() => unsupported.save({limitMiB:768, base:512}), {status:409});
  const available = createMemoryLimit(dir, 512);
  assert.throws(() => available.save({limitMiB:128, base:512}), {status:400});
  assert.deepEqual(available.save({limitMiB:768, base:512}), {
    ok:true, available:true, limitMiB:768, activeMiB:512, minMiB:256, maxMiB:999999,
  });
  assert.throws(() => available.save({limitMiB:0, base:512}), {status:409});
  assert.equal(available.save({limitMiB:0, base:768}).activeMiB, 512);
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), {host:'127.0.0.1', memoryLimitMiB:0});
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
