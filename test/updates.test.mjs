import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { applyUpdate, serveUpdate } from '../deploy/update.mjs';
import { isNewer, isVersion, parseRelease, REPOSITORY, releaseCommit } from '../features/updates/releases.mjs';
import { createUpdates, requestInstall } from '../features/updates/service.mjs';

const tag = 'v0.1.2';
const archive = `PiWeb-${tag}-20261129-linux-src.tar.gz`;
const asset = (name, size = 2000) => ({ name, size, state: 'uploaded', browser_download_url: `https://github.com/${REPOSITORY}/releases/download/${tag}/${name}` });
const metadata = () => ({ tag_name: tag, draft: false, prerelease: false, assets: [asset(archive), asset(`${archive}.sigstore.json`)] });

async function scratch(t) {
  const dir = await mkdtemp(join(tmpdir(), 'piweb-update-test-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

test('only newer stable versions and official paired release assets are eligible', async () => {
  assert.equal(isNewer('0.2.0', '0.1.20'), true);
  for (const version of ['0.1.1', '0.1.0', '01.1.2', '0.1.2-rc.1', '0.1.2\n', '../0.1.2']) assert.equal(isNewer(version, '0.1.1'), false);
  assert.equal(isVersion('0.1.2\r'), false);
  assert.equal(parseRelease(metadata()).files.archive.name, archive);
  assert.equal(parseRelease({ ...metadata(), prerelease: true }), null);
  assert.equal(parseRelease({ ...metadata(), assets: [asset(archive), asset(`${archive}.sha256`)] }).files, null);
  assert.equal(parseRelease({ ...metadata(), assets: [asset(archive, 1e9), asset(`${archive}.sigstore.json`)] }).files, null);
  const altered = metadata();
  altered.assets[1].browser_download_url = `https://other.example/${altered.assets[1].name}`;
  assert.equal(parseRelease(altered).files, null);
  const sha = 'a'.repeat(40);
  assert.equal(await releaseCommit(tag, async (url, opts) => {
    assert.equal(url, `https://api.github.com/repositories/1476766848/commits/${tag}`);
    assert.equal(opts.redirect, 'error');
    return new Response(JSON.stringify({ sha }));
  }), sha);
});

const linuxOnly = process.platform === 'win32' ? { skip: 'Linux systemd only' } : {};

test('update check is explicit and installation queues only the selected newer version', linuxOnly, async t => {
  const dir = await scratch(t), socket = join(dir, 'control.sock'), statusFile = join(dir, 'status.json');
  const received = [];
  const listener = createServer(client => client.once('data', data => {
    received.push(data.toString());
    client.end('accepted\n');
  }));
  listener.listen(socket);
  await once(listener, 'listening');
  t.after(() => new Promise(resolve => listener.close(resolve)));
  let checks = 0;
  let now = 100000;
  const updates = await createUpdates({ version: '0.1.1', socket, statusFile, now: () => now, findRelease: async () => {
    checks++;
    return parseRelease(metadata());
  } });
  assert.deepEqual(await updates.state(), { version: '0.1.1', canInstall: true, job: null });
  assert.equal(checks, 0);
  assert.equal((await updates.check()).canUpdate, true);
  await assert.rejects(updates.install('0.1.1'), { code: 'updateVersionChanged' });
  await assert.rejects(updates.install('9.9.9'), { code: 'updateVersionChanged' });
  assert.deepEqual(received, []);
  assert.deepEqual(await updates.install('0.1.2'), { version: '0.1.2', phase: 'updating' });
  assert.deepEqual(received, ['v0.1.2\n']);
  assert.equal(checks, 1);
  await writeFile(statusFile, JSON.stringify({ version: '0.1.2', phase: 'updating', at: now }));
  await assert.rejects(updates.install('0.1.2'), { code: 'updateBusy' });
  assert.deepEqual((await updates.state()).job, { phase: 'updating', version: '0.1.2' });
  await writeFile(statusFile, JSON.stringify({ version: '0.1.2', phase: 'updating', step: 'verifying', at: now }));
  assert.deepEqual((await updates.state()).job, { phase: 'updating', version: '0.1.2', step: 'verifying' });
  await writeFile(statusFile, JSON.stringify({ version: '0.1.2', phase: 'updating', step: 'unknown', at: now }));
  assert.deepEqual((await updates.state()).job, { phase: 'updating', version: '0.1.2' });
  now += 36 * 60000;
  assert.deepEqual((await updates.state()).job, { phase: 'failed', version: '0.1.2' });
});

test('the updater acknowledges the request and records failure independently of the web connection', linuxOnly, async t => {
  const root = await scratch(t);
  const baseline = 'releases/release.abc12345';
  await mkdir(join(root, 'updates'), { mode: 0o755 });
  await mkdir(join(root, baseline), { recursive: true });
  await symlink(baseline, join(root, 'current'));
  await writeFile(join(root, baseline, 'package.json'), JSON.stringify({ version: '0.1.1' }));
  const socket = join(root, 'control.sock');
  const release = Promise.withResolvers();
  const begin = Promise.withResolvers();
  const reported = Promise.withResolvers();
  let job;
  const listener = createServer(connection => {
    job = serveUpdate(connection, { root, owner: process.getuid(), log: () => {}, apply: async request => {
      assert.equal(request.tag, tag);
      assert.equal(request.baseline, baseline);
      await begin.promise;
      await request.progress('installing');
      reported.resolve();
      await release.promise;
      throw new Error('fixture: deployment rolled back');
    } });
  });
  listener.listen(socket);
  await once(listener, 'listening');
  t.after(() => new Promise(resolve => listener.close(resolve)));
  await requestInstall(socket, tag);
  const status = async () => JSON.parse(await readFile(join(root, 'updates/status.json'), 'utf8'));
  const initial = await status();
  assert.equal(initial.phase, 'updating');
  begin.resolve();
  await reported.promise;
  assert.deepEqual(await status(), { ...initial, step: 'installing' });
  release.resolve();
  assert.equal(await job, false);
  assert.equal((await status()).phase, 'failed');
  assert.equal((await status()).step, 'installing');
});

test('privileged updater never extracts an unsigned archive or runs a mismatched package', linuxOnly, async t => {
  const stage = await scratch(t);
  const input = { tag, current: '0.1.1', baseline: 'releases/release.abc12345', stage };
  const calls = [];
  const release = parseRelease(metadata());
  const sha = 'b'.repeat(40);
  const configured = {
    latest: async () => release,
    commit: async foundTag => { assert.equal(foundTag, tag); return sha; },
    downloadAsset: async file => { calls.push(file.name); },
    verifyAsset: async params => { assert.equal(params.sha, sha); assert.equal(params.tag, tag); calls.push('verify'); },
    extract: async () => { calls.push('extract'); return stage; },
    deploy: async (script, baseline) => { calls.push('deploy'); assert.equal(script, join(stage, 'deploy.sh')); assert.equal(baseline, input.baseline); },
  };
  await assert.rejects(applyUpdate({ ...input, current: '0.2.0' }, configured), /newer/);
  await assert.rejects(applyUpdate(input, { ...configured, latest: async () => ({ ...release, files: null }) }), /signed release/);
  assert.deepEqual(calls, []);
  await assert.rejects(applyUpdate(input, { ...configured, verifyAsset: async () => { throw new Error('invalid signature'); } }), /invalid signature/);
  assert.deepEqual(calls.splice(0), [archive, `${archive}.sigstore.json`]);
  await writeFile(join(stage, 'package.json'), JSON.stringify({ name: 'PiWeb', version: '0.1.3' }));
  await assert.rejects(applyUpdate(input, configured), /does not match/);
  assert.deepEqual(calls.splice(0), [archive, `${archive}.sigstore.json`, 'verify', 'extract']);
  await writeFile(join(stage, 'package.json'), JSON.stringify({ name: 'PiWeb', version: '0.1.2' }));
  await applyUpdate(input, configured);
  assert.deepEqual(calls.splice(0), [archive, `${archive}.sigstore.json`, 'verify', 'extract', 'deploy']);
  await writeFile(join(stage, 'deploy.sh'), 'test "$PIWEB_OTA_RESTART_REPORT" = 1\nprintf rest >&3\nprintf "arting\\n" >&3\n');
  await applyUpdate({ ...input, progress: async step => { calls.push(step); } }, { ...configured, deploy: undefined });
  assert.deepEqual(calls.splice(0), ['downloading', archive, `${archive}.sigstore.json`, 'verifying', 'verify', 'extract', 'installing', 'restarting']);
  await writeFile(join(stage, 'deploy.sh'), ':\n');
  await applyUpdate({ ...input, progress: async step => { calls.push(step); } }, { ...configured, deploy: undefined });
  assert.equal(calls.at(-1), 'installing', 'older deployment scripts need not send a restart marker');
});
