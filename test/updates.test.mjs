import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { readActiveRelease, writeActiveRelease } from '../core/instance-config.mjs';
import { isNewer, isVersion, parseRelease, REPOSITORY } from '../features/updates/releases.mjs';
import { createUpdates } from '../features/updates/service.mjs';
import { applyUpdate, assertSafeTarListing, deploySupervisorRelease, writeUpdateStatus } from '../features/updates/updater.mjs';

const tag = 'v0.3.0';
const archive = 'PiWeb-v0.3.0-20261212-linux-src.tar.gz';
const base = `https://github.com/${REPOSITORY}/releases/download/${tag}/`;
const asset = (name, size = 1024, extra = {}) => ({
  name,
  size,
  state: 'uploaded',
  browser_download_url: base + name,
  ...extra,
});
const metadata = (assets = [asset(archive, 4096), asset(`${archive}.sigstore.json`, 512)]) => ({
  tag_name: tag,
  draft: false,
  prerelease: false,
  html_url: `https://github.com/${REPOSITORY}/releases/tag/${tag}`,
  assets,
});

function makeTempDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'piweb-updates-test-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function createFakePackage(dir, version, depVersion = '1.0.0') {
  for (const sub of ['core', 'features', 'public', 'routes', 'shared', 'vendor', 'deploy']) {
    fs.mkdirSync(path.join(dir, sub), { recursive: true });
  }
  const manifest = { name: 'PiWeb', version, dependencies: { fixture: depVersion } };
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify(manifest));
  fs.writeFileSync(path.join(dir, 'package-lock.json'), JSON.stringify({
    ...manifest,
    lockfileVersion: 3,
    packages: { '': manifest, 'node_modules/fixture': { version: depVersion } },
  }));
  for (const file of ['server.mjs', 'start.mjs', 'start.cmd', 'start.sh', 'deploy.sh', 'piweb.config.example.json']) {
    fs.writeFileSync(path.join(dir, file), `// ${version} ${file}\n`);
  }
  fs.writeFileSync(path.join(dir, 'vendor/node-signet-1.0.0.tgz'), 'fixture-signet-tarball\n');
}

test('only newer stable signed releases from official download URLs are recognized', () => {
  assert.equal(isNewer('0.2.0', '0.1.20'), true);
  for (const version of ['0.1.1', '0.1.0', '01.1.2', '0.1.2-rc.1', '0.1.2\n', '../0.1.2']) {
    assert.equal(isNewer(version, '0.1.1'), false);
  }
  assert.equal(isVersion('0.1.2\r'), false);
  assert.equal(isVersion('0.3.0'), true);

  const parsed = parseRelease(metadata());
  assert.deepEqual(parsed, {
    tag,
    version: '0.3.0',
    url: `https://github.com/${REPOSITORY}/releases/tag/${tag}`,
    files: {
      archive: { name: archive, url: base + archive, size: 4096 },
      bundle: { name: `${archive}.sigstore.json`, url: `${base}${archive}.sigstore.json`, size: 512 },
    },
  });

  // Also accepts platform-neutral -src.tar.gz naming.
  const neutral = 'PiWeb-v0.3.0-20261212-src.tar.gz';
  assert.ok(parseRelease(metadata([asset(neutral, 2048), asset(`${neutral}.sigstore.json`, 256)])).files);

  // Missing bundle, spoofed URL, or oversized bundle -> files: null.
  assert.equal(parseRelease(metadata([asset(archive, 4096)])).files, null);
  assert.equal(parseRelease(metadata([
    asset(archive, 4096, { browser_download_url: 'https://evil.example/a.tar.gz' }),
    asset(`${archive}.sigstore.json`, 512),
  ])).files, null);
  assert.equal(parseRelease({ ...metadata(), prerelease: true }), null);
  assert.equal(parseRelease({ ...metadata(), draft: true }), null);
  assert.equal(parseRelease({ ...metadata(), tag_name: '0.3.0' }), null);
});

