import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { t } from '../../core/i18n.mjs';
import { readPidLock } from '../../core/process-lock.mjs';
import { isNewer, isVersion, latestRelease } from './releases.mjs';
import { acquireUpdateLock, findGhExecutable, findSystemdRun, writeUpdateStatus } from './updater.mjs';

const packageFile = new URL('../../package.json', import.meta.url);
const updaterScript = fileURLToPath(new URL('./updater.mjs', import.meta.url));
const MAX_UPDATING_MS = 35 * 60 * 1000;
const UPDATER_START_MS = 30_000;
const UPDATE_STEPS = new Set(['waiting', 'downloading', 'verifying', 'installing', 'restarting']);
const error = (status, code) => Object.assign(new Error(code), { status, code });

function readLiveLock(lockFile) {
  const lock = readPidLock(lockFile);
  return lock?.alive ? lock : null;
}

export function buildSystemdRunArgs({
  unit,
  rootDir,
  tag,
  execPath = process.execPath,
  script = updaterScript,
}) {
  return [
    '--user',
    '--quiet',
    '--collect',
    '--no-block',
    `--unit=${unit}`,
    `--property=WorkingDirectory=${rootDir}`,
    '--property=RuntimeMaxSec=30min',

    execPath,
    script,
    tag,
  ];
}

export async function spawnDetachedUpdater({
  tag,
  mode,
  rootDir,
  systemdRunPath,
}) {
  if (mode === 'systemd') {
    const systemdRun = systemdRunPath || await findSystemdRun();
    if (!systemdRun) throw error(503, 'updateUnavailable');
    const unit = `piweb-update-${crypto.randomBytes(4).toString('hex')}`;
    const args = buildSystemdRunArgs({
      unit,
      rootDir,
      tag,
    });
    await /** @type {Promise<void>} */ (new Promise((resolve, reject) => {
      const child = spawn(systemdRun, args, {
        cwd: rootDir,
        stdio: 'ignore',
      });
      child.once('error', reject);
      child.once('exit', code => {
        if (code === 0) resolve();
        else reject(error(503, 'updateUnavailable'));
      });
    }));
    return;
  }

  const child = spawn(process.execPath, [updaterScript, tag], {
    cwd: rootDir,
    detached: true,
    stdio: 'ignore',
    windowsHide: true,
  });
  await /** @type {Promise<void>} */ (new Promise((resolve, reject) => {
    child.once('error', reject);
    child.once('spawn', () => {
      child.unref();
      resolve();
    });
  }));
}

/**
 * @param {object} [options]
 * @param {string} [options.version]
 * @param {string} [options.mode]
 * @param {string} [options.rootDir]
 * @param {string} [options.statusFile]
 * @param {string} [options.lockFile]
 * @param {() => ReturnType<typeof latestRelease>} [options.findRelease]
 * @param {typeof findGhExecutable} [options.findGh]
 * @param {typeof findSystemdRun} [options.findSystemdRunner]
 * @param {typeof spawnDetachedUpdater} [options.enqueue]
 * @param {() => boolean} [options.hasActiveWork]
 * @param {() => Promise<void>} [options.pause]
 * @param {() => number} [options.now]
 */
