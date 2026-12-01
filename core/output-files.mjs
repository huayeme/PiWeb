import fs from 'node:fs/promises';
import path from 'node:path';
import { t } from './i18n.mjs';
const MAX_LOCAL_FILE_BYTES = 52428800;

const outputMime = file => ({".png":"image/png",".jpg":"image/jpeg",".jpeg":"image/jpeg",".gif":"image/gif",".webp":"image/webp",".pdf":"application/pdf",".txt":"text/plain; charset=utf-8"})[path.extname(file).toLowerCase()] || "application/octet-stream";

export async function openOutputFile(target, { cwd }) {
  let decoded;
  try { decoded = decodeURIComponent(target); } catch { throw new Error(t('file.invalidEncoding')); }
  const file = await fs.realpath(path.resolve(cwd, decoded));
  if (!(await fs.stat(file)).isFile()) throw new Error(t('file.notRegular'));
  const handle = await fs.open(file, 'r');
  try {
    const stat = await handle.stat();
    if (!stat.isFile()) throw new Error(t('file.notRegular'));
    if (stat.size > MAX_LOCAL_FILE_BYTES) throw new Error(t('file.tooLarge'));
    if (!stat.size) throw new Error(t('file.empty'));
    return { handle, name: path.basename(file), size: stat.size, mimeType: outputMime(file) };
  } catch (error) {
    await handle.close();
    throw error;
  }
}

export async function* outputFileChunks({ handle, size }) {
  let offset = 0;
  while (offset < size) {
    const chunk = Buffer.allocUnsafe(Math.min(64 * 1024, size - offset));
    const { bytesRead } = await handle.read(chunk, 0, chunk.length, offset);
    if (!bytesRead) throw new Error(t('file.incomplete'));
    offset += bytesRead;
    yield chunk.subarray(0, bytesRead);
  }
}

