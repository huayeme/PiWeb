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

const fmtTokens = n => (n >= 10000 ? `${Math.round(n / 1000)}k` : n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n));

export function fmtTime(ts) {
  const d = new Date(ts);
  const hm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  const now = new Date();
  const md = `${d.getMonth() + 1}/${d.getDate()}`;
  return d.getFullYear() === now.getFullYear() ? `${md} ${hm}` : `${d.getFullYear()}/${md} ${hm}`;
}

export function createMessageUsage({ totalEl, panels, getTurn, isStreaming }) {
  const { usageTotals } = PiMessageContent;
  const { icons: ICON } = PiUI;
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
    const short = b.stats.inlineDuration;
    if (short && short.textContent !== text) short.textContent = text;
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
    if (b.stopped) add(t('chat.stoppedMarker'));
    if (b.stats.inlineTime) b.stats.inlineTime.textContent = b.time
      ? new Date(b.time).toLocaleTimeString([], {hour:'2-digit', minute:'2-digit'}) : '';
    if (b.stats.inlineDuration) b.stats.inlineDuration.textContent = '';
    renderReplyTimer(b);
  }

  function addMeta(el, getText) {
    const meta = document.createElement('div');
    meta.className = 'meta';
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'copy';
    btn.title = t('chat.copyMessage');
    btn.setAttribute('aria-label', t('chat.copy'));
    btn.innerHTML = COPY_ICON;
    let copyTimer;
    btn.onclick = async e => {
      e.stopPropagation();
      const ok = await copyText(getText());
      btn.classList.toggle('done', ok);
      btn.innerHTML = ok ? DONE_ICON : COPY_ICON;
      btn.title = ok ? t('chat.copiedShort') : t('chat.copyFailed');
      clearTimeout(copyTimer);
      copyTimer = setTimeout(() => {
        btn.innerHTML = COPY_ICON;
        btn.classList.remove('done');
        btn.title = t('chat.copyMessage');
      }, 1200);
    };
    const stats = document.createElement('span');
    stats.className = 'stats';
    stats.hidden = true;
    const inlineTiming = document.createElement('span');
    inlineTiming.className = 'message-timing';
    const inlineTime = PiUI.element('span', 'timing-time'), inlineDuration = PiUI.element('span', 'timing-duration');
    inlineTiming.append(inlineTime, inlineDuration);
    Object.assign(stats, {inlineTime, inlineDuration});
    const more = document.createElement('button');
    more.type = 'button';
    more.className = 'copy meta-more';
    more.title = more.ariaLabel = t('ui.more');
    more.setAttribute('aria-haspopup', 'dialog');
    more.setAttribute('aria-expanded', 'false');
    more.setAttribute('aria-controls', 'messageTimeDetails');
    more.innerHTML = ICON.moreVertical;
    more.onclick = () => toggleMessageDetails(more, stats);
    meta.append(inlineTiming, btn, stats, more);
    (el.querySelector('.col') || el).appendChild(meta);
    return { meta, stats };
  }

  const emptyTotal = () => ({ input:0, output:0, cacheRead:0, cacheWrite:0, total:0, cost:0, calls:0, priced:0 });
  let total = emptyTotal();
  let details = null, messageDetails = null;
  const hasCost = () => total.calls === total.priced;

  function closeMessageDetails() {
    if (!messageDetails) return;
    const {popover, trigger, stats} = messageDetails;
    panels.forget(popover);
    stats.hidden = true;
    if (trigger.parentElement) trigger.before(stats);
    popover.remove();
    trigger.setAttribute('aria-expanded', 'false');
    messageDetails = null;
  }

  function toggleMessageDetails(trigger, stats) {
    const same = messageDetails?.trigger === trigger;
    closeMessageDetails();
    if (same || !stats.textContent) return;
    closeDetails();
    const popover = PiUI.element('div', 'pop meta-time');
    popover.id = 'messageTimeDetails';
    popover.setAttribute('role', 'dialog');
    popover.setAttribute('aria-label', t('chat.messageTime'));
    stats.hidden = false;
    popover.append(stats);
    document.body.append(popover);
    trigger.setAttribute('aria-expanded', 'true');
    messageDetails = {popover, trigger, stats};
    panels.place(popover, trigger, {exactWidth:true});
    requestAnimationFrame(() => popover.classList.add('in'));
  }

  function showDetails() {
    const title = t('usage.title');
    details.replaceChildren(PiUI.element('div', 'pop-t', title));
    const rows = [[t('usage.input'), total.input], [t('usage.output'), total.output]];
    if (total.cacheRead) rows.push([t('usage.cacheRead'), total.cacheRead]);
    if (total.cacheWrite) rows.push([t('usage.cacheWrite'), total.cacheWrite]);
    rows.push([t('usage.total'), total.total]);
    if (hasCost()) rows.push([t('usage.cost'), '$' + total.cost.toFixed(4)]);
    rows.push([t('usage.modelCalls'), t('usage.times', {n:total.calls})]);
    for (const [label, value] of rows) {
      const row = PiUI.element('div', 'pop-r');
      row.append(PiUI.element('span', '', label), PiUI.element('b', '', String(value)));
      details.append(row);
    }
    panels.place(details, totalEl, {exactWidth:true});
  }

  function closeDetails() {
    if (!details) return;
    panels.forget(details);
    details.remove();
    details = null;
    totalEl.setAttribute('aria-expanded', 'false');
  }

  totalEl.onclick = () => {
    if (details) return closeDetails();
    closeMessageDetails();
    const popover = details = PiUI.element('div', 'pop');
    details.id = 'usageDetails';
    details.setAttribute('role', 'region');
    details.setAttribute('aria-label', t('usage.title'));
    document.body.append(details);
    totalEl.setAttribute('aria-expanded', 'true');
    showDetails();
    requestAnimationFrame(() => popover.classList.add('in'));
  };
  document.addEventListener('pointerdown', event => {
    if (details && !details.contains(event.target) && !totalEl.contains(event.target)) closeDetails();
    if (messageDetails && !messageDetails.popover.contains(event.target) && !messageDetails.trigger.contains(event.target)) {
      closeMessageDetails();
    }
  }, true);
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape') {
      closeDetails();
      closeMessageDetails();
    }
  });

  function renderTotal() {
    totalEl.hidden = false;
    totalEl.textContent = t(hasCost() ? 'usage.summary' : 'usage.summaryNoCost', {
      input:fmtTokens(total.input), output:fmtTokens(total.output), cost:'$' + total.cost.toFixed(2),
    });
    if (details) showDetails();
  }

  function bumpTotal(u) {
    if (!u) return;
    const usage = usageTotals(u);
    total.input += usage.input;
    total.output += usage.output;
    total.cacheRead += usage.cacheRead;
    total.cacheWrite += usage.cacheWrite;
    total.total += usage.total;
    total.calls++;
    if (Number.isFinite(u.cost?.total)) {
      total.cost += u.cost.total;
      total.priced++;
    }
    renderTotal();
  }

  function resetTotal() {
    closeDetails();
    closeMessageDetails();
    total = emptyTotal();
    renderTotal();
  }

  function addUsage(b, msg) {
    if (msg?.timestamp) b.time = msg.timestamp;
    if (msg?.stopReason === 'aborted') {
      b.stopped = true;
      if (b.el.hidden) {
        b.body.append(PiUI.element('span', 'reply-timer', t('chat.stoppedMarker')));
        b.el.hidden = false;
      }
    }
    if (Number.isFinite(msg?.replyStartedAt) && Number.isFinite(msg?.replyEndedAt)) {
      b.replyStartedAt = msg.replyStartedAt;
      b.replyEndedAt = msg.replyEndedAt;
    }
    bumpTotal(msg?.usage);
    renderStats(b);
  }

  return Object.freeze({
    addMeta,
    addUsage,
    bumpTotal,
    renderReplyTimer,
    renderStats,
    resetTotal,
    snapshotTotal: () => ({ ...total }),
    restoreTotal(saved) { total = { ...saved }; renderTotal(); },
  });
}
