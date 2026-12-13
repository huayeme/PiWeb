import { createReadStream } from 'node:fs';
import { createInterface } from 'node:readline';
import { PiChatRules } from '../../shared/chat-rules.js';

export const searchText = text => text.replace(/\s+/gu, ' ').trim().toLowerCase();
const titleLength = PiChatRules.sessionTitleLength;
const unavailable = new Set(['ENOENT', 'EACCES', 'EPERM', 'EISDIR']);

function projectMessage(entry, query, entryId) {
  if (entry.type !== 'message' || !['user', 'assistant'].includes(entry.message?.role)) return {};
  const {role, content} = entry.message;
  const text = (typeof content === 'string' ? content : Array.isArray(content)
    ? content.filter(block => block?.type === 'text' && typeof block.text === 'string').map(block => block.text).join(' ')
    : '').replace(/\s+/gu, ' ').trim();
  const firstText = role === 'user' ? text.slice(0, titleLength) : '';
  const index = text.toLowerCase().indexOf(query);
  if (index < 0) return {firstText};
  const start = Math.max(0, index - 36), end = index + query.length + 64;
  const snippet = `${start ? '…' : ''}${text.slice(start, end).trim()}${end < text.length ? '…' : ''}`;
  return {firstText, match:{snippet, entryId}};
}

function searchBranch(entries, query, signal) {
  let firstText = '', match = null;
  for (const entry of entries) {
    signal?.throwIfAborted();
    const item = projectMessage(entry, query, entry.id ?? null);
    firstText ||= item.firstText ?? '';
    match ||= item.match ?? null;
    if (firstText && match) break;
  }
  return {firstText, match};
}

export function createSessionSearch({readHistory, resolveDirectory, defaultWorkspace}) {
  return async function searchSession(row, query, signal) {
    signal?.throwIfAborted();
    const history = readHistory(row.id, row.cwd);
    if (history) return {...searchBranch(history.entries, query, signal), name:history.name};
    if (!row.path) return null;

    const input = createReadStream(row.path, {encoding:'utf8', signal});
    const lines = createInterface({input, crlfDelay:Infinity});
    try {
      const branches = new Map();
      let header, leaf, name, firstText = '', match = null;
      for await (const line of lines) {
        signal?.throwIfAborted();
        let entry;
        try { entry = JSON.parse(line); }
        catch { continue; }
        if (!entry || typeof entry !== 'object') continue;
        if (!header) {
          if (entry.type !== 'session' || entry.id !== row.id) return null;
          const cwd = typeof entry.cwd === 'string' && entry.cwd ? entry.cwd : defaultWorkspace;
          if (resolveDirectory(cwd) !== row.cwd) return null;
          header = entry;
          continue;
        }
        if (entry.type === 'session') continue;
        if (entry.type === 'session_info') name = typeof entry.name === 'string' ? entry.name.trim() || undefined : undefined;
        if ((header.version ?? 1) < 2) {
          // Pi assigns entry IDs when opening legacy linear transcripts.
          const item = projectMessage(entry, query, null);
          firstText ||= item.firstText ?? '';
          match ||= item.match ?? null;
        } else if (typeof entry.id === 'string') {
          const parent = branches.get(entry.parentId);
          const item = parent?.firstText && parent.match ? {} : projectMessage(entry, query, entry.id);
          // The parent already precedes its children in Pi's append-only files. Share its summary
          // when this entry does not contribute either the first title or the first matching message.
          const title = parent?.firstText || item.firstText || '';
          const hit = parent?.match ?? item.match ?? null;
          leaf = parent && parent.firstText === title && parent.match === hit ? parent : {firstText:title, match:hit};
          branches.set(entry.id, leaf);
        } else {
          // The last parsed entry determines Pi's leaf, even when it has no usable ID.
          leaf = undefined;
        }
      }
      signal?.throwIfAborted();
      if (!header) return null;
      return {name, firstText:leaf?.firstText ?? firstText, match:leaf?.match ?? match};
    } catch (error) {
      if (unavailable.has(error.code)) return null;
      throw error;
    } finally {
      lines.close();
      input.destroy();
    }
  };
}
