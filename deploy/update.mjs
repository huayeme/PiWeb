import { spawn } from 'node:child_process';
import { createWriteStream, constants } from 'node:fs';
import { access, chmod, lstat, mkdtemp, readFile, readlink, realpath, rename, rm, writeFile } from 'node:fs/promises';
import { Socket } from 'node:net';
import { join } from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import { isNewer, REPOSITORY, SIGNER_WORKFLOW, latestRelease, releaseCommit } from '../features/updates/releases.mjs';

const ROOT = '/opt/piweb';
const DOWNLOAD_HOSTS = new Set(['github.com', 'release-assets.githubusercontent.com', 'objects.githubusercontent.com', 'github-releases.githubusercontent.com']);

async function download({ url, size }, destination) {
  const signal = AbortSignal.timeout(120000);
  for (let i = 0; i < 5; i++) {
    const location = new URL(url);
    if (location.protocol !== 'https:' || location.port || location.username || location.password || !DOWNLOAD_HOSTS.has(location.hostname)) throw new Error('Unexpected release download host');
    const response = await fetch(location, { signal, redirect: 'manual' });
    if ([301, 302, 303, 307, 308].includes(response.status) && response.headers.has('location')) {
      await response.body?.cancel();
      url = new URL(response.headers.get('location'), location).href;
      continue;
    }
    if (!response.ok || !response.body) throw new Error(`Release download HTTP ${response.status}`);
    let bytes = 0;
    const limit = new Transform({ transform(chunk, _, callback) {
      bytes += chunk.length;
      if (bytes > size) callback(new Error('Unexpected release asset size'));
      else callback(null, chunk);
    } });
    await pipeline(Readable.fromWeb(response.body), limit, createWriteStream(destination, { flags: 'wx', mode: 0o600 }), { signal });
    if (bytes !== size) throw new Error('Incomplete release download');
    return;
  }
  throw new Error('Too many release download redirects');
}

function run(command, args, { onRestart, ...options } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: ['ignore', 'inherit', 'inherit', ...(onRestart ? ['pipe'] : [])], ...options });
    let reporting;
    if (onRestart) {
      const marker = 'restarting\n';
      let received = '';
      child.stdio[3].on('error', err => console.error('[PiWeb update progress]', err.message));
      child.stdio[3].on('data', chunk => {
        if (received === null) return;
        received += chunk.subarray(0, marker.length - received.length).toString('ascii');
        if (received === marker) {
          received = null;
          reporting = Promise.resolve().then(onRestart).catch(err => console.error('[PiWeb update progress]', err.message));
        } else if (!marker.startsWith(received)) received = null;
      });
    }
    child.once('error', reject);
    child.once('close', async (code, signal) => {
      await reporting;
      if (code === 0) resolve();
      else reject(new Error(`${command} failed (${signal ?? code})`));
    });
  });
}

async function verify({ archive, bundle, tag, sha, stage }) {
  const gh = await access('/usr/local/bin/gh', constants.X_OK).then(() => '/usr/local/bin/gh', () => '/usr/bin/gh');
  await run(gh, ['attestation', 'verify', archive, '--bundle', bundle, '--repo', REPOSITORY, '--signer-workflow', SIGNER_WORKFLOW,
    '--source-ref', `refs/tags/${tag}`, '--source-digest', sha, '--deny-self-hosted-runners'], {
    env: { ...process.env, HOME: stage, XDG_CACHE_HOME: join(stage, 'cache'), GH_CONFIG_DIR: join(stage, 'gh'), GH_HOST: 'github.com', GH_TOKEN: '', GITHUB_TOKEN: '', GH_PROMPT_DISABLED: '1' },
  });
}

async function unpack(archive, stage) {
  await run('/usr/bin/tar', ['--extract', '--gzip', '--file', archive, '--directory', stage, '--no-same-owner', '--no-same-permissions']);
  return join(stage, 'PiWeb');
}