test('update service reports capability accurately, caches checks, and dispatches verified installs', async t => {
  const dir = makeTempDir(t);
  const statusFile = path.join(dir, 'update-status.json');
  const lockFile = path.join(dir, '.update.lock');
  const restartNonceFile = path.join(dir, '.restart-nonce');
  let checks = 0;
  let now = 100_000;
  const launched = [];

  const updates = await createUpdates({
    version: '0.2.0',
    mode: 'supervisor',
    rootDir: dir,
    dataDir: dir,
    statusFile,
    lockFile,
    restartNonceFile,
    host: '127.0.0.1',
    getPort: () => 5599,
    now: () => now,
    findGh: async () => '/usr/bin/gh',
    findRelease: async () => {
      checks++;
      return parseRelease(metadata());
    },
    enqueue: async params => { launched.push(params); },
  });

  assert.deepEqual(await updates.state(), {
    version: '0.2.0',
    mode: 'supervisor',
    canInstall: true,
    unavailableReason: null,
    job: null,
  });
  assert.equal(checks, 0);

  const [first, second] = await Promise.all([updates.check(), updates.check()]);
  assert.equal(checks, 1);
  assert.equal(first.latest, '0.3.0');
  assert.equal(first.newer, true);
  assert.equal(first.canUpdate, true);
  assert.equal(first.canInstall, true);
  assert.deepEqual(second, first);

  // Rejects non-newer versions.
  await assert.rejects(() => updates.install('0.2.0'), { status: 409, code: 'updateVersionChanged' });

  // Launches detached updater and records initial status.
  const started = await updates.install('0.3.0');
  assert.deepEqual(started, { version: '0.3.0', phase: 'updating', step: 'downloading' });
  assert.equal(launched.length, 1);
  assert.equal(launched[0].tag, 'v0.3.0');
  assert.equal(launched[0].port, 5599);

  // Rejects concurrent install while updating.
  await assert.rejects(() => updates.install('0.3.0'), { status: 409, code: 'updateBusy' });

  // Stale updating job (>35 min) reports failed.
  now += 36 * 60 * 1000;
  assert.deepEqual((await updates.state()).job, { version: '0.3.0', phase: 'failed', step: 'downloading' });
});

test('update service distinguishes missing gh CLI from unmanaged startup mode', async t => {
  const dir = makeTempDir(t);
  const statusFile = path.join(dir, 'update-status.json');
  const lockFile = path.join(dir, '.update.lock');

  const missingGh = await createUpdates({
    version: '0.2.0',
    mode: 'supervisor',
    rootDir: dir,
    dataDir: dir,
    statusFile,
    lockFile,
    findGh: async () => null,
    findRelease: async () => parseRelease(metadata()),
  });
  assert.equal((await missingGh.state()).canInstall, false);
  assert.equal((await missingGh.state()).unavailableReason, 'missingGh');
  await assert.rejects(() => missingGh.install('0.3.0'), { status: 503, code: 'updateMissingGh' });

  const unmanaged = await createUpdates({
    version: '0.2.0',
    mode: 'unmanaged',
    rootDir: dir,
    dataDir: dir,
    statusFile,
    lockFile,
    findGh: async () => '/usr/bin/gh',
    findRelease: async () => parseRelease(metadata()),
  });
  assert.equal((await unmanaged.state()).canInstall, false);
  assert.equal((await unmanaged.state()).unavailableReason, 'unmanaged');
  await assert.rejects(() => unmanaged.install('0.3.0'), { status: 503, code: 'updateUnavailable' });
});

test('assertSafeTarListing blocks traversal, absolute paths, and entries outside PiWeb/', () => {
  assert.doesNotThrow(() => assertSafeTarListing('PiWeb/\nPiWeb/server.mjs\nPiWeb/core/i18n.mjs\n'));
  for (const bad of ['', '/etc/passwd\n', 'PiWeb/../evil.js\n', 'C:\\Windows\\win.ini\n', 'other/file.js\n']) {
    assert.throws(() => assertSafeTarListing(bad));
  }
});

