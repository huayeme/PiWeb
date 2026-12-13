import { t } from '../../shared/i18n.js';
import { formatUserError } from '../../shared/error-format.js';

export const apiAcknowledged = value => value.ok === true;

function responseError(response, fallback, detail) {
  const status = response.status;
  const key = status === 413 ? 'error.tooLarge'
    : status === 408 || status === 504 ? 'data.requestTimeout' : fallback;
  const cleaned = typeof detail === 'string' && detail.trim() ? formatUserError(detail, key) : '';
  const message = cleaned || t(key);
  return Object.assign(new Error(message), {status, retryAfter:response.headers.get('retry-after')});
}

export function apiNetworkError(error) {
  if (error?.name === 'TimeoutError') return Object.assign(new Error(t('data.requestTimeout'), {cause:error}), {name:'TimeoutError'});
  if (error instanceof TypeError) return new Error(t('data.networkFailed'), {cause:error});
  return error;
}

/**
 * @param {Response} response
 * @param {{fallback?: string, validate?: (value: any) => boolean, decode?: (response: Response) => Promise<any>}} [options]
 */
export async function readApiJson(response, {fallback = 'data.invalidResponse', validate, decode = res => res.json()} = {}) {
  if (!/^application\/(?:json|[\w.+-]+\+json)(?:\s*;|$)/i.test(response.headers.get('content-type') || '')) {
    throw responseError(response, fallback);
  }
  let data;
  try { data = await decode(response); }
  catch (error) {
    if (error?.name === 'AbortError') throw error;
    throw responseError(response, fallback);
  }
  if (!data || typeof data !== 'object' || (response.ok && validate && !validate(data))) {
    throw responseError(response, fallback, data?.error);
  }
  return data;
}

export async function expectApiJson(response, options) {
  const data = await readApiJson(response, options);
  if (!response.ok || data.error) {
    const error = responseError(response, options?.fallback || 'data.readFailed', data.error);
    throw Object.assign(error, {rejected:data.rejected === true});
  }
  return data;
}
