import '../../public/chat/chat-rules.js';
import { t } from '../../core/i18n.mjs';
const chatRules=globalThis.PiChatRules;

export function historyPage(snapshot, params) {
  if (!params?.has('rounds') || snapshot.preview) return snapshot;
  const rounds = Math.max(1, Math.min(chatRules.history.maxRounds, Number(params.get('rounds')) || chatRules.history.rounds));
  const all = snapshot.messages;
  const before = params.get('before');
  const end = before ? all.findIndex(m => m.entryId === before) : all.length;
  if (end < 0) throw new Error(t('history.positionChanged'));
  const starts = [];
  for (let i = 0; i < end; i++) if (all[i].role === 'user') starts.push(i);
  let start = starts.length > rounds ? starts[starts.length - rounds] : 0;
  if (!before && params.has('from')) {
    const restored = all.findIndex(m => m.entryId === params.get('from'));
    if (restored >= 0 && restored < start) {

      start = starts.findLast(index => index <= restored) ?? 0;
    }
  }
  const messages = all.slice(start, end);
  const calls = new Set(messages.flatMap(m => (Array.isArray(m.content) ? m.content : []).filter(c => c.type === 'toolCall').map(c => c.id)));
  return {...snapshot, messages,
    toolResults: (snapshot.toolResults || []).filter(r => calls.has(r.toolCallId)),
    historyUsage: before ? undefined : all.filter(m => m.role === 'assistant' && m.usage).map(m => m.usage),
    history: {hasMore: start > 0, before: messages[0]?.entryId || null, rounds},
  };
}
