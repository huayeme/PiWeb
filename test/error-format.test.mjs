import test from 'node:test';
import assert from 'node:assert/strict';
import { formatUserError } from '../shared/error-format.js';
import { t } from '../shared/i18n.js';

test('formatUserError turns HTML error pages into localized user-facing copy', () => {
  assert.equal(
    formatUserError('404 <html><head><title>Not Found</title></head><body>404; Not Found</body></html>'),
    t('error.http404'),
  );
  assert.equal(
    formatUserError('502 <!DOCTYPE html><html><body><h1>Bad Gateway</h1></body></html>'),
    t('error.http5xx', { status: 502 }),
  );
  assert.equal(
    formatUserError('<html><body>Something broke</body></html>'),
    t('error.httpHtml'),
  );
});

test('formatUserError unwraps JSON error payloads and strips raw markup or stacks', () => {
  assert.equal(
    formatUserError('401 {"error":{"message":"Incorrect API key provided","type":"invalid_request_error"}}'),
    `${t('error.http401')}（Incorrect API key provided）`,
  );
  assert.equal(
    formatUserError('{"detail":"Model not found"}'),
    'Model not found',
  );
  assert.equal(
    formatUserError('500 {"error":"<html><body>Internal Error</body></html>"}'),
    t('error.http5xx', { status: 500 }),
  );
  assert.equal(
    formatUserError(t('data.readFailed') + '\n    at Object.read (file:///app/server.mjs:10:5)\n    at async main'),
    t('data.readFailed'),
  );
});

test('formatUserError maps low-level network errors and preserves normal localized messages', () => {
  assert.equal(formatUserError('connect ECONNREFUSED 127.0.0.1:1234'), t('error.connRefused'));
  assert.equal(formatUserError('getaddrinfo ENOTFOUND api.example.invalid'), t('error.dnsFailed'));
  assert.equal(formatUserError('request failed: ETIMEDOUT'), t('error.connTimeout'));
  assert.equal(formatUserError('unable to verify the first certificate'), t('error.tlsFailed'));
  assert.equal(formatUserError('fetch failed'), t('error.connInterrupted'));
  assert.equal(formatUserError(t('workspace.needPath')), t('workspace.needPath'));
});
