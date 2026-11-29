import { t } from './i18n.mjs';

export const UPLOAD_LIMIT = 32 * 1024 * 1024;

export async function readUploadBody(req, limit = UPLOAD_LIMIT) {
  const tooLarge = () => Object.assign(new Error(t('error.tooLarge')), { status: 413 });
  if (Number(req.headers['content-length']) > limit) {
    req.resume();
    throw tooLarge();
  }
  const chunks = [];
  let size = 0;
  // An early return from the default iterator destroys the socket before the 413 is sent.
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    size += chunk.length;
    if (size > limit) {
      req.resume();
      throw tooLarge();
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks, size);
}
