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
  const configDir = path.join(dir, 'config');
  fs.mkdirSync(configDir, { recursive: true });
  const lockFile = path.join(configDir, '.piweb.lock');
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

test('instance lock stays inside dataDir/config and works when dataDir root is read-only', {
  skip: process.platform === 'win32' || (typeof process.getuid === 'function' && process.getuid() === 0)
    ? 'POSIX non-root permission check only'
    : false,
}, t => {
  const dir = makeTempDir(t);
  const configDir = path.join(dir, 'config');
  fs.mkdirSync(configDir, { mode: 0o700 });
  fs.chmodSync(dir, 0o555);
  try {
    const lockFile = path.join(configDir, '.piweb.lock');
    const release = acquireInstanceLock(dir, { host: '127.0.0.1', port: 5599 });
    assert.equal(fs.existsSync(lockFile), true);
    assert.equal(fs.existsSync(path.join(dir, '.piweb.lock')), false);
    release();
    assert.equal(fs.existsSync(lockFile), false);
  } finally {
    fs.chmodSync(dir, 0o755);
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

test('PiApi ignores legacy bare csrf cookie and discovers instance csrf cookie before POST', async t => {
  const prev = { location: globalThis.location, document: globalThis.document, window: globalThis.window };
  t.after(() => {
    for (const [k, v] of Object.entries(prev)) {
      if (v === undefined) delete globalThis[k];
      else globalThis[k] = v;
    }
  });
  const calls = [];
  globalThis.location = { origin: 'http://127.0.0.1:5599', href: 'http://127.0.0.1:5599/', search: '', replace() {} };
  globalThis.document = { cookie: 'csrf=stale-legacy-token; csrf_a1b2c3d4=scoped-token' };
  globalThis.window = {
    async fetch(url, init) {
      calls.push({ url, method: init?.method || 'GET', csrf: init?.headers?.get('x-csrf-token') ?? null });
      return new Response('{}', { status: 200, headers: { 'x-pi-csrf-cookie': 'csrf_a1b2c3d4' } });
    },
  };
  const { PiApi } = await import(`../public/core/api-base.js?test=${Date.now()}`);
  await PiApi.fetch('/api/account', { method: 'POST', body: '{}' });
  assert.deepEqual(calls, [
    { url: 'http://127.0.0.1:5599/api/me', method: 'GET', csrf: null },
    { url: 'http://127.0.0.1:5599/api/account', method: 'POST', csrf: 'scoped-token' },
  ]);
});
