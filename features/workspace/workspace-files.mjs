import '../../public/chat/chat-rules.js';
const chatRules=globalThis.PiChatRules;
import fs from 'node:fs/promises';
import path from 'node:path';
import { t } from '../../core/i18n.mjs';

export async function workspaceFiles(cwd, query = '') {
  const root = await fs.realpath(cwd);
  const within = file => file === root || file.startsWith(root + path.sep);
  if (query.includes('\0') || path.isAbsolute(query)) throw new Error(t('mention.onlyCurrentWorkspace'));
  const slash = query.lastIndexOf('/');
  const relative = slash < 0 ? '' : query.slice(0, slash + 1);
  const search = query.slice(slash + 1).toLowerCase();
  const lexical = path.resolve(root, relative);
  if (!within(lexical)) throw new Error(t('mention.outsideDirectory'));
  const directory = await fs.realpath(lexical);
  if (!within(directory)) throw new Error(t('mention.outsideDirectory'));
  const entries = [];
  for (const entry of await fs.readdir(directory, {withFileTypes:true})) {
    if (/[\x00-\x1f]/.test(entry.name) || !entry.name.toLowerCase().includes(search)) continue;
    const target = path.join(directory, entry.name);
    try {
      const resolved = await fs.realpath(target);
      if (!within(resolved)) continue;
      const stat = await fs.stat(resolved);
      if (!stat.isDirectory() && !stat.isFile()) continue;
      entries.push({name:entry.name, relative:relative + entry.name, path:target, directory:stat.isDirectory()});
    } catch {}
  }
  entries.sort((a,b) => Number(b.directory)-Number(a.directory) || a.name.localeCompare(b.name));
  return {entries:entries.slice(0,chatRules.workspaceFileLimit), truncated:entries.length > chatRules.workspaceFileLimit};
}
