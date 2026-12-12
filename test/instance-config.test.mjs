import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { initInstance, listInstances, resolveDefaultRoot, resolveInstanceTarget } from '../cli.mjs';
import { acquireInstanceLock, loadInstanceConfig, parseInstanceArg, verifyInstanceSchema } from '../core/instance-config.mjs';
import { DATA_SCHEMA_VERSION, WRITABLE_SUBDIRS, resolveInstancePaths } from '../core/instance-paths.mjs';
import { readJsonFile, writeJsonFileAtomic } from '../core/json-store.mjs';

function makeTempDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'piweb-config-test-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test('loads defaults under instances/default when --instance and piweb.config.json are absent', t => {
  const appDir = makeTempDir(t);
  const cfg = loadInstanceConfig(appDir, { env: {}, cwd: appDir });
  const expectedInstance = path.join(path.resolve(appDir), 'instances', 'default');
  assert.equal(cfg.appDir, path.resolve(appDir));
  assert.equal(cfg.instanceDir, expectedInstance);
  assert.equal(cfg.configPath, path.join(expectedInstance, 'piweb.config.json'));
  assert.equal(cfg.configExists, false);
  assert.equal(cfg.host, '127.0.0.1');
  assert.equal(cfg.port, 5599);
  assert.equal(cfg.dataDir, path.join(expectedInstance, 'data'));
  assert.equal(cfg.workspaceDir, path.join(expectedInstance, 'data', 'workspace'));
  assert.match(cfg.instanceId, /^[0-9a-f]{8}$/);
  assert.equal(cfg.cookies.session, `sid_${cfg.instanceId}`);
  assert.equal(cfg.cookies.csrf, `csrf_${cfg.instanceId}`);
});

test('resolves --instance, PIWEB_INSTANCE_DIR, piweb.config.json, and env overrides', t => {
  const appDir = makeTempDir(t);
  const instDir = makeTempDir(t);
  fs.writeFileSync(path.join(instDir, 'piweb.config.json'), JSON.stringify({
    host: '127.0.0.2',
    port: 5600,
    dataDir: './my-data',
    workspaceDir: './projects',
  }));

  const cfg = loadInstanceConfig(appDir, { argv: ['--instance', instDir], env: {}, cwd: appDir });
  assert.equal(cfg.instanceDir, path.resolve(instDir));
  assert.equal(cfg.configExists, true);
  assert.equal(cfg.host, '127.0.0.2');
  assert.equal(cfg.port, 5600);
  assert.equal(cfg.dataDir, path.join(path.resolve(instDir), 'my-data'));
  assert.equal(cfg.workspaceDir, path.join(path.resolve(instDir), 'my-data', 'projects'));

  const byEq = loadInstanceConfig(appDir, { argv: [`--instance=${instDir}`], env: {}, cwd: appDir });
  assert.equal(byEq.instanceDir, path.resolve(instDir));

  const byEnv = loadInstanceConfig(appDir, { env: { PIWEB_INSTANCE_DIR: instDir, PORT: '5700', HOST: '127.0.0.3' }, cwd: appDir });
  assert.equal(byEnv.instanceDir, path.resolve(instDir));
  assert.equal(byEnv.port, 5700);
  assert.equal(byEnv.host, '127.0.0.3');

  const ephemeral = loadInstanceConfig(appDir, { argv: ['--instance', instDir], env: { PORT: '0' }, cwd: appDir });
  assert.equal(ephemeral.port, 0);

  assert.throws(() => parseInstanceArg(['--instance']), /--instance/);
  assert.throws(() => parseInstanceArg(['--instance=']), /--instance/);
});

