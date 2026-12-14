import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, truncate, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { outputFileChunks } from '../core/output-files.mjs';
import { createSessionRegistry } from '../features/chat/session-registry.mjs';

test('downloads declared files without starting an agent, retaining workspace and session checks', async t => {
  const root = await mkdtemp(join(tmpdir(), 'piweb-delivery-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const cwd = join(root, 'workspace');
  await mkdir(cwd);
  const targets = ['../home/.ssh/example.txt', '../.config/example.txt', '../config/example.txt', '../agent/example.txt'];
  for (const target of targets) {
    const file = join(cwd, target);
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, Buffer.alloc(150 * 1024, 42));
  }
  const large = join(cwd, 'large.bin');
  await writeFile(large, '');
  await truncate(large, 50 * 1024 * 1024 + 1);
  await writeFile(join(cwd, 'empty.txt'), '');
  const links = paths => [{ type: 'text', text: paths.map(path => `[file](${path})`).join('\n') }];
  const manager = {
    getCwd: () => cwd,
    getSessionId: () => 'session',
    getEntries: () => [
      { type: 'message', message: { role: 'assistant', content: links([...targets, 'large.bin', 'empty.txt']) } },
      { type: 'message', message: { role: 'user', content: links(['./large.bin']) } },
    ],
  };
  const {application} = createSessionRegistry({
    archived: async () => false, commandModels: { match: () => null },
    files: {
      find: id => id === 'session' ? {id, cwd} : null,
      open: () => manager,
    },
    buildSession: async () => assert.fail('downloads must not initialize the agent or its extensions'),
  });
  const download = (target, sessionId = 'session') => application.openDeliveredFile({target, sessionId});
  await assert.rejects(application.openDeliveredFile({target:targets[0], sessionId:'session', cwd:root}), {statusCode:404});
  for (const target of targets) {
    const file = await download(target);
    try {
      const chunks = [];
      for await (const chunk of outputFileChunks(file)) chunks.push(chunk);
      assert.deepEqual(chunks.map(chunk => chunk.length), [64, 64, 22].map(kib => kib * 1024));
      assert.deepEqual(Buffer.concat(chunks), Buffer.alloc(file.size, 42));
    } finally { await file.handle.close(); }
  }
  await assert.rejects(download(targets[0], 'other-session'), { statusCode: 404 });
  await assert.rejects(download('./large.bin'), { statusCode: 403 });
  const oversized = await download('large.bin');
  try {
    assert.equal(oversized.size, 50 * 1024 * 1024 + 1);
    assert.equal((await outputFileChunks(oversized).next()).value.length, 64 * 1024);
  } finally { await oversized.handle.close(); }
  const empty = await download('empty.txt');
  try {
    assert.equal(empty.size, 0);
    assert.equal((await outputFileChunks(empty).next()).done, true);
  } finally { await empty.handle.close(); }
});