export async function createUpdates({
  version,
  mode = 'unmanaged',
  rootDir = '',
  statusFile = '',
  lockFile = '',
  findRelease = latestRelease,
  findGh = findGhExecutable,
  findSystemdRunner = findSystemdRun,
  enqueue = spawnDetachedUpdater,
  hasActiveWork = () => false,
  pause = () => delay(250, undefined, { ref: false }),
  now = Date.now,
} = {}) {
  version ??= JSON.parse(await readFile(packageFile, 'utf8')).version;
  if (!isVersion(version)) throw new Error('Invalid installed version');

  const normalizedMode = mode === 'systemd' || mode === 'managed' ? mode : 'unmanaged';
  let cached = null;
  let checkedAt = -Infinity;
  let checking = null;
  let submitting = false;
  let waiting = null;
  let draining = null;
  let workRequests = 0;

  function beginWork() {
    if (draining) {
      const blocked = error(409, 'updateDraining');
      blocked.message = t('update.draining');
      throw blocked;
    }
    workRequests++;
    return () => { workRequests--; };
  }

  const busy = () => workRequests > 0 || hasActiveWork();
  const writeJob = (target, phase, step) => writeUpdateStatus(statusFile, {
    version: target, phase, ...(step ? {step} : {}), at: now(),
  });

  const latest = () => {
    if (now() - checkedAt < 60000) return cached;
    if (!checking) {
      checking = Promise.resolve()
        .then(findRelease)
        .then(release => {
          cached = release;
          checkedAt = now();
          return release;
        })
        .finally(() => { checking = null; });
    }
    return checking;
  };

  const capability = async () => {
    if (normalizedMode === 'unmanaged' || !rootDir || !statusFile || !lockFile) {
      return { canInstall: false, unavailableReason: 'unmanaged', ghPath: null, systemdRunPath: null };
    }
    if (normalizedMode === 'systemd') {
      const systemdRunPath = await findSystemdRunner();
      if (!systemdRunPath) {
        return { canInstall: false, unavailableReason: 'unmanaged', ghPath: null, systemdRunPath: null };
      }
      const ghPath = await findGh();
      if (!ghPath) {
        return { canInstall: false, unavailableReason: 'missingGh', ghPath: null, systemdRunPath };
      }
      return { canInstall: true, unavailableReason: null, ghPath, systemdRunPath };
    }
    const ghPath = await findGh();
    if (!ghPath) {
      return { canInstall: false, unavailableReason: 'missingGh', ghPath: null, systemdRunPath: null };
    }
    return { canInstall: true, unavailableReason: null, ghPath, systemdRunPath: null };
  };

  const status = async ({ expire = true } = {}) => {
    if (!statusFile) return null;
    let saved;
    try { saved = JSON.parse(await readFile(statusFile, 'utf8')); }
    catch (err) {
      if (err.code === 'ENOENT') return null;
      throw err;
    }
    if (!['updating', 'succeeded', 'failed'].includes(saved?.phase) || !isVersion(saved.version) || !Number.isFinite(saved.at)) {
      return null;
    }
    const abandoned = saved.step === 'waiting' && waiting !== saved.version;
    const stale = expire && saved.phase === 'updating' && (saved.step === 'waiting'
      ? abandoned : now() - saved.at >= MAX_UPDATING_MS);
    const job = { phase: stale ? 'failed' : saved.phase, version: saved.version };
    if (UPDATE_STEPS.has(saved.step)) job.step = saved.step;
    return job;
  };

  async function releaseWhenFinished(target) {
    const startDeadline = now() + UPDATER_START_MS;
    let started = false;
    try {
      for (;;) {
        await pause();
        const lock = readLiveLock(lockFile);
        const job = await status({expire:false}).catch(() => null);
        if (job?.version === target && job.phase === 'succeeded') return;
        if (lock) {
          started = true;
          continue;
        }
        if (job?.version === target && job.phase === 'failed') return;
        if (started || now() >= startDeadline) {
          let release;
          try { release = acquireUpdateLock(lockFile, target); }
          catch {
            if (readLiveLock(lockFile)) continue;
            return;
          }
          try {
            const last = await status({expire:false}).catch(() => null);
            if (last?.version === target && last.phase === 'updating') writeJob(target, 'failed');
          } finally {
            release();
          }
          return;
        }
      }
    } finally {
      if (draining === target) draining = null;
    }
  }

  async function launch(target, args) {
    draining = target;
    try {
      writeJob(target, 'updating', 'downloading');
      await enqueue(args);
    } catch (err) {
      if (readLiveLock(lockFile)) {
        void releaseWhenFinished(target).catch(() => {});
        throw error(409, 'updateBusy');
      }
      draining = null;
      try { writeJob(target, 'failed'); } catch {}
      throw err;
    }
    void releaseWhenFinished(target).catch(() => {});
  }

  async function launchWhenIdle(target, args) {
    try {
      while (busy()) await pause();
      if (readLiveLock(lockFile)) return;
      await launch(target, args);
    } catch {
      if (!readLiveLock(lockFile)) {
        try { writeJob(target, 'failed'); } catch {}
      }
    } finally {
      waiting = null;
    }
  }

  if (normalizedMode !== 'unmanaged' && readLiveLock(lockFile)) {
    const job = await status().catch(() => null);
    if (job?.phase === 'updating') {
      draining = job.version;
      void releaseWhenFinished(job.version).catch(() => {});
    }
  }

  const state = async () => {
    const cap = await capability();
    return {
      version,
      mode: normalizedMode,
      canInstall: cap.canInstall,
      unavailableReason: cap.unavailableReason,
      job: await status(),
    };
  };

  return {
    state,
    beginWork,
    async check() {
      const release = await latest();
      const newer = Boolean(release && isNewer(release.version, version));
      return {
        ...await state(),
        latest: release?.version ?? null,
        newer,
        canUpdate: newer && Boolean(release?.files),
        url: release?.url ?? null,
      };
    },
    async install(target) {
      if (!isNewer(target, version)) throw error(409, 'updateVersionChanged');
      if (submitting || waiting || draining) throw error(409, 'updateBusy');
      submitting = true;
      try {
        const cap = await capability();
        if (!cap.canInstall) throw error(503, cap.unavailableReason === 'missingGh' ? 'updateMissingGh' : 'updateUnavailable');
        if (readLiveLock(lockFile) || (await status())?.phase === 'updating') throw error(409, 'updateBusy');
        const release = await latest();
        if (!release?.files || release.version !== target) throw error(409, 'updateVersionChanged');
        const args = {
          tag: release.tag,
          mode: normalizedMode,
          rootDir,
          systemdRunPath: cap.systemdRunPath,
        };
        if (busy()) {
          writeJob(target, 'updating', 'waiting');
          waiting = target;
          void launchWhenIdle(target, args);
          return { version: target, phase: 'updating', step: 'waiting' };
        }
        await launch(target, args);
        return { version: target, phase: 'updating', step: 'downloading' };
      } finally {
        submitting = false;
      }
    },
  };
}