test('rejects invalid JSON or invalid port in piweb.config.json', t => {
  const appDir = makeTempDir(t);
  const instDir = makeTempDir(t);
  const opts = { argv: ['--instance', instDir], env: {}, cwd: appDir };

  fs.writeFileSync(path.join(instDir, 'piweb.config.json'), '{bad json');
  assert.throws(() => loadInstanceConfig(appDir, opts), /JSON/);

  fs.writeFileSync(path.join(instDir, 'piweb.config.json'), JSON.stringify({ port: 99999 }));
  assert.throws(() => loadInstanceConfig(appDir, opts), /Invalid port/);

  fs.writeFileSync(path.join(instDir, 'piweb.config.json'), JSON.stringify({ port: 0 }));
  assert.throws(() => loadInstanceConfig(appDir, opts), /Invalid port/);
  for (const badPort of [true, false, null, '', '   ', [], [5599], ['5599'], {}, 1.5, '1.5']) {
    fs.writeFileSync(path.join(instDir, 'piweb.config.json'), JSON.stringify({ port: badPort }));
    assert.throws(() => loadInstanceConfig(appDir, opts), /Invalid port/, `expected rejection for port=${JSON.stringify(badPort)}`);
  }
  fs.writeFileSync(path.join(instDir, 'piweb.config.json'), JSON.stringify({ port: 5599 }));
  assert.throws(() => loadInstanceConfig(appDir, { ...opts, env: { PORT: '' } }), /Invalid port/);
  assert.throws(() => loadInstanceConfig(appDir, { ...opts, env: { PORT: '   ' } }), /Invalid port/);
  assert.throws(() => loadInstanceConfig(appDir, { ...opts, env: { PORT: [] } }), /Invalid port/);
});

test('every default writable runtime path stays inside WRITABLE_SUBDIRS and matches deploy.sh', t => {
  const dir = makeTempDir(t);
  const paths = resolveInstancePaths(dir, { env: {} });
  const allowedPrefixes = WRITABLE_SUBDIRS.map(name => path.join(paths.dataDir, name));
  const allowedSet = new Set(allowedPrefixes);

  for (const [key, value] of Object.entries(paths)) {
    if (key === 'dataDir') continue;
    const isTopSubdir = allowedSet.has(value);
    const insideAllowed = isTopSubdir || allowedPrefixes.some(prefix => value.startsWith(prefix + path.sep));
    assert.equal(insideAllowed, true, `Path ${key} (${value}) must reside inside one of ${WRITABLE_SUBDIRS.join(', ')}`);
    if (!isTopSubdir) {
      assert.notEqual(path.dirname(value), paths.dataDir, `Path ${key} (${value}) must not write directly under dataDir root`);
    }
  }

  const deployScript = fs.readFileSync(new URL('../deploy.sh', import.meta.url), 'utf8');
  const match = deployScript.match(/for dir in (config [^;]+); do/);
  assert.ok(match, 'deploy.sh must declare writable data subdirectories');
  assert.deepEqual(match[1].trim().split(/\s+/), [...WRITABLE_SUBDIRS]);
});

test('json-store reads fallback on ENOENT and writes atomically without leftover tmp files', t => {
  const dir = makeTempDir(t);
  const file = path.join(dir, 'nested', 'state.json');
  assert.deepEqual(readJsonFile(file, () => ({ ok: false })), { ok: false });
  writeJsonFileAtomic(file, { ok: true, count: 2 }, { indent: 2 });
  assert.deepEqual(readJsonFile(file, null), { ok: true, count: 2 });
  assert.deepEqual(fs.readdirSync(path.dirname(file)), ['state.json']);
});

test('instance lock blocks live duplicate processes (including cross-app) and cleans up stale locks', t => {
  const dir = makeTempDir(t);
  const configDir = path.join(dir, 'config');
  fs.mkdirSync(configDir, { recursive: true });
  const lockFile = path.join(configDir, '.piweb.lock');
  fs.writeFileSync(lockFile, JSON.stringify({ pid: 99999999 }) + '\n');
  const release = acquireInstanceLock(dir, { host: '127.0.0.1', port: 5599, appDir: '/opt/piweb/releases/v0.2.0', appVersion: '0.2.0' });
  assert.equal(fs.existsSync(lockFile), true);
  release();
  assert.equal(fs.existsSync(lockFile), false);

  if (process.ppid && process.ppid !== process.pid) {
    fs.writeFileSync(lockFile, JSON.stringify({ pid: process.ppid, appDir: '/opt/piweb/releases/v0.3.0', appVersion: '0.3.0' }) + '\n');
    assert.throws(() => acquireInstanceLock(dir), /already in use by another PiWeb instance.*v0\.3\.0/);
    fs.rmSync(lockFile, { force: true });
  }
});

