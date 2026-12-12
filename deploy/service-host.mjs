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
} from '../core/instance-config.mjs';
import { renameSyncWithRetry } from '../core/json-store.mjs';

const THIS_FILE = fileURLToPath(import.meta.url);
const DIR = path.dirname(THIS_FILE);
const APP_DIR = path.dirname(DIR);
const MAX_UPDATING_MS = 35 * 60 * 1000;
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
  try {
    const parsed = JSON.parse(fs.readFileSync(hostLockFile, 'utf8'));
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    return { ...parsed, alive: isProcessAlive(parsed.pid) };
  } catch {
    return null;
  }
}

export function acquireHostLock(hostLockFile, meta = {}) {
  fs.mkdirSync(path.dirname(hostLockFile), { recursive: true, mode: 0o700 });
  const payload = JSON.stringify({ pid: process.pid, ...meta, startedAt: new Date().toISOString() }) + '\n';
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      fs.writeFileSync(hostLockFile, payload, { flag: 'wx', mode: 0o600 });
      let released = false;
      return () => {
        if (released) return;
        released = true;
        try {
          const saved = JSON.parse(fs.readFileSync(hostLockFile, 'utf8'));
          if (saved?.pid === process.pid) fs.rmSync(hostLockFile, { force: true });
        } catch {}
      };
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
      const existing = readHostLock(hostLockFile);
      if (existing && existing.pid !== process.pid && existing.alive) {
        return null;
      }
      fs.rmSync(hostLockFile, { force: true });
    }
  }
  return null;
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

function appendLog(logFile, chunk) {
  if (!logFile) return;
  try {
    fs.mkdirSync(path.dirname(logFile), { recursive: true, mode: 0o700 });
    try {
      const stat = fs.statSync(logFile);
      if (stat.size >= MAX_LOG_BYTES) {
        fs.rmSync(`${logFile}.1`, { force: true });
        renameSyncWithRetry(logFile, `${logFile}.1`);
      }
    } catch {}
    fs.appendFileSync(logFile, chunk);
  } catch {}
}

export function startServiceHost({
  rootDir = resolveAppRoot(APP_DIR),
  argv = [],
  env = process.env,
  execPath = process.execPath,
  pollMs = POLL_INTERVAL_MS,
  shutdownTimeoutMs = SHUTDOWN_TIMEOUT_MS,
  restartBackoffMs = 1_000,
  logFile = undefined,
  onExit = code => process.exit(code),
} = {}) {
  const root = path.resolve(rootDir);
  const initialEntry = resolveLaunchEntry(root);
  const initialConfig = loadInstanceConfig(initialEntry.appDir, { env: { ...env, PIWEB_ROOT: root } });
  const {
    hostLockFile,
    restartNonceFile,
    stopNonceFile,
    updateStatusFile,
    updateLockFile,
    serviceLogFile,
  } = initialConfig.paths;
  const effectiveLogFile = logFile === undefined ? serviceLogFile : logFile;

  const releaseHostLock = acquireHostLock(hostLockFile, { rootDir: root, hostScript: THIS_FILE });
  if (!releaseHostLock) {
    onExit(0);
    return { shutdown: () => {}, getChild: () => null, duplicate: true };
  }

  let lastRestartNonce = readNonce(restartNonceFile);
  let lastStopNonce = readNonce(stopNonceFile);
  let child = null;
  let killTimer = null;
  let backoffTimer = null;
  let restartRequested = false;
  let shuttingDown = false;
  let waitingForUpdate = false;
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
    waitingForUpdate = false;
    const entry = resolveLaunchEntry(root);
    childStartedAt = Date.now();
    const usePipe = Boolean(effectiveLogFile);
    const next = spawn(execPath, [entry.serverScript, ...argv], {
      cwd: root,
      stdio: usePipe ? ['ignore', 'pipe', 'pipe', 'ipc'] : ['ignore', 'inherit', 'inherit', 'ipc'],
      windowsHide: true,
      env: {
        ...env,
        PIWEB_ROOT: root,
        PIWEB_UPDATE_MODE: 'managed',
        PIWEB_HOST_PID: String(process.pid),
      },
    });
    child = next;
    if (usePipe) {
      next.stdout?.on('data', chunk => appendLog(effectiveLogFile, chunk));
      next.stderr?.on('data', chunk => appendLog(effectiveLogFile, chunk));
    }
    next.once('error', error => {
      const line = `[PiWeb host] Failed to launch server (${entry.serverScript}): ${error.message}\n`;
      if (usePipe) appendLog(effectiveLogFile, line);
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
      if (isUpdateInProgress(updateStatusFile, updateLockFile)) {
        waitingForUpdate = true;
        appendLog(effectiveLogFile, `[PiWeb host] Server exited (${signal ?? code}) during update; awaiting updater...\n`);
        return;
      }
      if (Date.now() - childStartedAt >= CRASH_RESET_MS) {
        consecutiveCrashes = 0;
      }
      const delay = Math.min(restartBackoffMs * (2 ** consecutiveCrashes), MAX_BACKOFF_MS);
      consecutiveCrashes++;
      appendLog(effectiveLogFile, `[PiWeb host] Server exited unexpectedly (${signal ?? code}); restarting in ${delay}ms...\n`);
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
      return;
    }
    if (waitingForUpdate && !child && !isUpdateInProgress(updateStatusFile, updateLockFile)) {
      waitingForUpdate = false;
      consecutiveCrashes = 0;
      spawnServer();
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

function parseRootArg(args) {
  let rootDir = resolveAppRoot(APP_DIR);
  const rest = [];
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === '--root' && args[i + 1]) {
      rootDir = path.resolve(args[++i]);
    } else if (arg.startsWith('--root=')) {
      rootDir = path.resolve(arg.slice('--root='.length));
    } else {
      rest.push(arg);
    }
  }
  return { rootDir, rest };
}

const isEntrypoint = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isEntrypoint) {
  const { rootDir, rest } = parseRootArg(process.argv.slice(2));
  const host = startServiceHost({ rootDir, argv: rest });
  process.once('SIGINT', () => host.shutdown());
  process.once('SIGTERM', () => host.shutdown());
}
