import { t } from '../../core/i18n.mjs';
import { formatUserError } from '../../shared/error-format.js';

export function treeView(manager, home = '') {
  const entries = manager.getEntries();
  const byId = new Map(entries.map(e => [e.id, e]));
  const calls = new Map();
  const leafId = manager.getLeafId();
  const plain = content => typeof content === 'string' ? content : Array.isArray(content)
    ? content.filter(c => c.type === 'text').map(c => c.text).join('\n') : '';
  const normalize = text => text.replace(/[\n\t]/g, ' ').trim();
  const shorten = value => { const p = String(value || ''); return home && p.startsWith(home + '/') ? '~' + p.slice(home.length) : p; };
  function toolLabel(call) {
    if (!call) return "[tool]";
    const a = call.arguments || {}, name = call.name;
    let detail;
    if (['read', 'write', 'edit'].includes(name)) {
      detail = shorten(a.path || a.file_path);
      if (name === 'read' && (a.offset !== undefined || a.limit !== undefined)) {
        const start = a.offset ?? 1;
        detail += `:${start}${a.limit !== undefined ? '-' + (start + a.limit - 1) : ''}`;
      }
    } else if (name === 'bash') {
      const command = normalize(String(a.command || ''));
      detail = command.slice(0, 50) + (command.length > 50 ? '…' : '');
    } else if (name === 'grep') detail = `/${a.pattern || ''}/ in ${shorten(a.path || '.')}`;
    else if (name === 'find') detail = `${a.pattern || ''} in ${shorten(a.path || '.')}`;
    else if (name === 'ls') detail = shorten(a.path || '.');
    else { const args = JSON.stringify(a); detail = args.slice(0, 40) + (args.length > 40 ? '…' : ''); }
    return `[${name}: ${detail}]`;
  }
  for (const e of entries) if (e.type === 'message' && e.message.role === 'assistant' && Array.isArray(e.message.content)) {
    for (const c of e.message.content) if (c.type === 'toolCall') calls.set(c.id, c);
  }
  const hiddenTypes = new Set(["usage", "label", "context_edit", "custom", "model_change", "thinking_level_change", "session_info"]);
  const visible = entries.filter(e => {
    if (hiddenTypes.has(e.type) || (e.type === 'message' && e.message.role === 'system')) return false;
    if (e.type === 'message' && e.message.role === 'assistant' && e.id !== leafId) {
      const m = e.message;
      return !!plain(m.content).trim() || !!(m.stopReason && !['stop', 'toolUse'].includes(m.stopReason));
    }
    return true;
  });
  const visibleIds = new Set(visible.map(e => e.id));
  return visible.map(e => {
    const m = e.type === 'message' ? e.message : null;
    const content = plain(m?.content ?? e.content) || e.summary
      // A stopped reply leaves the kernel's "Request was aborted" in errorMessage; the branch
      // list says that in the reader's language instead of echoing an internal message.
      || (m?.stopReason === 'aborted' ? '' : (m?.errorMessage ? formatUserError(m.errorMessage) : '')) || '';
    let summary = normalize(content).slice(0, 200);
    if (m?.role === 'toolResult') {
      const call = calls.get(m.toolCallId);
      summary = call ? toolLabel(call) : `[${m.toolName || 'tool'}]`;
    } else if (m?.role === 'bashExecution') summary = `[bash: ${normalize(m.command || '').slice(0, 50)}]`;
    else if (m?.role === 'assistant' && !summary) summary = m.stopReason === 'aborted' ? t('tree.aborted') : t('tree.toolOrAttachment');
    else if (e.type === 'compaction') summary = t('tree.compaction', { n: Math.round((e.tokensBefore || 0) / 1000) });
    else if (e.type === 'branch_summary') summary = t('tree.branchSummary') + summary;
    if (!summary) summary = m?.role === 'user' ? t('tree.imageOrAttachment') : t('tree.record');
    let parent = e.parentId ?? null;
    while (parent !== null && !visibleIds.has(parent)) parent = byId.get(parent)?.parentId ?? null;
    return {id:e.id, parent, who:m?.role === 'user' ? 'you' : m?.role === 'assistant' ? 'ai' : 'other',
      text:summary, content:content || summary, time:e.timestamp, type:e.type, role:m?.role, current:e.id === leafId};
  });
}
