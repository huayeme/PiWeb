#!/usr/bin/env node
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  loadInstanceConfig,
  readActiveRelease,
  resolveAppRoot,
} from '../core/instance-config.mjs';
import { isEntrypoint } from '../core/instance-paths.mjs';
import { renameSyncWithRetry } from '../core/json-store.mjs';
import { acquirePidLock, readPidLock } from '../core/process-lock.mjs';
import { HOST_SERVER_LOG_PREFIX } from './setup-output.mjs';

const THIS_FILE = fileURLToPath(import.meta.url);
const DIR = path.dirname(THIS_FILE);
const APP_DIR = path.dirname(DIR);
const SHUTDOWN_TIMEOUT_MS = 6_000;
const POLL_INTERVAL_MS = 250;
const MAX_LOG_BYTES = 5 * 1024 * 1024;
const CRASH_RESET_MS = 30_000;
const MAX_BACKOFF_MS = 30_000;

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

export function readHostLock(hostLockFile) {
  return readPidLock(hostLockFile);
}

export function acquireHostLock(hostLockFile, meta = {}) {
  return acquirePidLock(hostLockFile, meta, {
    onBusy: () => null,
    onFailure: () => null,
  });
}

function createRotatingLog(logFile, maxBytes = MAX_LOG_BYTES) {
  if (!logFile) return { write: () => {}, close: () => {} };
  let dirReady = false;
  let currentBytes = -1;
  let fd = null;

  const ensureOpen = () => {
    if (fd !== null) return true;
    try {
      if (!dirReady) {
        fs.mkdirSync(path.dirname(logFile), { recursive: true, mode: 0o700 });
        dirReady = true;
      }
      if (currentBytes < 0) {
        try { currentBytes = fs.statSync(logFile).size; }
        catch { currentBytes = 0; }
      }
      fd = fs.openSync(logFile, 'a', 0o600);
      return true;
    } catch {
      return false;
    }
  };

  const close = () => {
    if (fd !== null) {
      try { fs.closeSync(fd); } catch {}
      fd = null;
    }
  };

  const rotate = () => {
    close();
    try {
      fs.rmSync(`${logFile}.1`, { force: true });
      renameSyncWithRetry(logFile, `${logFile}.1`);
    } catch {}
    currentBytes = 0;
  };

  const write = chunk => {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk), 'utf8');
    if (!buffer.length) return;
    if (!ensureOpen()) return;
    if (currentBytes >= maxBytes) {
      rotate();
      if (!ensureOpen()) return;
    }
    try {
      fs.writeSync(fd, buffer);
      currentBytes += buffer.length;
    } catch {
      close();
    }
  };

  return { write, close };
}

