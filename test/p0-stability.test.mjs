import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { EventEmitter } from 'node:events';

import { createModuleHealth } from '../core/module-health.mjs';
import { createSessionIndex } from '../features/chat/session-index.mjs';
import { createSessionEvents } from '../features/chat/session-events.mjs';
import { createVoiceWorker } from '../features/voice/worker-pool.mjs';
import { createIndependentRequestHandler } from '../routes/independent-routes.mjs';

test('module-health separates transient runtime errors from permanent module failures', () => {
  let now = 1_700_000_000_000;
  const broadcast = [];
  const health = createModuleHealth({ clock: () => now, log: () => {}, maxRecentErrors: 3 });
  health.subscribe(entry => broadcast.push(entry));

  health.recordTransient('sessionRegistry', new Error('blip 1'));
  health.recordTransient('process', new Error('blip 2'));
  health.recordTransient('process', new Error('blip 3'));
  health.recordTransient('process', new Error('blip 4'));

  assert.equal(health.status().ok, true);
  assert.deepEqual(health.status().modules, []);
  assert.deepEqual(broadcast, []);
  assert.deepEqual(health.recentErrors().map(e => e.message), ['blip 2', 'blip 3', 'blip 4']);

  health.record('voice', new Error('init failed'));
  now += 5000;
  health.record('voice', new Error('still failed'));
  assert.equal(health.status().ok, false);
  assert.equal(health.status().modules.length, 1);
  assert.equal(health.status().modules[0].count, 2);
  assert.equal(broadcast.length, 1);

  assert.equal(health.clear('voice'), true);
  assert.equal(health.status().ok, true);
});

test('session-index skips rewriting cache when unchanged and prunes deleted files', async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'piweb-index-'));
  const cacheFile = path.join(dir, 'index.json');
  const sessionFile = path.join(dir, '2026_s1.jsonl');
  await fs.writeFile(sessionFile, JSON.stringify({ type: 'session', id: 's1', cwd: dir }) + '\n');

  const index = createSessionIndex(dir, cacheFile);
  t.after(async () => {
    await index.close();
    await fs.rm(dir, { recursive:true, force:true });
  });
  const first = await index.list();
  assert.equal(first.length, 1);
  const stat1 = await fs.stat(cacheFile);

  await new Promise(resolve => setTimeout(resolve, 25));
  const second = await index.list();
  assert.equal(second.length, 1);
  const stat2 = await fs.stat(cacheFile);
  assert.equal(stat2.mtimeMs, stat1.mtimeMs, 'unchanged scan should not rewrite cache file');

  await fs.rm(sessionFile);
  index.markFile(sessionFile);
  const third = await index.list();
  assert.equal(third.length, 0);
  await index.close();
  const cached = JSON.parse(await fs.readFile(cacheFile, 'utf8'));
  assert.deepEqual(cached.files, {});
});

test('session-index updates one changed transcript and keeps workspace queries scoped', async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'piweb-index-workspaces-'));
  const sessionA = path.join(dir, 'date_A.jsonl'), sessionB = path.join(dir, 'date_B.jsonl');
  const a = path.join(dir, 'workspace-a'), b = path.join(dir, 'workspace-b');
  const index = createSessionIndex(dir, null, {watchDir:() => { throw Object.assign(new Error(), {code:'ENOSPC'}); }});
  t.after(async () => {
    await index.close();
    await fs.rm(dir, {recursive:true, force:true});
  });
  await Promise.all([[sessionA,'A',a], [sessionB,'B',b]].map(([file,id,cwd]) =>
    fs.writeFile(file, JSON.stringify({type:'session', id, cwd}) + '\n')));
  assert.deepEqual((await index.list(a)).map(session => session.id), ['A']);
  await fs.appendFile(sessionB, JSON.stringify({type:'session_info', name:'Updated'}) + '\n');
  index.markFile(sessionB);
  assert.equal((await index.list(b))[0].name, 'Updated');
  assert.equal((await index.list(a))[0].name, undefined);
});

