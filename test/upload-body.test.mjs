import assert from 'node:assert/strict';
import http from 'node:http';
import { once } from 'node:events';
import { mkdtemp, readFile, readdir, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import test from 'node:test';
import { saveUploadBody } from '../core/upload-body.mjs';

async function fixture(t) {
  const dir = await mkdtemp(join(tmpdir(), 'piweb-upload-'));
  const dest = join(dir, 'complete');
  const finished = new Set();
  const server = http.createServer(async (req, res) => {
    try { res.end(String(await saveUploadBody(req, dest, { limit: 4 }))); }
    catch (err) { if (!res.destroyed) res.writeHead(err.status || 500).end(err.message); }
    finally { for (const done of finished) done(); finished.clear(); }
  }).listen(0, '127.0.0.1');
  t.after(async () => {
    const closed = new Promise((resolve, reject) => server.close(err => err ? reject(err) : resolve()));
    server.closeAllConnections();
    await closed;
    await rm(dir, { recursive: true, force: true });
  });
  await once(server, 'listening');
  const request = (headers = {}) => http.request({ hostname: '127.0.0.1', port: server.address().port, method: 'POST', headers });
  const nextFinished = () => new Promise(resolve => finished.add(resolve));
  return { dir, dest, request, nextFinished };
}

async function response(req) {
  const [res] = await once(req, 'response');
  let body = '';
  for await (const part of res) body += part;
  return [res.statusCode, body];
}

async function partialFile(dir) {
  for (let i = 0; i < 100; i++) {
    const temp = (await readdir(dir)).find(name => name.endsWith('.part'));
    if (temp && (await stat(join(dir, temp))).size === 2) return join(dir, temp);
    await delay(10);
  }
  assert.fail('First chunk was not written to disk');
}

test('upload writes chunks to disk before publishing the complete file', async t => {
  const { dir, dest, request } = await fixture(t);
  const req = request();
  const reply = response(req);
  req.write('12');
  assert.equal(await readFile(await partialFile(dir), 'utf8'), '12');
  await assert.rejects(stat(dest), { code: 'ENOENT' });
  req.end('34');
  assert.deepEqual(await reply, [200, '4']);
  assert.deepEqual(await readdir(dir), ['complete']);
  assert.equal(await readFile(dest, 'utf8'), '1234');
});

test('upload returns 413 for declared and streamed oversized bodies and leaves no file', async t => {
  const { dir, request } = await fixture(t);
  const declared = request({ 'content-length': 5 });
  const earlyReply = response(declared);
  declared.end('12345');
  assert.equal((await earlyReply)[0], 413);
  assert.deepEqual(await readdir(dir), []);

  const streamed = request();
  const lateReply = response(streamed);
  streamed.write('12');
  await partialFile(dir);
  streamed.end('345');
  assert.equal((await lateReply)[0], 413);
  assert.deepEqual(await readdir(dir), []);
});

test('upload removes the partial file when the client disconnects', async t => {
  const { dir, request, nextFinished } = await fixture(t);
  const req = request();
  req.on('error', () => {});
  const finished = nextFinished();
  req.write('12');
  await partialFile(dir);
  req.destroy();
  await finished;
  assert.deepEqual(await readdir(dir), []);
});
