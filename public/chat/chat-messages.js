import { t } from '../../shared/i18n.js';
import { formatUserError } from '../../shared/error-format.js';
import { PiMessageContent } from '../../shared/message-content.js';
import { PiChatRules } from '../../shared/chat-rules.js';
import { PiUI } from '../core/ui-common.js';
import { PiUserMember } from '../core/member-identity.js';
import { PiChatQuote } from './chat-quote.js';
import { renderMentionText } from './message-mentions.js';
import { createMarkdownRenderer } from './markdown.js';
import { copyText, createMessageUsage, fmtTime } from './message-usage.js';
import { createMessageSteps } from './message-steps.js';

import { attachmentStrip } from './message-attachments.js';

export function addQuoteButton(el, meta, { session, activeReply, status, quote }) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'copy quote-message';
  button.innerHTML = PiUI.icons.quote;
  button.title = button.ariaLabel = t('chat.quoteMessage');
  button.onclick = () => {
    if (session.archived()) return;
    if (session.streaming() && activeReply() === el) { status('notice', t('chat.replyNotFinished')); return; }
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

export function createChatMessages({ stream, totalEl, katex, session, viewport, panels, actions }) {
  const { assistantParts } = PiMessageContent;
  const { icons: ICON, escape: esc } = PiUI;
  const USER_ICON = ICON.user;
  let turn = null, streaming = false;
  let assistant = {name:'', avatar:''};
  const tools = new Map();
  const { scroll, schedule, hidden: chatPaintHidden, restoring: restoringScroll } = viewport;
  const md = createMarkdownRenderer({ katex, session });

  const usage = createMessageUsage({
    totalEl,
    panels,
    getTurn: () => turn,
    isStreaming: () => streaming,
  });

  const copyTimers = new WeakMap();
  document.addEventListener('click', async event => {
    if (!(event.target instanceof Element)) return;
    const button = event.target.closest('.code-copy');
    if (!(button instanceof HTMLButtonElement) || !button.closest('.code-block')) return;
    event.stopPropagation();
    const code = button.closest('.code-block').querySelector('pre code');
    const ok = await copyText(code.textContent);
    button.innerHTML = ok ? ICON.check : ICON.copy;
    button.toggleAttribute('data-copied', ok);
    button.title = ok ? t('chat.copied') : t('chat.copyFailedRetry');
    button.setAttribute('aria-label', ok ? t('chat.codeCopied') : t('chat.copyFailedRetry'));
    clearTimeout(copyTimers.get(button));
    copyTimers.set(button, setTimeout(() => {
      button.innerHTML = ICON.copy;
      button.removeAttribute('data-copied');
      button.title = t('chat.copyCode');
      button.setAttribute('aria-label', t('chat.copyCode'));
    }, 1500));
  });

  function splitQuotedMessage(text) {
    const match = PiChatQuote.pattern.exec(text || '');
    return match
      ? { quote: { text: match[2].replace(/\n$/, '').split('\n').map(line => line.slice(2)).join('\n') }, imageCount: Number(match[1] || 0), text: match[3] }
      : { text: text || '' };
  }

  function addForkButton(el, meta, stats, entryId = null) {
    addQuoteButton(el, meta, {session, activeReply:() => turn?.el, status:actions.status, quote:actions.quote});
    el.dataset.entryId = entryId || '';
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'copy fork';
    button.title = button.ariaLabel = t(el.classList.contains('user') ? 'chat.forkFromUser' : 'chat.forkFromAssistant');
    button.innerHTML = ICON.fork;
    button.hidden = session.archived();
    button.disabled = session.archived() || !entryId;
    button.onclick = () => actions.fork(el, button);
    meta.insertBefore(button, stats);
  }

  function addUser(text, images = [], ts = 0, entryId = null) {
    const el = document.createElement('div');
    el.className = 'msg user';
    el.innerHTML = `<div class="col"><div class="line"><div class="who">${USER_ICON}</div><div class="body"></div></div></div>`;
    PiUserMember.paint(el.querySelector('.who'));
    const body = el.querySelector('.body');
    const quoted = splitQuotedMessage(text);
    el.dataset.messageText = quoted.text;
    Object.assign(el, {quoteContent:{text:text || '', images}});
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
    usage.renderStats({stats, time:ts || Date.now()});
    if (actions.editPrompt) {
      const edit = document.createElement('button');
      edit.type = 'button';
      edit.className = 'copy edit-prompt';
      edit.title = edit.ariaLabel = t('chat.editPrompt');
      edit.innerHTML = ICON.file;
      edit.disabled = !entryId || session.archived();
      edit.onclick = () => actions.editPrompt({entryId:el.dataset.entryId, text:quoted.text,
        images:ownImages, quote:quoted.quote ? {text:quoted.quote.text, images:images.slice(0, quoted.imageCount)} : null});
      meta.insertBefore(edit, stats);
    }
    turn = null;
    updateStreamingCursor();
    scroll();
    return el;
  }

  function setForkTarget(el, entryId, standalone = false) {
    el.dataset.entryId = entryId || '';
    el.toggleAttribute('data-standalone', standalone);
    const edit = /** @type {HTMLButtonElement|null} */ (el.querySelector('.edit-prompt'));
    if (edit) edit.disabled = !entryId || standalone || session.archived();
    for (const action of el.querySelectorAll('.fork')) {
      action.disabled = session.archived() || !entryId || standalone;
    }
    const regenerate = /** @type {HTMLButtonElement|null} */ (el.querySelector('.regenerate'));
    if (regenerate) {
      regenerate.hidden = !!(session.archived() || standalone);
      regenerate.disabled = streaming || !entryId || regenerate.hidden;
    }
  }

  function addAssistant() {
    const el = document.createElement('div');
    el.className = 'msg assistant' + (streaming ? ' streaming' : '');
    el.hidden = true;
    el.innerHTML = `<div class="col"><div class="line"><div class="who">${ICON.pi}</div><div class="body"></div></div></div>`;
    const who = el.querySelector('.who');
    who.setAttribute('title', assistant.name || PiChatRules.aiName);
    if (assistant.avatar && PiChatRules.userAvatarPattern.test(assistant.avatar)) {
      const image = PiUI.element('img', 'avatar-picture');
      image.dataset.managedAvatar = 'true';
      image.alt = assistant.name || PiChatRules.aiName;
      image.onload = () => who.classList.add('avatar-ready');
      image.src = assistant.avatar;
      who.prepend(image);
    }
    stream.appendChild(el);
    const b = { el, body: el.querySelector('.body'), text: null, messageTextParts: [], think: null, stepGroup: null, time: Date.now() };
    if (assistant.name) who.parentElement.before(PiUI.element('div', 'speaker-name', assistant.name));
    const { meta, stats } = usage.addMeta(el, () => {
      const parts = [...b.body.querySelectorAll('.part')].map(p => p.textContent.trim()).filter(Boolean);
      return parts.length ? parts.join('\n\n') : b.body.textContent.trim();
    });
    addForkButton(el, meta, stats);
    const regenerate = document.createElement('button');
    regenerate.type = 'button';
    regenerate.className = 'copy regenerate';
    regenerate.title = regenerate.ariaLabel = t('chat.retryMessage');
    regenerate.innerHTML = ICON.retry;
    regenerate.hidden = session.archived();
    regenerate.disabled = true;
    regenerate.onclick = () => actions.regenerate(el);
    meta.insertBefore(regenerate, meta.querySelector('.fork'));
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
    paintingBatch = true;
    try {
      for (const p of parts) if (p.node.isConnected) paint(p);
      for (const [node, text] of thinking) if (node.isConnected) node.textContent = text;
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

  function addCustom(message) {
    stream.querySelector('.empty')?.remove();
    turn = null;
    const el = PiUI.element('div', 'msg assistant custom');
    if (message.entryId) el.dataset.entryId = message.entryId;
    const col = PiUI.element('div', 'col');
    const body = PiUI.element('div', 'body');
    const line = PiUI.element('div', 'line');
    const who = PiUI.element('div', 'who');
    who.innerHTML = ICON.pi;
    body.append(PiUI.element('div', 'speaker-name', t('cmd.source.extension')));
    line.append(who, body);
    col.append(line);
    el.append(col);
    stream.append(el);
    for (const block of message.content) {
      if (block.type === 'text') body.append(PiUI.element('div', 'part', block.text));
      if (block.type === 'image') body.append(attachmentStrip([block]));
    }
    const {meta, stats} = usage.addMeta(el, () => [...body.querySelectorAll('.part')].map(part => part.textContent).join('\n'));
    addQuoteButton(el, meta, {session, activeReply:() => turn?.el, status:actions.status, quote:actions.quote});
    stats.textContent = fmtTime(message.timestamp || Date.now());
    schedule();
  }

  function updateUsage(e, includeAssistant = false) {
    if (e.type === 'entry_appended' && ['usage','compaction','branch_summary'].includes(e.entry?.type)) {
      usage.bumpTotal(e.entry.usage);
    }
    if (e.type === 'message_end' && (e.message?.role === 'toolResult' || (includeAssistant && e.message?.role === 'assistant'))) {
      usage.bumpTotal(e.message.usage);
    }
  }

  function handleEvent(e) {
    if (e.type === 'message_end' && e.message?.role === 'custom') return addCustom(e.message);
    updateUsage(e);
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
        setForkTarget(b.el, e.entryId ?? null);
        const parts = assistantParts(m);
        const texts = parts.filter(c => c.type === 'text');
        texts.forEach((c, i) => {
          if (!c.text || !c.text.trim()) return;
          let p = b.messageTextParts[i];
          if (!p) { closeText(b); p = textPart(b); }
          if (e.entryId) p.node.dataset.searchEntryId = e.entryId;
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
    for (const button of /** @type {NodeListOf<HTMLButtonElement>} */ (stream.querySelectorAll('.regenerate'))) {
      const row = /** @type {HTMLElement|null} */ (button.closest('.msg'));
      button.disabled = !!(v || button.hidden || !row?.dataset.entryId);
    }
    if (wasStreaming && !v && turn?.replyStartedAt) {
      if (!Number.isFinite(turn.replyEndedAt)) turn.replyEndedAt = Date.now();
      usage.renderReplyTimer(turn);
    }
    updateStreamingCursor();
  }

  function paintHistory(s) {
    for (const m of s.messages) {
      if (m.role === 'user') {
        const parts = Array.isArray(m.content) ? m.content : [{ type: 'text', text: m.content || '' }];
        addUser(parts.filter(c => c.type === 'text').map(c => c.text || '').join(''), parts.filter(c => c.type === 'image'), m.timestamp, m.entryId);
      } else if (m.role === 'custom') addCustom(m);
      else if (m.role === 'assistant') {
        if (m.standalone) turn = null;
        const b = ensureTurn();
        setForkTarget(b.el, m.entryId, m.standalone);
        closeText(b);
        b.messageTextParts = [];
        b.think = null;
        for (const c of assistantParts(m)) {
          if (c.type === 'text') {
            if (!c.text || !c.text.trim()) continue;
            const p = textPart(b);
            if (m.entryId) p.node.dataset.searchEntryId = m.entryId;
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
      const step = steps.appendToCall(result.toolCallId, steps.resultText(result), result.isError, '', steps.resultImages(result));
      if (step && result.entryId) step.dataset.searchEntryId = result.entryId;
    }
  }

  function updateArchived() {
    stream.querySelectorAll('.regenerate').forEach(button => {
      const row = button.closest('.msg');
      const hidden = session.archived() || row?.hasAttribute('data-standalone');
      button.toggleAttribute('hidden', hidden);
      button.toggleAttribute('disabled', streaming || hidden || !row?.getAttribute('data-entry-id'));
    });
    stream.querySelectorAll('.fork').forEach(button => {
      const row = button.closest('.msg');
      button.hidden = session.archived();
      button.disabled = session.archived() || !row?.getAttribute('data-entry-id') || row.hasAttribute('data-standalone');
    });
  }

  function replaceHistory(snapshot) {
    usage.resetTotal();
    stream.innerHTML = '';
    streaming = false;
    turn = null;
    assistant = {name:snapshot.assistant?.name || '', avatar:snapshot.assistant?.avatar || ''};
    tools.clear();
    paintHistory(snapshot);
    if (snapshot.historyUsage) {
      usage.resetTotal();
      for (const item of snapshot.historyUsage) usage.bumpTotal(item);
    }
  }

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

  function appendHistory(page) {
    const savedTotal = usage.snapshotTotal();
    turn = null;
    paintHistory(page);
    usage.restoreTotal(savedTotal);
    updateStreamingCursor();
  }

  function showEmpty() {
    if (stream.querySelector('.msg, .empty')) return;
    const empty = document.createElement('div');
    empty.className = 'empty ui-empty';
    empty.innerHTML = `<div class="hello" aria-hidden="true">${ICON.pi}</div>
        <h3>${esc(t('sidebar.newChat'))}</h3>
        <p>${esc(t('empty.hint'))}</p>`;
    stream.appendChild(empty);
  }

  function showLoadError(message, retry, {preserveHistory = false} = {}) {
    if (!preserveHistory && stream.querySelector('.msg')) { actions.status('error', message); return; }
    if (preserveHistory) {
      stream.querySelector('.chat-state-error')?.remove();
      actions.status('error', message);
    }
    else stream.replaceChildren();
    const box = document.createElement('div');
    box.className = 'empty ui-error chat-state-error';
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

  return Object.freeze({
    addUser, captureReplyStop, handleEvent, updateUsage, replaceHistory, prependHistory, appendHistory,
    setStreaming, showEmpty, showLoadError, systemError, updateArchived,
    get streaming() { return streaming; },
  });
}
