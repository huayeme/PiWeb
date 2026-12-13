import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  acquireInstanceLock,
  initializeConfigFile,
  loadInstanceConfig,
  readActiveRelease,
  resolveAppRoot,
  rootServiceId,
  verifyInstanceSchema,
  writeActiveRelease,
} from '../core/instance-config.mjs';
import { DATA_SCHEMA_VERSION, WRITABLE_SUBDIRS, resolveInstancePaths } from '../core/instance-paths.mjs';
import { readJsonFile, writeJsonFileAtomic, writeTextFileAtomic } from '../core/json-store.mjs';
import { resolveLaunchEntry, startServiceHost } from '../deploy/service-host.mjs';

function makeTempDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'piweb-config-test-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test('resolves green root directly from appDir, or a managed release', t => {
  const root = makeTempDir(t);
  assert.equal(resolveAppRoot(root, { env: {}, cwd: root }), path.resolve(root));
  assert.equal(resolveAppRoot(path.join(root, 'releases', 'release.0.2.0.abcd1234'), { env: {}, cwd: root }), path.resolve(root));

  const override = makeTempDir(t);
  assert.equal(resolveAppRoot(root, { env: { PIWEB_ROOT: override }, cwd: root }), path.resolve(root));

  assert.throws(() => loadInstanceConfig(root), /Missing configuration/);
  initializeConfigFile(root);
  const cfg = loadInstanceConfig(root);
  assert.equal(cfg.appDir, path.resolve(root));
  assert.equal(cfg.rootDir, path.resolve(root));
  assert.equal(cfg.configPath, path.join(path.resolve(root), 'piweb.config.json'));
  assert.equal(cfg.host, '127.0.0.1');
  assert.equal(cfg.port, 5599);
  assert.equal(cfg.dataDir, path.join(path.resolve(root), 'data'));
  assert.equal(cfg.workspaceDir, path.join(path.resolve(root), 'data', 'workspace'));
  assert.match(cfg.instanceId, /^[0-9a-f]{8}$/);
  assert.equal(cfg.cookies.session, `sid_${cfg.instanceId}`);
  assert.equal(cfg.cookies.csrf, `csrf_${cfg.instanceId}`);
});

test('loads piweb.config.json from green root, uses only file settings even when environment values conflict', t => {
  const root = makeTempDir(t);
  const relDir = path.join(root, 'releases', 'release.0.2.0.12345678');
  fs.mkdirSync(relDir, { recursive: true });
  fs.writeFileSync(path.join(root, 'piweb.config.json'), JSON.stringify({
    host: '127.0.0.2',
    port: 5600,
    dataDir: './custom-data',
    workspaceDir: './projects',
  }));

  const cfg = loadInstanceConfig(relDir, { env: {}, cwd: root });
  assert.equal(cfg.rootDir, path.resolve(root));
  assert.equal(cfg.host, '127.0.0.2');
  assert.equal(cfg.port, 5600);
  assert.equal(cfg.dataDir, path.join(path.resolve(root), 'custom-data'));
  assert.equal(cfg.workspaceDir, path.join(path.resolve(root), 'custom-data', 'projects'));

  const envData = path.join(makeTempDir(t), 'external-data');
  const oldEnv = process.env;
  process.env = {
    ...oldEnv, PORT: '5700', HOST: '127.0.0.3', PIWEB_ROOT: envData,
    PIWEB_DATA_DIR: envData, PIWEB_CWD: envData, PIWEB_AGENT_DIR: envData,
    PIWEB_MODELS_PATH: envData, PIWEB_DIAGNOSTICS_LOG: envData,
  };
  try {
    assert.deepEqual(loadInstanceConfig(relDir), cfg);
  } finally {
    process.env = oldEnv;
  }
});

test('workspace paths use the real directory without changing instance or login identifiers', t => {
  const dir = makeTempDir(t);
  const install = path.join(dir, 'PiWeb Install');
  const data = path.join(dir, 'PiWeb Data');
  const project = path.join(dir, 'Project');
  const link = path.join(dir, 'Project link');
  for (const folder of [install, data, project]) fs.mkdirSync(folder);
  fs.symlinkSync(project, link, process.platform === 'win32' ? 'junction' : 'dir');
  const alternateInstall = path.join(dir, 'piweb install');
  const alternateData = path.join(dir, 'piweb data');
  const appDir = fs.existsSync(alternateInstall) ? alternateInstall : install;
  const dataDir = fs.existsSync(alternateData) ? alternateData : data;
  fs.writeFileSync(path.join(install, 'piweb.config.json'), JSON.stringify({dataDir, workspaceDir:link}));

  const legacyId = value => createHash('sha256').update(fs.realpathSync(value)).digest('hex').slice(0, 8);
  const config = loadInstanceConfig(appDir);
  assert.equal(config.workspaceDir, fs.realpathSync.native(project));
  assert.equal(config.cookies.session, `sid_${legacyId(dataDir)}`);
  assert.equal(rootServiceId(appDir), legacyId(appDir));
});

