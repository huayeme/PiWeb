import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { browseWorkspaceDirectories, expandWorkspacePath } from '../features/workspace/workspace-directories.mjs';

test('browseWorkspaceDirectories lists subdirectories and filters by partial name', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'piweb-browse-'));
  try {
    fs.mkdirSync(path.join(root, 'alpha'));
    fs.mkdirSync(path.join(root, 'alpine'));
    fs.mkdirSync(path.join(root, 'beta'));
    fs.mkdirSync(path.join(root, '.hidden'));
    fs.writeFileSync(path.join(root, 'notes.txt'), 'hi');

    const all = browseWorkspaceDirectories('', root);
    assert.equal(all.base, root);
    assert.equal(all.exists, true);
    assert.deepEqual(all.entries.map(e => e.name), ['alpha', 'alpine', 'beta']);

    const filtered = browseWorkspaceDirectories(path.join(root, 'alp'), root);
    assert.equal(filtered.base, root);
    assert.equal(filtered.exists, false);
    assert.deepEqual(filtered.entries.map(e => e.name), ['alpha', 'alpine']);

    const hidden = browseWorkspaceDirectories(path.join(root, '.h'), root);
    assert.deepEqual(hidden.entries.map(e => e.name), ['.hidden']);

    const missing = browseWorkspaceDirectories(path.join(root, 'brand-new'), root);
    assert.equal(missing.exists, false);
    assert.equal(missing.resolved, path.join(root, 'brand-new'));
    assert.deepEqual(missing.entries, []);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('expandWorkspacePath expands leading tilde to home directory', () => {
  assert.equal(expandWorkspacePath('~'), path.resolve(os.homedir()));
  assert.equal(expandWorkspacePath('~/demo'), path.resolve(path.join(os.homedir(), 'demo')));
});
