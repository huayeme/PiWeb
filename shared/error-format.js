import { t } from './i18n.js';

const STATUS_PREFIX = /^(?:(?:http|status)\s*)?([45]\d{2})\b[\s:;-]*/i;
const HTML_MARKUP = /<!doctype\s+html|<html\b|<head\b|<body\b|<title\b|<\/(?:html|head|body|div|p|h[1-6]|pre)>/i;

const STATUS_KEYS = {
  400: 'error.http400',
  401: 'error.http401',
  403: 'error.http403',
  404: 'error.http404',
  408: 'error.http408',
  413: 'error.http413',
  429: 'error.http429',
};

function statusMessage(code) {
  if (STATUS_KEYS[code]) return t(STATUS_KEYS[code]);
  if (code >= 500 && code <= 599) return t('error.http5xx', { status: code });
  if (code >= 400 && code <= 499) return t('error.http4xx', { status: code });
  return '';
}

function unwrapJsonError(text) {
  const trimmed = text.trim();
  if (!trimmed.startsWith('{') || !trimmed.endsWith('}')) return null;
  try {
    const data = JSON.parse(trimmed);
    if (!data || typeof data !== 'object' || Array.isArray(data)) return null;
    const candidate =
      (typeof data.error === 'string' && data.error) ||
      (typeof data.error?.message === 'string' && data.error.message) ||
      (typeof data.message === 'string' && data.message) ||
      (typeof data.detail === 'string' && data.detail) ||
      (typeof data.error_description === 'string' && data.error_description) ||
      '';
    return candidate.trim();
  } catch {
    return null;
  }
}

function networkMessage(text) {
  if (/\bECONNREFUSED\b/i.test(text)) return t('error.connRefused');
  if (/\b(?:ENOTFOUND|EAI_AGAIN)\b/i.test(text)) return t('error.dnsFailed');
  if (/\b(?:ETIMEDOUT|UND_ERR_CONNECT_TIMEOUT|UND_ERR_HEADERS_TIMEOUT|UND_ERR_BODY_TIMEOUT)\b/i.test(text)) return t('error.connTimeout');
  if (/\b(?:ERR_TLS_|UNABLE_TO_VERIFY_LEAF_SIGNATURE|DEPTH_ZERO_SELF_SIGNED_CERT|CERT_HAS_EXPIRED)\b|certificate/i.test(text)) return t('error.tlsFailed');
  if (/\b(?:ECONNRESET|EPIPE|UND_ERR_SOCKET)\b|socket hang up|fetch failed/i.test(text)) return t('error.connInterrupted');
  return '';
}

export function formatUserError(raw, fallbackKey = 'error.requestFailed') {
  const input = String(raw ?? '').replace(/\r\n/g, '\n').trim();
  if (!input) return fallbackKey ? t(fallbackKey) : '';

  // Strip JS stack traces if an internal Error stack leaked into the message.
  const withoutStack = input.replace(/\n\s+at\s+[\s\S]*$/, '').trim();

  const statusMatch = STATUS_PREFIX.exec(withoutStack);
  const status = statusMatch ? Number(statusMatch[1]) : null;
  const rest = statusMatch ? withoutStack.slice(statusMatch[0].length).trim() : withoutStack;

  if (HTML_MARKUP.test(withoutStack)) {
    return statusMessage(status) || t('error.httpHtml');
  }

  const net = networkMessage(withoutStack);
  if (net) return net;

  const unwrapped = unwrapJsonError(rest);
  if (unwrapped !== null) {
    if (!unwrapped || HTML_MARKUP.test(unwrapped)) {
      return statusMessage(status) || (fallbackKey ? t(fallbackKey) : '');
    }
    const clean = unwrapped.replace(/\s+/g, ' ').trim().slice(0, 300);
    return status ? `${statusMessage(status) || `HTTP ${status}`}（${clean}）` : clean;
  }

  if (status && !rest) {
    return statusMessage(status) || (fallbackKey ? t(fallbackKey) : '');
  }

  return withoutStack;
}