test('rejects invalid JSON or invalid port in piweb.config.json', t => {
  const root = makeTempDir(t);
  const opts = { env: {}, cwd: root };

  fs.writeFileSync(path.join(root, 'piweb.config.json'), '{bad json');
  assert.throws(() => loadInstanceConfig(root, opts), /JSON/);

  fs.writeFileSync(path.join(root, 'piweb.config.json'), JSON.stringify({ port: 99999 }));
  assert.throws(() => loadInstanceConfig(root, opts), /Invalid port/);

  fs.writeFileSync(path.join(root, 'piweb.config.json'), JSON.stringify({ port: 0 }));
  assert.equal(loadInstanceConfig(root).port, 0);
  for (const badPort of [true, false, null, '', '   ', [], [5599], ['5599'], {}, 1.5, '1.5']) {
    fs.writeFileSync(path.join(root, 'piweb.config.json'), JSON.stringify({ port: badPort }));
    assert.throws(() => loadInstanceConfig(root, opts), /Invalid port/, `expected rejection for port=${JSON.stringify(badPort)}`);
  }
  fs.writeFileSync(path.join(root, 'piweb.config.json'), JSON.stringify({ port: 5599 }));
});

test('readActiveRelease, writeActiveRelease, and resolveLaunchEntry use current.json as SSOT and roll back on symlink failure', t => {
  const root = makeTempDir(t);
  assert.equal(readActiveRelease(root), null);
  assert.equal(resolveLaunchEntry(root).serverScript, path.join(path.resolve(root), 'server.mjs'));

  const rel1 = 'releases/release.0.3.0.aabbccdd';
  const rel1Dir = path.join(root, rel1);
  fs.mkdirSync(rel1Dir, { recursive: true });
  fs.writeFileSync(path.join(rel1Dir, 'server.mjs'), '// v0.3.0\n');

  const rel2 = 'releases/release.0.4.0.eeff0011';
  const rel2Dir = path.join(root, rel2);
  fs.mkdirSync(rel2Dir, { recursive: true });
  fs.writeFileSync(path.join(rel2Dir, 'server.mjs'), '// v0.4.0\n');

  assert.throws(() => writeActiveRelease(root, '../escape'), /Invalid release reference/);
  writeActiveRelease(root, rel1, { backend: 'managed' });
  assert.deepEqual(readActiveRelease(root), { rel: rel1, dir: path.resolve(rel1Dir), backend: 'managed' });
  assert.equal(resolveLaunchEntry(root).serverScript, path.join(path.resolve(rel1Dir), 'server.mjs'));

  // If refreshing the POSIX convenience symlink fails mid-switch, current.json must roll back to rel1.
  assert.throws(
    () => writeActiveRelease(root, rel2, {
      backend: 'systemd',
      updateSymlink: () => { throw new Error('Simulated symlink EACCES'); },
    }),
    /Simulated symlink EACCES/
  );
  assert.deepEqual(readActiveRelease(root), { rel: rel1, dir: path.resolve(rel1Dir), backend: 'managed' });

  writeActiveRelease(root, null);
  assert.equal(readActiveRelease(root), null);
  assert.equal(resolveLaunchEntry(root).release, null);
});

