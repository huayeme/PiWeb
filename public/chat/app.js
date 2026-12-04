

const $ = (s) => document.querySelector(s);
const { assistantParts, resultParts, inputTokens, usageTotals, markdownLinks } = globalThis.PiMessageContent;

function randomId() {
  return crypto.randomUUID
    ? crypto.randomUUID()
    : [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, "0")).join("");
}

const {icons:ICON,escape:esc,attribute} = PiUI;
PiI18n.apply();
const chat = $("#chat"), stream = $("#stream"), input = $("#input");
const sendBtn = $("#send"), statusEl = $("#status"), totalEl = $("#total");

function updateThinkingVisibility(value) {
  const visible = value !== false;
  document.documentElement.dataset.showThinking = String(visible);
  localStorage.setItem("pi-show-thinking", String(visible));
}
updateThinkingVisibility(localStorage.getItem("pi-show-thinking") !== 'false');
const inputKeyboard = PiInputKeyboard.create(input);
const {enterCreatesNewline, composingInput} = inputKeyboard;
const updateInputDeviceSetting = inputKeyboard.update;
window.addEventListener('storage', event => {
  if (event.key === "pi-show-thinking") document.documentElement.dataset.showThinking = String(event.newValue !== 'false');
});

let turn = null;
const tools = new Map();
let streaming = false, stick = true, raf = null;

PiAppearance.create();

/*
 * Formulas are typeset before the markdown pass and stand in as opaque placeholders, so
 * **strong**, _emphasis_ and [links](…) inside a formula stay with the math renderer.
 * A lone $ stays text: the opening one must be followed by a non-space, the closing one
 * preceded by a non-space and not followed by a digit, so "$5 and $10" remains money.
 */
