import { t } from '../../shared/i18n.js';
import { formatUserError } from '../../shared/error-format.js';
import { PiMessageContent } from '../../shared/message-content.js';
import { PiUI } from '../core/ui-common.js';
import { PiUserMember } from '../core/member-identity.js';
import { PiChatRules } from '../../shared/chat-rules.js';
import { PiChatQuote } from './chat-quote.js';
import { renderMentionText } from './message-mentions.js';
import { createMarkdownRenderer } from './markdown.js';
import { copyText, createMessageUsage, fmtTime } from './message-usage.js';
import { createMessageSteps } from './message-steps.js';

export function attachmentStrip(list, onRemove) {
  const box = document.createElement('div');
  box.className = 'atts';
  for (const im of list) {
    const cell = document.createElement('div');
    cell.className = 'att';
    cell.quoteImage = im;
    const img = document.createElement('img');
    img.src = im.url || `data:${im.mimeType || 'image/png'};base64,${im.data}`;
    img.alt = t('chat.imageAlt');
    img.onclick = event => { event.preventDefault(); event.stopPropagation(); PiUI.viewImage(img.src); };
    cell.appendChild(img);
    if (onRemove) {
      const x = document.createElement('button');
      x.type = 'button';
      x.className = 'rm ui-icon';
      x.title = t('chat.remove');
      x.innerHTML = PiUI.icons.close;
      x.setAttribute('aria-label', t('chat.removeImage'));
      x.onclick = () => onRemove(im);
      cell.appendChild(x);
    }
    box.appendChild(cell);
  }
  return box;
}

export function addQuoteButton(el, meta, { session, activeReply, status, quote }) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'copy quote-message';
  button.innerHTML = PiUI.icons.quote;
  button.title = button.ariaLabel = t('chat.quoteMessage');
  button.onclick = () => {
    if (session.archived()) return;
    if (!session.browsing() && session.streaming() && activeReply() === el) { status('notice', t('chat.replyNotFinished')); return; }
    const role = el.classList.contains('user') ? 'user' : 'assistant';
    const text = role === 'user'
      ? el.quoteContent.text
      : [...el.querySelectorAll('.body > .part')].map(p => p.quoteText ?? p.textContent).join('\n\n');
    const images = role === 'user'
      ? el.quoteContent.images
      : [...el.querySelectorAll('.body > .atts .att')].map(cell => cell.quoteImage).filter(Boolean);
    if (!text && !images.length) { status('notice', t('chat.nothingToQuote')); return; }
    quote({ text, images });
  };
  meta.insertBefore(button, meta.querySelector('.stats'));
}

export let paintMetrics;

