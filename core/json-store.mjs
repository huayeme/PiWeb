import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';

const resolveFallback = fallback => (typeof fallback === 'function' ? fallback() : fallback);

export function readJsonFile(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT') return resolveFallback(fallback);
    throw error;
  }
}

export function writeJsonFileAtomic(file, value, { mode = 0o600, indent = 0, trailingNewline = true } = {}) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temporary = `${file}.${crypto.randomUUID()}.tmp`;
  const text = JSON.stringify(value, null, indent || undefined) + (trailingNewline ? '\n' : '');
  try {
    fs.writeFileSync(temporary, text, { flag: 'wx', mode });
    fs.renameSync(temporary, file);
  } finally {
    fs.rmSync(temporary, { force: true });
  }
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
    await fsp.rename(temporary, file);
  } finally {
    await fsp.rm(temporary, { force: true });
  }
}
