import fs from 'node:fs/promises';
import path from 'node:path';
import { t } from './i18n.mjs';
const MAX_LOCAL_FILE_BYTES = 52428800;

const outputMime = file => ({".png":"image/png",".jpg":"image/jpeg",".jpeg":"image/jpeg",".gif":"image/gif",".webp":"image/webp",".pdf":"application/pdf",".txt":"text/plain; charset=utf-8"})[path.extname(file).toLowerCase()] || "application/octet-stream";

export async function readOutputFile(target, { cwd, privateDirs = [] }) {
  let decoded;
  try { decoded = decodeURIComponent(target); } catch { throw new Error(t('file.invalidEncoding')); }
  const file = await fs.realpath(path.resolve(cwd, decoded));
  for (const dir of privateDirs) {
    let root; try { root = await fs.realpath(dir); } catch { root = path.resolve(dir); }
    if (file === root || file.startsWith(root + path.sep)) throw new Error(t('file.privatePath'));
  }
  if (!(await fs.stat(file)).isFile()) throw new Error(t('file.notRegular'));
  const handle = await fs.open(file, 'r');
  try {
    const stat = await handle.stat();
    if (!stat.isFile()) throw new Error(t('file.notRegular'));
    if (stat.size > MAX_LOCAL_FILE_BYTES) throw new Error(t('file.tooLarge'));
    if (!stat.size) throw new Error(t('file.empty'));
    const data = Buffer.alloc(stat.size);
    let offset = 0;
    while (offset < data.length) {
      const { bytesRead } = await handle.read(data, offset, data.length - offset, offset);
      if (!bytesRead) throw new Error(t('file.incomplete'));
      offset += bytesRead;
    }
    return { path: file, name: path.basename(file), data, mimeType: outputMime(file) };
  } finally { await handle.close(); }
}

