import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const run = promisify(execFile);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const browserScripts = ['public/chat/chat-rules.js', 'public/chat/voice-rules.js', 'public/core/workspace-link.js', 'public/settings/prompt-rules.js', 'shared/i18n.js', 'shared/message-content.js'];

// Shared modules and their server consumers must import without a DOM or globals.
function importers() {
  const found = new Set();
  for (const dir of ['core', 'features', 'routes', 'shared']) {
    for (const entry of fs.readdirSync(path.join(root, dir), { recursive: true, withFileTypes: true })) {
      if (!entry.isFile() || !entry.name.endsWith('.mjs')) continue;
      const file = path.join(entry.parentPath, entry.name);
      const source = fs.readFileSync(file, 'utf8');
      if (browserScripts.some(name => source.includes(path.basename(name)))) found.add(path.relative(root, file));
    }
  }
  return [...found, ...browserScripts].sort();
}

test('shared browser scripts and their server importers load in a fresh process', async () => {
  const failures = [];
  for (const file of importers()) {
    try {
      const specifier = `./${file.replaceAll('\\', '/')}`;
      await run(process.execPath, ['--input-type=module', '-e', `await import(${JSON.stringify(specifier)});
        if (Object.hasOwn(globalThis, 't') || Object.getOwnPropertyNames(globalThis).some(name => /^Pi[A-Z]/.test(name)))
          throw new Error('Shared module published a global');`], { cwd: root, timeout: 30000 });
    } catch (error) {
      failures.push(`${file}: ${(error.stderr || error.message).trim().split('\n')[0]}`);
    }
  }
  assert.deepEqual(failures, []);
});