test('applyUpdate executes download, attestation verification, extraction, and deploy in order', async t => {
  const stage = makeTempDir(t);
  const steps = [];
  const calls = [];
  const sha = 'a'.repeat(40);
  await applyUpdate({
    tag,
    current: '0.2.0',
    stage,
    rootDir: stage,
    dataDir: stage,
    progress: async step => { steps.push(step); },
  }, {
    latest: async () => parseRelease(metadata()),
    commit: async requested => { calls.push(['commit', requested]); return sha; },
    downloadAsset: async (file, dest) => { calls.push(['download', file.name]); fs.writeFileSync(dest, 'data'); },
    verifyAsset: async info => { calls.push(['verify', info.tag, info.sha]); },
    extract: async (_archive, dest) => { calls.push(['extract']); return path.join(dest, 'PiWeb'); },
    deploy: async ({ targetVersion, onRestart }) => {
      calls.push(['deploy', targetVersion]);
      await onRestart();
    },
  });

  assert.deepEqual(steps, ['downloading', 'verifying', 'installing', 'restarting']);
  assert.deepEqual(calls, [
    ['commit', tag],
    ['download', archive],
    ['download', `${archive}.sigstore.json`],
    ['verify', tag, sha],
    ['extract'],
    ['deploy', '0.3.0'],
  ]);
});

test('deploySupervisorRelease reuses unchanged node_modules, switches current.json, and rolls back on health check failure', async t => {
  const root = makeTempDir(t);
  const dataDir = path.join(root, 'data');
  const stage = makeTempDir(t);
  const restartNonceFile = path.join(dataDir, 'config', '.restart-nonce');

  // Seed v0.2.0 at root with node_modules/fixture installed.
  createFakePackage(root, '0.2.0');
  fs.mkdirSync(path.join(root, 'node_modules', 'fixture'), { recursive: true });
  fs.writeFileSync(path.join(root, 'node_modules', 'fixture', 'package.json'), '{"name":"fixture","version":"1.0.0"}');

  // Stage v0.3.0 with identical dependencies (should reuse node_modules without npm ci).
  const source030 = path.join(stage, 'PiWeb-030');
  createFakePackage(source030, '0.3.0');

  const progress = [];
  const result = await deploySupervisorRelease({
    sourceDir: source030,
    rootDir: root,
    dataDir,
    restartNonceFile,
    targetVersion: '0.3.0',
    host: '127.0.0.1',
    port: 5599,
    stage,
    progress: async step => { progress.push(step); },
    waitHealthy: async ({ expectedVersion }) => expectedVersion === '0.3.0',
  });

  assert.deepEqual(progress, ['restarting']);
  assert.match(result.release, /^releases\/release\.0\.3\.0\.[0-9a-f]{8}$/);
  assert.equal(readActiveRelease(root)?.rel, result.release);
  assert.ok(fs.existsSync(path.join(root, result.release, 'node_modules', 'fixture', 'package.json')));
  const firstNonce = fs.readFileSync(restartNonceFile, 'utf8').trim();
  assert.ok(firstNonce.length > 0);

  // Stage v0.4.0 that fails health check -> must automatically roll back to v0.3.0 and remove broken release dir.
  const source040 = path.join(stage, 'PiWeb-040');
  createFakePackage(source040, '0.4.0');
  let healthCalls = 0;
  await assert.rejects(() => deploySupervisorRelease({
    sourceDir: source040,
    rootDir: root,
    dataDir,
    restartNonceFile,
    targetVersion: '0.4.0',
    host: '127.0.0.1',
    port: 5599,
    stage,
    waitHealthy: async () => {
      healthCalls++;
      // First check (new release) fails; second check (rollback verification) succeeds.
      return healthCalls > 1;
    },
  }), /did not pass local health check/);

  assert.equal(readActiveRelease(root)?.rel, result.release);
  assert.notEqual(fs.readFileSync(restartNonceFile, 'utf8').trim(), firstNonce);
  const remainingReleases = fs.readdirSync(path.join(root, 'releases'));
  assert.deepEqual(remainingReleases, [path.basename(result.release)]);

  // Verify writeActiveRelease(null) + writeUpdateStatus sanity.
  writeUpdateStatus(path.join(dataDir, 'config', 'update-status.json'), { version: '0.4.0', phase: 'failed', at: Date.now() });
  writeActiveRelease(root, null);
  assert.equal(readActiveRelease(root), null);
});
