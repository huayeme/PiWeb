import assert from 'node:assert/strict';
import test from 'node:test';
import { apiAcknowledged, expectApiJson, readApiJson } from '../public/core/api-json.js';
import { PiData } from '../public/core/app-data.js';
import { PiChatConnection } from '../public/core/chat-connection.js';
import { PiChatOutbox } from '../public/core/chat-outbox.js';
import { t } from '../shared/i18n.js';

const html = status => new Response('<!doctype html><title>Gateway error</title>', {status, headers:{'Content-Type':'text/html'}});
const scope = {sessionId:'session', workspaceId:'workspace'};

test('JSON API readers turn proxy responses and malformed JSON into localized errors', async () => {
  for (const [status, key] of [[200,'data.invalidResponse'], [413,'error.tooLarge'], [504,'data.requestTimeout']]) {
    await assert.rejects(readApiJson(html(status)), {message:t(key), status});
  }
  for (const invalid of ['<!doctype html>', 'null', '"text"', '']) {
    await assert.rejects(readApiJson(new Response(invalid, {headers:{'Content-Type':'application/json'}})), {message:t('data.invalidResponse')});
  }
  assert.deepEqual(await readApiJson(Response.json([{id:'model'}])), [{id:'model'}]);
  await assert.rejects(expectApiJson(Response.json({error:'Stop the reply first'}, {status:409})), {message:'Stop the reply first', status:409});
  await assert.rejects(expectApiJson(Response.json({}), {validate:apiAcknowledged}), {message:t('data.invalidResponse')});
  assert.deepEqual(await expectApiJson(Response.json({ok:true}), {validate:apiAcknowledged}), {ok:true});
});

test('a bad snapshot response is not cached and a subsequent JSON snapshot can load', async () => {
  let count = 0, parsed = 0;
  const data = PiData.create({
    async fetch(url, {signal}) {
      assert.equal(url, '/api/state');
      assert.equal(signal.aborted, false);
      if (count++ === 0) return html(504);
      const response = Response.json({sessionId:'session'});
      const json = response.json.bind(response);
      response.json = () => { parsed++; return json(); };
      return response;
    },
    routes:{state:'/api/state'},
  });
  const options = {fresh:false, retain:true};
  await assert.rejects(data.read('state', options), {message:t('data.requestTimeout'), status:504});
  assert.deepEqual(await data.read('state', options), {sessionId:'session'});
  assert.deepEqual(await data.read('state', options), {sessionId:'session'});
  assert.equal(count, 2);
  assert.equal(parsed, 1);
});

test('the outbox retries a rejection with the same ID but treats HTTP receipt as pending', async () => {
  const posted = [];
  const responses = [Response.json({error:'busy'}, {status:409}), Response.json({ok:true, status:'received'})];
  const outbox = PiChatOutbox.create({request:async (_url, options) => {
    posted.push(JSON.parse(options.body).requestId);
    return responses.shift();
  }});
  const item = {id:'message-id', ...scope, text:'test', images:[{data:'image', mimeType:'image/png'}], state:'sending'};
  outbox.track(item);
  assert.equal(await outbox.deliver(item), false);
  assert.equal(item.state, 'failed');
  assert.equal(item.text, 'test');
  assert.equal(item.images[0].data, 'image');
  assert.equal(await outbox.deliver(item), true);
  assert.equal(item.state, 'received');
  assert.deepEqual(posted, ['message-id', 'message-id']);
  assert.equal(outbox.receive({requestId:item.id, status:'accepted'}, 'another-session', item.workspaceId), false);
  assert.equal(item.state, 'received');
  outbox.receive({requestId:item.id, status:'accepted'}, item.sessionId, item.workspaceId);
  assert.equal(item.state, 'accepted');
});

test('unknown HTTP results are retained without retrying, and confirmed SSE wins over them', async () => {
  const unresolved = PiChatOutbox.create({request:async () => html(504)});
  const item = {id:'message-id', ...scope, text:'test', images:[], state:'sending'};
  unresolved.track(item);
  assert.equal(await unresolved.deliver(item), false);
  assert.equal(item.state, 'unknown');
  assert.equal(await unresolved.deliver(item), false);

  const outbox = PiChatOutbox.create({request:async () => {
    outbox.receive({requestId:item.id, status:'accepted'}, item.sessionId, item.workspaceId);
    return html(504);
  }});
  const confirmed = {...item, state:'sending'};
  outbox.track(confirmed);
  assert.equal(await outbox.deliver(confirmed), true);
  assert.equal(confirmed.state, 'accepted');
  assert.equal(confirmed.error, undefined);
});

test('a late HTTP receipt cannot replace the terminal unknown delivery or keep the outbox busy', async () => {
  let respond;
  const outbox = PiChatOutbox.create({request:() => new Promise(resolve => { respond = resolve; })});
  const item = {id:'message-id', ...scope, text:'test', images:[], state:'sending'};
  outbox.track(item);
  const delivery = outbox.deliver(item);
  outbox.receive({requestId:item.id, status:'unknown'}, item.sessionId, item.workspaceId);
  respond(Response.json({ok:true, status:'received'}));
  await delivery;
  assert.equal(item.state, 'unknown');
  assert.equal(outbox.busy(item.sessionId, item.workspaceId), false);
});

test('image quota fallback reloads the original text and prevents retries with missing images', async () => {
  let value;
  const storage = {
    setItem(_key, next) {
      if (next.includes('image-payload')) throw new Error('quota exceeded');
      value = next;
    },
    getItem() { return value; },
  };
  const warnings = [];
  let sends = 0;
  const options = {
    storage, storageKey:'test', storageWarning:textSaved => warnings.push(textSaved),
    request:async () => { sends++; return Response.json({error:'preflight rejected', rejected:true}, {status:409}); },
  };
  const outbox = PiChatOutbox.create(options);
  const item = {id:'message-id', ...scope, text:'keep my full message', images:[{data:'image-payload'}], state:'sending'};
  outbox.track(item);
  await outbox.deliver(item);
  assert.equal(item.state, 'failed');
  assert.equal(item.images[0].data, 'image-payload');
  assert.deepEqual(warnings, [true]);

  const reopened = PiChatOutbox.create(options);
  const restored = reopened.get(item.id, item.sessionId, item.workspaceId);
  assert.equal(restored.text, item.text);
  assert.equal(restored.missingImages, 1);
  assert.equal(restored.state, 'failed');
  assert.equal(await reopened.deliver(restored), false);
  assert.equal(sends, 1);
});

test('an invalid stream event is ignored without breaking subsequent events', () => {
  const source = {}, events = [];
  const connection = PiChatConnection.create({open:() => source, receive:event => events.push(event)});
  source.onmessage({data:'<html>'});
  source.onmessage({data:'null'});
  source.onmessage({data:'{"kind":"done"}'});
  assert.deepEqual(events, [{kind:'done'}]);
  connection.dispose();
});
