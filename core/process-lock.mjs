import fs from 'node:fs';
import path from 'node:path';

export function isProcessAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code === 'EPERM';
  }
}

export function readPidLock(lockFile) {
  if (!lockFile) return null;
  try {
    const parsed = JSON.parse(fs.readFileSync(lockFile, 'utf8'));
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    return { ...parsed, alive: isProcessAlive(parsed.pid) };
  } catch {
    return null;
  }
}

/**
 * Acquire an exclusive JSON PID lockfile with stale-PID recovery.
 *
 * @param {string} lockFile
 * @param {Record<string, unknown>} [meta]
 * @param {{
 *   mode?: number,
 *   dirMode?: number,
 *   onBusy?: (existing: Record<string, any>) => any,
 *   onFailure?: () => any,
 * }} [options]
 * @returns {(() => void) | null}
 */
export function acquirePidLock(lockFile, meta = {}, {
  mode = 0o600,
  dirMode = 0o700,
  onBusy = existing => {
    throw new Error(`Lock ${lockFile} is already held by live PID ${existing.pid}.`);
  },
  onFailure = () => {
    throw new Error(`Failed to acquire lock ${lockFile}. Please try again.`);
  },
} = {}) {
  fs.mkdirSync(path.dirname(lockFile), { recursive: true, mode: dirMode });
  const payload = JSON.stringify({ pid: process.pid, ...meta, startedAt: new Date().toISOString() }) + '\n';

  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      fs.writeFileSync(lockFile, payload, { flag: 'wx', mode });
      let released = false;
      return () => {
        if (released) return;
        released = true;
        try {
          const saved = JSON.parse(fs.readFileSync(lockFile, 'utf8'));
          if (saved?.pid === process.pid) fs.rmSync(lockFile, { force: true });
        } catch {}
      };
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
      const existing = readPidLock(lockFile);
      if (existing?.alive) {
        return onBusy(existing);
      }
      fs.rmSync(lockFile, { force: true });
    }
  }
  return onFailure();
}
