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

export function createMessageUsage({ totalEl, getTurn, isStreaming }) {
  const { inputTokens } = PiMessageContent;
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
    meta.append(btn, stats);
    (el.querySelector('.col') || el).appendChild(meta);
    return { meta, stats };
  }

  let total = { input: 0, output: 0 };

  function renderTotal() {
    totalEl.textContent = `${t('usage.input')} ${fmtTokens(total.input)} · ${t('usage.output')} ${fmtTokens(total.output)} tokens`;
  }

  function bumpTotal(u) {
    if (!u) return;
    total.input += inputTokens(u);
    total.output += u.output || 0;
    renderTotal();
  }

  function resetTotal() {
    total = { input: 0, output: 0 };
    renderTotal();
  }

  function addUsage(b, msg) {
    if (msg?.timestamp) b.time = msg.timestamp;
    if (msg?.stopReason === 'aborted') b.stopped = true;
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
