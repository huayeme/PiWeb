import { createReadStream } from 'node:fs';
import { createInterface } from 'node:readline';

export const searchText = text => text.replace(/\s+/gu, ' ').trim().toLowerCase();

export async function findMessageSnippet(file, query, signal, {includeEntry = false} = {}) {
  signal?.throwIfAborted();
  const input = createReadStream(file, {encoding:'utf8', signal});
  const lines = createInterface({input, crlfDelay:Infinity});
  try {
    for await (const line of lines) {
      if (!line.includes('"message"')) continue;
      let entry;
      try { entry = JSON.parse(line); } catch { continue; }
      if (entry?.type !== 'message' || !['user', 'assistant'].includes(entry.message?.role)) continue;
      const {content} = entry.message;
      const text = (typeof content === 'string' ? content : Array.isArray(content)
        ? content.filter(block => block?.type === 'text' && typeof block.text === 'string').map(block => block.text).join(' ') : '')
        .replace(/\s+/gu, ' ').trim();
      const index = searchText(text).indexOf(query);
      if (index < 0) continue;
      const start = Math.max(0, index - 36), end = index + query.length + 64;
      const snippet = `${start ? '…' : ''}${text.slice(start, end).trim()}${end < text.length ? '…' : ''}`;
      return includeEntry ? {snippet, entryId:entry.id ?? null} : snippet;
    }
    return null;
  } catch (error) {
    if (['ENOENT', 'EACCES', 'EPERM', 'EISDIR'].includes(error.code)) return null;
    throw error;
  } finally {
    lines.close();
    input.destroy();
  }
}