test('session-events disconnects stalled clients exceeding buffer cap and closes all on shutdown', () => {
  const slow = {
    destroyed: false,
    writableEnded: false,
    writableLength: 0,
    writes: 0,
    write(chunk) {
      this.writes++;
      this.writableLength += chunk.length;
      return false;
    },
    destroy() { this.destroyed = true; },
    end() { this.writableEnded = true; },
  };
  const healthy = {
    destroyed: false,
    writableEnded: false,
    writableLength: 0,
    writes: 0,
    write() { this.writes++; return true; },
    destroy() { this.destroyed = true; },
    end() { this.writableEnded = true; },
  };

  const events = createSessionEvents({
    initialClients: [],
    touchPanel: () => {},
    isCurrent: () => true,
    panelBinding: () => null,
    now: () => 0,
    maxBufferedBytes: 64,
  });

  events.subscribe(slow, 'p1');
  events.subscribe(healthy, 'p2');
  assert.equal(events.clientCount(), 2);

  events.broadcast({ kind: 'ping', data: 'x'.repeat(100) });
  assert.equal(slow.destroyed, true);
  assert.equal(healthy.destroyed, false);
  assert.equal(events.clientCount(), 1);

  events.closeAll();
  assert.equal(healthy.writableEnded, true);
  assert.equal(events.clientCount(), 0);
});

test('session events reach the current conversation and its workspace summaries', () => {
  const log = new Map();
  const bindings = new Map([
    ['same-session', {cwd:'project-a', sessionId:'session-a'}],
    ['same-session-phone', {cwd:'project-a', sessionId:'session-a'}],
    ['same-workspace', {cwd:'project-a', sessionId:'session-a2'}],
    ['other-workspace', {cwd:'project-b', sessionId:'session-b'}],
  ]);
  const events = createSessionEvents({
    initialClients: [], touchPanel() {}, isCurrent: () => true, now: () => 0,
    panelBinding: panel => bindings.get(panel), getDefaultCwd: () => 'project-a',
  });
  for (const panel of bindings.keys()) {
    log.set(panel, []);
    events.subscribe({write: line => log.get(panel).push(JSON.parse(line.slice(6)).kind)}, panel);
  }
  const record = {session:{sessionId:'session-a', sessionManager:{getCwd:() => 'project-a'}}, sequence:0};
  events.sendFor(record, {kind:'event'});
  events.sendToSession('session-a', 'project-a', {kind:'queue', queue:{count:1, paused:true}});
  events.sendFor(record, {kind:'done'});
  events.broadcastWorkspace('project-a', {kind:'archive'});
  events.broadcast({kind:'view-settings'});
  assert.deepEqual(log.get('same-session'), ['event','queue','done','archive','view-settings']);
  assert.deepEqual(log.get('same-session-phone'), log.get('same-session'));
  assert.deepEqual(log.get('same-workspace'), ['done','archive','view-settings']);
  assert.deepEqual(log.get('other-workspace'), ['view-settings']);
  assert.equal(record.sequence, 3);
});

test('voice worker pool close() terminates active worker cleanly', async () => {
  let killed = false;
  const recognize = createVoiceWorker('/tmp/unused', {
    launch: () => {
      const child = new EventEmitter();
      child.kill = () => { killed = true; child.emit('exit', 0); };
      child.send = () => {};
      return child;
    },
  });
  assert.equal(recognize.running(), false);
  const pending = recognize(Buffer.alloc(8));
  assert.equal(recognize.running(), true);
  recognize.close();
  assert.equal(killed, true);
  assert.equal(recognize.running(), false);
  await assert.rejects(pending);
});

test('independent routes return 405 instead of hanging on unsupported /api/voice method', async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'piweb-indep-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const health = createModuleHealth({ log: () => {} });
  let status = null, body = null, headers = null;
  const handler = await createIndependentRequestHandler({
    configDirectory: dir,
    clientDiagnostics: async () => {},
    json: (_res, data, code = 200, extra = {}) => { status = code; body = data; headers = extra; },
    readJson: async () => ({}),
    health,
  });
  const res = {};
  const result = await handler({ method: 'DELETE' }, res, new URL('http://localhost/api/voice'), { getUser: () => ({ id: 'u1' }) });
  assert.notEqual(result, false);
  assert.equal(status, 405);
  assert.equal(headers.allow, 'GET, POST');
  assert.ok(typeof body.error === 'string' && body.error.length > 0);
  handler.shutdown();
});
