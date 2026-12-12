import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { isNewer, isVersion, parseRelease, REPOSITORY } from '../features/updates/releases.mjs';
import { buildSystemdRunArgs, createUpdates } from '../features/updates/service.mjs';
import {
  applyUpdate,
  assertSafeTarListing,
  deployExtractedRelease,
  writeUpdateStatus,
} from '../features/updates/updater.mjs';

const tag = 'v0.3.0';
const archive = 'PiWeb-v0.3.0-20261212-src.tar.gz';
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

  // Also accepts legacy -linux-src.tar.gz naming.
  const legacy = 'PiWeb-v0.3.0-20261212-linux-src.tar.gz';
  assert.ok(parseRelease(metadata([asset(legacy, 2048), asset(`${legacy}.sigstore.json`, 256)])).files);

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

test('buildSystemdRunArgs forwards every PIWEB_UPDATE_* variable via --setenv', () => {
  const args = buildSystemdRunArgs({
    unit: 'piweb-update-12345678',
    rootDir: '/home/u/PiWeb',
    updateEnv: {
      PIWEB_UPDATE_TARGET_TAG: 'v0.3.0',
      PIWEB_UPDATE_ROOT: '/home/u/PiWeb',
      PIWEB_UPDATE_DATA_DIR: '/home/u/PiWeb/data',
    },
    execPath: '/usr/bin/node',
    script: '/home/u/PiWeb/features/updates/updater.mjs',
  });
  assert.ok(args.includes('--user'));
  assert.ok(args.includes('--unit=piweb-update-12345678'));
  assert.ok(args.includes('--setenv=PIWEB_UPDATE_TARGET_TAG=v0.3.0'));
  assert.ok(args.includes('--setenv=PIWEB_UPDATE_ROOT=/home/u/PiWeb'));
  assert.ok(args.includes('--setenv=PIWEB_UPDATE_DATA_DIR=/home/u/PiWeb/data'));
  assert.equal(args.at(-2), '/usr/bin/node');
  assert.equal(args.at(-1), '/home/u/PiWeb/features/updates/updater.mjs');
});

test('update service reports capability accurately, caches checks, and dispatches verified installs', async t => {
  const dir = makeTempDir(t);
  const statusFile = path.join(dir, 'update-status.json');
  const lockFile = path.join(dir, '.update.lock');
  let checks = 0;
  let now = 100_000;
  const launched = [];

  const updates = await createUpdates({
    version: '0.2.0',
    mode: 'managed',
    rootDir: dir,
    dataDir: dir,
    statusFile,
    lockFile,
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
    mode: 'managed',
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
  assert.equal(launched[0].mode, 'managed');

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
    mode: 'managed',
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

test('applyUpdate executes download, attestation verification, extraction, and unified deploy in order', async t => {
  const stage = makeTempDir(t);
  const steps = [];
  const calls = [];
  const sha = 'a'.repeat(40);
  await applyUpdate({
    tag,
    current: '0.2.0',
    stage,
    rootDir: stage,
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

test('deployExtractedRelease invokes extracted deploy.mjs with OTA env and receives restarting IPC progress', async t => {
  const dir = makeTempDir(t);
  const sourceDir = path.join(dir, 'extracted');
  const rootDir = path.join(dir, 'target-root');
  const recordFile = path.join(dir, 'invoked.json');
  fs.mkdirSync(sourceDir, { recursive: true });
  fs.mkdirSync(rootDir, { recursive: true });

  fs.writeFileSync(path.join(sourceDir, 'deploy.mjs'), `
    import fs from 'node:fs';
    fs.writeFileSync(${JSON.stringify(recordFile)}, JSON.stringify({
      argv: process.argv.slice(2),
      root: process.env.PIWEB_ROOT,
      base: process.env.PIWEB_OTA_BASE,
      report: process.env.PIWEB_OTA_RESTART_REPORT,
    }));
    process.send?.({ type: 'piweb:ota-step', step: 'restarting' });
  `);

  const steps = [];
  await deployExtractedRelease({
    sourceDir,
    rootDir,
    baseline: 'releases/release.0.2.0.12345678',
    progress: async step => { steps.push(step); },
  });

  assert.deepEqual(steps, ['restarting']);
  assert.deepEqual(JSON.parse(fs.readFileSync(recordFile, 'utf8')), {
    argv: ['--root', rootDir],
    root: rootDir,
    base: 'releases/release.0.2.0.12345678',
    report: '1',
  });

  writeUpdateStatus(path.join(dir, 'status.json'), { version: '0.3.0', phase: 'succeeded', at: Date.now() });
  assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'status.json'), 'utf8')).phase, 'succeeded');
});
