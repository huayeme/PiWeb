import { t } from '../../shared/i18n.js';
import { PiMessageContent } from '../../shared/message-content.js';
import { PiUI } from '../core/ui-common.js';

export async function copyText(text) {
  if (!text) return false;
  try { await navigator.clipboard.writeText(text); return true; } catch {}
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.setAttribute('readonly', '');
  ta.style.cssText = 'position:fixed;top:0;left:0;opacity:0';
  document.body.appendChild(ta);
  ta.select();
  let ok = false;
  try { ok = document.execCommand('copy'); } catch { ok = false; }
  ta.remove();
  return ok;
}

export const fmtTokens = n => (n >= 10000 ? `${Math.round(n / 1000)}k` : n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n));

export function fmtTime(ts) {
  const d = new Date(ts);
  const hm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  const now = new Date();
  const md = `${d.getMonth() + 1}/${d.getDate()}`;
  return d.getFullYear() === now.getFullYear() ? `${md} ${hm}` : `${d.getFullYear()}/${md} ${hm}`;
}

export function createMessageUsage({ totalEl, placePanel, forgetPanel, getTurn, isStreaming }) {
  const { inputTokens, usageTotals } = PiMessageContent;
  const { icons: ICON, escape: esc } = PiUI;
  const COPY_ICON = ICON.copy;
  const DONE_ICON = ICON.done;

  function renderReplyTimer(b) {
    if (!b?.replyStartedAt) return;
    const live = isStreaming() && b === getTurn();
    const ended = Number.isFinite(b.replyEndedAt) ? b.replyEndedAt : null;
    if (!live && ended === null) { b.timer?.remove(); b.timer = null; return; }
    if (!b.timer) {
      b.timer = document.createElement('span');
      b.timer.className = 'reply-timer';
    }
    if (b.timer.parentNode !== b.stats) b.stats.append(b.timer);
    const seconds = Math.max(0, ((live ? Date.now() : ended) - b.replyStartedAt) / 1000);
    const elapsed = Math.round(seconds);
    const minutes = Math.floor(elapsed / 60);
    const secondsLabel = t('chat.seconds', { n: elapsed % 60 });
    const text = ` · ${minutes ? `${t('chat.minutes', { n: minutes })} ` : ''}${secondsLabel}`;
    if (b.timer.textContent !== text) b.timer.textContent = text;
  }

  setInterval(() => {
    const turn = getTurn();
    if (isStreaming() && turn) renderReplyTimer(turn);
  }, 100);

  function renderStats(b) {
    if (!b.stats) return;
    b.stats.textContent = '';
    const add = value => {
      if (b.stats.firstChild) b.stats.append(' · ');
      b.stats.append(value);
    };
    if (b.time) add(fmtTime(b.time));
    // A reply that was stopped short must say so; otherwise it reads as a complete answer.
    if (b.stopped) add(t('chat.stoppedMarker'));
    renderReplyTimer(b);
  }

  function usageRows(u, calls) {
    const rows = [[t('usage.input'), String(u.input)], [t('usage.output'), String(u.output)]];
    if (u.cacheRead) rows.push([t('usage.cacheRead'), String(u.cacheRead)]);
    if (u.cacheWrite) rows.push([t('usage.cacheWrite'), String(u.cacheWrite)]);
    rows.push([t('usage.total'), String(u.total)]);
    if (u.cost) rows.push([t('usage.cost'), `$${u.cost.toFixed(4)}`]);
    if (calls) rows.push([t('usage.modelCalls'), t('usage.times', { n: u.calls })]);
    return rows;
  }

  let pop = null, popFor = null;
  function closePop() {
    forgetPanel(pop);
    pop?.remove();
    pop = null;
    popFor = null;
  }

  let metaTimePop = null, metaTimeFor = null;
  function closeMetaTime() {
    if (!metaTimePop) return;
    forgetPanel(metaTimePop);
    metaTimePop.remove();
    metaTimeFor?.setAttribute('aria-expanded', 'false');
    metaTimePop = null;
    metaTimeFor = null;
  }

  function toggleMetaTime(anchor, stats) {
    if (metaTimeFor === anchor) return closeMetaTime();
    closeMetaTime();
    closePop();
    const panel = document.createElement('div');
    panel.className = 'pop meta-time';
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-label', t('chat.messageTime'));
    stats.hidden = false;
    panel.append(stats);
    document.body.appendChild(panel);
    anchor.setAttribute('aria-expanded', 'true');
    placePanel(panel, anchor, { exactWidth: true });
    requestAnimationFrame(() => panel.classList.add('in'));
    metaTimePop = panel;
    metaTimeFor = anchor;
  }

  function showPop(anchor, title, rows) {
    if (popFor === anchor) return closePop();
    closePop();
    closeMetaTime();
    pop = document.createElement('div');
    pop.className = 'pop';
    pop.innerHTML = `<div class="pop-t">${esc(title)}</div>`
      + rows.map(([k, v]) => `<div class="pop-r"><span>${esc(k)}</span><b>${esc(v)}</b></div>`).join('');
    document.body.appendChild(pop);
    placePanel(pop, anchor, { exactWidth: true });
    popFor = anchor;
    requestAnimationFrame(() => pop?.classList.add('in'));
  }

  document.addEventListener('pointerdown', e => {
    if (metaTimePop && !metaTimePop.contains(e.target) && !metaTimeFor?.contains(e.target)) closeMetaTime();
    if (pop && !pop.contains(e.target) && !popFor?.contains(e.target)) closePop();
  }, true);
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape') { closeMetaTime(); closePop(); }
  });

  function addMeta(el, getText) {
    const meta = document.createElement('div');
    meta.className = 'meta';
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'copy';
    btn.title = t('chat.copyMessage');
    btn.setAttribute('aria-label', t('chat.copy'));
    btn.innerHTML = COPY_ICON;
    btn.onclick = async e => {
      e.stopPropagation();
      const ok = await copyText(getText());
      btn.classList.toggle('done', ok);
      btn.innerHTML = ok ? DONE_ICON : COPY_ICON;
      btn.title = ok ? t('chat.copiedShort') : t('chat.copyFailed');
      clearTimeout(btn._t);
      btn._t = setTimeout(() => {
        btn.innerHTML = COPY_ICON;
        btn.classList.remove('done');
        btn.title = t('chat.copyMessage');
      }, 1200);
    };
    const stats = document.createElement('span');
    stats.className = 'stats';
    stats.hidden = true;
    const more = document.createElement('button');
    more.type = 'button';
    more.className = 'copy meta-more';
    more.title = more.ariaLabel = t('ui.more');
    more.setAttribute('aria-haspopup', 'dialog');
    more.setAttribute('aria-expanded', 'false');
    more.innerHTML = ICON.moreVertical;
    more.onclick = e => { e.stopPropagation(); toggleMetaTime(more, stats); };
    meta.append(btn, stats, more);
    (el.querySelector('.col') || el).appendChild(meta);
    return { meta, stats };
  }

  let total = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0, cost: 0, calls: 0 };
  const countedCompactions = new Set();

  function renderTotal() {
    // Always an entry to the usage detail, even at zero: the numbers are the point, not a reason to hide.
    totalEl.hidden = false;
    totalEl.textContent = t('usage.summary', {
      input: fmtTokens(total.input),
      output: fmtTokens(total.output),
      cost: `$${total.cost.toFixed(2)}`,
    });
    totalEl.onclick = e => { e.stopPropagation(); showPop(totalEl, t('usage.title'), usageRows(total, true)); };
  }

  function bumpTotal(u) {
    if (!u) return;
    total.input += inputTokens(u);
    total.output += u.output || 0;
    total.cacheRead += u.cacheRead || 0;
    total.cacheWrite += u.cacheWrite || 0;
    total.total += u.totalTokens ?? (inputTokens(u) + (u.cacheRead || 0) + (u.cacheWrite || 0) + (u.output || 0));
    total.cost += u.cost?.total || 0;
    total.calls += 1;
    renderTotal();
  }

  function countCompaction(record) {
    if (!record || record.status === 'running' || countedCompactions.has(record.id)) return;
    countedCompactions.add(record.id);
    for (const usage of record.usages || []) bumpTotal(usage);
  }

  function resetTotal() {
    countedCompactions.clear();
    total = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0, cost: 0, calls: 0 };
    renderTotal();
  }

  function addUsage(b, msg) {
    if (msg?.timestamp) b.time = msg.timestamp;
    if (msg?.stopReason === 'aborted') b.stopped = true;
    if (Number.isFinite(msg?.replyStartedAt) && Number.isFinite(msg?.replyEndedAt)) {
      b.replyStartedAt = msg.replyStartedAt;
      b.replyEndedAt = msg.replyEndedAt;
    }
    const u = msg?.usage;
    if (u) {
      b.usage = b.usage || { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0, cost: 0 };
      const current = usageTotals(u);
      for (const key of Object.keys(b.usage)) b.usage[key] += current[key];
      bumpTotal(u);
    }
    renderStats(b);
  }

  return Object.freeze({
    addMeta,
    addUsage,
    bumpTotal,
    closeMetaTime,
    closePop,
    countCompaction,
    renderReplyTimer,
    renderStats,
    renderTotal,
    resetTotal,
    snapshotTotal: () => ({ ...total }),
    restoreTotal(saved) { total = { ...saved }; renderTotal(); },
  });
}
