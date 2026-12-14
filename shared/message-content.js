import { t } from './i18n.js';

export const PiMessageContent = (() => {
  const markdownLinks = text => {
    const links = [];
    const pattern = /```[\s\S]*?```|`[^`\n]*`|(!?)\[([^\]\n]*)\]\((<[^>\n]+>|[^)\n]+)\)/g;
    for (const match of String(text || '').matchAll(pattern)) {
      if (match[1] === undefined) continue;
      let target = match[3].trim();
      if (target.startsWith('<')) target = target.slice(1, target.indexOf('>'));
      else target = target.replace(/\s+["'][\s\S]*$/, '');
      if (!target || /[\x00-\x1f]/.test(target)) continue;
      const remote = /^https?:\/\//i.test(target);
      const local = !remote && !/^[a-z][a-z0-9+.-]*:/i.test(target) && !target.startsWith('#') && !target.startsWith('//');
      if (remote || local) links.push({ markdown: match[0], target, label: match[2], image: match[1] === '!', local });
    }
    return links;
  };
  const localFileReferences = text => markdownLinks(text).filter(link => link.local);
  const assistantParts = message => {
    const parts = [];
    for (const item of Array.isArray(message?.content) ? message.content : []) {
      if (item.type === 'text') parts.push({ type: 'text', text: item.text || '', attachments: localFileReferences(item.text) });
      else if (item.type === 'thinking') parts.push({ type: 'thinking', text: item.thinking ?? item.text ?? '' });
      else if (item.type === 'toolCall') parts.push({ type: 'tool', id: item.id, name: item.name, arguments: item.arguments || {} });
      else if (item.type === 'image') parts.push({ type: 'image', data: item.data, mimeType: item.mimeType || 'image/png' });
    }
    if (message?.errorMessage && message.stopReason !== 'aborted') parts.push({ type: 'error', text: message.errorMessage });
    return parts;
  };
  const resultParts = result => (result?.content || []).flatMap(item => {
    if (item.type === 'text') return [{ type: 'text', text: item.text || '' }];
    if (item.type === 'image') return [{ type: 'image', data: item.data, mimeType: item.mimeType || 'image/png' }];
    return [];
  });
  const inputTokens = u => u.input || 0;
  const usageTotals = u => ({ input: inputTokens(u), output: u.output || 0, cacheRead: u.cacheRead || 0, cacheWrite: u.cacheWrite || 0, total: u.totalTokens ?? (inputTokens(u) + (u.cacheRead || 0) + (u.cacheWrite || 0) + (u.output || 0)), cost: u.cost?.total || 0 });
  const emptyUsage = () => ({input:0, output:0, cacheRead:0, cacheWrite:0, total:0, cost:0, calls:0, priced:0});
  function addUsage(total, source) {
    if (!source) return;
    const usage = usageTotals(source);
    total.input += usage.input;
    total.output += usage.output;
    total.cacheRead += usage.cacheRead;
    total.cacheWrite += usage.cacheWrite;
    total.total += usage.total;
    total.calls++;
    if (Number.isFinite(source.cost?.total)) {
      total.cost += source.cost.total;
      total.priced++;
    }
  }

  const summarizeTurn = messages => {
    const parts = [], usage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0, cost: 0 }, calls = new Map();
    let timestamp, durationMs = 0;
    for (const message of messages) {
      if (message.role === 'assistant') {
        for (const part of assistantParts(message)) { parts.push(part); if (part.type === 'tool') calls.set(part.id, part.name); }
        if (message.timestamp) timestamp = message.timestamp;
        durationMs += message.durationMs || 0;
        if (message.usage) {
          const current = usageTotals(message.usage);
          for (const key of Object.keys(usage)) usage[key] += current[key];
        }
      } else if (message.role === 'toolResult') {
        parts.push({ type: 'result', id: message.toolCallId, name: message.toolName || calls.get(message.toolCallId) || t('chat.toolFallback'), isError: !!message.isError, content: resultParts(message) });
      }
    }
    return { parts, usage, timestamp, durationMs };
  };
  const tableCells = line => {
    const cells = line.trim().split(/(?<!\\)\|/);
    if (cells[0] === '') cells.shift();
    if (cells.at(-1) === '') cells.pop();
    return cells.map(cell => cell.trim().replace(/\\\|/g, '|'));
  };
  const markdownBlocks = (source, inline, paragraph) => {
    const lines = source.split('\n'), output = [];
    let pending = [];
    const flush = () => { if (pending.length) output.push(paragraph(pending.join('\n'))); pending = []; };
    for (let i = 0; i < lines.length; i++) {
      const header = tableCells(lines[i]);
      const separator = i + 1 < lines.length ? tableCells(lines[i + 1]) : [];
      if (!lines[i].includes('|') || header.length !== separator.length || !separator.length || !separator.every(cell => /^:?-{3,}:?$/.test(cell))) {
        pending.push(lines[i]); continue;
      }
      flush();
      const align = separator.map(cell => cell.startsWith(':') && cell.endsWith(':') ? 'center' : cell.endsWith(':') ? 'right' : 'left');
      const row = (cells, tag) => '<tr>' + header.map((_, column) => `<${tag} style="text-align:${align[column]}"${tag === 'th' ? ' scope="col"' : ''}>${inline(cells[column] || '')}</${tag}>`).join('') + '</tr>';
      let body = ''; i += 2;
      while (i < lines.length && lines[i].trim() && lines[i].includes('|')) body += row(tableCells(lines[i++]), 'td');
      i--;
      output.push('<div class="markdown-table" tabindex="0" role="region" aria-label="' + t('chat.table') + '"><table><thead>' + row(header, 'th') + '</thead><tbody>' + body + '</tbody></table></div>');
    }
    flush(); return output.join('');
  };
  return { markdownBlocks, markdownLinks, localFileReferences, assistantParts, resultParts, inputTokens, usageTotals, summarizeTurn,
    emptyUsage, addUsage };
})();