export function startServiceHost({
  rootDir = resolveAppRoot(APP_DIR),
  env = process.env,
  execPath = process.execPath,
  pollMs = POLL_INTERVAL_MS,
  shutdownTimeoutMs = SHUTDOWN_TIMEOUT_MS,
  restartBackoffMs = 1_000,
  logFile = undefined,
  onExit = code => process.exit(code),
} = {}) {
  const root = path.resolve(rootDir);
  const initialConfig = loadInstanceConfig(root);
  const {
    hostLockFile,
    restartNonceFile,
    stopNonceFile,
    serviceLogFile,
  } = initialConfig.paths;
  const effectiveLogFile = logFile === undefined ? serviceLogFile : logFile;

  const releaseHostLock = acquireHostLock(hostLockFile, { rootDir: root, hostScript: THIS_FILE });
  if (!releaseHostLock) {
    onExit(0);
    return { shutdown: () => {}, getChild: () => null, duplicate: true };
  }

  const logWriter = createRotatingLog(effectiveLogFile);
  let lastRestartNonce = readNonce(restartNonceFile);
  let lastStopNonce = readNonce(stopNonceFile);
  let child = null;
  let killTimer = null;
  let backoffTimer = null;
  let restartRequested = false;
  let shuttingDown = false;
  let childStartedAt = 0;
  let consecutiveCrashes = 0;

  const clearKillTimer = () => {
    if (killTimer) {
      clearTimeout(killTimer);
      killTimer = null;
    }
  };
  const clearBackoffTimer = () => {
    if (backoffTimer) {
      clearTimeout(backoffTimer);
      backoffTimer = null;
    }
  };

  const finishHost = code => {
    stopWatcher();
    clearKillTimer();
    clearBackoffTimer();
    logWriter.close();
    releaseHostLock();
    onExit(code);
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
    clearBackoffTimer();
    const entry = resolveLaunchEntry(root);
    childStartedAt = Date.now();
    const usePipe = Boolean(effectiveLogFile);
    const next = spawn(execPath, [entry.serverScript], {
      cwd: root,
      stdio: usePipe ? ['ignore', 'pipe', 'pipe', 'ipc'] : ['ignore', 'inherit', 'inherit', 'ipc'],
      windowsHide: true,
      env,
    });
    child = next;
    if (usePipe) {
      if (next.pid) logWriter.write(`\n${HOST_SERVER_LOG_PREFIX}${next.pid}\n`);
      next.stdout?.on('data', chunk => logWriter.write(chunk));
      next.stderr?.on('data', chunk => logWriter.write(chunk));
    }
    next.once('error', error => {
      const line = `[PiWeb host] Failed to launch server (${entry.serverScript}): ${error.message}\n`;
      if (usePipe) logWriter.write(line);
      else console.error(line.trimEnd());
    });
    next.once('exit', (code, signal) => {
      if (child !== next) return;
      child = null;
      clearKillTimer();
      if (shuttingDown) {
        finishHost(0);
        return;
      }
      if (restartRequested) {
        restartRequested = false;
        consecutiveCrashes = 0;
        spawnServer();
        return;
      }
      if (Date.now() - childStartedAt >= CRASH_RESET_MS) {
        consecutiveCrashes = 0;
      }
      const delay = Math.min(restartBackoffMs * (2 ** consecutiveCrashes), MAX_BACKOFF_MS);
      consecutiveCrashes++;
      logWriter.write(`[PiWeb host] Server exited unexpectedly (${signal ?? code}); restarting in ${delay}ms...\n`);
      backoffTimer = setTimeout(() => {
        backoffTimer = null;
        if (!shuttingDown && !child) spawnServer();
      }, delay);
      backoffTimer.unref?.();
    });
  };

  const watcher = setInterval(() => {
    if (shuttingDown) return;
    const nextStopNonce = readNonce(stopNonceFile);
    if (nextStopNonce && nextStopNonce !== lastStopNonce) {
      lastStopNonce = nextStopNonce;
      shutdown();
      return;
    }
    const nextRestartNonce = readNonce(restartNonceFile);
    if (nextRestartNonce && nextRestartNonce !== lastRestartNonce) {
      lastRestartNonce = nextRestartNonce;
      clearBackoffTimer();
      if (child && child.exitCode === null && child.signalCode === null) {
        restartRequested = true;
        requestChildShutdown();
      } else {
        restartRequested = false;
        consecutiveCrashes = 0;
        spawnServer();
      }
    }
  }, pollMs);

  const stopWatcher = () => clearInterval(watcher);

  const shutdown = () => {
    if (shuttingDown) return;
    shuttingDown = true;
    clearBackoffTimer();
    stopWatcher();
    if (!child || child.exitCode !== null || child.signalCode !== null) {
      finishHost(0);
      return;
    }
    requestChildShutdown();
  };

  spawnServer();
  return { shutdown, getChild: () => child, duplicate: false };
}

if (isEntrypoint(import.meta.url)) {
  if (process.argv.length !== 2) throw new Error('Configure PiWeb in piweb.config.json.');
  const host = startServiceHost();
  process.once('SIGINT', () => host.shutdown());
  process.once('SIGTERM', () => host.shutdown());
}