export async function applyUpdate({ tag, current, baseline, stage, progress = async () => {} }, {
  latest = latestRelease, commit = releaseCommit, downloadAsset = download, verifyAsset = verify, extract = unpack,
  deploy = (script, expected, onRestart) => run('/usr/bin/bash', [script], {
    env: { ...process.env, PIWEB_OTA_BASE: expected, PIWEB_OTA_RESTART_REPORT: '1' }, onRestart,
  }),
} = {}) {
  if (typeof tag !== 'string' || !tag.startsWith('v') || !isNewer(tag.slice(1), current)) throw new Error('Update must be newer than the installed version');
  const release = await latest();
  if (release?.tag !== tag || !release.files) throw new Error('Requested version is not the latest signed release');
  const sha = await commit(tag);
  const archive = join(stage, 'release.tar.gz'), bundle = join(stage, 'release.sigstore.json');
  await progress('downloading');
  await downloadAsset(release.files.archive, archive);
  await downloadAsset(release.files.bundle, bundle);
  await progress('verifying');
  await verifyAsset({ archive, bundle, tag, sha, stage });
  const source = await extract(archive, stage);
  const manifest = JSON.parse(await readFile(join(source, 'package.json'), 'utf8'));
  if (manifest.name !== 'PiWeb' || manifest.version !== tag.slice(1)) throw new Error('Signed package version does not match the release tag');
  await progress('installing');
  await deploy(join(source, 'deploy.sh'), baseline, () => progress('restarting'));
}

function receive(socket) {
  return new Promise((resolve, reject) => {
    let line = '';
    const fail = () => reject(new Error('Invalid update request'));
    socket.once('error', fail);
    socket.once('close', fail);
    socket.setTimeout(5000, fail);
    const onData = chunk => {
      line += chunk.toString('utf8');
      if (line.length > 40) return fail();
      if (line.includes('\n')) {
        socket.off('data', onData);
        socket.setTimeout(0);
        if (!line.endsWith('\n') || line.slice(0, -1).includes('\n')) return fail();
        resolve(line.slice(0, -1));
      }
    };
    socket.on('data', onData);
  });
}

export async function serveUpdate(socket, { root = ROOT, owner = 0, apply = applyUpdate, log = console.error } = {}) {
  const updateDir = join(root, 'updates');
  const base = join(root, 'current');
  let stage, tag, step, startedAt, accepted = false;
  const report = async phase => {
    const temporary = join(stage, 'status.json');
    await writeFile(temporary, JSON.stringify({ phase, step, version: tag.slice(1), at: phase === 'updating' ? startedAt : Date.now() }), { mode: 0o600 });
    // Only this root-owned status file is shared with the web process.
    await chmod(temporary, 0o644);
    await rename(temporary, join(updateDir, 'status.json'));
  };
  try {
    const dir = await lstat(updateDir);
    if (!dir.isDirectory() || dir.uid !== owner || dir.mode & 0o022) throw new Error('Unsafe updater directory');
    tag = await receive(socket);
    const baseline = await readlink(base);
    if (!/^releases\/release\.[a-zA-Z0-9]{8}$/.test(baseline)) throw new Error('Invalid installed release');
    const { version: current } = JSON.parse(await readFile(join(root, baseline, 'package.json'), 'utf8'));
    if (!tag.startsWith('v') || !isNewer(tag.slice(1), current)) throw new Error('Invalid update version');
    stage = await mkdtemp(join(updateDir, '.stage-'));
    startedAt = Date.now();
    await report('updating');
    accepted = true;
    socket.end('accepted\n', () => socket.destroy());
    await apply({ tag, current, baseline, stage, progress: async next => {
      step = next;
      await report('updating');
    } });
    await report('succeeded');
    return true;
  } catch (err) {
    log('[PiWeb update]', err.message);
    if (accepted) await report('failed');
    else socket.destroy();
    return false;
  } finally {
    if (stage) await rm(stage, { recursive: true, force: true });
  }
}

if (process.argv[1] && await realpath(process.argv[1]).catch(() => null) === fileURLToPath(import.meta.url)) {
  const socket = new Socket({ fd: 0, readable: true, writable: true });
  if (!await serveUpdate(socket)) process.exitCode = 1;
}