test('service host restarts on restartNonce, auto-restarts on crash, and stops cleanly on stopNonce', { timeout: 15000 }, async t => {
  const root = makeTempDir(t);
  initializeConfigFile(root);
  const eventsFile = path.join(root, 'events.log');
  const crashOnceFlag = path.join(root, 'crash-once.flag');
  const makeFakeServer = (label, { crashFirst = false } = {}) => `
    import fs from 'node:fs';
    fs.appendFileSync(${JSON.stringify(eventsFile)}, ${JSON.stringify(label)} + ':start' + '\\n');
    if (${JSON.stringify(crashFirst)} && !fs.existsSync(${JSON.stringify(crashOnceFlag)})) {
      fs.writeFileSync(${JSON.stringify(crashOnceFlag)}, '1');
      process.exit(2);
    }
    const keepAlive = setInterval(() => {}, 1000);
    process.on('message', msg => {
      if (msg?.type === 'piweb:shutdown') {
        clearInterval(keepAlive);
        fs.appendFileSync(${JSON.stringify(eventsFile)}, ${JSON.stringify(label)} + ':graceful\\n');
        process.exit(0);
      }
    });
  `;
  fs.writeFileSync(path.join(root, 'server.mjs'), makeFakeServer('v1', { crashFirst: true }));
  const rel2 = 'releases/release.0.3.0.11223344';
  fs.mkdirSync(path.join(root, rel2), { recursive: true });
  fs.writeFileSync(path.join(root, rel2, 'server.mjs'), makeFakeServer('v2'));

  const waitForCount = async (expected, minCount = 1) => {
    const deadline = Date.now() + 8000;
    while (Date.now() < deadline) {
      if (fs.existsSync(eventsFile)) {
        const lines = fs.readFileSync(eventsFile, 'utf8').split(/\r?\n/).filter(line => line === expected);
        if (lines.length >= minCount) return;
      }
      await new Promise(resolve => setTimeout(resolve, 50));
    }
    throw new Error(`Timed out waiting for "${expected}" x${minCount}, got:\n${fs.existsSync(eventsFile) ? fs.readFileSync(eventsFile, 'utf8') : '(empty)'}`);
  };

  let exitedCode = null;
  let resolveExit;
  const exited = new Promise(resolve => { resolveExit = resolve; });
  const host = startServiceHost({
    rootDir: root,
    pollMs: 50,
    restartBackoffMs: 100,
    logFile: null,
    onExit: code => { exitedCode = code; resolveExit(code); },
  });
  t.after(() => host.shutdown());

  // First boot crashes immediately with exit 2 -> host must automatically respawn it.
  await waitForCount('v1:start', 2);

  const paths = loadInstanceConfig(root).paths;
  fs.mkdirSync(path.dirname(paths.restartNonceFile), { recursive: true });
  writeActiveRelease(root, rel2);
  fs.writeFileSync(paths.restartNonceFile, 'nonce-1\n');

  await waitForCount('v1:graceful', 1);
  await waitForCount('v2:start', 1);

  fs.writeFileSync(paths.stopNonceFile, 'stop-1\n');
  await exited;
  assert.equal(exitedCode, 0);
  const log = fs.readFileSync(eventsFile, 'utf8');
  assert.ok(log.includes('v2:graceful'));
  assert.equal(fs.existsSync(paths.hostLockFile), false);
});

test('every default writable runtime path stays inside WRITABLE_SUBDIRS', t => {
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

  // Ephemeral runtime state/locks/logs must live under data/run/, separate from persistent data/config/.
  for (const runKey of [
    'lockFile',
    'updateLockFile',
    'updateStatusFile',
    'serviceLogFile',
    'diagnosticsLog',
  ]) {
    assert.equal(path.dirname(paths[runKey]), paths.runDir, `${runKey} must live in data/run/`);
  }
});

test('json-store reads fallback on ENOENT and writes atomically without leftover tmp files', t => {
  const dir = makeTempDir(t);
  const file = path.join(dir, 'nested', 'state.json');
  assert.deepEqual(readJsonFile(file, () => ({ ok: false })), { ok: false });
  writeJsonFileAtomic(file, { ok: true, count: 2 }, { indent: 2 });
  assert.deepEqual(readJsonFile(file, null), { ok: true, count: 2 });
  const textFile = path.join(dir, 'nested', 'note.txt');
  writeTextFileAtomic(textFile, 'hello\n');
  assert.equal(fs.readFileSync(textFile, 'utf8'), 'hello\n');
  assert.deepEqual(fs.readdirSync(path.dirname(file)).sort(), ['note.txt', 'state.json']);
});

test('instance lock blocks live duplicate processes (including cross-app) and cleans up stale locks', t => {
  const dir = makeTempDir(t);
  const runDir = path.join(dir, 'run');
  fs.mkdirSync(runDir, { recursive: true });
  const lockFile = path.join(runDir, '.piweb.lock');
  fs.writeFileSync(lockFile, JSON.stringify({ pid: 99999999 }) + '\n');
  const release = acquireInstanceLock(dir, { host: '127.0.0.1', port: 5599, appDir: '/home/user/piweb/releases/v0.2.0', appVersion: '0.2.0' });
  assert.equal(fs.existsSync(lockFile), true);
  release();
  assert.equal(fs.existsSync(lockFile), false);

  if (process.ppid && process.ppid !== process.pid) {
    fs.writeFileSync(lockFile, JSON.stringify({ pid: process.ppid, appDir: '/home/user/piweb/releases/v0.3.0', appVersion: '0.3.0' }) + '\n');
    assert.throws(() => acquireInstanceLock(dir), /already in use by another PiWeb process.*v0\.3\.0/);
    fs.rmSync(lockFile, { force: true });
  }
});