const KATEX = globalThis.katex;
const formula = (tex, display) => {
  if (!KATEX) return null;
  try {
    return KATEX.renderToString(tex.trim(), { displayMode: display, throwOnError: false, strict: 'ignore', trust: false });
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
      ? '/api/file?' + new URLSearchParams({path:link.target, sessionId:currentSessionId || '', ...(currentWorkspaceId ? {workspace:currentWorkspaceId} : {}), ...(link.image ? {inline:'1'} : {})})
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

const atBottom = () => chat.scrollHeight - chat.scrollTop - chat.clientHeight < 60;
let restoringScroll = false, pendingPositionRestore = null, leavingPage = false;
let scrollIntentUntil = 0;
const markScrollIntent = () => { scrollIntentUntil = performance.now() + 1000; };
chat.addEventListener('wheel', markScrollIntent, {passive:true});
chat.addEventListener('touchmove', markScrollIntent, {passive:true});
chat.addEventListener('pointerdown', event => { if (event.target === chat) markScrollIntent(); });
chat.addEventListener('keydown', event => {
  if (['ArrowUp','ArrowDown','PageUp','PageDown','Home','End',' '].includes(event.key)) markScrollIntent();
});
const scrollKey = id => "pi-chat-position:" + id;
function savePosition() {
  if (!currentSessionId || leavingPage || pendingPositionRestore || restoringScroll || loadingState || treeBrowsing || !chat.clientHeight || chatPaintHidden()) return;
  const messages = [...stream.querySelectorAll('.msg')];
  const index = messages.findIndex(element => element.offsetTop + element.offsetHeight > chat.scrollTop);
  const anchor = messages[index];
  sessionStorage.setItem(scrollKey(currentSessionId), JSON.stringify({version:2,top:chat.scrollTop,bottom:stick,index,entryId:anchor?.dataset.entryId,offset:anchor ? chat.scrollTop-anchor.offsetTop : 0}));
}
chat.addEventListener("scroll", () => {
  if (restoringScroll || !chat.clientHeight || chatPaintHidden()) return;

  if (performance.now() <= scrollIntentUntil) stick = atBottom();
  savePosition();
});
window.addEventListener('beforeunload', () => { savePosition(); leavingPage = true; });
window.addEventListener('workbenchresize', () => { scrollIntentUntil = 0; if (chat.clientHeight) { if (pendingPositionRestore) { pendingPositionRestore(); pendingPositionRestore = null; } else if (stick) schedule(); } });
const scroll = () => { if (!restoringScroll && stick && !chatPaintHidden()) chat.scrollTop = chat.scrollHeight; };
const schedule = () => { if (!raf) raf = requestAnimationFrame(() => { raf = null; scroll(); }); };

const USER_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"><circle cx="12" cy="8.4" r="3.9"/><path d="M4.9 20.2a7.4 7.4 0 0 1 14.2 0"/></svg>';

function attStrip(list, onRemove) {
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
      x.innerHTML = ICON.close;
      x.setAttribute("aria-label", t('chat.removeImage'));
      x.onclick = () => onRemove(im);
      cell.appendChild(x);
    }
    box.appendChild(cell);
  }
  return box;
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
const DONE_ICON = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.8l4.4 4.4L19 7"/></svg>`;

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
  meta.append(btn, stats);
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

const floatingPanels = new Map();
function placePanel(panel, anchor, { above = false, matchWidth = false, exactWidth = false } = {}) {
  floatingPanels.set(panel, { anchor, above, matchWidth, exactWidth });
  const v = window.visualViewport;
  const left = (v?.offsetLeft || 0) + 8, top = (v?.offsetTop || 0) + 8;
  const width = Math.max(1, (v?.width || document.documentElement.clientWidth) - 16);
  const height = Math.max(1, (v?.height || document.documentElement.clientHeight) - 16);
  const a = anchor.getBoundingClientRect();
  Object.assign(panel.style, { position: "fixed", right: "auto", bottom: "auto", minWidth: "0px", maxWidth: `${width}px`, maxHeight: `${Math.min(height, 340)}px` });
  if (matchWidth) panel.style.width = `${Math.min(width, Math.max(280, a.width))}px`;
  else if (exactWidth) {
    panel.style.width = "auto";
    const natural = panel.offsetWidth;
    panel.style.width = `${Math.min(width, Math.max(a.width, natural))}px`;
  }
  const w = panel.offsetWidth, h = panel.offsetHeight;
  const below = a.bottom + 8, upper = a.top - h - 8;
  const y = above ? (upper >= top ? upper : below) : (below + h <= top + height ? below : upper);
  panel.style.left = `${Math.max(left, Math.min(a.left, left + width - w))}px`;
  panel.style.top = `${Math.max(top, Math.min(y, top + height - h))}px`;
}
function repositionPanels() {
  for (const [panel, options] of floatingPanels) {
    if (!panel.isConnected || !options.anchor.isConnected || getComputedStyle(panel).display === "none") floatingPanels.delete(panel);
    else placePanel(panel, options.anchor, options);
  }
}
function resizeInput() {
  if (chatPaintHidden()) return;
  const paneHeight = $("#chat-pane").clientHeight;
  if (!paneHeight) return;
  input.style.height = "auto";
  const available = paneHeight;
  const overhead = $("footer").offsetHeight - input.offsetHeight;
  const chatStyle = getComputedStyle($("#chat"));
  const reserve = Math.max(48, parseFloat(chatStyle.paddingTop) + parseFloat(chatStyle.paddingBottom) + 24);
  const limit = Math.max(24, Math.min(200, available - overhead - reserve));
  document.documentElement.style.setProperty("--input-max-height", `${limit}px`);
  input.style.height = `${Math.min(input.scrollHeight, limit)}px`;
}
function refreshViewport() {
  const v = window.visualViewport;
  const root = document.documentElement;
  const fit = v && Math.abs(v.scale - 1) < .01;
  // Focusing the composer can pan the visual viewport as well as shrink it.
  root.style.setProperty("--app-top", fit ? `${v.offsetTop}px` : "0px");
  root.style.setProperty("--app-height", fit ? `${v.height}px` : "100dvh");
  resizeInput();
  repositionPanels();
}
addEventListener("resize", refreshViewport);
addEventListener("workbenchresize", () => { resizeInput(); repositionPanels(); });
window.visualViewport?.addEventListener("resize", refreshViewport);
window.visualViewport?.addEventListener("scroll", refreshViewport);
addEventListener("scroll", repositionPanels, true);

let pop = null, popFor = null;
function closePop() {
  floatingPanels.delete(pop);
  pop?.remove();
  pop = null;
  popFor = null;
}
function showPop(anchor, title, rows) {
  if (popFor === anchor) return closePop();
  closePop();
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

const panelBridge = PiPanelBridge;
const chatPanelId = panelBridge.panelId;
const chatTransport = PiChatTransport.create({panelId: chatPanelId, sessionId: () => currentSessionId});
let pendingViewMutations = 0;
let diagnosticQueue = [], diagnosticTimer = null;
function traceChat(event, details = {}) {
  diagnosticQueue.push({event,monoMs:performance.now(),...details});
  if (diagnosticQueue.length > 30) diagnosticQueue.shift();
  if (diagnosticTimer === null) diagnosticTimer = setTimeout(flushChatTrace, 300);
}
function flushChatTrace() {
  clearTimeout(diagnosticTimer); diagnosticTimer = null;
  if (!diagnosticQueue.length) return;
  const events = diagnosticQueue; diagnosticQueue = [];

  PiApi.fetch('/api/client-diagnostics',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({events}),keepalive:true}).catch(()=>{});
}
window.addEventListener('pagehide',flushChatTrace);
const viewMutationRoutes = ['/api/new', '/api/session', '/api/dir'];
const chatFetch = (url, options = {}) => {
  const route = new URL(String(url), location.origin).pathname;
  const delivery = ['/api/prompt', '/api/abort', '/api/upload'].includes(route);
  const originSession = new Headers(options.headers).get('x-session-id') || currentSessionId;
  const viewMutation = options.method === 'POST' && viewMutationRoutes.includes(route);
  if (viewMutation) pendingViewMutations++;
  return chatTransport.request(url, options).then(async response => {
    // Registering a directory for another tab does not change this tab's data.
    if (route === '/api/dirs/add') return response;

    if (response.ok && options.method === "POST" && route !== '/api/tree' && (!delivery || originSession === currentSessionId)) {
      appData.invalidate(['state', 'targets', 'dirs']);
      if (!delivery) {

        appData.invalidate(route === '/api/model' ? ['settings'] : ['models', 'commands', 'settings']);
      }
    }
    if (response.ok && viewMutation) await loadState({reason:"mutation:" + url});
    return response;
  }).finally(() => { if (viewMutation) pendingViewMutations--; });
};
const appData = window.PiWebData = PiData.create({
  trace: detail => traceChat('snapshot-read', {durationMs:detail.durationMs,rows:detail.bytes}),
  fetch: (url, options) => chatFetch(url, options),
  routes: {state:'/api/state',targets:'/api/targets',dirs:'/api/dirs',models:'/api/models',commands:'/api/commands',settings:'/api/settings'},
});
const dataScope = () => currentSessionId || chatPanelId;
panelBridge.handle('workspace-refresh', () => refreshSessions());
panelBridge.handle('status', data => setStatus(data.level,data.text));
let currentSessionId = null, currentWorkspaceId = null;
let currentArchived = false;
let managedAI = {};
appData.read('settings').then(data => {
  if (!data.error) {
    updateInputDeviceSetting(data.flat?.detectInputDevice ?? data.values?.detectInputDevice);
    updateThinkingVisibility(data.flat?.showThinking ?? data.values?.showThinking);
  }
}).catch(() => {});
function setArchivedView(archived) {
  currentArchived = !!archived;
  document.body.classList.toggle('session-readonly', currentArchived);
  input.readOnly = currentArchived;
  document.querySelector('.archive-readonly').hidden = !currentArchived;
  document.querySelector('.composer').hidden = currentArchived;
  document.querySelectorAll('.fork,.retry-answer').forEach(b => { b.hidden = currentArchived; b.disabled = currentArchived || !b.closest('.msg').dataset.entryId; });
  if (currentArchived) { cancelVoice(); closeCmds(); closeMenu(); closeEmoji(); }
}
const sessionDrafts = new Map();
let messageQuote = null;
const quoteDrafts = new Map();
// The pending quote keeps the original markdown for the message it becomes; the strip above the
// composer is a one-line preview, so it shows the words instead of **markers**.
const plainPreview = raw => String(raw || '')
  .replace(/```[a-zA-Z0-9+-]*\n?([\s\S]*?)```/g, '$1')
  .replace(/`([^`]*)`/g, '$1')
  .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
  .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
  .replace(/^\s{0,3}#{1,6}\s+/gm, '')
  .replace(/^\s{0,3}>\s?/gm, '')
  .replace(/^\s{0,3}(?:[-*+]|\d+[.)])\s+/gm, '')
  .replace(/\*\*([^*]+)\*\*/g, '$1')
  .replace(/__([^_]+)__/g, '$1')
  .replace(/~~([^~]+)~~/g, '$1')
  .replace(/(^|[^*])\*([^*\n]+)\*/g, '$1$2')
  .replace(/(^|[^_])_([^_\n]+)_/g, '$1$2')
  .replace(/\s+/g, ' ')
  .trim();
function setMessageQuote(quote) {
  messageQuote = quote;
  const box = $("#messageQuote"); box.hidden = !quote; box.replaceChildren();
  if (!quote) return;
  const text = document.createElement('span'); text.textContent = plainPreview(quote.text);
  const cancel = PiUI.element('button','ui-icon'); cancel.type = 'button'; cancel.innerHTML = ICON.close; cancel.title = cancel.ariaLabel = t('chat.cancelQuote');
  cancel.onclick = () => setMessageQuote(null); box.append(text, cancel);

  if (quote.images?.length) box.append(attStrip(quote.images));
}
function splitQuotedMessage(text) {
  const match = PiChatQuote.pattern.exec(text || '');
  return match ? { quote: { text: match[2].replace(/\n$/, '').split('\n').map(line => line.slice(2)).join('\n') }, imageCount: Number(match[1] || 0), text: match[3] } : { text: text || '' };
}
function addQuoteButton(el, meta) {
  const button = document.createElement('button'); button.type = 'button'; button.className = 'copy quote-message'; button.innerHTML = PiUI.icons.quote; button.title = button.ariaLabel = t('chat.quoteMessage');
  button.onclick = () => {
    if (currentArchived) return;
    if (!treeBrowsing && streaming && turn?.el === el) { setStatus('notice', t('chat.replyNotFinished')); return; }
    const role = el.classList.contains('user') ? 'user' : 'assistant';
    const text = role === 'user' ? el.quoteContent.text : [...el.querySelectorAll('.body > .part')].map(p => p.quoteText ?? p.textContent).join('\n\n');
    const images = role === 'user' ? el.quoteContent.images : [...el.querySelectorAll('.body > .atts .att')].map(cell => cell.quoteImage).filter(Boolean);
    if (!text && !images.length) { setStatus('notice', t('chat.nothingToQuote')); return; }
    setMessageQuote({text, images}); input.focus();
  };
  meta.insertBefore(button, meta.querySelector('.stats'));
}
function switchComposerSession(sessionId) {
  if (sessionId === currentSessionId) return;
  cancelVoice();
  closeMentions();
  if (currentSessionId) {
    if (messageQuote) quoteDrafts.set(currentSessionId, messageQuote); else quoteDrafts.delete(currentSessionId);
    if (input.value || pending.length) sessionDrafts.set(currentSessionId, { text: input.value, images: [...pending] });
    else sessionDrafts.delete(currentSessionId);
  }
  const draft = sessionDrafts.get(sessionId);
  input.value = draft?.text || "";
  pending = [...(draft?.images || [])];
  currentSessionId = sessionId;
  setMessageQuote(quoteDrafts.get(sessionId) || null);
  renderAtts();
  closeCmds();
  resizeInput();
}
let forkBusy = false, treeMutationBusy = false;
const FORK_ICON = PiUI.icons.fork;
function addForkButton(el, meta, stats, entryId = null) {
  addQuoteButton(el, meta);
  const fork = document.createElement("button");
  fork.className = "copy fork";
  const isUser = el.classList.contains("user");
  fork.title = isUser ? t('chat.forkFromUser') : t('chat.forkFromAssistant');
  fork.setAttribute("aria-label", fork.title);
  fork.innerHTML = FORK_ICON;
  el.dataset.entryId = entryId || "";
  fork.hidden = currentArchived;
  fork.disabled = currentArchived || !entryId;
  fork.onclick = async () => {
    if (forkBusy || currentArchived) return;
    if (streaming) { setStatus('notice', t('chat.stopBeforeFork')); return; }
    if (input.value.trim() || pending.length) {
      if (!(await PiUI.confirm(t('chat.forkTitle'), t('chat.forkConfirm'), t('chat.forkTitle')))) return;
    }
    forkBusy = true;
    fork.disabled = true;
    setStatus('notice', t('chat.forking'), { id: 'fork' });
    const started = performance.now();
    const timings = { sessionId: currentSessionId, entryId: el.dataset.entryId };
    try {
      const response = await chatFetch("/api/fork", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ entryId: el.dataset.entryId, sessionId: currentSessionId }) });
      timings.requestMs = Math.round(performance.now() - started);
      const result = await response.json();
      timings.server = result.timings;
      if (!response.ok) throw new Error(result.error || t('chat.forkFailed'));
      const historyStarted = performance.now();
      await loadState();
      timings.historyMs = Math.round(performance.now() - historyStarted);
      pending = [...(result.images || [])]; renderAtts();
      input.value = result.text || "";
      resizeInput(); closeNav(); input.focus();
      setStatus('notice', isUser ? t('chat.forkCreatedUser') : t('chat.forkCreated'), { id: 'fork' });
    } catch (e) { setStatus("error", e.message, { id: 'fork' }); }
    finally {
      timings.totalMs = Math.round(performance.now() - started);
      window.PiForkMetrics = timings;
      console.info('[fork]', timings);
      forkBusy = false; fork.disabled = currentArchived || !el.dataset.entryId;
    }
  };
  if (!isUser) {
    const retry = document.createElement('button');
    retry.type = 'button'; retry.className = 'copy retry-answer';
    retry.title = retry.ariaLabel = t('chat.retryMessage'); retry.innerHTML = PiUI.icons.retry;
    retry.hidden = currentArchived; retry.disabled = currentArchived || !entryId;
    retry.onclick = async () => {
      if (forkBusy || currentArchived || loadingState) return;
      if (streaming || outgoingMessages.busy(currentSessionId)) { setStatus('notice', t('chat.stopBeforeRetry')); return; }
      forkBusy = true; retry.disabled = true;
      const sessionId = currentSessionId;
      try {
        const response = await chatFetch('/api/prompt', {method:'POST', headers:{'content-type':'application/json','x-session-id':sessionId}, body:JSON.stringify({sessionId,retryEntryId:el.dataset.entryId,requestId:randomId()})});
        const result = await response.json();
        if (!response.ok) throw new Error(result.error || t('chat.retryFailed'));
        if (sessionId === currentSessionId) await loadState({reason:'retry-answer'});
      } catch (error) { setStatus('error', error.message); }
      finally { forkBusy = false; retry.disabled = currentArchived || !el.dataset.entryId; }
    };
    meta.insertBefore(retry, stats);
  }
  meta.insertBefore(fork, stats);
}
function addUser(text, images = [], ts = 0, entryId = null) {
  const el = document.createElement("div");
  el.className = "msg user";
  el.innerHTML = `<div class="col"><div class="line"><div class="who">${USER_ICON}</div><div class="body"></div></div></div>`;
  const body = el.querySelector(".body");
  const quoted = splitQuotedMessage(text);
  el.dataset.messageText = quoted.text;
  el.quoteContent = { text: text || "", images };
  body.textContent = quoted.text;
  if (quoted.quote) {
    const card = document.createElement('blockquote'); card.className = 'message-quote';
    const content = document.createElement('div'); content.innerHTML = md(quoted.quote.text);
    if (quoted.imageCount) content.append(attStrip(images.slice(0, quoted.imageCount)));
    card.append(content); body.prepend(card);
  }
  const ownImages = images.slice(quoted.imageCount || 0);
  if (ownImages.length) body.prepend(attStrip(ownImages));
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
    el.querySelectorAll(".fork,.retry-answer").forEach(button => { button.disabled = currentArchived || !targets[i].entryId || targets[i].standalone; });
  });
}

function refreshForkTargets() {
  if (loadingState || treeBrowsing) return;
  const sessionId = currentSessionId, version = historySync.version;
  return appData.run('targets', JSON.stringify([sessionId,version]), async () => {
    try {
      const state = await appData.read('targets', {scope:JSON.stringify([sessionId,version])});
      if (!loadingState && !treeBrowsing && historySync.current(version) && sessionId === currentSessionId && state.sessionId === sessionId) bindForkTargets(state.messages);
    } catch {}
  });
}

function addAssistant() {
  const el = document.createElement("div");
  el.className = "msg assistant" + (streaming ? " streaming" : "");
  el.hidden = true;
  el.innerHTML = `<div class="col"><div class="line"><div class="who">${ICON.pi}</div><div class="body"></div></div></div>`;
  stream.appendChild(el);
  const b = { el, body: el.querySelector(".body"), text: null, messageTextParts: [], think: null, time: Date.now(), usage: null };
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
const paintMetrics = window.PiPaintMetrics = {batches:0,text:0,thinking:0};
let paintTimer = null, paintingBatch = false;
function chatPaintHidden() {
  return document.hidden || !!chat.closest('[hidden]') || !!window.frameElement?.closest('[hidden]');
}
function queuePaint() {
  if (paintTimer === null) paintTimer = setTimeout(flushPaints, chatPaintHidden() ? 1000 : 50);
}
function flushPaints() {
  clearTimeout(paintTimer); paintTimer = null;
  const parts = [...pendingPaints]; pendingPaints.clear();
  const thinking = [...pendingThinking]; pendingThinking.clear();
  if (!parts.length && !thinking.length) return;
  paintMetrics.batches++;
  paintingBatch = true;
  try {
    for (const p of parts) if (p.node.isConnected) paint(p);
    for (const [node,text] of thinking) if (node.isConnected) { node.textContent = text; paintMetrics.thinking++; }
  } finally { paintingBatch = false; }
  updateStreamingCursor(); schedule();
}
function flushVisiblePaints() {
  if (!chatPaintHidden()) flushPaints();
}
window.addEventListener('workbenchresize', flushVisiblePaints);
document.addEventListener('visibilitychange', flushVisiblePaints);
const paint = (p, deferred = false) => {
  if (deferred || (chatPaintHidden() && !paintingBatch && !restoringScroll)) {
    pendingPaints.add(p); queuePaint(); return;
  }
  pendingPaints.delete(p);
  p.node.quoteText = p.text;
  p.node.innerHTML = md(p.text); paintMetrics.text++;
  if (p.text.trim()) p.node.closest(".msg").hidden = false;
  if (!paintingBatch) { updateStreamingCursor(); schedule(); }
};
const closeText = (b) => { flushVisiblePaints(); b.text = null; updateStreamingCursor(); };

function addToolCall(call) {
  const b = ensureTurn();
  closeText(b);
  if (tools.has(call.id)) {
    const el = tools.get(call.id);
    el.querySelector('.brief').textContent = brief(call.name, call.arguments);
    el.querySelector('pre code').textContent = JSON.stringify(call.arguments || {}, null, 2);
    return el;
  }
  const el = document.createElement("details");
  el.dataset.toolName = call.name;
  el.innerHTML = `<summary><span class="badge">${esc(call.name)}</span><span class="brief">${esc(brief(call.name, call.arguments))}</span></summary>
    <pre><code>${esc(JSON.stringify(call.arguments, null, 2))}</code></pre>`;
  b.body.appendChild(el);
  b.el.hidden = false;
  tools.set(call.id, el);
  schedule();
  return el;
}

function addThinking(b, text) {
  if (!b.think) {
    closeText(b);
    b.think = document.createElement("details");
    b.think.className = "thinking";
    b.think.innerHTML = `<summary>${esc(t('chat.thinking'))}</summary><div class="think-body"></div>`;
    b.body.appendChild(b.think);
    b.el.hidden = false;
    b.thinkText = "";
  }
  b.thinkText += text;
  pendingThinking.set(b.think.querySelector(".think-body"), b.thinkText);
  queuePaint();
}

const brief = (name, args) => {
  const a = args || {};
  return String(a.command || a.path || a.file_path || a.pattern || a.url || "").slice(0, 120);
};

function appendToCall(callId, text, isError, prefix, images = []) {
  const el = tools.get(callId);
  if (el) {
    if (isError) el.querySelector("summary").insertAdjacentHTML("beforeend", ` <span class="err">${esc(t('chat.errorMark'))}</span>`);
    const pre = document.createElement("pre");
    const code = document.createElement("code");
    code.textContent = (prefix || "") + String(text || "");
    pre.appendChild(code);
    el.appendChild(pre);
    if (images.length) {
      el.appendChild(attStrip(images));
      if (el.dataset.toolName === "image") el.open = true;
    }
    schedule();
  }
}
const resultText = (result) => resultParts(result).filter((c) => c.type === "text").map((c) => c.text).join("\n");
const resultImages = (result) => resultParts(result).filter((c) => c.type === "image");

function reportModuleFault(fault) {
  const text = fault?.module ? t('fault.module', { module: fault.module, message: fault.message }) : t('fault.generic', { message: fault?.message || fault });
  try { PiUI.showNotice(text, { level: 'error' }); } catch { console.error('[module]', text); }
}

async function reportModuleFaults() {
  try {
    const response = await PiApi.fetch('/api/modules', { headers: { accept: 'application/json' } });
    if (!response.ok) return;
    const data = await response.json();
    for (const fault of data.modules || []) reportModuleFault(fault);
  } catch {}
}

function systemError(html) {
  setAIStatus('error');
  const b = ensureTurn();
  const el = document.createElement("div");
  el.className = "ui-error";
  el.setAttribute("role", "alert");
  el.textContent = html;
  b.body.appendChild(el);
  b.el.hidden = false;
}

function handleEvent(e) {
  const activity = PiUI.aiStatus(e);
  if (activity) setAIStatus(activity);
  if (e.type === "agent_start" && turn) { turn.replyStartedAt = Date.now(); turn.replyEndedAt = null; }
  if (e.type === "message_update") {
    const ev = e.assistantMessageEvent || {};
    if (ev.type === "text_delta") { const p = textPart(ensureTurn()); p.text += ev.delta ?? ""; paint(p, true); }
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
        if (!c.text) return;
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
        } else if (c.type === "error") systemError(c.text);
        else if (c.type === "image") { b.body.appendChild(attStrip([c])); b.el.hidden = false; }
      }
      addUsage(b, m);
    }
  } else if (e.type === "tool_execution_end") {
    appendToCall(e.toolCallId, resultText(e.result), e.isError, "", resultImages(e.result));
  } else if (e.type === "tool_execution_start") {
    if (!tools.has(e.toolCallId)) addToolCall({ id: e.toolCallId, name: e.toolName, arguments: e.args });
  }
  if (e.type === "agent_settled" || e.type === "agent_end") scheduleSummaryRefresh(true);
}

function setAIStatus(state) {
  const keys = { waking: 'status.waking', idle: 'status.idle', running: 'status.running', thinking: 'status.thinking', executing: 'status.executing', output: 'status.output', error: 'status.error' };
  statusEl.dataset.state = keys[state] ? state : 'running';
  statusEl.className = ['waking', 'running', 'thinking', 'executing', 'output'].includes(state) ? 'busy' : '';
  statusEl.textContent = t(keys[state] || 'status.running');
  statusEl.removeAttribute('title');
}

function setStatus(kind, text, options) {
  if (!text || kind === 'busy') return;
  const level = kind === 'error' || kind === 'warning' ? kind : 'notice';
  PiUI.showNotice(text, { ...options, level });
}

function setStreaming(v) {
  if (!v) flushVisiblePaints();
  const wasStreaming = streaming;
  streaming = v;
  if (wasStreaming && !v && turn?.replyStartedAt) {
    if (!Number.isFinite(turn.replyEndedAt)) turn.replyEndedAt = Date.now();
    renderReplyTimer(turn);
  }
  sendBtn.textContent = v ? t('chat.stop') : t('chat.send');
  sendBtn.classList.toggle("stop", v);
  if (v || statusEl.dataset.state !== 'error') setAIStatus(v ? 'running' : 'idle');
  updateStreamingCursor();
}

const workspaceUI = PiWorkspaceHost.create({ui:PiUI, request:chatFetch, data:appData, bridge:panelBridge,
  panelId:chatPanelId, capabilities:chatTransport.capabilities, status:setStatus, error:systemError,
  onArchive:(id,value)=>{if(id===currentSessionId)setArchivedView(value);},
  onSessionSettings:(id,trigger)=>{if(id===currentSessionId)void chatManagement.open(trigger);},
});
const sessEl = workspaceUI.row;
const closeNav = workspaceUI.closeNav;
function refreshSessions(){return workspaceUI.refresh();}
function refreshHistory(){return workspaceUI.refreshHistory();}

let models = [], currentModel = null, currentProvider = null;
const isCurrentModel = m => m.id === currentModel && (!currentProvider || m.provider === currentProvider);
let modelSwitchTrace = null;
let modelSelectionVersion = 0;

function applySelectedModel(model, sessionId) {
  if (sessionId !== currentSessionId || !model?.id) return;
  modelSelectionVersion++;
  currentModel = model.id;
  currentProvider = model.provider ?? null;
  const index = models.findIndex(m => m.id === model.id && m.provider === model.provider);
  if (index < 0) models.push(model);
  else models[index] = {...models[index], ...model};
  $("#modelName").textContent = modelLabel();
  renderModelMenu();
  if (modelSwitchTrace?.model === currentModel) {
    console.info('[model-switch]',JSON.stringify({phase:'ui-updated',durationMs:Math.round(performance.now()-modelSwitchTrace.started),model:currentModel}));
    modelSwitchTrace=null;
  }
}

const pretty = (m) => m.name || m.id;
// No model yet (setup skipped, or no credential): name the state instead of showing a placeholder id.
const modelLabel = () => (currentModel ? pretty(models.find(isCurrentModel) || { id: currentModel }) : t('model.none'));
const shortCtx = (n) => (!n ? "" : n >= 1000000 ? `${(n / 1000000).toFixed(1)}M` : n >= 1000 ? `${Math.round(n / 1000)}K` : String(n));

let modelQuery = "";

function renderModelMenu() {
  const menu = $("#modelMenu");
  menu.innerHTML = "";
  if (models.length) {
    const field = PiUI.components.searchField({placeholder:t('model.searchPlaceholder'),value:modelQuery,
      onChange:value => { modelQuery = value; renderModelList(); }});
    field.root.classList.add('model-search');
    field.root.onclick = e => e.stopPropagation();
    field.input.onkeydown = e => { if (e.key === 'Escape') field.clearValue(); };
    menu.append(field.root);
  }
  const list = document.createElement("div");
  list.className = "list";
  menu.appendChild(list);
  renderModelList();
  if (!models.length) return;
  const search = menu.querySelector('.model-search input');
  if (modelQuery) { search.focus(); search.setSelectionRange(search.value.length, search.value.length); }
}

function renderModelList() {
  const list = $("#modelMenu .list");
  list.innerHTML = "";
  if (!models.length) {
    const d = document.createElement("div");
    d.className = "none";
    d.textContent = t('model.empty');
    const go = PiUI.components.button(t('model.openSettings'), { onClick: () => { closeMenu(); $("#settings").click(); } });
    go.classList.add('model-empty-action');
    list.append(d, go);
    return;
  }
  const q = modelQuery.trim().toLowerCase();
  const hit = !q ? models : models.filter((m) => `${m.providerName || m.provider || ""}/${m.id} ${pretty(m)}`.toLowerCase().includes(q));
  if (!hit.length) {
    const d = document.createElement("div");
    d.className = "none";
    d.textContent = t('model.noMatch', { query: modelQuery });
    list.appendChild(d);
    return;
  }
  const groups = new Map();
  for (const m of hit) {
    const key = m.provider;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(m);
  }
  for (const [provider, items] of groups) {
    const h = document.createElement("div");
    h.className = "group";
    h.textContent = items[0].providerName || provider || t('model.otherProvider');
    list.appendChild(h);
    for (const m of items) {
      const b = document.createElement("button");
      b.className = "item";
      b.setAttribute("role", "option");
      b.setAttribute("aria-checked", String(isCurrentModel(m)));
      b.innerHTML = `<svg class="tick" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M4 12.8 9.2 18 20 6.4"/></svg>
        <span class="label">${esc(pretty(m))}</span>
        <span class="meta">${m.reasoning ? esc("think · ") : ""}${shortCtx(m.contextWindow)}</span>`;
      b.onclick = async () => {
        closeMenu();
        const started=performance.now(), sessionId=currentSessionId;
        const selectionVersion=++modelSelectionVersion;
        modelSwitchTrace={started,model:m.id};
        console.info('[model-switch]',JSON.stringify({phase:'click',model:m.id}));
        try {
          const response=await chatFetch("/api/model", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ id: m.id, provider: m.provider }) });
          console.info('[model-switch]',JSON.stringify({phase:'response',durationMs:Math.round(performance.now()-started),status:response.status,serverTiming:response.headers.get('server-timing')}));
          const result=await response.json();
          if(!response.ok) {
            if(modelSwitchTrace?.started===started)modelSwitchTrace=null;
            PiUI.showNotice(result.error || t('model.switchFailed'), { level: 'error' });
            return;
          }

          if(sessionId===currentSessionId && selectionVersion===modelSelectionVersion) {
            applySelectedModel(models.find(model=>model.id===result.model && model.provider===result.provider) || {...m,id:result.model},sessionId);
          }
        } catch(error) {
          console.info('[model-switch]',JSON.stringify({phase:'error',durationMs:Math.round(performance.now()-started),error:error.name}));
          if(modelSwitchTrace?.started===started)modelSwitchTrace=null;
          PiUI.showNotice(error.message || t('model.switchFailed'), { level: 'error' });
        }
      };
      list.appendChild(b);
    }
  }
}

const openMenu = async (query) => {
  closeEmoji();
  modelQuery = query || "";
  $("#picker").classList.add("open");
  renderModelMenu();
  placePanel($("#modelMenu"), $("#model"), { above: true, matchWidth: true });
  $("#model").setAttribute("aria-expanded", "true");

  if (!models.length) await loadModels();
  placePanel($("#modelMenu"), $("#model"), { above: true, matchWidth: true });
};
const closeMenu = () => { floatingPanels.delete($("#modelMenu")); $("#picker").classList.remove("open"); $("#model").setAttribute("aria-expanded", "false"); };
$("#model").onclick = (e) => { e.stopPropagation(); $("#picker").classList.contains("open") ? closeMenu() : openMenu(); };

const EMOJI = ["😀", "😄", "😁", "😆", "😅", "🤣", "😊", "🙂", "😉", "😍", "🤔", "🤨", "😐", "😴", "😮", "😢", "😭", "😤", "😡", "🥳", "😎", "🤯", "🙏", "👍", "👎", "👌", "✌️", "🤝", "💪", "👀", "🧠", "🔥", "✨", "🎉", "❤️", "💔", "✅", "❌", "⚠️", "❓", "💡", "📌", "🚀", "🐛", "📎", "🖼️", "📝", "⏰"];
function renderEmojiMenu() {
  const menu = $("#emojiMenu");
  menu.innerHTML = "";
  for (const e of EMOJI) {
    const b = document.createElement("button");
    b.type = "button";
    b.textContent = e;
    b.onclick = () => { insertAt(input, e); closeEmoji(); input.focus(); };
    menu.appendChild(b);
  }
}
const closeEmoji = () => { floatingPanels.delete($("#emojiMenu")); $("#emojiPicker").classList.remove("open"); };
$("#emoji").onclick = (e) => {
  e.stopPropagation();
  const on = $("#emojiPicker").classList.toggle("open");
  if (on) { closeMenu(); placePanel($("#emojiMenu"), $("#emoji"), { above: true }); }
  else floatingPanels.delete($("#emojiMenu"));
};

function insertAt(el, s) {
  const a = el.selectionStart ?? el.value.length, b = el.selectionEnd ?? a;
  el.setRangeText(s, a, b, "end");
  el.dispatchEvent(new Event("input"));
}
renderEmojiMenu();

document.addEventListener("click", (e) => {
  closeMenu();
  if (!e.target.closest("#emojiPicker")) closeEmoji();
  if (!e.target.closest(".composer")) closeCmds();
});
document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !document.querySelector('.session-menu:popover-open')) { closeMenu(); closeEmoji(); closeNav(); closeCmds(); } });

function loadModels() {
  return appData.run('models', dataScope(), renderModels);
}
async function renderModels() {
  if (!chatTransport.capabilities.modelSelection) return;
  try {
    const started=performance.now(), sessionId=currentSessionId, selectionVersion=modelSelectionVersion;
    const d = await appData.read('models', {scope:dataScope()});
    if(sessionId && sessionId!==currentSessionId)return;
    console.info('[model-list]',JSON.stringify({phase:'response',durationMs:Math.round(performance.now()-started),models:d.models?.length||0}));
    const selected = selectionVersion!==modelSelectionVersion ? models.find(isCurrentModel) : null;
    models = d.models || [];

    if(selectionVersion===modelSelectionVersion) { currentModel = d.current || null; currentProvider = d.currentProvider || null; }
    else if(selected && !models.some(m=>m.id===selected.id && m.provider===selected.provider))models.push(selected);
    $("#modelName").textContent = modelLabel();
    renderModelMenu();
    console.info('[model-list]',JSON.stringify({phase:'ui-updated',durationMs:Math.round(performance.now()-started),current:currentModel}));
    if(modelSwitchTrace?.model===currentModel) {
      console.info('[model-switch]',JSON.stringify({phase:'ui-updated',durationMs:Math.round(performance.now()-modelSwitchTrace.started),model:currentModel}));
      modelSwitchTrace=null;
    }
  } catch(error) {
    console.info('[model-list]',JSON.stringify({phase:'error',error:error.name,message:error.message}));
  }
}

const historySync = PiChatHistorySync.create();
let loadingState = false, initialSnapshotStarted = false;
let treeBrowsing = false;
let treeViewEntry = null;
let refreshTree = () => {};
let treeViewLeaf = null;
function loadState(view = {}) {
  if (view.reason === 'tree-continue') appData.invalidate(['state','targets','dirs','models','commands','settings']);
  else if (view.reason === 'retry-answer' || view.reason === 'branch-send') appData.invalidate(['state']);
  traceChat('reload-request');

  return renderState(view);
}
async function renderState(view) {
  if (historySync.version) savePosition();
  const version = historySync.begin();
  pendingPositionRestore = null;
  restoringScroll = false;
  const traceStarted = performance.now();
  loadingState = true;
  let s, savedPosition;
  try {
    const url = view.entryId ? '/api/state?' + new URLSearchParams({entryId:view.entryId, sessionId:view.sessionId}) : '/api/state?' + new URLSearchParams({rounds:String(PiChatRules.history.rounds), ...(!treeBrowsing && historyStart ? {from:historyStart} : {})});
    s = await appData.read('state', {scope:chatPanelId,url});
    if (!historySync.current(version)) return;
    try { savedPosition = JSON.parse(sessionStorage.getItem(scrollKey(s.sessionId)) || 'null'); } catch {}

    if (view.followBottom || savedPosition?.version !== 2) savedPosition = null;

    if (!view.entryId && savedPosition && !savedPosition.bottom && savedPosition.entryId && !s.messages.some(m => m.entryId === savedPosition.entryId)) {
      const restored = await appData.read('state', {scope:chatPanelId,url:'/api/state?' + new URLSearchParams({rounds:String(PiChatRules.history.rounds),from:savedPosition.entryId})});
      if (!historySync.current(version)) return;
      if (restored.sessionId !== s.sessionId) throw new Error(t('chat.sessionChanged'));
      s = restored;
    }
  }
  catch (e) {
    if (!historySync.current(version)) return;
    loadingState = false;

    if (currentSessionId) {
      const events = historySync.drain(version);
      for (const event of events) receiveSessionEvent(event);
      if (!historySync.current(version)) return;
    }
    traceChat('reload-error',{durationMs:performance.now()-traceStarted,version});
    if (e.name === 'AbortError') return;
    throw e;
  }
  if (version !== historySync.version) return;
  traceChat('snapshot-read',{version,sequence:s.sequence || 0,durationMs:performance.now()-traceStarted,rows:s.messages.length});
  managedAI = s.management || {};
  PiUserMember.set(s.management?.userMember);
  if (!s.preview) {
    const page = new URL(location.href);
    if (s.workspaceId) page.searchParams.set('workspace', s.workspaceId);
    if (page.searchParams.has('session') && page.searchParams.get('session') !== s.sessionId) page.searchParams.delete('session');
    if (page.href !== location.href) history.replaceState(history.state, '', page);
  }
  const fingerprint = PiData.fingerprint({...s,sequence:undefined,log:undefined});
  const reconciliation = historySync.snapshot(version, s, {
    reason:view.reason, fingerprint, streaming, preview:treeBrowsing, currentSessionId,
  });
  if (reconciliation.unchanged) {
    loadingState = false;
    const events = historySync.drain(version);
    for (const event of events) receiveSessionEvent(event);
    traceChat('render-skipped',{version,durationMs:performance.now()-traceStarted});
    console.info('[history-reload] unchanged snapshot; kept existing bubbles');
    return s;
  }
  traceChat('render-start',{version});
  historyStart = s.messages[0]?.entryId || null;
  historyPaging = s.history || null;
  olderLoadToken++;
  olderLoading = false;
  updateHistoryMore();
  treeBrowsing = !!s.preview;
  treeViewEntry = view.entryId || null;
  treeViewLeaf = s.viewLeafId ?? s.leafId;
  setArchivedView(s.archived);
  document.body.classList.toggle('tree-browsing', treeBrowsing);
  treeUI.syncReturn();
  closePop();
  resetTotal();
  switchComposerSession(s.sessionId);
  window.chatSessionId = s.sessionId;
  modelSelectionVersion++;
  currentModel = s.model || null;
  currentProvider = s.modelProvider || null;
  currentWorkspaceId = s.workspaceId;
  loadCommands();
  $("#modelName").textContent = modelLabel();
  renderModelMenu();
  restoringScroll = true;
  stick = !savedPosition || !!savedPosition.bottom;
  stream.innerHTML = "";
  streaming = false;
  turn = null;
  tools.clear();
  paintHistory(s);
  if (s.historyUsage) { resetTotal(); for (const usage of s.historyUsage) bumpTotal(usage); }
  for (const record of s.compactions || []) countCompaction(record);
  for (const item of outgoingMessages.values()) {
    if (item.sessionId !== currentSessionId) continue;
    const acknowledged = s.messages.some(m => m.role === 'user' && m.timestamp >= item.timestamp - 2000 && (Array.isArray(m.content) ? m.content.filter(c => c.type === 'text').map(c => c.text || '').join('') : m.content || '') === item.text && JSON.stringify((Array.isArray(m.content) ? m.content.filter(c => c.type === 'image') : []).map(({data,mimeType}) => ({data,mimeType}))) === JSON.stringify(item.images));

    if (acknowledged || item.state === 'sent') outgoingMessages.forget(item.id);
    else paintOutgoing(item);
  }
  bindForkTargets(s.messages);
  setAIStatus(s.streaming ? 'running' : 'idle');
  setStreaming(s.streaming);
  if (!s.messages.length && !stream.querySelector(".msg")) {
    const e = document.createElement("div");
    e.className = "empty ui-empty";
    e.innerHTML = `<div class="hello" aria-hidden="true">${ICON.pi}</div>
      <h3>${esc(t('sidebar.newChat'))}</h3>
      <p>${esc(t('empty.hint'))}</p>`;
    stream.appendChild(e);
  }
  loadingState = false;
  document.body.classList.remove('chat-loading');
  sendBtn.disabled = false;
  const events = historySync.drain(version);
  for (const event of events) receiveSessionEvent(event);
  if (!view.entryId) {
    const restore = () => {
      if (version !== historySync.version) return;
      if (!chat.clientHeight) { pendingPositionRestore = restore; return; }
      if (stick) chat.scrollTop = chat.scrollHeight;
      else {
        const rows = [...stream.querySelectorAll('.msg')];
        const anchor = rows.find(row => row.dataset.entryId === savedPosition?.entryId) || (!s.history ? rows[savedPosition?.index] : null);
        chat.scrollTop = anchor ? anchor.offsetTop + savedPosition.offset : savedPosition?.top || 0;
      }
    };
    restore();
    requestAnimationFrame(() => {
      if (!historySync.current(version)) return;
      restore(); restoringScroll = false; scheduleHistoryFill();
    });
    for (const image of stream.querySelectorAll('img')) if (!image.complete) image.addEventListener('load', () => { if (version === historySync.version && (restoringScroll || stick)) restore(); }, {once:true});
  } else restoringScroll = false;
  traceChat('render-end',{version,durationMs:performance.now()-traceStarted,rows:stream.querySelectorAll('.msg').length});
  if (!document.body.classList.contains('app-booting')) refreshSessions();
  return s;
}

let historyStart = null, historyPaging = null, olderLoading = false, olderLoadToken = 0;
const historyMore = PiUI.components.button(t('history.loadOlder'), {onClick:() => loadOlderHistory()});
historyMore.classList.add('history-more'); historyMore.hidden = true;
stream.before(historyMore);
function updateHistoryMore() {
  historyMore.hidden = !historyPaging?.hasMore;
  historyMore.disabled = olderLoading;
  historyMore.textContent = olderLoading ? t('history.loadingOlder') : t('history.loadOlder');
}
chat.addEventListener('scroll', () => {
  if (performance.now() <= scrollIntentUntil && chat.scrollTop < 160 && !restoringScroll && !loadingState && !chatPaintHidden()) void loadOlderHistory();
});
let historyFillFrame = null;
function scheduleHistoryFill() {
  if (historyFillFrame !== null) return;
  historyFillFrame = requestAnimationFrame(() => {
    historyFillFrame = null;
    if (loadingState || restoringScroll || olderLoading || treeBrowsing || !historyPaging?.hasMore || !chat.clientHeight || chatPaintHidden()) return;

    if (chat.scrollHeight <= chat.clientHeight + 1) void loadOlderHistory(PiChatRules.history.fillRounds);
  });
}
new ResizeObserver(scheduleHistoryFill).observe(chat);
window.addEventListener('workbenchresize', scheduleHistoryFill);
async function loadOlderHistory(rounds = PiChatRules.history.rounds) {
  if (olderLoading || loadingState || treeBrowsing || !historyPaging?.hasMore) return;
  olderLoading = true; updateHistoryMore();
  const token = ++olderLoadToken, version = historySync.version, sessionId = currentSessionId;
  let loaded = false;
  try {
    const params = new URLSearchParams({rounds:String(rounds), before:historyPaging.before});
    const page = await appData.read('state', {scope:chatPanelId + ':older', url:'/api/state?' + params});
    if (token !== olderLoadToken || version !== historySync.version || page.sessionId !== currentSessionId || sessionId !== currentSessionId) return;
    const existing = [...stream.children];
    const anchor = existing.find(el => el.offsetTop + el.offsetHeight > chat.scrollTop) || existing[0];
    const offset = anchor ? anchor.offsetTop - chat.scrollTop : 0;
    const savedTurn = turn, savedTotal = {...total}, wasRestoring = restoringScroll;
    restoringScroll = true; turn = null;
    try {
      paintHistory(page);
      const fragment = document.createDocumentFragment();
      for (const node of [...stream.children].slice(existing.length)) fragment.append(node);
      stream.prepend(fragment);

      historyStart = page.messages[0]?.entryId || historyStart;
      historyPaging = page.history || null;
      updateHistoryMore();
      if (stick) chat.scrollTop = chat.scrollHeight;
      else if (anchor) chat.scrollTop = anchor.offsetTop - offset;
      loaded = true;
      const intent = scrollIntentUntil;
      for (const image of stream.querySelectorAll('img')) if (!image.complete) image.addEventListener('load', () => {
        if (anchor?.isConnected && token === olderLoadToken && version === historySync.version && scrollIntentUntil === intent) chat.scrollTop = stick ? chat.scrollHeight : anchor.offsetTop - offset;
      }, {once:true});
    } finally {
      turn = savedTurn; total = savedTotal; renderTotal(); restoringScroll = wasRestoring;
      updateStreamingCursor();
    }
  } catch (error) {
    if (token === olderLoadToken && error.name !== 'AbortError') { historyMore.textContent = t('history.loadFailedRetry'); }
  } finally {
    if (token === olderLoadToken) {
      olderLoading = false; historyMore.disabled = false;
      if (historyMore.textContent !== t('history.loadFailedRetry')) updateHistoryMore();
      if (loaded) scheduleHistoryFill();
    }
  }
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
        if (c.type === "text") { const p = textPart(b); p.text = c.text || ""; paint(p); }
        else if (c.type === "thinking") addThinking(b, c.text);
        else if (c.type === "tool") addToolCall(c);
        else if (c.type === "error") systemError(c.text);
        else if (c.type === "image") { b.body.appendChild(attStrip([c])); b.el.hidden = false; }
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

function chatNotice(level, text) {
  panelBridge.notify('notice', {level,text});
}
let summaryTimer = null, summaryTargets = false;
function scheduleSummaryRefresh(targets = false) {
  summaryTargets ||= targets;
  if (summaryTimer !== null) return;
  summaryTimer = setTimeout(() => {
    summaryTimer = null;
    const targets = summaryTargets; summaryTargets = false;
    void refreshSessions();
    if (targets) void refreshForkTargets();
  }, 100);
}

function receiveSessionEvent(d) {
  if (d.kind === 'connection-state') return;
  if (d.kind === 'module-error') { reportModuleFault(d); return; }
  if (d.kind === 'reset' && d.panelId && d.panelId !== chatPanelId) return;
  if (d.kind === 'archive') {
    if (d.archiveSessionId === currentSessionId) setArchivedView(d.archived);
    void refreshSessions(); void refreshHistory(); return;
  }
  if (d.kind === "auth") { accountsUI.handleEvent(d.event); return; }
  if ((!initialSnapshotStarted || panelBridge.state.restoring) && ['reset','model','thinking'].includes(d.kind)) return;
  if (d.kind === 'reset') {
    const externalBranchChange = d.reason === 'branch-changed' && d.sourcePanelId !== chatPanelId;
    if ((externalBranchChange || (!forkBusy && !treeMutationBusy && !pendingViewMutations)) && (!d.sessionId || d.sessionId === currentSessionId)) {
      appData.invalidate(['state','targets','commands']);
      void loadState({reason:'server-reset'}).catch(stateLoadFailed);
    }
    refreshTree(); return;
  }
  if (d.kind === "model" || d.kind === "thinking") {
    if(d.kind==='model')console.info('[model-switch]',JSON.stringify({phase:'notice',durationMs:modelSwitchTrace?Math.round(performance.now()-modelSwitchTrace.started):null,sessionId:d.sessionId}));
    if(d.kind==='model' && d.sessionId) {
      if(d.sessionId!==currentSessionId)return;
      if(d.selectedModel)applySelectedModel(d.selectedModel,d.sessionId);
      appData.invalidate(['commands','settings']);
      void loadCommands();
      return;
    }

    appData.invalidate(['models','commands']); void loadModels(); void loadCommands(); return;
  }
  if (!initialSnapshotStarted && chatPaintHidden()) {

    if (['streaming','done','session'].includes(d.kind)) scheduleSummaryRefresh();
    if (d.kind === 'done') panelBridge.notify('session-notice', {sessionId:d.sessionId,level:'done',text:t('notice.done')});
    else if (d.kind === 'error') panelBridge.notify('session-notice', {sessionId:d.sessionId,level:'error',text:t('notice.failed')});
    return;
  }

  if (d.kind === 'user') outgoingMessages.confirm(d.message.requestId, d.sessionId);
  const disposition = historySync.event(d, {loading:loadingState, currentSessionId});
  if (disposition === 'foreign') {
    if (d.kind === "done" || d.kind === "streaming") scheduleSummaryRefresh();
    return;
  }
  if (disposition !== 'accepted') return;
  if (d.kind === 'error') chatNotice('error', t('notice.failed'));
  if (d.kind === 'streaming' && d.value) panelBridge.notify('notice-clear');
  if (d.kind === 'done' || d.kind === 'session') refreshTree();
  if (treeBrowsing) {
    if (d.kind === 'streaming') setStreaming(d.value);
    else if (d.kind === 'done') setStreaming(false);
    return;
  }
  if (d.kind === "event") {
    if (['message_start','message_update','message_end','tool_execution_start','tool_execution_update','tool_execution_end'].includes(d.event?.type)) historySync.invalidate();
    handleEvent(d.event);
  }
  else if (d.kind === "user") {
    historySync.invalidate();
    const item = outgoingMessages.get(d.message.requestId);
    if (item) { item.state = 'sent'; paintOutgoing(item); }
    else addUser(d.message.content, d.message.images || [], d.message.timestamp, null);
  }
  else if (d.kind === "streaming") { setStreaming(d.value); scheduleSummaryRefresh(); }
  else if (d.kind === "error") systemError(d.message);
  else if (d.kind === "done") { setStreaming(false); scheduleSummaryRefresh(true); }
  else if (d.kind === "session") scheduleSummaryRefresh();
}
function connectEvents() {
  return PiChatConnection.create({
    open: () => chatTransport.events(),
    receive: receiveSessionEvent,
    trace: traceChat,
    reconnect: () => { loadState({reason:'sse-reconnect'}).catch(stateLoadFailed); },
  });
}

let CMDS = [], cmdOpen = false, cmdSel = 0, cmdFiltered = [];
const cmdEl = $("#cmdMenu");

const SOURCE_LABEL = { builtin: t('cmd.source.builtin'), extension: t('cmd.source.extension'), skill: t('cmd.source.skill'), prompt: t('cmd.source.prompt') };

const THINK_LEVELS = PiChatRules.thinkingLevels;

async function loadCommands() {
  if (!chatTransport.capabilities.commands) { CMDS = []; return; }
  try { CMDS = (await appData.read('commands', {scope:dataScope()})).commands || []; }
  catch (error) { if (error.name !== 'AbortError') CMDS = []; }
}

function matchCmds(q) {
  const s = q.toLowerCase();
  const hit = q ? CMDS.filter((c) => c.name.toLowerCase().includes(s)) : CMDS;
  return hit.slice(0, 60);
}

// An uploaded file arrives as an absolute path, which starts with "/" like a command but
// ends in folders: a path is text to send, never a command to complete or run.
const isPathToken = token => token.includes('/');
function cmdQuery() {
  const v = input.value, c = input.selectionStart ?? 0;
  if (c !== (input.selectionEnd ?? c)) return null;
  const before = v.slice(0, c);
  if (!before.startsWith("/")) return null;
  const first = before.split(/\s/)[0];
  if (first !== before || isPathToken(first.slice(1))) return null;
  return { q: before.slice(1), len: before.length };
}

function renderCmds() {
  const q = cmdQuery();
  if (!q) return closeCmds();
  cmdFiltered = matchCmds(q.q);
  cmdSel = Math.min(cmdSel, Math.max(0, cmdFiltered.length - 1));
  cmdEl.innerHTML = "";
  if (!cmdFiltered.length) {
    const d = document.createElement("div");
    d.className = "none";
    d.textContent = q.q ? t('cmd.noSuch', { q: q.q }) : t('cmd.none');
    cmdEl.appendChild(d);
  } else {
    cmdFiltered.forEach((c, i) => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "item" + (i === cmdSel ? " sel" : "");
      b.setAttribute("role", "option");
      b.innerHTML = `<span class="cmd">/${esc(c.name)}${c.argumentHint ? ` <span class="hint">${esc(c.argumentHint)}</span>` : ""}</span>` +
        `<span class="label">${esc(c.description || "")}</span>` +
        `<span class="src">${SOURCE_LABEL[c.source] || ""}</span>`;
      b.onmousedown = (e) => e.preventDefault();
      b.onclick = () => pickCmd(i, true);
      cmdEl.appendChild(b);
    });
  }
  cmdEl.hidden = false;
  placePanel(cmdEl, $(".composer"), { above: true, matchWidth: true });
  cmdOpen = true;
  const sel = cmdEl.querySelector(".item.sel");
  if (sel) sel.scrollIntoView({ block: "nearest" });
}

function closeCmds() { floatingPanels.delete(cmdEl); cmdOpen = false; cmdEl.hidden = true; cmdEl.innerHTML = ""; }

function pickCmd(i, use) {
  const c = cmdFiltered[i];
  if (!c) return;
  const q = cmdQuery();
  if (!q) return closeCmds();

  const rest = input.value.slice(q.len);
  input.value = "/" + c.name + rest;
  input.setSelectionRange(input.value.length, input.value.length);
  resizeInput();
  if (use) { closeCmds(); input.focus(); }
  else renderCmds();
}

async function runBuiltin(text) {
  setAIStatus('executing');
  let r;
  try { r = await (await chatFetch("/api/command", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text }) })).json(); }
  catch (e) { return setStatus('error', t('cmd.failed', { message: e?.message || e })); }
  if (r.copy) { try { await navigator.clipboard.writeText(r.copy); } catch {} }
  if (r.text) setStatus("notice", r.text);
  else if (r.error) setStatus("error", r.error);
  else setAIStatus(streaming ? 'running' : 'idle');

  if (r.open === "model") openMenu(r.query);
  else if (r.open === "thinking") openThinkingMenu(r.levels);
  else if (r.open === "tree") treeUI.open();
  else if (r.open === "settings") $("#settings").click();
  else if (r.open === "new") newSession();
  else if (r.open === "resume") document.body.classList.add("nav");
  else if (r.open === "reload") { await loadCommands(); await loadModels(); setStatus('notice', t('cmd.reloaded')); }

  return r;
}
const newSession = () => chatFetch("/api/new", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({workspaceId:currentWorkspaceId}) });

function openThinkingMenu(levels) {
  const list = levels && levels.length ? levels : THINK_LEVELS;
  cmdFiltered = list.map((l) => ({ name: `thinking ${l}`, description: l, source: "builtin", thinking: l }));
  cmdEl.innerHTML = "";
  cmdFiltered.forEach((c, i) => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "item";
    b.innerHTML = `<span class="cmd">/${esc(c.name)}</span><span class="label">${esc(t('cmd.thinkingLevel'))}</span><span class="src">${esc(t('cmd.pick'))}</span>`;
    b.onmousedown = (e) => e.preventDefault();
    b.onclick = () => { closeCmds(); runBuiltin(`/thinking ${c.thinking}`); };
    cmdEl.appendChild(b);
  });
  cmdEl.hidden = false;
  placePanel(cmdEl, $(".composer"), { above: true, matchWidth: true });
  cmdOpen = true;
}

function routeCommand(text) {
  const m = /^\/([^\s]+)/.exec(text);
  if (!m || isPathToken(m[1])) return "send";

  return CMDS.some((c) => c.source === "builtin" && c.name === m[1]) ? "builtin" : "send";
}

const composer = $(".composer"), attsEl = $("#atts"), imgInput = $("#imgInput"), fileInput = $("#fileInput");
let pending = [];

function renderAtts() {
  attsEl.innerHTML = "";
  attsEl.hidden = !pending.length;
  if (pending.length) attsEl.appendChild(attStrip(pending, (im) => { pending = pending.filter((p) => p !== im); renderAtts(); }));
}

async function downscale(file, max = 1568) {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = no; i.src = url; });
    const k = Math.min(1, max / Math.max(img.width, img.height));
    const w = Math.max(1, Math.round(img.width * k)), h = Math.max(1, Math.round(img.height * k));
    const c = document.createElement("canvas");
    c.width = w; c.height = h;
    c.getContext("2d").drawImage(img, 0, 0, w, h);
    const mimeType = file.type === "image/png" && k === 1 ? "image/png" : "image/jpeg";
    const dataUrl = c.toDataURL(mimeType, 0.9);
    return { data: dataUrl.split(",")[1], mimeType, url: dataUrl };
  } finally { URL.revokeObjectURL(url); }
}

function reportAttachmentFailures(failed) {
  if (!failed.length) return;
  const names = failed.map(item => item.name);
  const detail = failed.length === 1
    ? t('att.failedOne', { name: names[0], reason: failed[0].reason })
    : t('att.summary', { names: names.slice(0, 3).join(t('common.listSep')) + (names.length > 3 ? t('common.etc') : ''), total: names.length });
  setStatus('error', t('att.failed', { detail }));
}

async function addImages(files) {
  const sessionId = currentSessionId;
  const failed = [];
  for (const f of files) {
    if (!f.type.startsWith("image/")) continue;
    try {
      const image = await downscale(f);
      if (currentSessionId === sessionId) pending.push(image);
      else {
        const draft = sessionDrafts.get(sessionId) || { text: "", images: [] };
        draft.images.push(image);
        sessionDrafts.set(sessionId, draft);
      }
    } catch { failed.push({ name: f.name || t('att.image'), reason: t('att.imageOpenFailed') }); }
  }
  renderAtts();
  reportAttachmentFailures(failed);
}

$("#pickImage").onclick = () => imgInput.click();
imgInput.onchange = () => { addImages([...imgInput.files]); imgInput.value = ""; };
input.addEventListener("paste", (e) => {
  const files = [...(e.clipboardData?.files || [])].filter((f) => f.type.startsWith("image/"));
  if (!files.length) return;
  e.preventDefault();
  addImages(files);
});
for (const ev of ["dragenter", "dragover"]) document.addEventListener(ev, (e) => {
  if (![...(e.dataTransfer?.types || [])].includes("Files")) return;
  e.preventDefault();
  composer.classList.add("drop");
});
document.addEventListener("dragleave", (e) => { if (e.relatedTarget === null) composer.classList.remove("drop"); });
document.addEventListener("drop", (e) => {
  if (!e.dataTransfer?.files?.length) return;
  e.preventDefault();
  composer.classList.remove("drop");
  sendFiles([...e.dataTransfer.files]);
});

$("#pickFile").onclick = () => fileInput.click();
fileInput.onchange = () => { sendFiles([...fileInput.files]); fileInput.value = ""; };

function sendFiles(files) {
  if (currentArchived) return;
  addImages(files.filter((f) => f.type.startsWith("image/")));
  uploadFiles(files.filter((f) => !f.type.startsWith("image/")));
}

async function uploadFiles(files) {
  const sessionId = currentSessionId;
  const paths = [], failed = [];
  for (const f of files) {
    try {
      const r = await chatFetch(`/api/upload?name=${encodeURIComponent(f.name)}`, { method: "POST", headers:{'x-session-id':sessionId}, body: f });
      const d = await r.json().catch(() => ({}));
      if (!r.ok || !d.path) throw new Error(d.error || t(r.status === 413 ? 'error.tooLarge' : 'att.serverRejected'));
      paths.push(d.path);
    } catch (error) { failed.push({ name: f.name || t('att.file'), reason: error.message || t('att.uploadFailed') }); }
  }
  reportAttachmentFailures(failed);
  if (!paths.length) return;
  if (sessionId !== currentSessionId) {
    const draft = sessionDrafts.get(sessionId) || { text: "", images: [] };
    draft.text += (draft.text && !draft.text.endsWith("\n") ? "\n" : "") + paths.join("\n");
    sessionDrafts.set(sessionId, draft);
    return;
  }
  insertAt(input, (input.value && !input.value.endsWith("\n") ? "\n" : "") + paths.join("\n"));
  input.focus();
}

const voiceUI = PiVoiceInput.create({input, request:chatFetch,
  session:{id:()=>currentSessionId, archived:()=>currentArchived},
});
function cancelVoice(){voiceUI.cancel();}

const outgoingMessages = PiChatOutbox.create({
  request:chatFetch,
  changed:item => {
    if (!loadingState) paintOutgoing(item);
    if (item.state === 'failed' && item.sessionId === currentSessionId) setAIStatus('error');
  },
});
function paintOutgoing(item) {
  if (item.sessionId !== currentSessionId) return;
  if (!item.el?.isConnected) {

    if (item.state === 'sent') return;
    stream.querySelector('.empty')?.remove();
    item.el = addUser(item.text, item.images, item.timestamp, null);
  }
  const meta = item.el.querySelector('.meta');
  let status = meta.querySelector('.delivery-status');
  if (!status) { status = document.createElement('span'); status.className = 'delivery-status'; status.setAttribute('role', 'status'); meta.append(status); }
  // Sending state and message meta share one row: show one or the other, never both.
  const pending = item.state !== 'sent';
  meta.toggleAttribute('data-pending', pending);
  status.replaceChildren();
  if (!pending) return;
  status.textContent = item.state === 'sending' ? t('msg.sending') : t('msg.sendFailed');
  if (item.state === 'failed') {
    status.title = item.error || '';
    const retry = PiUI.components.button(t('common.retry'), {onClick:() => { if (!outgoingMessages.busy(currentSessionId) && !streaming) void deliverOutgoing(item); }});
    status.append(retry);
  }
}
async function deliverOutgoing(item) {
  if (currentArchived || item.sessionId !== currentSessionId) return;
  const delivered = await outgoingMessages.deliver(item);
  if (delivered && item.sessionId === currentSessionId && (item.branchLeafId || treeBrowsing)) {
    try { await loadState({reason:'branch-send'}); } catch (error) { stateLoadFailed(error); }
  }
}
async function send(text0) {
  if (currentArchived || !initialSnapshotStarted || loadingState) return;
  if (outgoingMessages.busy(currentSessionId)) return;
  if (streaming) { setStatus('notice', t('chat.stopBeforeSend')); return; }
  let text = (typeof text0 === "string" ? text0 : input.value).trim();

  if (!text && !pending.length) return;

  if (!messageQuote && !pending.length && text.startsWith("/")) {
    const route = routeCommand(text);
    if (route === "builtin" || route === "server") {
      input.value = "";
      input.style.height = "auto";
      closeCmds();
      return runBuiltin(text);
    }
  }
  const quoteImages = messageQuote?.images || [];
  if (!currentModel) { setStatus('error', t('error.noModel')); return; }
  if (messageQuote) text = PiChatQuote.format(messageQuote.text, quoteImages.length, text);
  const item = { id:randomId(), text, images:[...quoteImages, ...pending].map(({ data, mimeType }) => ({ data, mimeType })), sessionId:currentSessionId, branchLeafId:treeBrowsing ? treeViewLeaf : null, timestamp:Date.now(), state:'sending' };
  outgoingMessages.track(item);
  paintOutgoing(item);
  setMessageQuote(null); quoteDrafts.delete(currentSessionId);
  pending = []; renderAtts(); input.value = ''; resizeInput(); closeCmds();
  await deliverOutgoing(item);

}
async function stopReply() {
  const target = turn;
  try {
    const response = await chatFetch('/api/abort', { method: 'POST' });
    if (!response.ok) throw new Error(t('chat.stopFailed'));
    if (target) { target.stopped = true; renderStats(target); }
    setStatus('notice', t('chat.stopped'));
  } catch (error) { setStatus('error', error.message); }
}
sendBtn.onclick = () => (streaming ? stopReply() : send());
input.addEventListener("keydown", (e) => {
  if (composingInput(e) || (e.key === "Enter" && enterCreatesNewline())) return;

  if (cmdOpen) {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      const n = cmdFiltered.length;
      if (n) { cmdSel = (cmdSel + (e.key === "ArrowDown" ? 1 : n - 1)) % n; renderCmds(); }
      return;
    }
    if (e.key === "Tab") { e.preventDefault(); if (cmdFiltered.length) pickCmd(cmdSel, true); return; }
    if (e.key === "Enter" && !e.shiftKey) {

      if (cmdFiltered.length && !input.value.slice(0, input.selectionStart ?? 0).includes(" ")) {
        e.preventDefault();
        pickCmd(cmdSel, true);
        return;
      }
    }
    if (e.key === "Escape") { e.preventDefault(); closeCmds(); return; }
  }
  if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); send(); }
});
input.addEventListener("input", () => {
  resizeInput();
  cmdSel = 0;
  renderCmds();
});

const mentionMenu = $('#mentionMenu');
let mentionVersion = 0, mentionItems = [], mentionSelected = 0, mentionTimer, mentionEmptyTimer;
function mentionQuery() {
  const end = input.selectionStart;
  if (end !== input.selectionEnd) return null;
  const before = input.value.slice(0, end);
  const match = /(?:^|\s)@([^\n@]*)$/.exec(before);
  return match ? {start:end - match[1].length - 1, end, query:match[1]} : null;
}
function closeMentions() { ++mentionVersion; clearTimeout(mentionTimer); clearTimeout(mentionEmptyTimer); mentionMenu.hidden = true; mentionItems = []; }
function placeMentions() { if (!mentionMenu.hidden) placePanel(mentionMenu, $('.composer'), {above:true, matchWidth:true}); }
function selectMention(entry, browse = false) {
  const q = mentionQuery(); if (!q) return closeMentions();
  if (entry.member) { input.setRangeText('@' + entry.name + ' ', q.start, q.end, 'end'); closeMentions(); input.focus(); resizeInput(); return; }
  if (browse) {
    input.setRangeText('@' + entry.relative + '/', q.start, q.end, 'end');
    input.focus(); updateMentions(); return;
  }
  const label = t(entry.directory ? 'mention.folderLabel' : 'mention.fileLabel', { path: entry.relative }).replace(/[\[\]\n]/g, '');

  const target = entry.path.replace(/%/g, '%25').replace(/</g, '%3C').replace(/>/g, '%3E');
  input.setRangeText(`[${label}](<${target}>) `, q.start, q.end, 'end');
  closeMentions(); input.focus(); resizeInput();
}
async function updateMentions() {
  const q = mentionQuery(); if (!q || currentArchived) return closeMentions();
  const version = ++mentionVersion, sessionId = currentSessionId;
  closeCmds(); mentionItems = []; mentionSelected = 0;
  try {
    const data = await chatTransport.mentions(q.query);
    if (version !== mentionVersion || sessionId !== currentSessionId) return;
    mentionItems = data.entries || [];
    if (!mentionItems.length) {
      // "Nothing here" and "nothing matched" are different states.
      mentionMenu.hidden = false;
      mentionMenu.textContent = q.query.trim() ? t('mention.empty') : t('mention.emptyDir');
      clearTimeout(mentionEmptyTimer);
      mentionEmptyTimer = setTimeout(() => { mentionMenu.hidden = true; }, 2000);
      placeMentions();
      return;
    }
    clearTimeout(mentionEmptyTimer);
    mentionMenu.hidden = false;
    mentionMenu.replaceChildren();
    for (const [i, entry] of mentionItems.entries()) {
      const row = document.createElement('div'); row.className = 'mention-row';
      const button = document.createElement('button'); button.type = 'button'; button.className = 'item'; button.role = 'option';
      button.textContent = entry.member ? entry.name : `${entry.directory ? t('mention.folder') : t('mention.file')} · ${entry.name}`;
      button.title = entry.relative; button.onclick = () => selectMention(entry);
      button.setAttribute('aria-selected', String(i === mentionSelected)); row.append(button);
      if (entry.directory) { const browse = PiUI.element('button','ui-icon mention-browse'); browse.type = 'button'; browse.innerHTML = PiUI.icons.chevronRight; browse.title = browse.ariaLabel = t('mention.expand', { name: entry.name }); browse.onclick = () => selectMention(entry, true); row.append(browse); }
      mentionMenu.append(row);
    }
    if (data.truncated) { const hint = document.createElement('div'); hint.textContent = t('mention.truncated'); mentionMenu.append(hint); }
    placeMentions();
  } catch (error) { if (version === mentionVersion) { mentionMenu.textContent = error.message; placeMentions(); } }
}
input.addEventListener('input', () => { clearTimeout(mentionTimer); if (!mentionQuery()) closeMentions(); else { ++mentionVersion; mentionTimer = setTimeout(updateMentions, 100); } });
input.addEventListener('click', () => { if (mentionQuery()) updateMentions(); else closeMentions(); });
input.addEventListener('keydown', event => {
  if (composingInput(event) || (event.key === 'Enter' && enterCreatesNewline())) return;
  if (mentionMenu.hidden) return;
  if (!['ArrowDown','ArrowUp','ArrowRight','Enter','Tab','Escape'].includes(event.key) || event.shiftKey) return;
  if (event.key === 'ArrowRight' && !mentionItems[mentionSelected]?.directory) return;
  event.preventDefault(); event.stopImmediatePropagation();
  if (event.key === 'Escape') return closeMentions();
  if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
    mentionSelected = (mentionSelected + (event.key === 'ArrowDown' ? 1 : -1) + mentionItems.length) % (mentionItems.length || 1);
    mentionMenu.querySelectorAll('[role=option]').forEach((button,i) => button.setAttribute('aria-selected', String(i === mentionSelected)));
    mentionMenu.querySelectorAll('[role=option]')[mentionSelected]?.scrollIntoView({block:'nearest'});
  } else if (mentionItems[mentionSelected]) selectMention(mentionItems[mentionSelected], event.key === 'ArrowRight');
}, true);
document.addEventListener('pointerdown', event => { if (!mentionMenu.contains(event.target) && event.target !== input) closeMentions(); });
window.addEventListener('workbenchresize', placeMentions);
window.visualViewport?.addEventListener('resize', placeMentions);
window.visualViewport?.addEventListener('scroll', placeMentions);

const accountsUI = PiAccountsUI.create({ui:PiUI, request:chatFetch, status:setStatus,
  reload:loadState, reloadModels:loadModels,
});
const settingsUI = PiSettingsUI.create({ui:PiUI, request:chatFetch, data:appData, accounts:accountsUI,
  getModels:()=>models, status:setStatus,
  reloadModels:loadModels, reloadCommands:loadCommands, updateInputDeviceSetting, updateThinkingVisibility,
});

PiGlobalSearch.mount({request:chatFetch, readSettings:() => appData.read('settings', {fresh:false}),
  openSession:workspaceUI.openSession, openSetting:settingsUI.open});

let stateRetryTimer = null, stateRetryDelay = 1500;
function stateLoadFailed(error) {
  const terminal = error.status >= 400 && error.status < 500;
  const message = t('error.chatLoad', { message: error.message });
  if (stream.querySelector('.msg')) setStatus('error', message);
  else {
    stream.replaceChildren();
    const box = document.createElement('div'); box.className = 'empty ui-error';
    const text = document.createElement('p'); text.setAttribute('role','alert'); text.textContent = message;
    const retry = PiUI.components.button(t('common.retry'), {onClick:() => location.reload()});
    box.append(text, retry); stream.append(box);
  }
  if (!terminal) retryStateSoon();
}
function retryStateSoon() {
  if (stateRetryTimer) return;
  setStatus('notice', t('notice.reconnecting'));
  stateRetryTimer = setTimeout(async () => {
    stateRetryTimer = null;
    try { await loadState(); stateRetryDelay = 1500; }
    catch (error) { stateRetryDelay = Math.min(stateRetryDelay * 2, 10000); stateLoadFailed(error); }
  }, stateRetryDelay);
}
function waitForChatVisible() {
  if (!chatPaintHidden() && chat.clientHeight > 0) return Promise.resolve();
  return new Promise(resolve => {
    const observer = new ResizeObserver(check);
    function check() {
      if (chatPaintHidden() || !chat.clientHeight) return;
      observer.disconnect();
      window.removeEventListener('workbenchresize', check);
      document.removeEventListener('visibilitychange', check);
      resolve();
    }
    observer.observe(chat);
    window.addEventListener('workbenchresize', check);
    document.addEventListener('visibilitychange', check);
    check();
  });
}
(async () => {
  loadingState = true;
  setStatus('busy', t('chat.loading'));
  void reportModuleFaults();
  const events = connectEvents();
  await events.ready;
  await panelBridge.ready;
  const modelsReady = loadModels();
  if (chatPaintHidden()) {
    await waitForChatVisible();
  }
  events.startSnapshot();
  initialSnapshotStarted = true;

  try { await loadState(); } catch (error) { stateLoadFailed(error); }
  try { await Promise.allSettled([modelsReady, refreshSessions()]); }
  finally { document.body.classList.remove('app-booting'); }
})();

refreshViewport();
const composerObserver = new ResizeObserver(() => resizeInput());
composerObserver.observe($(".bar"));
composerObserver.observe($("#statusbar"));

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

const treeUI = PiSessionTree.create({bridge:panelBridge, request:chatFetch,
  chat, stream, input, sendBtn, reload:loadState, status:setStatus, resizeInput, follow:value=>{stick=value;},
  treeHost:document.getElementById('chat-pane'), triggerAnchor:document.getElementById('total'),
  session:{id:()=>currentSessionId, archived:()=>currentArchived, browsing:()=>treeBrowsing,
    streaming:()=>streaming, setBranchMutation:value=>{treeMutationBusy=value;}},
});
window.openSessionTree = treeUI.open;
refreshTree = () => treeUI.refresh();

const chatManagement = PiChatManagement.create({request:chatFetch,session:{id:()=>currentSessionId,archived:()=>currentArchived},changed:async()=>{appData.invalidate(['state','models']);await loadState({reason:'chat-management'});}});
panelBridge.handle('can-close',()=>chatManagement.canClose());
