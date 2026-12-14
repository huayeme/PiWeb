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
  } else if (!before && (around != null || from != null)) {
    const target = entries.findIndex(entry => entry.id === (around ?? from));
    // Restoring a position already in the latest page can keep that page.
    if (target >= 0 && (around != null || target < start)) {
      const targetRound = starts.findLastIndex(index => index <= target);
      const firstRound = Math.max(0, targetRound - Math.floor(rounds / 2));
      start = targetRound < 0 ? 0 : starts[firstRound];
      end = starts[firstRound + rounds] ?? entries.length;
    }
  }
  const page = entries.slice(start, end);
  return {
    entries: page,
    history: {hasMore: start > 0, before: page[0]?.id || null, rounds,
      ...(!before && end < entries.length && entries[end]?.id ? {after:entries[end].id} : {})},
  };
}
