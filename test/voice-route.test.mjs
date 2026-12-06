import assert from 'node:assert/strict';
import http from 'node:http';
import { once } from 'node:events';
import test from 'node:test';
import { PiVoiceRules as rules } from '../public/chat/voice-rules.js';
import { createIndependentRequestHandler } from '../routes/independent-routes.mjs';
import { t } from '../shared/i18n.js';

test('voice upload accepts a five-minute payload and answers both forms of overflow with JSON', async ctx => {
  const received = [];
  const voice = {transcribeVoice:async buffer => { received.push(buffer.length); return '测试'; }};
  const json = (res, body, status = 200) => res.writeHead(status, {'Content-Type':'application/json'}).end(JSON.stringify(body));
  const handle = await createIndependentRequestHandler({json, health:{
    load: async module => module === 'voice' ? voice : {},
    record() {}, stub:() => ({}), pick:(_module, ns, name) => ns[name],
  }});
  const server = http.createServer((req, res) => {
    handle(req, res, new URL(req.url, 'http://localhost')).catch(error => json(res, {error:error.message}, 500));
  }).listen(0, '127.0.0.1');
  ctx.after(() => { server.closeAllConnections(); server.close(); });
  await once(server, 'listening');
  const port = server.address().port;
  async function send(bytes, headers) {
    const req = http.request({hostname:'127.0.0.1', port, path:'/api/voice/transcribe', method:'POST', headers});
    const response = once(req, 'response');
    const payload = Buffer.alloc(bytes);
    req.write(payload.subarray(0, bytes - 1));
    req.end(payload.subarray(bytes - 1));
    const [res] = await response;
    let body = '';
    for await (const chunk of res) body += chunk;
    return [res.statusCode, JSON.parse(body)];
  }
  const limit = rules.maxWavBytes;
  assert.deepEqual(await send(limit, {'Content-Length':limit}), [200, {text:'测试'}]);
  const tooLong = [413, {error:t('voice.tooLong', {minutes:5})}];
  assert.deepEqual(await send(limit + 1, {'Content-Length':limit + 1}), tooLong);
  assert.deepEqual(await send(limit + 1, {'Transfer-Encoding':'chunked'}), tooLong);
  assert.deepEqual(received, [limit]);
});
