import { lstat, readFile } from 'node:fs/promises';
import { createConnection } from 'node:net';
import { isNewer, isVersion, latestRelease } from './releases.mjs';

const packageFile = new URL('../../package.json', import.meta.url);
const MAX_UPDATING_MS = 35 * 60 * 1000;
const UPDATE_STEPS = new Set(['downloading', 'verifying', 'installing', 'restarting']);
const error = (status, code) => Object.assign(new Error(code), { status, code });

export function requestInstall(path, tag) {
  return new Promise((resolve, reject) => {
    const client = createConnection({ path }, () => client.write(`${tag}\n`));
    let response = '';
    client.setTimeout(5000, () => client.destroy(new Error('Updater did not respond')));
    client.on('error', reject);
    client.on('data', chunk => {
      response += chunk.toString('utf8');
      if (response.length > 24) client.destroy(new Error('Invalid updater reply'));
      else if (response.includes('\n')) client.destroy();
    });
    client.on('close', () => {
      if (response === 'accepted\n') resolve();
      else reject(error(503, 'updateUnavailable'));
    });
  });
}

export async function createUpdates({
  socket = process.env.PIWEB_UPDATE_SOCKET,
  statusFile = process.env.PIWEB_UPDATE_STATUS,
  version,
  findRelease = latestRelease,
  enqueue = requestInstall,
  now = Date.now,
} = {}) {
  version ??= JSON.parse(await readFile(packageFile, 'utf8')).version;
  if (!isVersion(version)) throw new Error('Invalid installed version');
  let cached, checkedAt = -Infinity, checking;
  const latest = () => {
    if (now() - checkedAt < 60000) return cached;
    if (!checking) checking = Promise.resolve().then(findRelease).then(release => {
      cached = release;
      checkedAt = now();
      return release;
    }).finally(() => { checking = null; });
    return checking;
  };
  const available = async () => {
    try { return Boolean(socket && (await lstat(socket)).isSocket()); } catch { return false; }
  };
  const status = async () => {
    if (!statusFile) return null;
    let state;
    try { state = JSON.parse(await readFile(statusFile, 'utf8')); }
    catch (err) { if (err.code === 'ENOENT') return null; throw err; }
    if (!['updating', 'succeeded', 'failed'].includes(state?.phase) || !isVersion(state.version) || !Number.isFinite(state.at)) return null;
    const stale = state.phase === 'updating' && now() - state.at >= MAX_UPDATING_MS;
    const job = { phase: stale ? 'failed' : state.phase, version: state.version };
    if (UPDATE_STEPS.has(state.step)) job.step = state.step;
    return job;
  };
  const state = async () => ({ version, canInstall: await available(), job: await status() });
  return {
    state,
    async check() {
      const release = await latest();
      const newer = Boolean(release && isNewer(release.version, version));
      return { ...await state(), latest: release?.version ?? null, newer, canUpdate: newer && Boolean(release.files) };
    },
    async install(target) {
      if (!isNewer(target, version)) throw error(409, 'updateVersionChanged');
      if (!await available()) throw error(503, 'updateUnavailable');
      if ((await status())?.phase === 'updating') throw error(409, 'updateBusy');
      const release = await latest();
      if (!release?.files || release.version !== target) throw error(409, 'updateVersionChanged');
      try { await enqueue(socket, release.tag); }
      catch (err) {
        if ((await status())?.phase === 'updating') throw error(409, 'updateBusy');
        throw err;
      }
      return { version: target, phase: 'updating' };
    },
  };
}
