import '../../public/chat/chat-rules.js';
import { t } from '../../core/i18n.mjs';
const chatRules = globalThis.PiChatRules;

// Find the window using only roles and IDs, before projecting bodies or reading reply timings.
export function historyPage(entries, {rounds: count, before, from, preview}) {
  if (count == null || preview) return {entries};
  const rounds = Math.max(1, Math.min(chatRules.history.maxRounds, Number(count) || chatRules.history.rounds));
  const end = before ? entries.findIndex(entry => entry.id === before) : entries.length;
  if (end < 0) throw new Error(t('history.positionChanged'));
  const starts = [];
  for (let i = 0; i < end; i++) if (entries[i].message.role === 'user') starts.push(i);
  let start = starts.length > rounds ? starts[starts.length - rounds] : 0;
  if (!before && from != null) {
    const restored = entries.findIndex(entry => entry.id === from);
    if (restored >= 0 && restored < start) start = starts.findLast(index => index <= restored) ?? 0;
  }
  const page = entries.slice(start, end);
  return {
    entries: page,
    history: {hasMore: start > 0, before: page[0]?.id || null, rounds},
  };
}
