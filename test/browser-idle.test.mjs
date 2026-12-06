import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import test from 'node:test';
import browserExtension from '../agent/extensions/browser/index.js';
import { closeIdleSessionBrowsers, sessionBrowserBusy } from '../core/browser-lifecycle.mjs';

function fixture({goto = () => {}, onClose = () => {}} = {}) {
  const manager = {getSessionId:() => 'same-session-id'};
  const context = new EventEmitter();
  const page = Object.assign(new EventEmitter(), {
    isClosed:() => false, setDefaultTimeout() {}, setDefaultNavigationTimeout() {}, goto,
    url:() => 'https://example.test/', title:async () => 'Example', locator:() => ({innerText:async () => 'Example'}),
  });
  context.newPage = async () => { context.emit('page', page); return page; };
  let tool, closeCount = 0;
  const browser = {newContext:async () => context, async close() { closeCount++; await onClose(); }};
  browserExtension({registerTool:value => { tool = value; }, on() {}}, {launch:async () => browser});
  const execute = args => tool.execute('fixture', args, undefined, undefined, {sessionManager:manager});
  return {manager, open:() => execute({action:'open',url:'https://example.test/'}),
    tabs:() => execute({action:'tabs'}), get closeCount() { return closeCount; }};
}

test('idle cleanup closes only the exact session instance and closes it once', async () => {
  const first = fixture(), second = fixture();
  await Promise.all([first.open(), second.open()]);
  await closeIdleSessionBrowsers(first.manager);
  await closeIdleSessionBrowsers(first.manager);
  assert.equal(first.closeCount, 1);
  assert.equal(second.closeCount, 0);
  assert.deepEqual(JSON.parse((await first.tabs()).content[0].text), {tabs:[]});
  assert.equal(JSON.parse((await second.tabs()).content[0].text).tabs.length, 1);
  await closeIdleSessionBrowsers(second.manager);
  assert.equal(second.closeCount, 1);
});

test('a browser with an executing or queued operation refuses idle cleanup', async () => {
  const entered = Promise.withResolvers(), leave = Promise.withResolvers();
  const f = fixture({goto:async () => { entered.resolve(); await leave.promise; }});
  const opening = f.open();
  const queued = f.tabs();
  await entered.promise;
  assert.equal(sessionBrowserBusy(f.manager), true);
  await assert.rejects(closeIdleSessionBrowsers(f.manager), /still running/);
  assert.equal(f.closeCount, 0);
  leave.resolve();
  await Promise.all([opening, queued]);
  assert.equal(sessionBrowserBusy(f.manager), false);
  await closeIdleSessionBrowsers(f.manager);
  assert.equal(f.closeCount, 1);
});

test('a failed idle close keeps the browser registered for retry', async () => {
  let attempt = 0;
  const f = fixture({onClose:() => { if (++attempt === 1) throw new Error('close failed'); }});
  await f.open();
  await assert.rejects(closeIdleSessionBrowsers(f.manager), /close failed/);
  assert.equal(sessionBrowserBusy(f.manager), false);
  await closeIdleSessionBrowsers(f.manager);
  assert.equal(f.closeCount, 2);
});
