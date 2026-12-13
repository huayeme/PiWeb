import { t } from './i18n.mjs';
import { PiChatRules } from '../shared/chat-rules.js';

const JSON_LIMIT = 1048576;
const requestError = (message, status) => Object.assign(new Error(message), {status});

export function readJson(req, {limit = jsonLimit(req.url)} = {}) {
  return new Promise((resolve, reject) => {

    if (req.aborted || req.destroyed) return reject(requestError(t('body.aborted'), 400));
    if (req.readableEnded) return reject(requestError(t('body.alreadyRead'), 400));
    let size = 0;
    const chunks = [];
    const cleanup = () => {
      req.off('data', data); req.off('end', end);
      req.off('error', error); req.off('aborted', aborted);
    };
    const fail = err => { cleanup(); req.resume(); reject(err); };
    const data = chunk => {
      const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      size += buffer.length;
      if (size > limit) return fail(requestError(t('body.tooLarge'), 413));
      chunks.push(buffer);
    };
    const end = () => {
      cleanup();
      try {
        const text = Buffer.concat(chunks).toString('utf8');
        const value = JSON.parse(text || '{}');
        if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error();
        resolve(value);
      } catch { reject(requestError(t('body.invalid'), 400)); }
    };
    const error = () => fail(requestError(t('body.readFailed'), 400));
    const aborted = () => fail(requestError(t('body.aborted'), 400));
    req.on('data', data); req.on('end', end);
    req.on('error', error); req.on('aborted', aborted);
    const length = Number(req.headers?.['content-length']);
    if (Number.isFinite(length) && length > limit) fail(requestError(t('body.tooLarge'), 413));
  });
}

function jsonLimit(url = '/') {
  const pathname = new URL(url, 'http://localhost').pathname;
  return pathname === '/api/prompt' ? PiChatRules.maxPromptJsonBytes : JSON_LIMIT;
}