// Owns the DOM for message rows, the live reply, and usage/metadata.
export function createChatMessages({ stream, totalEl, katex, session, viewport, panels, actions }) {
  const { assistantParts } = PiMessageContent;
  const { icons: ICON, escape: esc } = PiUI;
  const USER_ICON = ICON.user;
  let turn = null, streaming = false;
  const tools = new Map();
  let managedAI = {};
  const { scroll, schedule, hidden: chatPaintHidden, restoring: restoringScroll } = viewport;
  const { place: placePanel, forget: forgetPanel } = panels;
  const md = createMarkdownRenderer({ katex, session });

  const usage = createMessageUsage({
    totalEl,
    placePanel,
    forgetPanel,
    getTurn: () => turn,
    isStreaming: () => streaming,
  });

  document.addEventListener('click', async event => {
    const button = event.target.closest('.code-copy');
    if (!button || !button.closest('.code-block')) return;
    event.stopPropagation();
    const code = button.closest('.code-block').querySelector('pre code');
    const ok = await copyText(code.textContent);
    button.innerHTML = ok ? ICON.check : ICON.copy;
    button.toggleAttribute('data-copied', ok);
    button.title = ok ? t('chat.copied') : t('chat.copyFailedRetry');
    button.setAttribute('aria-label', ok ? t('chat.codeCopied') : t('chat.copyFailedRetry'));
    clearTimeout(button._copyTimer);
    button._copyTimer = setTimeout(() => {
      button.innerHTML = ICON.copy;
      button.removeAttribute('data-copied');
      button.title = t('chat.copyCode');
      button.setAttribute('aria-label', t('chat.copyCode'));
    }, 1500);
  });

  function splitQuotedMessage(text) {
    const match = PiChatQuote.pattern.exec(text || '');
    return match
      ? { quote: { text: match[2].replace(/\n$/, '').split('\n').map(line => line.slice(2)).join('\n') }, imageCount: Number(match[1] || 0), text: match[3] }
      : { text: text || '' };
  }

  const FORK_ICON = ICON.fork;
  function addForkButton(el, meta, stats, entryId = null) {
    addQuoteButton(el, meta, { session, activeReply: () => turn?.el, status: actions.status, quote: actions.quote });
    const fork = document.createElement('button');
    fork.className = 'copy fork';
    const isUser = el.classList.contains('user');
    fork.title = isUser ? t('chat.forkFromUser') : t('chat.forkFromAssistant');
    fork.setAttribute('aria-label', fork.title);
    fork.innerHTML = FORK_ICON;
    el.dataset.entryId = entryId || '';
    fork.hidden = session.archived();
    fork.disabled = session.archived() || !entryId;
    fork.onclick = () => actions.fork(el, fork, isUser);
    if (!isUser) {
      const retry = document.createElement('button');
      retry.type = 'button';
      retry.className = 'copy retry-answer';
      retry.title = retry.ariaLabel = t('chat.retryMessage');
      retry.innerHTML = PiUI.icons.retry;
      retry.hidden = session.archived();
      retry.disabled = session.archived() || !entryId;
      retry.onclick = () => actions.retry(el, retry);
      meta.insertBefore(retry, stats);
    }
    meta.insertBefore(fork, stats);
  }

  function addUser(text, images = [], ts = 0, entryId = null) {
    const el = document.createElement('div');
    el.className = 'msg user';
    el.innerHTML = `<div class="col"><div class="line"><div class="who">${USER_ICON}</div><div class="body"></div></div></div>`;
    PiUserMember.paint(el.querySelector('.who'));
    const body = el.querySelector('.body');
    const quoted = splitQuotedMessage(text);
    el.dataset.messageText = quoted.text;
    el.quoteContent = { text: text || '', images };
    body.append(renderMentionText(quoted.text));
    if (quoted.quote) {
      const card = document.createElement('blockquote');
      card.className = 'message-quote';
      const content = document.createElement('div');
      content.innerHTML = md(quoted.quote.text);
      if (quoted.imageCount) content.append(attachmentStrip(images.slice(0, quoted.imageCount)));
      card.append(content);
      body.prepend(card);
    }
    const ownImages = images.slice(quoted.imageCount || 0);
    if (ownImages.length) body.prepend(attachmentStrip(ownImages));
    stream.appendChild(el);
    const { meta, stats } = usage.addMeta(el, () => body.textContent.trim());
    addForkButton(el, meta, stats, entryId);
    stats.textContent = fmtTime(ts || Date.now());
    turn = null;
    updateStreamingCursor();
    scroll();
    return el;
  }

  function bindForkTargets(messages, rows = [...stream.querySelectorAll('.msg')]) {
    let targets = [];
    for (const m of messages) {
      if (m.standalone || m.role === 'user' || targets.at(-1)?.role !== 'assistant' || targets.at(-1)?.standalone) {
        targets.push({ role: m.role, entryId: m.entryId, standalone: m.standalone });
      } else {
        targets.at(-1).entryId = m.entryId;
      }
    }
    if (targets.length > rows.length) {
      const start = targets.findIndex(item => item.entryId === rows[0]?.dataset.entryId);
      if (start >= 0) targets = targets.slice(start);
    }
    if (targets.length !== rows.length || rows.some((el, i) => !el.classList.contains(targets[i].role))) return;
    rows.forEach((el, i) => {
      el.dataset.entryId = targets[i].entryId || '';
      el.querySelectorAll('.fork,.retry-answer').forEach(button => {
        button.disabled = session.archived() || !targets[i].entryId || targets[i].standalone;
      });
    });
  }

  function addAssistant() {
    const el = document.createElement('div');
    el.className = 'msg assistant' + (streaming ? ' streaming' : '');
    el.hidden = true;
    el.innerHTML = `<div class="col"><div class="line"><div class="who">${ICON.pi}</div><div class="body"></div></div></div>`;
    stream.appendChild(el);
    const b = { el, body: el.querySelector('.body'), text: null, messageTextParts: [], think: null, stepGroup: null, time: Date.now(), usage: null };
    const { meta, stats } = usage.addMeta(el, () => {
      const parts = [...b.body.querySelectorAll('.part')].map(p => p.textContent.trim()).filter(Boolean);
      return parts.length ? parts.join('\n\n') : b.body.textContent.trim();
    });
    addForkButton(el, meta, stats);
    b.stats = stats;
    if (streaming) b.replyStartedAt = Date.now();
    usage.renderStats(b);
    turn = b;
    updateStreamingCursor();
    scroll();
    return turn;
  }
  const ensureTurn = () => turn || addAssistant();

  const pendingPaints = new Set(), pendingThinking = new Map();
  const metrics = paintMetrics = { batches: 0, text: 0, thinking: 0 };
  let paintTimer = null, paintingBatch = false;

  function queuePaint() {
    if (paintTimer === null) paintTimer = setTimeout(flushPaints, chatPaintHidden() ? 1000 : 50);
  }
  function flushPaints() {
    clearTimeout(paintTimer);
    paintTimer = null;
    const parts = [...pendingPaints];
    pendingPaints.clear();
    const thinking = [...pendingThinking];
    pendingThinking.clear();
    if (!parts.length && !thinking.length) return;
    metrics.batches++;
    paintingBatch = true;
    try {
      for (const p of parts) if (p.node.isConnected) paint(p);
      for (const [node, text] of thinking) if (node.isConnected) { node.textContent = text; metrics.thinking++; }
    } finally { paintingBatch = false; }
    updateStreamingCursor();
    schedule();
  }
  function flushVisiblePaints() {
    if (!chatPaintHidden()) flushPaints();
  }
  window.addEventListener('workbenchresize', flushVisiblePaints);
  document.addEventListener('visibilitychange', flushVisiblePaints);

  const paint = (p, deferred = false) => {
    if (deferred || (chatPaintHidden() && !paintingBatch && !restoringScroll())) {
      pendingPaints.add(p);
      queuePaint();
      return;
    }
    pendingPaints.delete(p);
    p.node.quoteText = p.text;
    p.node.innerHTML = md(p.text);
    metrics.text++;
    if (p.text.trim()) p.node.closest('.msg').hidden = false;
    if (!paintingBatch) { updateStreamingCursor(); schedule(); }
  };
  const closeText = b => { flushVisiblePaints(); b.text = null; updateStreamingCursor(); };

  const steps = createMessageSteps({
    stream,
    tools,
    ensureTurn,
    closeText,
    isStreaming: () => streaming,
    pendingThinking,
    queuePaint,
    schedule,
    attachmentStrip,
  });

  function textPart(b) {
    if (!b.text) {
      steps.closeStepGroup(b);
      const node = document.createElement('div');
      node.className = 'part';
      b.body.appendChild(node);
      b.text = { node, text: '' };
      b.messageTextParts.push(b.text);
    }
    return b.text;
  }

  let streamingCaret = null, streamingBubble = null;
  function updateStreamingCursor() {
    streamingCaret?.remove();
    streamingBubble?.classList.remove('streaming');
    streamingCaret = streamingBubble = null;
    if (!streaming || !turn) return;
    turn.el.classList.add('streaming');
    streamingBubble = turn.el;
    const node = turn.text?.node;
    if (!node || !turn.text.text) return;
    const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
    let last = null;
    while (walker.nextNode()) if (walker.currentNode.textContent.trim()) last = walker.currentNode;
    if (!last) return;
    const caret = document.createElement('span');
    caret.className = 'stream-caret';
    caret.setAttribute('aria-hidden', 'true');
    last.parentNode.insertBefore(caret, last.nextSibling);
    streamingCaret = caret;
  }

  function systemError(message) {
    actions.activity('error');
    const b = ensureTurn();
    steps.closeStepGroup(b);
    const el = document.createElement('div');
    el.className = 'ui-error';
    el.setAttribute('role', 'alert');
    el.textContent = formatUserError(message);
    b.body.appendChild(el);
    b.el.hidden = false;
  }

  function handleEvent(e) {
    if (e.type === 'entry_appended' && ['usage','compaction','branch_summary'].includes(e.entry?.type)) {
      usage.bumpTotal(e.entry.usage);
    }
    if (e.type === 'message_end' && e.message?.role === 'toolResult') usage.bumpTotal(e.message.usage);
    const activity = PiUI.aiStatus(e);
    if (activity) actions.activity(activity);
    if (e.type === 'agent_start' && turn) { turn.replyStartedAt = Date.now(); turn.replyEndedAt = null; }
    if (e.type === 'message_update') {
      const ev = e.assistantMessageEvent || {};
      if (ev.type === 'text_delta') {
        const b = ensureTurn();
        const delta = ev.delta ?? '';
        if (!b.text && !delta.trim()) return;
        const p = textPart(b);
        p.text += delta;
        paint(p, true);
      } else if (ev.type === 'text_start') closeText(ensureTurn());
      else if (ev.type === 'thinking_delta') steps.addThinking(ensureTurn(), ev.delta ?? '');
      else if (ev.type === 'toolcall_end' || ev.type === 'tool_call_end') {
        const call = ev.toolCall || ev.tool_call;
        if (call?.id) steps.addToolCall(call);
      } else if (ev.type === 'toolcall_start' || ev.type === 'tool_call_start') {
        const call = ev.toolCall || ev.tool_call || { id: ev.id, name: ev.name, arguments: {} };
        if (call?.id && call?.name) steps.addToolCall(call);
      }
    } else if (e.type === 'message_start') {
      if (e.message?.role === 'assistant') {
        const b = ensureTurn();
        closeText(b);
        b.messageTextParts = [];
        b.think = null;
      }
    } else if (e.type === 'message_end') {
      const m = e.message;
      if (m?.role === 'assistant' && Array.isArray(m.content)) {
        const b = ensureTurn();
        const parts = assistantParts(m);
        const texts = parts.filter(c => c.type === 'text');
        texts.forEach((c, i) => {
          if (!c.text || !c.text.trim()) return;
          let p = b.messageTextParts[i];
          if (!p) { closeText(b); p = textPart(b); }
          p.text = c.text;
          paint(p);
        });
        for (const c of parts) {
          if (c.type === 'tool') steps.addToolCall(c);
          else if (c.type === 'thinking') {
            if (!b.think) steps.addThinking(b, c.text);
            else { b.thinkText = c.text; pendingThinking.set(b.think.querySelector('.think-body'), c.text); queuePaint(); }
            if (b.think && b.think.dataset.stepStatus === 'running') {
              b.think.dataset.stepStatus = 'done';
              steps.syncStepGroup(b.think.closest('details.step-group'));
            }
          } else if (c.type === 'error') systemError(c.text);
          else if (c.type === 'image') { steps.closeStepGroup(b); b.body.appendChild(attachmentStrip([c])); b.el.hidden = false; }
        }
        usage.addUsage(b, m);
      }
    } else if (e.type === 'tool_execution_end') {
      steps.appendToCall(e.toolCallId, steps.resultText(e.result), e.isError, '', steps.resultImages(e.result));
    } else if (e.type === 'tool_execution_start') {
      if (!tools.has(e.toolCallId)) steps.addToolCall({ id: e.toolCallId, name: e.toolName, arguments: e.args });
    }
    if (e.type === 'agent_settled' || e.type === 'agent_end') actions.settled();
  }

  function setStreaming(v) {
    if (!v) {
      flushVisiblePaints();
      steps.finalizeStepGroup(turn?.stepGroup);
    }
    const wasStreaming = streaming;
    streaming = v;
    if (wasStreaming && !v && turn?.replyStartedAt) {
      if (!Number.isFinite(turn.replyEndedAt)) turn.replyEndedAt = Date.now();
      usage.renderReplyTimer(turn);
    }
    updateStreamingCursor();
  }

  function paintHistory(s) {
    const rowStart = stream.querySelectorAll('.msg').length;
    for (const m of s.messages) {
      if (m.role === 'user') {
        const parts = Array.isArray(m.content) ? m.content : [{ type: 'text', text: m.content || '' }];
        addUser(parts.filter(c => c.type === 'text').map(c => c.text || '').join(''), parts.filter(c => c.type === 'image'), m.timestamp, m.entryId);
      } else if (m.role === 'assistant') {
        if (m.standalone) turn = null;
        const b = ensureTurn();
        const anchor = document.createElement('span');
        anchor.dataset.treeEntry = m.entryId;
        anchor.className = 'tree-message-anchor';
        b.body.append(anchor);
        closeText(b);
        b.messageTextParts = [];
        b.think = null;
        for (const c of assistantParts(m)) {
          if (c.type === 'text') {
            if (!c.text || !c.text.trim()) continue;
            const p = textPart(b);
            p.text = c.text;
            paint(p);
          } else if (c.type === 'thinking') steps.addThinking(b, c.text);
          else if (c.type === 'tool') steps.addToolCall(c);
          else if (c.type === 'error') systemError(c.text);
          else if (c.type === 'image') { steps.closeStepGroup(b); b.body.appendChild(attachmentStrip([c])); b.el.hidden = false; }
        }
        usage.addUsage(b, m);
        if (m.standalone) { b.el.classList.remove('streaming'); turn = null; }
      }
    }
    for (const result of s.toolResults || []) {
      steps.appendToCall(result.toolCallId, steps.resultText(result), result.isError, '', steps.resultImages(result));
      const card = tools.get(result.toolCallId);
      if (card && result.entryId) card.dataset.treeEntry = result.entryId;
    }
    bindForkTargets(s.messages, [...stream.querySelectorAll('.msg')].slice(rowStart));
  }

  function updateArchived() {
    document.querySelectorAll('.fork,.retry-answer').forEach(button => {
      button.hidden = session.archived();
      button.disabled = session.archived() || !button.closest('.msg').dataset.entryId;
    });
  }

  function replaceHistory(snapshot) {
    usage.closePop();
    usage.resetTotal();
    usage.closeMetaTime();
    stream.innerHTML = '';
    streaming = false;
    turn = null;
    tools.clear();
    paintHistory(snapshot);
    if (snapshot.historyUsage) {
      usage.resetTotal();
      for (const item of snapshot.historyUsage) usage.bumpTotal(item);
    }
  }

  // Paging paints older rows without taking over the live reply or its usage counters.
  function prependHistory(page) {
    const count = stream.children.length;
    const savedTurn = turn;
    const savedTotal = usage.snapshotTotal();
    turn = null;
    try {
      paintHistory(page);
      const fragment = document.createDocumentFragment();
      for (const node of [...stream.children].slice(count)) fragment.append(node);
      stream.prepend(fragment);
    } finally {
      turn = savedTurn;
      usage.restoreTotal(savedTotal);
      updateStreamingCursor();
    }
  }

  function showEmpty() {
    if (stream.querySelector('.msg')) return;
    const empty = document.createElement('div');
    empty.className = 'empty ui-empty';
    empty.innerHTML = `<div class="hello" aria-hidden="true">${ICON.pi}</div>
        <h3>${esc(t('sidebar.newChat'))}</h3>
        <p>${esc(t('empty.hint'))}</p>`;
    stream.appendChild(empty);
  }

  function showLoadError(message, retry) {
    if (stream.querySelector('.msg')) { actions.status('error', message); return; }
    usage.closeMetaTime();
    stream.replaceChildren();
    const box = document.createElement('div');
    box.className = 'empty ui-error';
    const text = document.createElement('p');
    text.setAttribute('role', 'alert');
    text.textContent = message;
    box.append(text, PiUI.components.button(t('common.retry'), { onClick: retry }));
    stream.appendChild(box);
  }

  function captureReplyStop() {
    const reply = turn;
    return () => { if (reply) { reply.stopped = true; usage.renderStats(reply); } };
  }

  const watchedAvatarImages = new WeakSet();
  function updateAvatar(who) {
    if (who.closest('.msg.assistant')) {
      let custom = who.querySelector('img[data-managed-avatar]');
      if (managedAI.avatar) {
        if (!custom) {
          custom = document.createElement('img');
          custom.dataset.managedAvatar = 'true';
          custom.alt = managedAI.name || PiChatRules.aiName;
          who.prepend(custom);
        }
        if (custom.getAttribute('src') !== managedAI.avatar) custom.src = managedAI.avatar;
      } else custom?.remove();
      who.title = managedAI.name || '';
    }
    const images = [...who.querySelectorAll(':scope > img')];
    const image = images[0];
    for (const img of images) {
      img.classList.toggle('avatar-picture', img === image);
      if (!watchedAvatarImages.has(img)) {
        watchedAvatarImages.add(img);
        img.addEventListener('load', () => updateAvatar(who));
        img.addEventListener('error', () => updateAvatar(who));
      }
    }
    if (image && who.closest('.msg.user') && !who.querySelector(':scope > svg')) who.insertAdjacentHTML('beforeend', USER_ICON);
    who.classList.toggle('avatar-ready', !!image && image.complete && image.naturalWidth > 0);
  }

  new MutationObserver(records => {
    const avatars = new Set();
    for (const record of records) {
      const who = record.target.closest?.('.who');
      if (who) avatars.add(who);
      for (const node of record.addedNodes) {
        if (node.nodeType !== 1) continue;
        if (node.matches('.who')) avatars.add(node);
        for (const avatar of node.querySelectorAll('.who')) avatars.add(avatar);
      }
    }
    for (const who of avatars) updateAvatar(who);
  }).observe(stream, { childList: true, subtree: true, attributes: true, attributeFilter: ['src', 'srcset'] });

  return Object.freeze({
    addUser, bindForkTargets, captureReplyStop, handleEvent, replaceHistory, prependHistory,
    setStreaming, showEmpty, showLoadError, systemError, updateArchived,
    get streaming() { return streaming; },
    setManagement(value) { managedAI = value || {}; },
  });
}
