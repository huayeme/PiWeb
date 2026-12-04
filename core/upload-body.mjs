import { randomUUID } from 'node:crypto';
import { dirname, join } from 'node:path';
import { open, rename, rm } from 'node:fs/promises';
import { t } from './i18n.mjs';

export const UPLOAD_LIMIT = 32 * 1024 * 1024;

export async function saveUploadBody(req, dest, { limit = UPLOAD_LIMIT, beforeCommit = () => {} } = {}) {
  const tooLarge = () => Object.assign(new Error(t('error.tooLarge')), { status: 413 });
  if (Number(req.headers['content-length']) > limit) {
    req.resume();
    throw tooLarge();
  }
  const temp = join(dirname(dest), `.upload-${randomUUID()}.part`);
  let created = false;
  try {
    const handle = await open(temp, 'wx', 0o600);
    created = true;
    let size = 0;
    try {
      // Keep the socket open when rejecting an oversized body so the client receives the 413.
      for await (const chunk of req.iterator({ destroyOnReturn: false })) {
        size += chunk.length;
        if (size > limit) throw tooLarge();
        let offset = 0;
        while (offset < chunk.length) {
          const { bytesWritten } = await handle.write(chunk, offset, chunk.length - offset);
          if (!bytesWritten) throw new Error(t('file.uploadWriteFailed'));
          offset += bytesWritten;
        }
      }
      if (!size) throw Object.assign(new Error(t('file.isEmpty')), { status: 400 });
    } finally { await handle.close(); }
    beforeCommit();
    await rename(temp, dest);
    created = false;
    return size;
  } catch (error) {
    req.resume();
    throw error;
  } finally {
    if (created) await rm(temp, { force: true });
  }
}
