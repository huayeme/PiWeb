import fs from 'node:fs/promises';
import path from 'node:path';

export const DEFAULT_UPLOAD_MAX_AGE_MS = 24 * 60 * 60_000;
export const DEFAULT_PART_MAX_AGE_MS = 60 * 60_000;

export async function sweepUploads(directory, {
  now = Date.now,
  maxAgeMs = DEFAULT_UPLOAD_MAX_AGE_MS,
  partMaxAgeMs = DEFAULT_PART_MAX_AGE_MS,
} = {}) {
  let names;
  try {
    names = await fs.readdir(directory);
  } catch (error) {
    if (error.code === 'ENOENT') return { removed: 0, remaining: 0, remainingBytes: 0 };
    throw error;
  }
  const current = now();
  let removed = 0;
  let remaining = 0;
  let remainingBytes = 0;
  for (const name of names) {
    const file = path.join(directory, name);
    let stat;
    try {
      stat = await fs.lstat(file);
    } catch (error) {
      if (error.code === 'ENOENT') continue;
      throw error;
    }
    if (!stat.isFile()) continue;
    const limit = name.endsWith('.part') ? partMaxAgeMs : maxAgeMs;
    if (current - stat.mtimeMs >= limit) {
      try {
        await fs.rm(file, { force: true });
        removed++;
      } catch (error) {
        if (error.code !== 'ENOENT') throw error;
      }
    } else {
      remaining++;
      remainingBytes += stat.size;
    }
  }
  return { removed, remaining, remainingBytes };
}

export async function inspectUploads(directory) {
  let names;
  try {
    names = await fs.readdir(directory);
  } catch (error) {
    if (error.code === 'ENOENT') return { count: 0, bytes: 0 };
    throw error;
  }
  let count = 0;
  let bytes = 0;
  for (const name of names) {
    try {
      const stat = await fs.lstat(path.join(directory, name));
      if (!stat.isFile()) continue;
      count++;
      bytes += stat.size;
    } catch {}
  }
  return { count, bytes };
}
