import { t } from '../../shared/i18n.js';
import { PiMessageContent } from '../../shared/message-content.js';
import { PiUI } from '../core/ui-common.js';
import { PiChatRules } from './chat-rules.js';
import { PiChatQuote } from './chat-quote.js';

export function attachmentStrip(list, onRemove) {
  const box = document.createElement("div");
  box.className = "atts";
  for (const im of list) {
    const cell = document.createElement("div");
    cell.className = "att";
    cell.quoteImage = im;
    const img = document.createElement("img");
    img.src = im.url || `data:${im.mimeType || "image/png"};base64,${im.data}`;
    img.alt = t('chat.imageAlt');
    img.onclick = event => { event.preventDefault(); event.stopPropagation(); PiUI.viewImage(img.src); };
    cell.appendChild(img);
    if (onRemove) {
      const x = document.createElement("button");
      x.type = "button";
      x.className = "rm ui-icon";
      x.title = t('chat.remove');
      x.innerHTML = PiUI.icons.close;
      x.setAttribute("aria-label", t('chat.removeImage'));
      x.onclick = () => onRemove(im);
      cell.appendChild(x);
    }
    box.appendChild(cell);
  }
  return box;
}

export function addQuoteButton(el, meta, {session, activeReply, status, quote}) {
  const button = document.createElement('button'); button.type = 'button'; button.className = 'copy quote-message'; button.innerHTML = PiUI.icons.quote; button.title = button.ariaLabel = t('chat.quoteMessage');
  button.onclick = () => {
    if (session.archived()) return;
    if (!session.browsing() && session.streaming() && activeReply() === el) { status('notice', t('chat.replyNotFinished')); return; }
    const role = el.classList.contains('user') ? 'user' : 'assistant';
    const text = role === 'user' ? el.quoteContent.text : [...el.querySelectorAll('.body > .part')].map(p => p.quoteText ?? p.textContent).join('\n\n');
    const images = role === 'user' ? el.quoteContent.images : [...el.querySelectorAll('.body > .atts .att')].map(cell => cell.quoteImage).filter(Boolean);
    if (!text && !images.length) { status('notice', t('chat.nothingToQuote')); return; }
    quote({text, images});
  };
  meta.insertBefore(button, meta.querySelector('.stats'));
}

export let paintMetrics;

