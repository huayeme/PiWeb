import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { isProcessAlive } from '../../core/instance-config.mjs';
import { isNewer, isVersion, latestRelease } from './releases.mjs';
import { findGhExecutable, findSystemdRun, writeUpdateStatus } from './updater.mjs';

const packageFile = new URL('../../package.json', import.meta.url);
const updaterScript = fileURLToPath(new URL('./updater.mjs', import.meta.url));
const MAX_UPDATING_MS = 35 * 60 * 1000;
const UPDATE_STEPS = new Set(['downloading', 'verifying', 'installing', 'restarting']);
const error = (status, code) => Object.assign(new Error(code), { status, code });

function readLiveLock(lockFile) {
  if (!lockFile) return null;
  try {
    const parsed = JSON.parse(fs.readFileSync(lockFile, 'utf8'));
    if (parsed && isProcessAlive(parsed.pid)) return parsed;
  } catch {}
  return null;
}

export async function spawnDetachedUpdater({
  tag,
  current,
  mode,
  rootDir,
  dataDir,
  statusFile,
  lockFile,
  restartNonceFile,
  host,
  port,
  systemdRunPath,
}) {
  const updaterEnv = {
    ...process.env,
    PIWEB_UPDATE_TARGET_TAG: tag,
    PIWEB_UPDATE_CURRENT_VERSION: current,
    PIWEB_UPDATE_ROOT: rootDir,
    PIWEB_UPDATE_DATA_DIR: dataDir,
    PIWEB_UPDATE_STATUS_FILE: statusFile,
    PIWEB_UPDATE_LOCK_FILE: lockFile,
    PIWEB_UPDATE_RESTART_NONCE_FILE: restartNonceFile,
    PIWEB_UPDATE_MODE: mode,
    PIWEB_UPDATE_HOST: String(host),
    PIWEB_UPDATE_PORT: String(port),
    PIWEB_UPDATE_OLD_PID: String(process.pid),
  };

  if (mode === 'systemd') {
    const systemdRun = systemdRunPath || await findSystemdRun();
    if (!systemdRun) throw error(503, 'updateUnavailable');
    const unit = `piweb-update-${crypto.randomBytes(4).toString('hex')}`;
    await new Promise((resolve, reject) => {
      const child = spawn(systemdRun, [
        '--user',
        '--quiet',
        '--collect',
        '--no-block',
        `--unit=${unit}`,
        `--property=WorkingDirectory=${rootDir}`,
        '--property=RuntimeMaxSec=30min',
        process.execPath,
        updaterScript,
      ], {
        cwd: rootDir,
        env: updaterEnv,
        stdio: 'ignore',
      });
      child.once('error', reject);
      child.once('exit', code => {
        if (code === 0) resolve();
        else reject(error(503, 'updateUnavailable'));
      });
    });
    return;
  }

  const child = spawn(process.execPath, [updaterScript], {
    cwd: rootDir,
    env: updaterEnv,
    detached: true,
    stdio: 'ignore',
    windowsHide: true,
  });
  await new Promise((resolve, reject) => {
    child.once('error', reject);
    child.once('spawn', () => {
      child.unref();
      resolve();
    });
  });
}

export async function createUpdates({
  version,
  mode = process.env.PIWEB_UPDATE_MODE || 'unmanaged',
  rootDir = '',
  dataDir = '',
  statusFile = '',
  lockFile = '',
  restartNonceFile = '',
  host = '127.0.0.1',
  port = 5599,
  getPort = () => port,
  findRelease = latestRelease,
  findGh = findGhExecutable,
  findSystemdRunner = findSystemdRun,
  enqueue = spawnDetachedUpdater,
  now = Date.now,
} = {}) {
  version ??= JSON.parse(await readFile(packageFile, 'utf8')).version;
  if (!isVersion(version)) throw new Error('Invalid installed version');

  const normalizedMode = mode === 'systemd' || mode === 'supervisor' ? mode : 'unmanaged';
  let cached = null;
  let checkedAt = -Infinity;
  let checking = null;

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
    if (normalizedMode === 'unmanaged' || !rootDir || !dataDir || !statusFile || !lockFile) {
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

  const status = async () => {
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
    const stale = saved.phase === 'updating' && now() - saved.at >= MAX_UPDATING_MS;
    const job = { phase: stale ? 'failed' : saved.phase, version: saved.version };
    if (UPDATE_STEPS.has(saved.step)) job.step = saved.step;
    return job;
  };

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
      const cap = await capability();
      if (!cap.canInstall) throw error(503, cap.unavailableReason === 'missingGh' ? 'updateMissingGh' : 'updateUnavailable');
      if (readLiveLock(lockFile) || (await status())?.phase === 'updating') throw error(409, 'updateBusy');
      const release = await latest();
      if (!release?.files || release.version !== target) throw error(409, 'updateVersionChanged');

      const initialJob = { version: target, phase: 'updating', step: 'downloading', at: now() };
      writeUpdateStatus(statusFile, initialJob);
      try {
        await enqueue({
          tag: release.tag,
          current: version,
          mode: normalizedMode,
          rootDir,
          dataDir,
          statusFile,
          lockFile,
          restartNonceFile,
          host,
          port: getPort(),
          systemdRunPath: cap.systemdRunPath,
        });
      } catch (err) {
        if (readLiveLock(lockFile)) throw error(409, 'updateBusy');
        try { writeUpdateStatus(statusFile, { version: target, phase: 'failed', at: now() }); } catch {}
        throw err;
      }
      return { version: target, phase: 'updating', step: 'downloading' };
    },
  };
}
