import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const TRANSIENT_RENAME_CODES = new Set(['EPERM', 'EBUSY', 'EACCES']);
const sleepBuffer = new Int32Array(new SharedArrayBuffer(4));

function renameSyncWithRetry(src, dest, retries = 4) {
  for (let attempt = 0; ; attempt++) {
    try {
      fs.renameSync(src, dest);
      return;
    } catch (error) {
      if (attempt >= retries || !TRANSIENT_RENAME_CODES.has(error?.code)) throw error;
      Atomics.wait(sleepBuffer, 0, 0, 10 * (2 ** attempt));
    }
  }
}

export function writeJsonAtomic(file, value, { mode = 0o600 } = {}) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temporary = `${file}.${crypto.randomUUID()}.tmp`;
  const text = JSON.stringify(value);
  try {
    fs.writeFileSync(temporary, text, { flag: 'wx', mode });
    renameSyncWithRetry(temporary, file);
  } finally {
    fs.rmSync(temporary, { force: true });
  }
}