test('verifyInstanceSchema initializes fresh data and rejects other schema versions without rewriting them', t => {
  const dir = makeTempDir(t);
  const metaFile = resolveInstancePaths(dir).metaFile;
  const first = verifyInstanceSchema(dir, { appVersion: '0.2.0' });
  assert.equal(first.schemaVersion, DATA_SCHEMA_VERSION);
  assert.equal(first.appVersion, '0.2.0');
  assert.equal(fs.existsSync(metaFile), true);

  for (const schemaVersion of [DATA_SCHEMA_VERSION - 1, DATA_SCHEMA_VERSION + 1]) {
    const other = {schemaVersion, appVersion:'0.9.0'};
    writeJsonFileAtomic(metaFile, other);
    assert.throws(() => verifyInstanceSchema(dir, {appVersion:'0.2.0'}), /Use a new data directory/);
    assert.deepEqual(JSON.parse(fs.readFileSync(metaFile, 'utf8')), other);
  }
  writeJsonFileAtomic(metaFile, null);
  assert.throws(() => verifyInstanceSchema(dir), /Invalid schemaVersion/);
  assert.equal(JSON.parse(fs.readFileSync(metaFile, 'utf8')), null);
});

test('instance metadata is not created over an unmarked directory with existing instance records', t => {
  const dir = makeTempDir(t);
  const {metaFile, directoriesFile, configDir} = resolveInstancePaths(dir);
  fs.mkdirSync(configDir, {recursive:true});
  fs.writeFileSync(directoriesFile, '{}');
  assert.throws(() => verifyInstanceSchema(dir), /no schema metadata/);
  assert.equal(fs.existsSync(metaFile), false);
  assert.equal(fs.readFileSync(directoriesFile, 'utf8'), '{}');
});

test('instance lock stays inside dataDir/run and works when dataDir root is read-only', {
  skip: process.platform === 'win32' || (typeof process.getuid === 'function' && process.getuid() === 0)
    ? 'POSIX non-root permission check only'
    : false,
}, t => {
  const dir = makeTempDir(t);
  const runDir = path.join(dir, 'run');
  fs.mkdirSync(runDir, { mode: 0o700 });
  fs.chmodSync(dir, 0o555);
  try {
    const lockFile = path.join(runDir, '.piweb.lock');
    const release = acquireInstanceLock(dir, { host: '127.0.0.1', port: 5599 });
    assert.equal(fs.existsSync(lockFile), true);
    assert.equal(fs.existsSync(path.join(dir, '.piweb.lock')), false);
    release();
    assert.equal(fs.existsSync(lockFile), false);
  } finally {
    fs.chmodSync(dir, 0o755);
  }
});

test('node-signet natively isolates session and CSRF cookies per directory', async () => {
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

test('PiApi ignores legacy bare csrf cookie and discovers scoped csrf cookie before POST', async t => {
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

test('server.mjs boots with file configuration and serves requests with a read-only dataDir root', {
  skip: process.platform === 'win32' || (typeof process.getuid === 'function' && process.getuid() === 0)
    ? 'POSIX non-root permission check only'
    : false,
  timeout: 15000,
}, async t => {
  const projectRoot = fileURLToPath(new URL('..', import.meta.url));
  const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), 'piweb-readonly-root-'));
  const dataDir = path.join(rootDir, 'data');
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
    fs.rmSync(rootDir, { recursive: true, force: true });
  });

  fs.copyFileSync(path.join(projectRoot, 'server.mjs'), path.join(rootDir, 'server.mjs'));
  fs.copyFileSync(path.join(projectRoot, 'package.json'), path.join(rootDir, 'package.json'));
  for (const name of ['node_modules', 'core', 'features', 'routes', 'shared', 'public']) {
    fs.symlinkSync(path.join(projectRoot, name), path.join(rootDir, name), 'dir');
  }
  fs.writeFileSync(path.join(rootDir, 'piweb.config.json'), JSON.stringify({ port: 0 }));
  child = spawn(process.execPath, [path.join(rootDir, 'server.mjs')], {
    cwd: projectRoot, stdio: ['ignore', 'pipe', 'pipe'],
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

  assert.deepEqual(fs.readdirSync(dataDir).sort(), [...WRITABLE_SUBDIRS].sort());
});