test('verifyInstanceSchema records metadata and refuses older apps opening newer schema data', t => {
  const dir = makeTempDir(t);
  const metaFile = resolveInstancePaths(dir).metaFile;
  const first = verifyInstanceSchema(dir, { appVersion: '0.2.0' });
  assert.equal(first.schemaVersion, DATA_SCHEMA_VERSION);
  assert.equal(first.appVersion, '0.2.0');
  assert.equal(fs.existsSync(metaFile), true);

  // Newer schema written by a future release must reject older app startup.
  writeJsonFileAtomic(metaFile, { schemaVersion: DATA_SCHEMA_VERSION + 1, appVersion: '0.9.0' });
  assert.throws(
    () => verifyInstanceSchema(dir, { appVersion: '0.2.0', schemaVersion: DATA_SCHEMA_VERSION }),
    /schema v2.*v0\.9\.0/
  );

  // Matching or newer app schema succeeds and updates metadata.
  const upgraded = verifyInstanceSchema(dir, { appVersion: '0.9.0', schemaVersion: DATA_SCHEMA_VERSION + 1 });
  assert.equal(upgraded.schemaVersion, DATA_SCHEMA_VERSION + 1);
});

test('cli initializes and lists multiple independent instances under one root', t => {
  const rootDir = makeTempDir(t);
  assert.equal(resolveDefaultRoot(path.join(rootDir, 'releases', 'v0.2.0')), path.resolve(rootDir));
  assert.equal(resolveDefaultRoot(path.join(rootDir, 'current')), path.resolve(rootDir));
  assert.equal(resolveInstanceTarget('work', { rootDir }), path.join(path.resolve(rootDir), 'instances', 'work'));

  const instA = initInstance(resolveInstanceTarget('default', { rootDir }), { port: 5599 });
  const instB = initInstance(resolveInstanceTarget('work', { rootDir }), { port: 5600 });
  assert.throws(() => initInstance(instA.instanceDir, { port: 5599 }), /already exists/);
  assert.ok(fs.existsSync(path.join(instA.dataDir, 'agent', 'extensions')));
  assert.ok(fs.existsSync(path.join(instB.dataDir, 'config')));

  const rows = listInstances(rootDir);
  assert.deepEqual(rows.map(r => [r.name, r.port, r.running]), [
    ['default', 5599, false],
    ['work', 5600, false],
  ]);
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

test('node-signet natively isolates session and CSRF cookies per instance', async () => {
  const { createSignet } = await import('node-signet');
  const signetA = createSignet({ dbPath: ':memory:', mode: 'single', sessionCookie: 'sid_aaaaaaaa', csrfCookie: 'csrf_aaaaaaaa' });
  const signetB = createSignet({ dbPath: ':memory:', mode: 'single', sessionCookie: 'sid_bbbbbbbb', csrfCookie: 'csrf_bbbbbbbb' });

  const callMe = async (signet, cookieHeader = '') => {
    const headers = new Map();
    let body = '';
    const req = { method: 'GET', url: '/api/me', headers: { cookie: cookieHeader }, socket: { remoteAddress: '127.0.0.1' } };
    const res = {
      setHeader(name, value) { headers.set(name.toLowerCase(), value); },
      writeHead(_code, h = {}) { for (const [k, v] of Object.entries(h)) headers.set(k.toLowerCase(), v); return this; },
      end(chunk = '') { body += chunk; },
    };
    const handled = await signet.handle(req, res);
    assert.equal(handled, true);
    return { headers, data: JSON.parse(body) };
  };

  const resA = await callMe(signetA, 'csrf=legacy; csrf_bbbbbbbb=other');
  assert.match(String(resA.headers.get('set-cookie')), /^csrf_aaaaaaaa=/);
  const resB = await callMe(signetB, `csrf_aaaaaaaa=${resA.data.csrfToken}`);
  assert.match(String(resB.headers.get('set-cookie')), /^csrf_bbbbbbbb=/);
  assert.notEqual(resA.data.csrfToken, resB.data.csrfToken);

  const signetDefault = createSignet({ dbPath: ':memory:', mode: 'single' });
  const resDefault = await callMe(signetDefault, '');
  assert.match(String(resDefault.headers.get('set-cookie')), /^csrf=/);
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

test('server.mjs boots with --instance and serves requests with a read-only dataDir root', {
  skip: process.platform === 'win32' || (typeof process.getuid === 'function' && process.getuid() === 0)
    ? 'POSIX non-root permission check only'
    : false,
  timeout: 15000,
}, async t => {
  const projectRoot = fileURLToPath(new URL('..', import.meta.url));
  const instDir = fs.mkdtempSync(path.join(os.tmpdir(), 'piweb-readonly-root-'));
  const dataDir = path.join(instDir, 'data');
  fs.mkdirSync(dataDir);
  for (const name of WRITABLE_SUBDIRS) fs.mkdirSync(path.join(dataDir, name), { mode: 0o700 });
  fs.chmodSync(dataDir, 0o555);
  let child = null;
  t.after(async () => {
    if (child && child.exitCode === null) {
      const exited = new Promise(resolve => child.once('exit', resolve));
      child.kill('SIGTERM');
      await exited;
    }
    try { fs.chmodSync(dataDir, 0o755); } catch {}
    fs.rmSync(instDir, { recursive: true, force: true });
  });

  const baseEnv = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(?:PI_|PIWEB_|SIGNET_)/i.test(name)));
  child = spawn(process.execPath, [path.join(projectRoot, 'server.mjs'), '--instance', instDir], {
    cwd: projectRoot,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: {
      ...baseEnv,
      HOST: '127.0.0.1',
      PORT: '0',
      SIGNET_BCRYPT_ROUNDS: '4',
      SIGNET_COOKIE_SECURE: '0',
    },
  });

  const origin = await new Promise((resolve, reject) => {
    let output = '';
    const timer = setTimeout(() => reject(new Error(`PiWeb did not start: ${output}`)), 10000);
    child.once('error', error => { clearTimeout(timer); reject(error); });
    child.once('exit', code => { clearTimeout(timer); reject(new Error(`PiWeb exited (${code}): ${output}`)); });
    readline.createInterface({ input: child.stderr }).on('line', line => { output += line + '\n'; });
    readline.createInterface({ input: child.stdout }).on('line', line => {
      output += line + '\n';
      const match = line.match(/\[PiWeb\] (http:\/\/127\.0\.0\.1:\d+)/);
      if (match) { clearTimeout(timer); resolve(match[1]); }
    });
  });

  const setup = await fetch(`${origin}/setup.html`);
  assert.equal(setup.status, 200);
  await setup.text();

  const me = await fetch(`${origin}/api/me`);
  assert.equal(me.status, 200);
  const csrfCookie = me.headers.get('x-pi-csrf-cookie');
  assert.match(csrfCookie, /^csrf_[0-9a-f]{8}$/);
  assert.ok(me.headers.getSetCookie().some(value => value.startsWith(`${csrfCookie}=`)));
  await me.json();

  // Only the declared writable subdirs exist under the read-only dataDir root.
  assert.deepEqual(fs.readdirSync(dataDir).sort(), [...WRITABLE_SUBDIRS].sort());
});