// Owns the DOM for message rows, the live reply, and usage/metadata.
export function createChatMessages({stream, totalEl, katex, session, viewport, panels, actions}) {
  const { assistantParts, resultParts, inputTokens, usageTotals, markdownLinks } = PiMessageContent;
  const {icons:ICON,escape:esc,attribute} = PiUI;
  const USER_ICON = ICON.user;
  let turn = null, streaming = false;
  const tools = new Map();
  let managedAI = {};
  const {scroll, schedule, hidden: chatPaintHidden, restoring: restoringScroll} = viewport;
  const {place: placePanel, forget: forgetPanel} = panels;

  /*
   * Formulas are typeset before the markdown pass and stand in as opaque placeholders, so
   * **strong**, _emphasis_ and [links](…) inside a formula stay with the math renderer.
   * A lone $ stays text: the opening one must be followed by a non-space, the closing one
   * preceded by a non-space and not followed by a digit, so "$5 and $10" remains money.
   */
  const formula = (tex, display) => {
    if (!katex) return null;
    try {
      return katex.renderToString(tex.trim(), { displayMode: display, throwOnError: false, strict: 'ignore', trust: false });
    } catch { return null; }
  };
  const MATH = /\$\$([\s\S]+?)\$\$|\\\[([\s\S]+?)\\\]|\\\(([\s\S]+?)\\\)|(?<![\\$])\$(?!\s)((?:\\.|[^$\\\n])+?)(?<!\s)\$(?!\d)/g;
  function extractMath(source) {
    const formulas = [];
    const text = String(source).replace(MATH, (match, block, bracket, paren, single) => {
      const html = formula(block ?? bracket ?? paren ?? single, block !== undefined || bracket !== undefined);
      if (!html) return match;
      formulas.push(html);
      return `\u0000${formulas.length - 1}\u0000`;
    });
    return { text, formulas };
  }
  const restoreMath = (html, formulas) => (formulas.length
    ? html.replace(/\u0000(\d+)\u0000/g, (_, index) => formulas[Number(index)])
    : html);

  const inline = raw => {
    let text = esc(raw);
    for (const link of markdownLinks(raw)) {
      const url = link.local
        ? '/api/file?' + new URLSearchParams({path:link.target, sessionId:session.id() || '', ...(session.workspaceId() ? {workspace:session.workspaceId()} : {}), ...(link.image ? {inline:'1'} : {})})
        : link.target;
      const html = link.image
        ? `<img class="output-image" src="${attribute(url)}" alt="${attribute(link.label || t('chat.imageAlt'))}" loading="lazy" />`
        : `<a href="${attribute(url)}" target="_blank" rel="noreferrer">${esc(link.label || link.target)}</a>`;
      text = text.replace(esc(link.markdown), html);
    }
    return text.replace(/`([^`]+)`/g, (_, c) => `<code>${c}</code>`).replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>');
  };

  function md(src) {
    const out = [];
    const parts = String(src).split(/```/);
    for (let i = 0; i < parts.length; i++) {
      if (i % 2) {
        const body = parts[i].replace(/^[a-zA-Z0-9+-]*\n/, "").replace(/\r?\n$/, "");
        out.push(`<div class="code-block${body.includes("\n") ? "" : " single-line"}"><div class="code-actions"><button type="button" class="code-copy" title="${attribute(t('chat.copyCode'))}" aria-label="${attribute(t('chat.copyCode'))}">${ICON.copy}</button></div><pre><code>${esc(body)}</code></pre></div>`);
        continue;
      }
      const { text, formulas } = extractMath(parts[i]);
      out.push(restoreMath(PiMessageContent.markdownBlocks(text, inline, source => {
        const blocks = [];
      for (const chunk of source.split(/\n{2,}/)) {
        const block = chunk.trim();
        if (!block) continue;
        const lines = block.split("\n");
        if (lines.every((l) => /^\s*[-*]\s+/.test(l))) {
          blocks.push(`<ul>${lines.map((l) => `<li>${inline(l.replace(/^\s*[-*]\s+/, ""))}</li>`).join("")}</ul>`);
        } else if (lines.every((l) => /^\s*\d+[.)]\s+/.test(l))) {
          blocks.push(`<ol>${lines.map((l) => `<li>${inline(l.replace(/^\s*\d+[.)]\s+/, ""))}</li>`).join("")}</ol>`);
        } else if (/^#{1,3}\s/.test(block)) {
          const level = block.match(/^#+/)[0].length;
          blocks.push(`<h${level}>${inline(block.replace(/^#+\s*/, ""))}</h${level}>`);
        } else {
          blocks.push(`<p>${inline(block)}</p>`);
        }
      }
        return blocks.join("");
      }), formulas));
    }
    return out.join("");
  }

  async function copyText(t) {
    if (!t) return false;
    try { await navigator.clipboard.writeText(t); return true; } catch {}
    const ta = document.createElement("textarea");
    ta.value = t; ta.setAttribute("readonly", "");
    ta.style.cssText = "position:fixed;top:0;left:0;opacity:0";
    document.body.appendChild(ta);
    ta.select();
    let ok = false;
    try { ok = document.execCommand("copy"); } catch { ok = false; }
    ta.remove();
    return ok;
  }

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

  const COPY_ICON = PiUI.icons.copy;
  const DONE_ICON = PiUI.icons.done;

  function addMeta(el, getText) {
    const meta = document.createElement("div");
    meta.className = "meta";
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "copy";
    btn.title = t('chat.copyMessage');
    btn.setAttribute("aria-label", t('chat.copy'));
    btn.innerHTML = COPY_ICON;
    btn.onclick = async (e) => {
      e.stopPropagation();
      const ok = await copyText(getText());
      btn.classList.toggle("done", ok);
      btn.innerHTML = ok ? DONE_ICON : COPY_ICON;
      btn.title = ok ? t('chat.copiedShort') : t('chat.copyFailed');
      clearTimeout(btn._t);
      btn._t = setTimeout(() => {
        btn.innerHTML = COPY_ICON;
        btn.classList.remove("done");
        btn.title = t('chat.copyMessage');
      }, 1200);
    };
    const stats = document.createElement("span");
    stats.className = "stats";
    stats.hidden = true;
    const more = document.createElement("button");
    more.type = "button";
    more.className = "copy meta-more";
    more.title = more.ariaLabel = t('ui.more');
    more.setAttribute("aria-haspopup", "dialog");
    more.setAttribute("aria-expanded", "false");
    more.innerHTML = ICON.moreVertical;
    more.onclick = (e) => { e.stopPropagation(); toggleMetaTime(more, stats); };
    meta.append(btn, stats, more);
    (el.querySelector(".col") || el).appendChild(meta);
    return { meta, stats };
  }

  const fmtTokens = (n) => (n >= 10000 ? `${Math.round(n / 1000)}k` : n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n));

  function fmtTime(ts) {
    const d = new Date(ts);
    const hm = `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
    const now = new Date();
    const md = `${d.getMonth() + 1}/${d.getDate()}`;
    return d.getFullYear() === now.getFullYear() ? `${md} ${hm}` : `${d.getFullYear()}/${md} ${hm}`;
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

  function renderStats(b) {
    if (!b.stats) return;
    b.stats.textContent = "";
    const add = value => {
      if (b.stats.firstChild) b.stats.append(" · ");
      b.stats.append(value);
    };
    if (b.time) add(fmtTime(b.time));
    // A reply that was stopped short must say so; otherwise it reads as a complete answer.
    if (b.stopped) add(t('chat.stoppedMarker'));
    renderReplyTimer(b);
  }

  function renderReplyTimer(b) {
    if (!b?.replyStartedAt) return;
    const live = streaming && b === turn;
    const ended = Number.isFinite(b.replyEndedAt) ? b.replyEndedAt : null;
    if (!live && ended === null) { b.timer?.remove(); b.timer = null; return; }
    if (!b.timer) {
      b.timer = document.createElement('span');
      b.timer.className = 'reply-timer';

    }
    if (b.timer.parentNode !== b.stats) b.stats.append(b.timer);
    const seconds = Math.max(0, ((live ? Date.now() : ended) - b.replyStartedAt) / 1000);
    const elapsed = Math.round(seconds), minutes = Math.floor(elapsed / 60);
    const secondsLabel = t('chat.seconds', { n: elapsed % 60 });
    const text = ` · ${minutes ? `${t('chat.minutes', { n: minutes })} ` : ''}${secondsLabel}`;
    if (b.timer.textContent !== text) b.timer.textContent = text;
  }
  setInterval(() => { if (streaming && turn) renderReplyTimer(turn); }, 100);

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
    metaTimeFor?.setAttribute("aria-expanded", "false");
    metaTimePop = null; metaTimeFor = null;
  }
  function toggleMetaTime(anchor, stats) {
    if (metaTimeFor === anchor) return closeMetaTime();
    closeMetaTime();
    closePop();
    const panel = document.createElement("div");
    panel.className = "pop meta-time";
    panel.setAttribute("role", "dialog");
    panel.setAttribute("aria-label", t('chat.messageTime'));
    stats.hidden = false;
    panel.append(stats);
    document.body.appendChild(panel);
    anchor.setAttribute("aria-expanded", "true");
    placePanel(panel, anchor, { exactWidth: true });
    requestAnimationFrame(() => panel.classList.add("in"));
    metaTimePop = panel; metaTimeFor = anchor;
  }
  document.addEventListener("pointerdown", (e) => {
    if (metaTimePop && !metaTimePop.contains(e.target) && !metaTimeFor?.contains(e.target)) closeMetaTime();
  }, true);
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") closeMetaTime(); });

  function showPop(anchor, title, rows) {
    if (popFor === anchor) return closePop();
    closePop();
    closeMetaTime();
    pop = document.createElement("div");
    pop.className = "pop";
    pop.innerHTML = `<div class="pop-t">${esc(title)}</div>`
      + rows.map(([k, v]) => `<div class="pop-r"><span>${esc(k)}</span><b>${esc(v)}</b></div>`).join("");
    document.body.appendChild(pop);
    placePanel(pop, anchor, { exactWidth: true });
    popFor = anchor;
    requestAnimationFrame(() => pop?.classList.add("in"));
  }
  document.addEventListener("pointerdown", (e) => {
    if (pop && !pop.contains(e.target) && !popFor?.contains(e.target)) closePop();
  }, true);
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") closePop(); });

  let total = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0, cost: 0, calls: 0 };
  const countedCompactions = new Set();
  function countCompaction(record) { if (!record || record.status === "running" || countedCompactions.has(record.id)) return; countedCompactions.add(record.id); for (const usage of record.usages || []) bumpTotal(usage); }
  function resetTotal() {
    countedCompactions.clear();
    total = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0, cost: 0, calls: 0 };
    renderTotal();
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
  function renderTotal() {
    // Always an entry to the usage detail, even at zero: the numbers are the point, not a reason to hide.
    totalEl.hidden = false;
    totalEl.textContent = t('usage.summary', { input:fmtTokens(total.input), output:fmtTokens(total.output), cost:`$${total.cost.toFixed(2)}` });
    totalEl.onclick = (e) => { e.stopPropagation(); showPop(totalEl, t('usage.title'), usageRows(total, true)); };
  }

  function splitQuotedMessage(text) {
    const match = PiChatQuote.pattern.exec(text || '');
    return match ? { quote: { text: match[2].replace(/\n$/, '').split('\n').map(line => line.slice(2)).join('\n') }, imageCount: Number(match[1] || 0), text: match[3] } : { text: text || '' };
  }

  const FORK_ICON = ICON.fork;
  function addForkButton(el, meta, stats, entryId = null) {
    addQuoteButton(el, meta, {session, activeReply: () => turn?.el, status: actions.status, quote: actions.quote});
    const fork = document.createElement("button");
    fork.className = "copy fork";
    const isUser = el.classList.contains("user");
    fork.title = isUser ? t('chat.forkFromUser') : t('chat.forkFromAssistant');
    fork.setAttribute("aria-label", fork.title);
    fork.innerHTML = FORK_ICON;
    el.dataset.entryId = entryId || "";
    fork.hidden = session.archived();
    fork.disabled = session.archived() || !entryId;
    fork.onclick = () => actions.fork(el, fork, isUser);
    if (!isUser) {
      const retry = document.createElement('button');
      retry.type = 'button'; retry.className = 'copy retry-answer';
      retry.title = retry.ariaLabel = t('chat.retryMessage'); retry.innerHTML = PiUI.icons.retry;
      retry.hidden = session.archived(); retry.disabled = session.archived() || !entryId;
      retry.onclick = () => actions.retry(el, retry);
      meta.insertBefore(retry, stats);
    }
    meta.insertBefore(fork, stats);
  }

  const mentionFilePrefix = t('mention.fileLabel', { path: '' });
  const mentionFolderPrefix = t('mention.folderLabel', { path: '' });
  function renderUserText(text) {
    const fragment = document.createDocumentFragment();
    const source = String(text || '');
    const pattern = /\[([^\[\]\n]+)\]\(<([^>\n]+)>\)/g;
    let lastIndex = 0, match;
    while ((match = pattern.exec(source))) {
      const [raw, label, target] = match;
      const isFolder = Boolean(mentionFolderPrefix && label.startsWith(mentionFolderPrefix));
      const isFile = !isFolder && Boolean(mentionFilePrefix && label.startsWith(mentionFilePrefix));
      if (!isFolder && !isFile) continue;
      if (match.index > lastIndex) fragment.append(document.createTextNode(source.slice(lastIndex, match.index)));
      const prefix = isFolder ? mentionFolderPrefix : mentionFilePrefix;
      const name = label.slice(prefix.length).trim() || label;
      const decoded = target.replace(/%3E/gi, '>').replace(/%3C/gi, '<').replace(/%25/g, '%');
      const chip = document.createElement('span');
      chip.className = 'mention-chip';
      chip.title = PiUI.shortPath(decoded);
      const icon = document.createElement('span');
      icon.className = 'ui-icon';
      icon.innerHTML = isFolder ? PiUI.icons.folder : PiUI.icons.file;
      const textNode = document.createElement('span');
      textNode.className = 'mention-chip-name';
      textNode.textContent = name;
      chip.append(icon, textNode);
      fragment.append(chip);
      lastIndex = match.index + raw.length;
    }
    if (lastIndex < source.length) fragment.append(document.createTextNode(source.slice(lastIndex)));
    return fragment;
  }

  function addUser(text, images = [], ts = 0, entryId = null) {
    const el = document.createElement("div");
    el.className = "msg user";
    el.innerHTML = `<div class="col"><div class="line"><div class="who">${USER_ICON}</div><div class="body"></div></div></div>`;
    const body = el.querySelector(".body");
    const quoted = splitQuotedMessage(text);
    el.dataset.messageText = quoted.text;
    el.quoteContent = { text: text || "", images };
    body.append(renderUserText(quoted.text));
    if (quoted.quote) {
      const card = document.createElement('blockquote'); card.className = 'message-quote';
      const content = document.createElement('div'); content.innerHTML = md(quoted.quote.text);
      if (quoted.imageCount) content.append(attachmentStrip(images.slice(0, quoted.imageCount)));
      card.append(content); body.prepend(card);
    }
    const ownImages = images.slice(quoted.imageCount || 0);
    if (ownImages.length) body.prepend(attachmentStrip(ownImages));
    stream.appendChild(el);
    const { meta, stats } = addMeta(el, () => body.textContent.trim());
    addForkButton(el, meta, stats, entryId);
    stats.textContent = fmtTime(ts || Date.now());
    turn = null;
    updateStreamingCursor();
    scroll();
    return el;
  }

  function bindForkTargets(messages, rows = [...stream.querySelectorAll(".msg")]) {
    let targets = [];
    for (const m of messages) {
      if (m.standalone || m.role === "user" || targets.at(-1)?.role !== "assistant" || targets.at(-1)?.standalone)
        targets.push({ role: m.role, entryId: m.entryId, standalone:m.standalone });
      else targets.at(-1).entryId = m.entryId;
    }
    if (targets.length > rows.length) {
      const start = targets.findIndex(t => t.entryId === rows[0]?.dataset.entryId);
      if (start >= 0) targets = targets.slice(start);
    }

    if (targets.length !== rows.length || rows.some((el, i) => !el.classList.contains(targets[i].role))) return;
    rows.forEach((el, i) => {
      el.dataset.entryId = targets[i].entryId || "";
      el.querySelectorAll(".fork,.retry-answer").forEach(button => { button.disabled = session.archived() || !targets[i].entryId || targets[i].standalone; });
    });
  }

  function addAssistant() {
    const el = document.createElement("div");
    el.className = "msg assistant" + (streaming ? " streaming" : "");
    el.hidden = true;
    el.innerHTML = `<div class="col"><div class="line"><div class="who">${ICON.pi}</div><div class="body"></div></div></div>`;
    stream.appendChild(el);
    const b = { el, body: el.querySelector(".body"), text: null, messageTextParts: [], think: null, stepGroup: null, time: Date.now(), usage: null };
    const { meta, stats } = addMeta(el, () => {
      const parts = [...b.body.querySelectorAll(".part")].map((p) => p.textContent.trim()).filter(Boolean);
      return (parts.length ? parts.join("\n\n") : b.body.textContent.trim());
    });
    addForkButton(el, meta, stats);
    b.stats = stats;
    if (streaming) b.replyStartedAt = Date.now();
    renderStats(b);
    turn = b;
    updateStreamingCursor();
    scroll();
    return turn;
  }
  const ensureTurn = () => turn || addAssistant();

  function textPart(b) {
    if (!b.text) {
      closeStepGroup(b);
      const node = document.createElement("div");
      node.className = "part";
      b.body.appendChild(node);
      b.text = { node, text: "" };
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

  const pendingPaints = new Set(), pendingThinking = new Map();
  const metrics = paintMetrics = {batches:0,text:0,thinking:0};
  let paintTimer = null, paintingBatch = false;

  function queuePaint() {
    if (paintTimer === null) paintTimer = setTimeout(flushPaints, chatPaintHidden() ? 1000 : 50);
  }
  function flushPaints() {
    clearTimeout(paintTimer); paintTimer = null;
    const parts = [...pendingPaints]; pendingPaints.clear();
    const thinking = [...pendingThinking]; pendingThinking.clear();
    if (!parts.length && !thinking.length) return;
    metrics.batches++;
    paintingBatch = true;
    try {
      for (const p of parts) if (p.node.isConnected) paint(p);
      for (const [node,text] of thinking) if (node.isConnected) { node.textContent = text; metrics.thinking++; }
    } finally { paintingBatch = false; }
    updateStreamingCursor(); schedule();
  }
  function flushVisiblePaints() {
    if (!chatPaintHidden()) flushPaints();
  }
  window.addEventListener('workbenchresize', flushVisiblePaints);
  document.addEventListener('visibilitychange', flushVisiblePaints);
  const paint = (p, deferred = false) => {
    if (deferred || (chatPaintHidden() && !paintingBatch && !restoringScroll())) {
      pendingPaints.add(p); queuePaint(); return;
    }
    pendingPaints.delete(p);
    p.node.quoteText = p.text;
    p.node.innerHTML = md(p.text); metrics.text++;
    if (p.text.trim()) p.node.closest(".msg").hidden = false;
    if (!paintingBatch) { updateStreamingCursor(); schedule(); }
  };
  const closeText = (b) => { flushVisiblePaints(); b.text = null; updateStreamingCursor(); };

  const showThinking = () => document.documentElement.dataset.showThinking !== 'false';
  const expandTools = () => document.documentElement.dataset.toolPanelDefault === 'expanded';

  function ensureStepGroup(b) {
    if (b.stepGroup?.isConnected) return b.stepGroup;
    const group = document.createElement('details');
    group.className = 'step-group';
    group.dataset.mode = 'empty';
    group.hidden = true;
    group.innerHTML = `<summary class="step-group-summary"><span class="step-group-label"><span class="step-running-dot" aria-hidden="true"></span><span class="step-group-status"></span><span class="step-group-sep" aria-hidden="true" hidden> · </span><span class="step-group-errors" hidden><span class="step-error-dot" aria-hidden="true"></span><span class="step-error-text"></span></span></span><span class="step-group-chevron" aria-hidden="true">${ICON.chevronDown}</span></summary><div class="step-group-items"></div>`;
    group.querySelector('.step-group-summary').addEventListener('click', () => { group._userToggled = true; });
    b.body.appendChild(group);
    b.stepGroup = group;
    return group;
  }

  function syncStepGroup(group) {
    if (!group) return;
    const itemsBox = group.querySelector(':scope > .step-group-items');
    if (!itemsBox) return;
    const items = [...itemsBox.querySelectorAll(':scope > details')];
    const visible = items.filter(item => !item.classList.contains('thinking') || showThinking());
    const errors = visible.filter(item => item.dataset.stepError === 'true').length;
    const running = [...visible].reverse().find(item => item.dataset.stepStatus === 'running') || null;
    group.hidden = visible.length === 0;
    if (visible.length === 0) {
      group.dataset.mode = 'empty';
    } else if (visible.length === 1) {
      group.dataset.mode = 'single';
      group.open = true;
    } else {
      const wasGroup = group.dataset.mode === 'group';
      group.dataset.mode = 'group';
      if (!wasGroup && !group._userToggled && !group._forceOpen) group.open = expandTools();
    }
    group.dataset.running = running ? 'true' : 'false';
    const statusEl = group.querySelector(':scope > .step-group-summary .step-group-status');
    const sepEl = group.querySelector(':scope > .step-group-summary .step-group-sep');
    const errWrap = group.querySelector(':scope > .step-group-summary .step-group-errors');
    const errText = group.querySelector(':scope > .step-group-summary .step-error-text');
    if (statusEl) {
      if (running) {
        statusEl.textContent = running.dataset.toolName
          ? (visible.length > 1
            ? t('chat.stepsRunningCount', { n: visible.length, name: running.dataset.toolName })
            : t('chat.stepsRunning', { name: running.dataset.toolName }))
          : t('chat.stepsThinking');
      } else {
        statusEl.textContent = t('chat.stepsDone', { n: visible.length });
      }
    }
    if (sepEl) sepEl.hidden = errors === 0;
    if (errWrap) errWrap.hidden = errors === 0;
    if (errText) errText.textContent = errors ? t('chat.stepsErrors', { n: errors }) : '';
  }

  function finalizeStepGroup(group) {
    if (!group) return;
    for (const item of group.querySelectorAll(':scope > .step-group-items > details[data-step-status="running"]')) {
      item.dataset.stepStatus = 'done';
    }
    syncStepGroup(group);
  }

  function closeStepGroup(b) {
    if (!b?.stepGroup) return;
    finalizeStepGroup(b.stepGroup);
    b.stepGroup = null;
  }

  function syncAllStepGroups() {
    const expanded = expandTools();
    for (const group of stream.querySelectorAll('details.step-group')) {
      syncStepGroup(group);
      if (group.dataset.mode === 'group' && !group._userToggled && !group._forceOpen) group.open = expanded;
      for (const item of group.querySelectorAll(':scope > .step-group-items > details.tool-call')) {
        if (!item._userToggled && item.dataset.toolName !== 'image') item.open = expanded;
      }
    }
  }

  new MutationObserver(() => syncAllStepGroups()).observe(document.documentElement, {
    attributes: true,
    attributeFilter: ['data-show-thinking', 'data-tool-panel-default'],
  });

  function addToolCall(call) {
    const b = ensureTurn();
    closeText(b);
    if (b.think && b.think.dataset.stepStatus === 'running') {
      b.think.dataset.stepStatus = 'done';
    }
    if (tools.has(call.id)) {
      const el = tools.get(call.id);
      el.querySelector('.brief').textContent = brief(call.name, call.arguments);
      el.querySelector('pre code').textContent = JSON.stringify(call.arguments || {}, null, 2);
      syncStepGroup(el.closest('details.step-group'));
      return el;
    }
    const group = ensureStepGroup(b);
    const el = document.createElement("details");
    el.className = "tool-call";
    el.open = expandTools();
    el.dataset.toolName = call.name;
    el.dataset.stepStatus = streaming ? 'running' : 'done';
    el.innerHTML = `<summary><span class="step-item-chevron" aria-hidden="true">${ICON.chevronRight}</span><span class="badge">${esc(call.name)}</span><span class="brief">${esc(brief(call.name, call.arguments))}</span></summary>
      <pre><code>${esc(JSON.stringify(call.arguments, null, 2))}</code></pre>`;
    el.querySelector('summary').addEventListener('click', () => { el._userToggled = true; });
    group.querySelector(':scope > .step-group-items').appendChild(el);
    syncStepGroup(group);
    b.el.hidden = false;
    tools.set(call.id, el);
    schedule();
    return el;
  }

  function addThinking(b, text) {
    if (!b.think) {
      closeText(b);
      const group = ensureStepGroup(b);
      b.think = document.createElement("details");
      b.think.className = "thinking";
      b.think.dataset.stepStatus = streaming ? 'running' : 'done';
      b.think.innerHTML = `<summary><span class="step-item-chevron" aria-hidden="true">${ICON.chevronRight}</span><span class="badge badge-think">${esc(t('chat.thinking'))}</span></summary><div class="think-body"></div>`;
      group.querySelector(':scope > .step-group-items').appendChild(b.think);
      syncStepGroup(group);
      b.el.hidden = false;
      b.thinkText = "";
    }
    b.thinkText += text;
    pendingThinking.set(b.think.querySelector(".think-body"), b.thinkText);
    queuePaint();
  }

  const brief = (name, args) => {
    const a = args || {};
    const value = a.command || a.path || a.file_path || a.pattern || a.url || "";
    const formatted = !a.command && (a.path || a.file_path) ? PiUI.shortPath(value) : String(value);
    return formatted.slice(0, 120);
  };

  function appendToCall(callId, text, isError, prefix, images = []) {
    const el = tools.get(callId);
    if (el) {
      el.dataset.stepStatus = isError ? 'error' : 'done';
      if (isError) {
        el.dataset.stepError = 'true';
        const summary = el.querySelector("summary");
        if (summary && !summary.querySelector('.err')) {
          summary.insertAdjacentHTML("beforeend", ` <span class="err">${PiUI.icons.alert}<span>${esc(t('chat.errorMark'))}</span></span>`);
        }
      }
      const pre = document.createElement("pre");
      const code = document.createElement("code");
      code.textContent = (prefix || "") + String(text || "");
      pre.appendChild(code);
      el.appendChild(pre);
      if (images.length) {
        el.appendChild(attachmentStrip(images));
        if (el.dataset.toolName === "image") {
          el.open = true;
          const group = el.closest('details.step-group');
          if (group) { group._forceOpen = true; group.open = true; }
        }
      }
      syncStepGroup(el.closest('details.step-group'));
      schedule();
    }
  }
  const resultText = (result) => resultParts(result).filter((c) => c.type === "text").map((c) => c.text).join("\n");
  const resultImages = (result) => resultParts(result).filter((c) => c.type === "image");

  function systemError(html) {
    actions.activity('error');
    const b = ensureTurn();
    closeStepGroup(b);
    const el = document.createElement("div");
    el.className = "ui-error";
    el.setAttribute("role", "alert");
    el.textContent = html;
    b.body.appendChild(el);
    b.el.hidden = false;
  }

  function handleEvent(e) {
    const activity = PiUI.aiStatus(e);
    if (activity) actions.activity(activity);
    if (e.type === "agent_start" && turn) { turn.replyStartedAt = Date.now(); turn.replyEndedAt = null; }
    if (e.type === "message_update") {
      const ev = e.assistantMessageEvent || {};
      if (ev.type === "text_delta") {
        const b = ensureTurn();
        const delta = ev.delta ?? "";
        if (!b.text && !delta.trim()) return;
        const p = textPart(b); p.text += delta; paint(p, true);
      }
      else if (ev.type === "text_start") closeText(ensureTurn());
      else if (ev.type === "thinking_delta") addThinking(ensureTurn(), ev.delta ?? "");
      else if (ev.type === "toolcall_end" || ev.type === "tool_call_end") {
        const call = ev.toolCall || ev.tool_call;
        if (call?.id) addToolCall(call);
      } else if (ev.type === "toolcall_start" || ev.type === "tool_call_start") {
        const call = ev.toolCall || ev.tool_call || { id: ev.id, name: ev.name, arguments: {} };
        if (call?.id && call?.name) addToolCall(call);
      }
    } else if (e.type === "message_start") {

      if (e.message?.role === "assistant") { const b = ensureTurn(); closeText(b); b.messageTextParts = []; b.think = null; }
    } else if (e.type === "message_end") {
      const m = e.message;
      if (m?.role === "assistant" && Array.isArray(m.content)) {
        const b = ensureTurn();

        const parts = assistantParts(m);
        const texts = parts.filter((c) => c.type === "text");
        texts.forEach((c, i) => {
          if (!c.text || !c.text.trim()) return;
          let p = b.messageTextParts[i];
          if (!p) { closeText(b); p = textPart(b); }
          p.text = c.text;
          paint(p);
        });
        for (const c of parts) {
          if (c.type === "tool") addToolCall(c);
          else if (c.type === "thinking") {
            if (!b.think) addThinking(b, c.text);
            else { b.thinkText = c.text; pendingThinking.set(b.think.querySelector(".think-body"), c.text); queuePaint(); }
            if (b.think && b.think.dataset.stepStatus === 'running') {
              b.think.dataset.stepStatus = 'done';
              syncStepGroup(b.think.closest('details.step-group'));
            }
          } else if (c.type === "error") systemError(c.text);
          else if (c.type === "image") { closeStepGroup(b); b.body.appendChild(attachmentStrip([c])); b.el.hidden = false; }
        }
        addUsage(b, m);
      }
    } else if (e.type === "tool_execution_end") {
      appendToCall(e.toolCallId, resultText(e.result), e.isError, "", resultImages(e.result));
    } else if (e.type === "tool_execution_start") {
      if (!tools.has(e.toolCallId)) addToolCall({ id: e.toolCallId, name: e.toolName, arguments: e.args });
    }
    if (e.type === "agent_settled" || e.type === "agent_end") actions.settled();
  }

  function setStreaming(v) {
    if (!v) {
      flushVisiblePaints();
      finalizeStepGroup(turn?.stepGroup);
    }
    const wasStreaming = streaming;
    streaming = v;
    if (wasStreaming && !v && turn?.replyStartedAt) {
      if (!Number.isFinite(turn.replyEndedAt)) turn.replyEndedAt = Date.now();
      renderReplyTimer(turn);
    }

    updateStreamingCursor();
  }

  function paintHistory(s) {
    const rowStart = stream.querySelectorAll('.msg').length;
    for (const m of s.messages) {
      if (m.role === "user") {
        const parts = Array.isArray(m.content) ? m.content : [{ type: "text", text: m.content || "" }];
        addUser(parts.filter((c) => c.type === "text").map((c) => c.text || "").join(""), parts.filter((c) => c.type === "image"), m.timestamp, m.entryId);
      } else if (m.role === "assistant") {
        if(m.standalone)turn=null;
        const b = ensureTurn();
        const anchor = document.createElement('span'); anchor.dataset.treeEntry = m.entryId; anchor.className = 'tree-message-anchor'; b.body.append(anchor);

        closeText(b);
        b.messageTextParts = [];
        b.think = null;
        for (const c of assistantParts(m)) {
          if (c.type === "text") { if (!c.text || !c.text.trim()) continue; const p = textPart(b); p.text = c.text; paint(p); }
          else if (c.type === "thinking") addThinking(b, c.text);
          else if (c.type === "tool") addToolCall(c);
          else if (c.type === "error") systemError(c.text);
          else if (c.type === "image") { closeStepGroup(b); b.body.appendChild(attachmentStrip([c])); b.el.hidden = false; }
        }
        addUsage(b, m);
        if(m.standalone){b.el.classList.remove('streaming');turn=null;}
      }
    }
    for (const result of s.toolResults || []) {
      appendToCall(result.toolCallId, resultText(result), result.isError, "", resultImages(result));
      const card = tools.get(result.toolCallId); if (card && result.entryId) card.dataset.treeEntry = result.entryId;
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
    closePop();
    resetTotal();
    closeMetaTime();
    stream.innerHTML = "";
    streaming = false;
    turn = null;
    tools.clear();
    paintHistory(snapshot);
    if (snapshot.historyUsage) {
      resetTotal();
      for (const usage of snapshot.historyUsage) bumpTotal(usage);
    }
    for (const record of snapshot.compactions || []) countCompaction(record);
  }

  // Paging paints older rows without taking over the live reply or its usage counters.
  function prependHistory(page) {
    const count = stream.children.length;
    const savedTurn = turn, savedTotal = {...total};
    turn = null;
    try {
      paintHistory(page);
      const fragment = document.createDocumentFragment();
      for (const node of [...stream.children].slice(count)) fragment.append(node);
      stream.prepend(fragment);
    } finally {
      turn = savedTurn;
      total = savedTotal;
      renderTotal();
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
    closeMetaTime();
    stream.replaceChildren();
    const box = document.createElement('div'); box.className = 'empty ui-error';
    const text = document.createElement('p'); text.setAttribute('role','alert'); text.textContent = message;
    box.append(text, PiUI.components.button(t('common.retry'), {onClick:retry}));
    stream.append(box);
  }

  function captureReplyStop() {
    const reply = turn;
    return () => { if (reply) { reply.stopped = true; renderStats(reply); } };
  }

  const watchedAvatarImages = new WeakSet();
  function updateAvatar(who) {
    if(who.closest('.msg.assistant')){
      let custom=who.querySelector('img[data-managed-avatar]');
      if(managedAI.avatar){if(!custom){custom=document.createElement('img');custom.dataset.managedAvatar='true';custom.alt=managedAI.name||PiChatRules.aiName;who.prepend(custom);}if(custom.getAttribute('src')!==managedAI.avatar)custom.src=managedAI.avatar;}else custom?.remove();
      who.title=managedAI.name||'';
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
