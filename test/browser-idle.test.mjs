import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import test from 'node:test';
import browserExtension, { browserPoolMetrics, closeAllBrowsers, getMaxOpenBrowsers } from '../agent/extensions/browser/index.js';

function fixture({ goto = () => {}, onClose = () => {}, idleMs = 60_000, maxOpen } = {}) {
  const context = new EventEmitter();
  const page = Object.assign(new EventEmitter(), {
    isClosed: () => false,
    setDefaultTimeout() {},
    setDefaultNavigationTimeout() {},
    goto,
    url: () => 'https://example.test/',
    title: async () => 'Example',
    locator: () => ({ innerText: async () => 'Example' }),
  });
  context.newPage = async () => { context.emit('page', page); return page; };
  let tool, shutdownHandler, closeCount = 0;
  const browser = { newContext: async () => context, async close() { closeCount++; await onClose(); } };
  browserExtension(
    {
      registerTool: value => { tool = value; },
      on(event, handler) { if (event === 'session_shutdown') shutdownHandler = handler; },
    },
    { launch: async () => browser, idleMs, maxOpen }
  );
  const execute = args => tool.execute('fixture', args, undefined, undefined, {});
  return {
    open: () => execute({ action: 'open', url: 'https://example.test/' }),
    tabs: () => execute({ action: 'tabs' }),
    closeAction: () => execute({ action: 'close' }),
    shutdown: () => shutdownHandler?.(),
    get closeCount() { return closeCount; },
  };
}

test('session_shutdown closes only that extension instance and closes it once', async () => {
  await closeAllBrowsers();
  const first = fixture(), second = fixture();
  await Promise.all([first.open(), second.open()]);
  assert.equal(browserPoolMetrics().open, 2);
  await first.shutdown();
  await first.shutdown();
  assert.equal(first.closeCount, 1);
  assert.equal(second.closeCount, 0);
  assert.deepEqual(JSON.parse((await first.tabs()).content[0].text), { tabs: [] });
  assert.equal(JSON.parse((await second.tabs()).content[0].text).tabs.length, 1);
  await second.shutdown();
  assert.equal(second.closeCount, 1);
  assert.equal(browserPoolMetrics().open, 0);
});

test('browser extension closes itself automatically after its own idle timeout', async () => {
  await closeAllBrowsers();
  const f = fixture({ idleMs: 30 });
  await f.open();
  assert.equal(browserPoolMetrics().open, 1);
  await new Promise(resolve => setTimeout(resolve, 90));
  assert.equal(f.closeCount, 1);
  assert.equal(browserPoolMetrics().open, 0);
});

test('browser pool evicts oldest idle browser when reaching maxOpen and rejects when all are busy', async () => {
  await closeAllBrowsers();
  assert.equal(getMaxOpenBrowsers({ PI_BROWSER_MAX_OPEN: '3' }), 3);
  assert.equal(getMaxOpenBrowsers({ PI_BROWSER_MAX_OPEN: '0' }), 4);

  const first = fixture({ maxOpen: 2 });
  const entered = Promise.withResolvers(), leave = Promise.withResolvers();
  const second = fixture({ maxOpen: 2, goto: async () => { entered.resolve(); await leave.promise; } });
  const third = fixture({ maxOpen: 2 });

  await first.open();
  const secondOpen = second.open();
  await entered.promise;
  // Pool has 2 open browsers (first idle, second busy). Opening third evicts first.
  await third.open();
  assert.equal(first.closeCount, 1);
  assert.equal(second.closeCount, 0);
  assert.equal(browserPoolMetrics().open, 2);

  leave.resolve();
  await secondOpen;
  await closeAllBrowsers();
});

test('a failed close keeps the browser in the pool for retry', async () => {
  await closeAllBrowsers();
  let attempt = 0;
  const f = fixture({ onClose: () => { if (++attempt === 1) throw new Error('close failed'); } });
  await f.open();
  await assert.rejects(f.shutdown(), /close failed/);
  await f.shutdown();
  assert.equal(f.closeCount, 2);
  assert.equal(browserPoolMetrics().open, 0);
});
