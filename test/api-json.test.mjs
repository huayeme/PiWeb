import assert from 'node:assert/strict';
import test from 'node:test';
import { apiAcknowledged, expectApiJson, readApiJson } from '../public/core/api-json.js';
import { PiData } from '../public/core/app-data.js';
import { PiChatConnection } from '../public/core/chat-connection.js';
import { PiChatOutbox } from '../public/core/chat-outbox.js';
import { t } from '../shared/i18n.js';

const html = status => new Response('<!doctype html><title>Gateway error</title>', {status, headers:{'Content-Type':'text/html'}});

test('JSON API readers turn proxy responses and malformed JSON into localized errors', async () => {
  for (const [status, key] of [[200,'data.invalidResponse'], [413,'error.tooLarge'], [504,'data.requestTimeout']]) {
    await assert.rejects(readApiJson(html(status)), {message:t(key), status});
  }
  for (const invalid of ['<!doctype html>', 'null', '"text"', '']) {
    await assert.rejects(readApiJson(new Response(invalid, {headers:{'Content-Type':'application/json'}})), {message:t('data.invalidResponse')});
  }
  assert.deepEqual(await readApiJson(Response.json([{id:'model'}])), [{id:'model'}]);
  await assert.rejects(expectApiJson(Response.json({error:'请先停止回复'}, {status:409})), {message:'请先停止回复', status:409});
  await assert.rejects(expectApiJson(Response.json({}), {validate:apiAcknowledged}), {message:t('data.invalidResponse')});
  assert.deepEqual(await expectApiJson(Response.json({ok:true}), {validate:apiAcknowledged}), {ok:true});
});

test('a bad snapshot response is not cached and a subsequent JSON snapshot can load', async () => {
  let count = 0;
  const stages = [];
  const data = PiData.create({
    fetch:async () => count++ === 0 ? html(504) : Response.json({sessionId:'session'}),
    routes:{state:'/api/state'}, trace:({stage}) => stages.push(stage),
  });
  const options = {fresh:false, retain:true};
  await assert.rejects(data.read('state', options), {message:t('data.requestTimeout'), status:504});
  assert.deepEqual(await data.read('state', options), {sessionId:'session'});
  assert.deepEqual(await data.read('state', options), {sessionId:'session'});
  assert.equal(count, 2);
  assert.ok(stages.includes('parsed') && stages.includes('complete'));
});

test('the message outbox requires a real acknowledgement and retries with the same request ID', async () => {
  const posted = [];
  const responses = [html(200), Response.json({}), Response.json({ok:true})];
  const outbox = PiChatOutbox.create({request:async (_url, options) => {
    posted.push(JSON.parse(options.body).requestId);
    return responses.shift();
  }});
  const item = {id:'message-id', sessionId:'session', text:'test', images:[]};
  outbox.track(item);
  for (let i = 0; i < 2; i++) {
    assert.equal(await outbox.deliver(item), false);
    assert.equal(item.state, 'failed');
    assert.equal(item.error, t('error.sendFailed'));
  }
  assert.equal(await outbox.deliver(item), true);
  assert.equal(item.state, 'sent');
  assert.deepEqual(posted, ['message-id', 'message-id', 'message-id']);
});

test('a stream acknowledgement wins even if the matching HTTP response is invalid', async () => {
  const outbox = PiChatOutbox.create({request:async () => { outbox.confirm('message-id', 'session'); return html(504); }});
  const item = {id:'message-id', sessionId:'session', text:'test', images:[]};
  outbox.track(item);
  assert.equal(await outbox.deliver(item), true);
  assert.equal(item.state, 'sent');
  assert.equal(item.error, undefined);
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
