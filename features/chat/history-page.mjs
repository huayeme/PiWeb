import { PiChatRules as chatRules } from '../../shared/chat-rules.js';
import { t } from '../../core/i18n.mjs';

export function historyPage(entries, {rounds: count, before, after, from, around}) {
  if (count == null) return {entries};
  const parsed = typeof count === 'number'
    ? count
    : typeof count === 'string' && count.trim() !== ''
      ? Number(count.trim())
      : NaN;
  const rounds = Number.isSafeInteger(parsed) && parsed > 0
    ? Math.min(chatRules.history.maxRounds, parsed)
    : chatRules.history.rounds;
  let end = before ? entries.findIndex(entry => entry.id === before) : entries.length;
  const afterIndex = after ? entries.findIndex(entry => entry.id === after) : -1;
  if (end < 0 || (after && afterIndex < 0)) throw new Error(t('history.positionChanged'));
  const starts = [];
  for (let i = 0; i < end; i++) if (entries[i].message?.role === 'user') starts.push(i);
  let start = starts.length > rounds ? starts[starts.length - rounds] : 0;
  if (after) {
    start = afterIndex;
    end = starts.filter(index => index > start)[rounds - 1] ?? entries.length;
  } else if (!before && around != null) {
    const target = entries.findIndex(entry => entry.id === around);
    if (target >= 0) {
      const round = starts.findLastIndex(index => index <= target);
      start = starts[Math.max(0, round - Math.floor(rounds / 2))] ?? 0;
      if (round < 0) start = 0;
      end = starts.filter(index => index > start)[rounds - 1] ?? entries.length;
    }
  } else if (!before && from != null) {
    const restored = entries.findIndex(entry => entry.id === from);
    if (restored >= 0 && restored < start) start = starts.findLast(index => index <= restored) ?? 0;
  }
  const page = entries.slice(start, end);
  return {
    entries: page,
    history: {hasMore: start > 0, before: page[0]?.id || null, rounds,
      ...((around || after) && end < entries.length && entries[end]?.id ? {after:entries[end].id} : {})},
  };
}
