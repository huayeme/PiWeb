import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';

const TRANSIENT_RENAME_CODES = new Set(['EPERM', 'EBUSY', 'EACCES']);
const sleepBuffer = new Int32Array(new SharedArrayBuffer(4));

const resolveFallback = fallback => (typeof fallback === 'function' ? fallback() : fallback);

function sleepSync(ms) {
  Atomics.wait(sleepBuffer, 0, 0, ms);
}

export function renameSyncWithRetry(src, dest, { retries = 4, rename = fs.renameSync } = {}) {
  for (let attempt = 0; ; attempt++) {
    try {
      rename(src, dest);
      return;
    } catch (error) {
      if (attempt >= retries || !TRANSIENT_RENAME_CODES.has(error?.code)) throw error;
      sleepSync(10 * (2 ** attempt));
    }
  }
}

async function renameAsyncWithRetry(src, dest, retries = 4) {
  for (let attempt = 0; ; attempt++) {
    try {
      await fsp.rename(src, dest);
      return;
    } catch (error) {
      if (attempt >= retries || !TRANSIENT_RENAME_CODES.has(error?.code)) throw error;
      await new Promise(resolve => setTimeout(resolve, 10 * (2 ** attempt)));
    }
  }
}

export async function removeDirWithRetries(dir, { retries = 5, delayMs = 400 } = {}) {
  for (let attempt = 0; attempt < retries; attempt++) {
    try {
      await fsp.rm(dir, { recursive: true, force: true });
      return;
    } catch {
      await new Promise(resolve => setTimeout(resolve, delayMs));
    }
  }
}

export function readJsonFile(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT') return resolveFallback(fallback);
    throw error;
  }
}

export function writeTextFileAtomic(file, text, { mode = 0o600, beforeReplace = () => {} } = {}) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temporary = `${file}.${crypto.randomUUID()}.tmp`;
  try {
    fs.writeFileSync(temporary, text, { flag: 'wx', mode });
    beforeReplace();
    renameSyncWithRetry(temporary, file);
  } finally {
    fs.rmSync(temporary, { force: true });
  }
}

export function writeJsonFileAtomic(file, value, { mode = 0o600, indent = 0, trailingNewline = true } = {}) {
  const text = JSON.stringify(value, null, indent || undefined) + (trailingNewline ? '\n' : '');
  writeTextFileAtomic(file, text, { mode });
}

export async function readJsonFileAsync(file, fallback) {
  try {
    return JSON.parse(await fsp.readFile(file, 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT') return resolveFallback(fallback);
    throw error;
  }
}

export async function writeJsonFileAtomicAsync(file, value, { mode = 0o600, indent = 0, trailingNewline = false } = {}) {
  await fsp.mkdir(path.dirname(file), { recursive: true });
  const temporary = `${file}.${crypto.randomUUID()}.tmp`;
  const text = JSON.stringify(value, null, indent || undefined) + (trailingNewline ? '\n' : '');
  try {
    await fsp.writeFile(temporary, text, { flag: 'wx', mode });
    await renameAsyncWithRetry(temporary, file);
  } finally {
    await fsp.rm(temporary, { force: true });
  }
}

export function createJsonStore({
  file,
  fallback,
  validate = value => value,
  mode = 0o600,
  indent = 0,
  trailingNewline = false,
  onError = null,
}) {
  let queue = Promise.resolve();
  let cached = null;
  let loaded = false;

  async function loadFromDisk() {
    const raw = await readJsonFileAsync(file, fallback);
    const value = validate(raw);
    cached = structuredClone(value);
    loaded = true;
    return structuredClone(cached);
  }

  async function read() {
    await queue;
    if (loaded) return structuredClone(cached);
    try {
      return await loadFromDisk();
    } catch (error) {
      onError?.(error);
      throw error;
    }
  }

  function update(mutator) {
    const task = queue.then(async () => {
      const current = loaded ? structuredClone(cached) : await loadFromDisk();
      const next = await mutator(current);
      const validated = validate(next);
      await writeJsonFileAtomicAsync(file, validated, { mode, indent, trailingNewline });
      cached = structuredClone(validated);
      loaded = true;
      return structuredClone(cached);
    });
    queue = task.catch(error => { onError?.(error); });
    return task;
  }

  function invalidate() {
    loaded = false;
    cached = null;
  }

  return Object.freeze({ read, update, invalidate });
}

export function createSyncJsonStore({
  file,
  fallback,
  validate = value => value,
  mode = 0o600,
  indent = 0,
  trailingNewline = true,
  onError = null,
}) {
  let cached = null;
  let loaded = false;

  function read() {
    if (loaded) return structuredClone(cached);
    try {
      const raw = readJsonFile(file, fallback);
      cached = structuredClone(validate(raw));
      loaded = true;
      return structuredClone(cached);
    } catch (error) {
      onError?.(error);
      throw error;
    }
  }

  function write(value) {
    try {
      const validated = validate(value);
      writeJsonFileAtomic(file, validated, { mode, indent, trailingNewline });
      cached = structuredClone(validated);
      loaded = true;
      return structuredClone(cached);
    } catch (error) {
      onError?.(error);
      throw error;
    }
  }

  function invalidate() {
    loaded = false;
    cached = null;
  }

  return Object.freeze({ read, write, invalidate });
}
