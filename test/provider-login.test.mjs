import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { runInNewContext } from 'node:vm';

const source = readFileSync(new URL('../server.mjs', import.meta.url), 'utf8');
const start = source.indexOf('let AUTH = null');
const end = source.indexOf('async function authLogout(', start);
assert.ok(start >= 0 && end > start);

function fixture() {
  const events = [];
  let loginStarted;
  const modelRuntime = {
    getProvider: id => ({ id, auth: { oauth: {} } }),
    listCredentials: async () => [],
    getProviders: () => [],
    async login(provider, _kind, callbacks) {
      const finish = Promise.withResolvers();
      loginStarted.resolve({ provider, ...callbacks, finish });
      await finish.promise;
    },
  };
  const handlers = runInNewContext(`${source.slice(start, end)}\n({authLogin, authAbort, authReply, authProviders})`, {
    AbortController, AbortSignal, crypto: { randomUUID }, runtime: async () => modelRuntime,
    readJson: async body => body, json: (res, data, status = 200) => Object.assign(res, { data, status }),
    send: ({ event }) => events.push(event), t: key => key, settingsManager: { deviceId: () => 'fixture' },
  });
  async function begin(provider) {
    const response = {};
    loginStarted = Promise.withResolvers();
    const done = handlers.authLogin({ provider }, response);
    const call = await Promise.race([loginStarted.promise, done]);
    assert.equal(response.status, 200);
    assert.equal(call?.provider, provider);
    return { id: response.data.id, done, ...call };
  }
  return { handlers, events, begin };
}

test('a cancelled provider login settling late cannot unlock the replacement login', async () => {
  const { handlers, events, begin } = fixture();
  const first = await begin('first');
  handlers.authAbort({});
  assert.equal(first.signal.aborted, true);
  const second = await begin('second');

  first.finish.reject(new Error('cancelled'));
  await first.done;
  const providers = {};
  await handlers.authProviders(providers);
  assert.equal(providers.data.running, true);
  const third = {};
  await handlers.authLogin({ provider: 'third' }, third);
  assert.equal(third.status, 409);

  second.finish.resolve();
  await second.done;
  assert.equal(events.findLast(event => event?.type === 'done')?.id, second.id);
  await handlers.authProviders(providers);
  assert.equal(providers.data.running, false);
});

test('cancelled provider callbacks cannot take over the replacement login prompt', async () => {
  const { handlers, events, begin } = fixture();
  const first = await begin('first');
  const cancelledPrompt = first.prompt({ type: 'text' });
  handlers.authAbort({});
  assert.equal(await cancelledPrompt, undefined);
  const second = await begin('second');
  const secondPrompt = second.prompt({ type: 'text' });
  const count = events.length;

  const stalePrompt = first.prompt({ type: 'text' });
  first.notify({ type: 'info' });
  assert.equal(events.length, count);
  assert.equal(await stalePrompt, undefined);
  await handlers.authReply({ value: 'second response' }, {});
  assert.equal(await secondPrompt, 'second response');

  first.finish.resolve();
  second.finish.resolve();
  await Promise.all([first.done, second.done]);
});
