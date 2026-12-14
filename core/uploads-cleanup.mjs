import fs from 'node:fs/promises';
import path from 'node:path';

export const DEFAULT_UPLOAD_MAX_AGE_MS = 7 * 24 * 60 * 60_000;
export const DEFAULT_UPLOAD_CAPACITY = 10_000_000_000;
export const DEFAULT_PART_MAX_AGE_MS = 60 * 60_000;

export async function sweepUploads(directory, {
  now = Date.now,
  maxAgeMs = DEFAULT_UPLOAD_MAX_AGE_MS,
  maxBytes = DEFAULT_UPLOAD_CAPACITY,
  partMaxAgeMs = DEFAULT_PART_MAX_AGE_MS,
  protects = _file => false,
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
  const retained = [];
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
    const part = /^\.upload-[\da-f-]{36}\.part$/i.test(name);
    const limit = part ? partMaxAgeMs : maxAgeMs;
    if (current - stat.mtimeMs >= limit && (part || !protects(file))) {
      try {
        await fs.rm(file, { force: true });
        removed++;
      } catch (error) {
        if (error.code !== 'ENOENT') throw error;
      }
    } else {
      const uploadedAt = /^\d{13}-[a-f\d]{6}-/u.test(name) ? Number(name.slice(0, 13)) : stat.mtimeMs;
      retained.push({file, part, size:stat.size, uploadedAt});
    }
  }
  const regular = retained.filter(entry => !entry.part).sort((a, b) => a.uploadedAt - b.uploadedAt);
  let remainingBytes = retained.reduce((sum, entry) => sum + entry.size, 0);
  let remaining = retained.length;
  let bytes = regular.reduce((sum, entry) => sum + entry.size, 0);
  for (const entry of regular) {
    if (bytes <= maxBytes) break;
    if (protects(entry.file)) continue;
    await fs.rm(entry.file, {force:true});
    bytes -= entry.size;
    remainingBytes -= entry.size;
    remaining--;
    removed++;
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
