import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { acquireInstanceLock, loadInstanceConfig, scopeIncomingCookies, scopeOutgoingCookies } from '../core/instance-config.mjs';

function makeTempDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'piweb-config-test-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test('loads defaults when piweb.config.json is absent', t => {
  const dir = makeTempDir(t);
  const cfg = loadInstanceConfig(dir, {});
  assert.equal(cfg.configExists, false);
  assert.equal(cfg.host, '127.0.0.1');
  assert.equal(cfg.port, 5599);
  assert.equal(cfg.dataDir, path.resolve(dir));
  assert.equal(cfg.workspaceDir, path.join(path.resolve(dir), 'workspace'));
  assert.match(cfg.instanceId, /^[0-9a-f]{8}$/);
});

test('reads piweb.config.json and resolves relative directories, with env overrides', t => {
  const dir = makeTempDir(t);
  fs.writeFileSync(path.join(dir, 'piweb.config.json'), JSON.stringify({
    host: '127.0.0.2',
    port: 5600,
    dataDir: './my-data',
    workspaceDir: './projects',
  }));
  const cfg = loadInstanceConfig(dir, {});
  assert.equal(cfg.configExists, true);
  assert.equal(cfg.host, '127.0.0.2');
  assert.equal(cfg.port, 5600);
  assert.equal(cfg.dataDir, path.join(path.resolve(dir), 'my-data'));
  assert.equal(cfg.workspaceDir, path.join(path.resolve(dir), 'my-data', 'projects'));

  const overridden = loadInstanceConfig(dir, { PORT: '5700', HOST: '127.0.0.3' });
  assert.equal(overridden.port, 5700);
  assert.equal(overridden.host, '127.0.0.3');

  const ephemeral = loadInstanceConfig(dir, { PORT: '0' });
  assert.equal(ephemeral.port, 0);
});

test('rejects invalid JSON or invalid port in piweb.config.json', t => {
  const dir = makeTempDir(t);
  fs.writeFileSync(path.join(dir, 'piweb.config.json'), '{bad json');
  assert.throws(() => loadInstanceConfig(dir, {}), /JSON/);

  fs.writeFileSync(path.join(dir, 'piweb.config.json'), JSON.stringify({ port: 99999 }));
  assert.throws(() => loadInstanceConfig(dir, {}), /Invalid port/);

  fs.writeFileSync(path.join(dir, 'piweb.config.json'), JSON.stringify({ port: 0 }));
  assert.throws(() => loadInstanceConfig(dir, {}), /Invalid port/);
  assert.throws(() => loadInstanceConfig(dir, { PORT: '' }), /Invalid port/);
});

test('instance lock blocks live duplicate processes and cleans up stale locks', t => {
  const dir = makeTempDir(t);
  const lockFile = path.join(dir, '.piweb.lock');
  // Simulate a stale lock from a non-existent PID
  fs.writeFileSync(lockFile, JSON.stringify({ pid: 99999999 }) + '\n');
  const release = acquireInstanceLock(dir, { host: '127.0.0.1', port: 5599 });
  assert.equal(fs.existsSync(lockFile), true);
  release();
  assert.equal(fs.existsSync(lockFile), false);

  // Simulate another live process (use parent PID if different, otherwise skip live conflict check)
  if (process.ppid && process.ppid !== process.pid) {
    fs.writeFileSync(lockFile, JSON.stringify({ pid: process.ppid }) + '\n');
    assert.throws(() => acquireInstanceLock(dir), /already in use by another PiWeb instance/);
    fs.rmSync(lockFile, { force: true });
  }
});

test('scopes session and CSRF cookies per instance without cross-instance leakage', () => {
  const out = scopeOutgoingCookies([
    'sid=tokenA; Path=/; HttpOnly',
    'csrf=csrfA; Path=/; SameSite=Lax',
  ], 'a1b2c3d4');
  assert.deepEqual(out, [
    'sid_a1b2c3d4=tokenA; Path=/; HttpOnly',
    'csrf_a1b2c3d4=csrfA; Path=/; SameSite=Lax',
  ]);

  const incoming = 'sid=legacy; sid_a1b2c3d4=tokenA; csrf_a1b2c3d4=csrfA; sid_e5f67890=tokenB; csrf_e5f67890=csrfB; other=1';
  assert.equal(scopeIncomingCookies(incoming, 'a1b2c3d4'), 'sid=tokenA; csrf=csrfA; other=1');
  assert.equal(scopeIncomingCookies(incoming, 'e5f67890'), 'sid=tokenB; csrf=csrfB; other=1');
  assert.equal(scopeIncomingCookies(incoming, 'deadbeef'), 'other=1');
});
