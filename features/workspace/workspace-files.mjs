import { PiChatRules as chatRules } from '../../shared/chat-rules.js';
import fs from 'node:fs/promises';
import path from 'node:path';
import { t } from '../../core/i18n.mjs';

export async function workspaceFiles(cwd, query = '') {
  const root = await fs.realpath(cwd);
  const within = file => {
    const rel = path.relative(root, file);
    return rel !== '..' && !rel.startsWith('..' + path.sep) && !path.isAbsolute(rel);
  };
  const normalizedQuery = String(query || '').replaceAll('\\', '/');
  if (normalizedQuery.includes('\0') || path.isAbsolute(query) || normalizedQuery.startsWith('/')) throw new Error(t('mention.onlyCurrentWorkspace'));
  const slash = normalizedQuery.lastIndexOf('/');
  const relative = slash < 0 ? '' : normalizedQuery.slice(0, slash + 1);
  const search = normalizedQuery.slice(slash + 1).toLowerCase();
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
