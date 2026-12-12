#!/usr/bin/env node
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  isProcessAlive,
  loadInstanceConfig,
  readActiveRelease,
  resolveAppRoot,
} from './core/instance-config.mjs';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const MAX_UPDATING_MS = 35 * 60 * 1000;
const SHUTDOWN_TIMEOUT_MS = 6_000;
const POLL_INTERVAL_MS = 250;

export function resolveLaunchEntry(rootDir) {
  const root = path.resolve(rootDir);
  const active = readActiveRelease(root);
  if (active) {
    return {
      appDir: active.dir,
      serverScript: path.join(active.dir, 'server.mjs'),
      release: active.rel,
    };
  }
  return {
    appDir: root,
    serverScript: path.join(root, 'server.mjs'),
    release: null,
  };
}

function readNonce(file) {
  try { return fs.readFileSync(file, 'utf8').trim(); }
  catch { return ''; }
}

function isUpdateInProgress(statusFile, lockFile, now = Date.now) {
  try {
    const lock = JSON.parse(fs.readFileSync(lockFile, 'utf8'));
    if (lock && isProcessAlive(lock.pid)) return true;
  } catch {}
  try {
    const status = JSON.parse(fs.readFileSync(statusFile, 'utf8'));
    if (status?.phase === 'updating' && Number.isFinite(status.at) && now() - status.at < MAX_UPDATING_MS) {
      return true;
    }
  } catch {}
  return false;
}

export function startSupervisor({
  rootDir = resolveAppRoot(DIR),
  argv = [],
  env = process.env,
  execPath = process.execPath,
  pollMs = POLL_INTERVAL_MS,
  shutdownTimeoutMs = SHUTDOWN_TIMEOUT_MS,
  onExit = code => process.exit(code),
} = {}) {
  const root = path.resolve(rootDir);
  const initialEntry = resolveLaunchEntry(root);
  const initialConfig = loadInstanceConfig(initialEntry.appDir, { env: { ...env, PIWEB_ROOT: root } });
  const { restartNonceFile, updateStatusFile, updateLockFile } = initialConfig.paths;

  let lastNonce = readNonce(restartNonceFile);
  let child = null;
  let killTimer = null;
  let restartRequested = false;
  let shuttingDown = false;
  let waitingForUpdate = false;
  let lastExitCode = 1;

  const clearKillTimer = () => {
    if (killTimer) {
      clearTimeout(killTimer);
      killTimer = null;
    }
  };

  const requestChildShutdown = () => {
    if (!child || child.exitCode !== null || child.signalCode !== null) return;
    let sent = false;
    try {
      if (child.connected) {
        child.send({ type: 'piweb:shutdown' });
        sent = true;
      }
    } catch {}
    if (!sent) {
      try { child.kill('SIGTERM'); } catch {}
    }
    clearKillTimer();
    const target = child;
    killTimer = setTimeout(() => {
      if (target && target.exitCode === null && target.signalCode === null) {
        try { target.kill('SIGKILL'); } catch {}
      }
    }, shutdownTimeoutMs);
    killTimer.unref?.();
  };

  const spawnServer = () => {
    if (shuttingDown) return;
    waitingForUpdate = false;
    const entry = resolveLaunchEntry(root);
    const next = spawn(execPath, [entry.serverScript, ...argv], {
      cwd: root,
      stdio: ['inherit', 'inherit', 'inherit', 'ipc'],
      env: {
        ...env,
        PIWEB_ROOT: root,
        PIWEB_UPDATE_MODE: 'supervisor',
        PIWEB_SUPERVISOR_PID: String(process.pid),
      },
    });
    child = next;
    next.once('error', error => {
      console.error(`[PiWeb] Failed to launch server (${entry.serverScript}):`, error.message);
    });
    next.once('exit', (code, signal) => {
      if (child !== next) return;
      child = null;
      clearKillTimer();
      lastExitCode = typeof code === 'number' ? code : (signal ? 1 : 0);
      if (shuttingDown) {
        stopWatcher();
        onExit(0);
        return;
      }
      if (restartRequested) {
        restartRequested = false;
        spawnServer();
        return;
      }
      if (isUpdateInProgress(updateStatusFile, updateLockFile)) {
        waitingForUpdate = true;
        console.error(`[PiWeb] Server exited (${signal ?? code}) during update; awaiting updater restart/rollback...`);
        return;
      }
      stopWatcher();
      onExit(lastExitCode);
    });
  };

  const watcher = setInterval(() => {
    if (shuttingDown) return;
    const nextNonce = readNonce(restartNonceFile);
    if (nextNonce && nextNonce !== lastNonce) {
      lastNonce = nextNonce;
      if (child && child.exitCode === null && child.signalCode === null) {
        restartRequested = true;
        requestChildShutdown();
      } else {
        restartRequested = false;
        spawnServer();
      }
      return;
    }
    if (waitingForUpdate && !child && !isUpdateInProgress(updateStatusFile, updateLockFile)) {
      stopWatcher();
      onExit(lastExitCode);
    }
  }, pollMs);

  const stopWatcher = () => clearInterval(watcher);

  const shutdown = () => {
    if (shuttingDown) return;
    shuttingDown = true;
    stopWatcher();
    if (!child || child.exitCode !== null || child.signalCode !== null) {
      onExit(0);
      return;
    }
    requestChildShutdown();
  };

  spawnServer();
  return { shutdown, getChild: () => child };
}

const isEntrypoint = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isEntrypoint) {
  const supervisor = startSupervisor({
    rootDir: resolveAppRoot(DIR),
    argv: process.argv.slice(2),
  });
  process.once('SIGINT', () => supervisor.shutdown());
  process.once('SIGTERM', () => supervisor.shutdown());
}
