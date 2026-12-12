import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { gunzipSync } from 'node:zlib';

import { createStaticFileHandler } from '../core/static-files.mjs';
import { inspectUploads, sweepUploads } from '../core/uploads-cleanup.mjs';
import { createGlobalRequestHandler } from '../routes/global-routes.mjs';

test('static file handler supports weak ETag/304, gzip compression, HEAD, and 405', async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'piweb-static-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const publicDir = path.join(dir, 'public');
  await fs.mkdir(publicDir, { recursive: true });
  const bigJs = 'export const payload = "' + 'hello-world-'.repeat(200) + '";\n';
  await fs.writeFile(path.join(publicDir, 'app.js'), bigJs);
  await fs.writeFile(path.join(publicDir, 'tiny.js'), 'export const x = 1;\n');

  const serve = createStaticFileHandler({ dir, publicDir });
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://localhost');
    void serve(req, res, url, { getUser: () => ({ id: 'u1' }), complete: true });
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const port = server.address().port;

  const rawRequest = (method, reqPath, headers = {}) => new Promise((resolve, reject) => {
    const req = http.request({ hostname: '127.0.0.1', port, method, path: reqPath, headers }, res => {
      const chunks = [];
      res.on('data', chunk => chunks.push(chunk));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
    });
    req.on('error', reject);
    req.end();
  });

  const first = await rawRequest('GET', '/app.js', { 'accept-encoding': 'gzip' });
  assert.equal(first.status, 200);
  assert.equal(first.headers['content-encoding'], 'gzip');
  assert.match(String(first.headers.etag), /^W\/"[0-9a-f]+-[0-9a-f]+"$/);
  assert.equal(gunzipSync(first.body).toString('utf8'), bigJs);

  const cached = await rawRequest('GET', '/app.js', { 'accept-encoding': 'gzip', 'if-none-match': first.headers.etag });
  assert.equal(cached.status, 304);
  assert.equal(cached.body.length, 0);

  const head = await rawRequest('HEAD', '/app.js', { 'accept-encoding': 'gzip' });
  assert.equal(head.status, 200);
  assert.equal(head.headers.etag, first.headers.etag);
  assert.equal(head.body.length, 0);

  const tiny = await rawRequest('GET', '/tiny.js', { 'accept-encoding': 'gzip' });
  assert.equal(tiny.status, 200);
  assert.equal(tiny.headers['content-encoding'], undefined);
  assert.equal(tiny.body.toString('utf8'), 'export const x = 1;\n');

  const badMethod = await rawRequest('POST', '/app.js');
  assert.equal(badMethod.status, 405);
  assert.equal(badMethod.headers.allow, 'GET, HEAD');
});

test('uploads cleanup removes expired files and stale .part files while preserving fresh uploads', async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'piweb-uploads-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const now = 1_700_000_000_000;
  const writeWithAge = async (name, content, ageMs) => {
    const file = path.join(dir, name);
    await fs.writeFile(file, content);
    const mtime = new Date(now - ageMs);
    await fs.utimes(file, mtime, mtime);
  };

  await writeWithAge('old.png', 'old-bytes', 25 * 60 * 60_000);
  await writeWithAge('fresh.png', 'fresh', 2 * 60 * 60_000);
  await writeWithAge('.upload-stale.part', 'partial', 2 * 60 * 60_000);
  await writeWithAge('.upload-active.part', 'active', 5 * 60_000);

  const report = await sweepUploads(dir, { now: () => now });
  assert.equal(report.removed, 2);
  assert.equal(report.remaining, 2);

  const remaining = (await fs.readdir(dir)).sort();
  assert.deepEqual(remaining, ['.upload-active.part', 'fresh.png']);

  const inspected = await inspectUploads(dir);
  assert.equal(inspected.count, 2);
  assert.equal(inspected.bytes, 'fresh'.length + 'active'.length);
});

test('global routes return 405 with Allow header for unsupported methods on known endpoints', async () => {
  let captured = null;
  const handle = createGlobalRequestHandler({
    json: (_res, data, status = 200, headers = {}) => { captured = { data, status, headers }; },
    readJson: async () => ({}),
    promptSettings: {},
    workspaces: {},
    providerAuth: {},
    sessionApi: {},
    settingsGet: () => {},
    settingsPost: () => {},
    panelOf: () => undefined,
  });

  const handled = await handle({ method: 'DELETE' }, {}, new URL('http://localhost/api/settings'));
  assert.notEqual(handled, false);
  assert.equal(captured.status, 405);
  assert.equal(captured.headers.allow, 'GET, POST');
  assert.ok(typeof captured.data.error === 'string' && captured.data.error.length > 0);

  const unknown = await handle({ method: 'GET' }, {}, new URL('http://localhost/api/nonexistent'));
  assert.equal(unknown, false);
});
