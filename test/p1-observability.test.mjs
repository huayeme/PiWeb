import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { gunzipSync } from 'node:zlib';

import { createStaticFileHandler } from '../core/static-files.mjs';
import { resolveInstancePaths } from '../core/instance-paths.mjs';
import { createRuntimeStatus, markRuntimeRestart } from '../core/runtime-status.mjs';
import { inspectUploads, sweepUploads } from '../core/uploads-cleanup.mjs';
import { createGlobalRequestHandler } from '../routes/global-routes.mjs';

test('runtime history distinguishes a requested restart, an upgrade, and a missing shutdown record', async t => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'piweb-runtime-events-'));
  t.after(() => fs.rm(directory, {recursive:true, force:true}));
  const paths = resolveInstancePaths(directory);
  const first = path.join(directory, 'first'), second = path.join(directory, 'second');
  const runtime = (appDir, version) => createRuntimeStatus({paths, appDir, version, startedAt:Date.now(), onError:error => {throw error;}});
  const original = runtime(first, '1.0.0');
  original.event('start');
  markRuntimeRestart(paths, 'manual');
  original.event('stop', 'shutdown');
  const restarted = runtime(first, '1.0.0');
  restarted.event('start');
  markRuntimeRestart(paths, 'upgrade', second);
  restarted.event('stop', 'shutdown');
  runtime(second, '1.1.0').event('start');
  const recovered = runtime(second, '1.1.0');
  recovered.event('start');
  const history = (await recovered.read()).events;
  assert.deepEqual(history.map(({kind, reason}) => [kind, reason]), [
    ['start', null], ['stop', 'shutdown'], ['start', 'manual'], ['stop', 'shutdown'],
    ['start', 'upgrade'], ['interrupted', null], ['start', null],
  ]);
  assert.equal(history[4].version, '1.1.0');
});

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

  await writeWithAge('old.png', 'old-bytes', 8 * 24 * 60 * 60_000);
  await writeWithAge('fresh.png', 'fresh', 2 * 60 * 60_000);
  const active = '.upload-2f53a408-4213-438a-bd77-cc5f5e8ee190.part';
  const completed = '1700000000000-abcdef-dataset.part';
  await writeWithAge('.upload-68f65e9e-ffc6-4282-a5f6-a01775894938.part', 'partial', 2 * 60 * 60_000);
  await writeWithAge(active, 'active', 5 * 60_000);
  await writeWithAge(completed, 'completed', 2 * 60 * 60_000);

  const report = await sweepUploads(dir, { now: () => now });
  assert.equal(report.removed, 2);
  assert.equal(report.remaining, 3);

  const remaining = (await fs.readdir(dir)).sort();
  assert.deepEqual(remaining, [active, completed, 'fresh.png']);

  const inspected = await inspectUploads(dir);
  assert.equal(inspected.count, 3);
  assert.equal(inspected.bytes, 'freshactivecompleted'.length);
});

test('upload capacity counts completed .part files and preserves attachments belonging to the queue', async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'piweb-upload-capacity-'));
  t.after(() => fs.rm(dir, {recursive:true, force:true}));
  const oldest = '1700000000000-abcdef-queued.part';
  const next = '1700000000001-abcdef-completed.part';
  const newest = '1700000000002-abcdef-new.txt';
  for (const name of [oldest, next, newest]) await fs.writeFile(path.join(dir, name), 'data');
  const result = await sweepUploads(dir, {maxBytes:8, protects:file => file === path.join(dir, oldest)});
  assert.deepEqual(result, {removed:1, remaining:2, remainingBytes:8});
  assert.deepEqual((await fs.readdir(dir)).sort(), [oldest, newest]);
});

test('global routes return 405 with Allow header for unsupported methods on known endpoints', async () => {
  let captured = null;
  const handle = createGlobalRequestHandler({
    json: (_res, data, status = 200, headers = {}) => { captured = { data, status, headers }; },
    readJson: async () => ({}),
    workspaces: {},
    providerAuth: {},
    sessionApi: {},
    settings: {viewPreferences:() => ({})},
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
