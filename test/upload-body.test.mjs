import assert from 'node:assert/strict';
import http from 'node:http';
import { once } from 'node:events';
import test from 'node:test';
import { readUploadBody } from '../core/upload-body.mjs';

test('upload returns 413 for both declared and streamed oversized bodies', async t => {
  const server = http.createServer(async (req, res) => {
    try { res.end(await readUploadBody(req, 4)); }
    catch (err) { res.writeHead(err.status || 500).end(err.message); }
  }).listen(0, '127.0.0.1');
  t.after(() => server.close());
  await once(server, 'listening');

  function upload(chunks, length) {
    return new Promise((resolve, reject) => {
      const req = http.request({ hostname: '127.0.0.1', port: server.address().port, method: 'POST',
        headers: length === undefined ? {} : { 'content-length': length } }, res => {
        const parts = [];
        res.on('data', part => parts.push(part));
        res.on('end', () => resolve([res.statusCode, Buffer.concat(parts).toString()]));
        res.on('error', reject);
      });
      req.on('error', reject);
      for (const part of chunks) req.write(part);
      req.end();
    });
  }
  assert.deepEqual(await upload(['12', '34']), [200, '1234']);
  assert.equal((await upload(['12345'], 5))[0], 413);
  assert.equal((await upload(['12', '345']))[0], 413);
});
