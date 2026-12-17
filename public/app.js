const $ = selector => document.querySelector(selector);

const sessionsEl = $('#sessions');
const messagesEl = $('#messages');
const chatEl = $('#chat');
const titleEl = $('#chatTitle');
const statusDot = $('#statusDot');
const errorBar = $('#errorBar');
const inputEl = $('#input');
const modelSelect = /** @type {HTMLSelectElement} */ ($('#modelSelect'));
const sendBtn = /** @type {HTMLButtonElement} */ ($('#sendBtn'));
const stopBtn = /** @type {HTMLButtonElement} */ ($('#stopBtn'));
const newChatBtn = $('#newChat');

let sessions = [];
let models = [];
let currentId = null;
let currentModel = null;
let streaming = false;
let liveBubble = null;

function esc(text) {
  return String(text ?? '').replace(/[&<>"]/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]));
}

function renderMarkdown(raw) {
  const source = String(raw ?? '').replace(/\r\n?/g, '\n');
  const blocks = [];
  const withPlaceholders = source.replace(/```([a-zA-Z0-9_+-]*)\n?([\s\S]*?)```/g, (_, _lang, code) => {
    const idx = blocks.length;
    blocks.push(
      `<div class="code-wrap"><button type="button" class="code-copy">复制</button><pre><code>${esc(code.replace(/\n$/, ''))}</code></pre></div>`,
    );
    return `\n\x00CODE${idx}\x00\n`;
  });

  const inline = text => esc(text)
    .replace(/`([^`\n]+)`/g, '<code>$1</code>')
    .replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>')
    .replace(/\*([^*\n]+)\*/g, '<em>$1</em>')
    .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>');

  const lines = withPlaceholders.split('\n');
  let html = '';
  let inList = false;
  let paragraph = [];

  const flushParagraph = () => {
    if (!paragraph.length) return;
    html += `<p>${paragraph.map(inline).join('<br>')}</p>`;
    paragraph = [];
  };
  const closeList = () => {
    if (!inList) return;
    html += '</ul>';
    inList = false;
  };

  for (const line of lines) {
    const codeMatch = /^\x00CODE(\d+)\x00$/.exec(line.trim());
    if (codeMatch) {
      flushParagraph();
      closeList();
      html += blocks[Number(codeMatch[1])];
      continue;
    }
    if (!line.trim()) {
      flushParagraph();
      closeList();
      continue;
    }
    const heading = /^(#{1,3})\s+(.+)$/.exec(line);
    if (heading) {
      flushParagraph();
      closeList();
      const level = heading[1].length;
      html += `<h${level}>${inline(heading[2])}</h${level}>`;
      continue;
    }
    const bullet = /^\s*[-*+]\s+(.+)$/.exec(line);
    if (bullet) {
      flushParagraph();
      if (!inList) { html += '<ul>'; inList = true; }
      html += `<li>${inline(bullet[1])}</li>`;
      continue;
    }
    const quote = /^>\s?(.*)$/.exec(line);
    if (quote) {
      flushParagraph();
      closeList();
      html += `<blockquote>${inline(quote[1])}</blockquote>`;
      continue;
    }
    closeList();
    paragraph.push(line);
  }
  flushParagraph();
  closeList();
  return html;
}

function showError(message) {
  errorBar.textContent = message || '';
  errorBar.hidden = !message;
}

function nearBottom() {
  return chatEl.scrollHeight - chatEl.scrollTop - chatEl.clientHeight < 96;
}

function scrollBottom() {
  chatEl.scrollTop = chatEl.scrollHeight;
}

function resizeInput() {
  inputEl.style.height = 'auto';
  inputEl.style.height = Math.min(inputEl.scrollHeight, 200) + 'px';
}

function syncControls() {
  statusDot.hidden = !streaming;
  sendBtn.hidden = streaming;
  stopBtn.hidden = !streaming;
  sendBtn.disabled = streaming || !inputEl.value.trim() || !currentId;
  modelSelect.disabled = streaming || !models.length;
}

function renderModels() {
  modelSelect.replaceChildren();
  if (!models.length) {
    const opt = document.createElement('option');
    opt.value = '';
    opt.textContent = '无可用模型（请配置 ./data/agent）';
    modelSelect.append(opt);
    syncControls();
    return;
  }
  const byProvider = new Map();
  for (const m of models) {
    if (!byProvider.has(m.provider)) byProvider.set(m.provider, []);
    byProvider.get(m.provider).push(m);
  }
  for (const [provider, list] of byProvider) {
    const group = document.createElement('optgroup');
    group.label = provider;
    for (const m of list) {
      const opt = document.createElement('option');
      opt.value = `${m.provider}/${m.id}`;
      opt.textContent = m.name || m.id;
      group.append(opt);
    }
    modelSelect.append(group);
  }
  if (currentModel) {
    modelSelect.value = `${currentModel.provider}/${currentModel.id}`;
  }
  syncControls();
}

function renderSessions() {
  sessionsEl.replaceChildren();
  for (const item of sessions) {
    const row = document.createElement('div');
    row.className = 'session-item' + (item.id === currentId ? ' active' : '');
    const openBtn = document.createElement('button');
    openBtn.type = 'button';
    openBtn.className = 'session-open';
    openBtn.textContent = item.title || '新对话';
    openBtn.title = item.title || '新对话';
    openBtn.onclick = () => {
      document.body.classList.remove('nav-open');
      void loadSession(item.id);
    };
    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'session-del';
    delBtn.title = '删除对话';
    delBtn.textContent = '×';
    delBtn.onclick = event => {
      event.stopPropagation();
      void deleteSession(item.id);
    };
    row.append(openBtn, delBtn);
    sessionsEl.append(row);
  }
}

function makeDetails(title, bodyText, cls = '') {
  const details = document.createElement('details');
  details.className = `block ${cls}`.trim();
  const summary = document.createElement('summary');
  summary.textContent = title;
  const body = document.createElement('div');
  body.className = 'block-body';
  body.textContent = bodyText;
  details.append(summary, body);
  return details;
}

function renderUserMessage(text) {
  const wrap = document.createElement('div');
  wrap.className = 'msg user';
  const bubble = document.createElement('div');
  bubble.className = 'bubble';
  bubble.textContent = text;
  wrap.append(bubble);
  return wrap;
}

function renderAssistantMessage(content, toolResults = {}, errorMessage = null) {
  const wrap = document.createElement('div');
  wrap.className = 'msg assistant';
  const bubble = document.createElement('div');
  bubble.className = 'bubble';

  const parts = Array.isArray(content) ? content : (typeof content === 'string' ? [{ type: 'text', text: content }] : []);
  for (const part of parts) {
    if (part.type === 'thinking' && part.thinking) {
      bubble.append(makeDetails('思考过程', part.thinking, 'thinking'));
    } else if (part.type === 'toolCall') {
      const result = toolResults[part.id];
      const argsText = part.arguments ? JSON.stringify(part.arguments, null, 2) : '';
      const outText = result?.output ? `\n\n--- 输出 ---\n${result.output}` : '';
      const title = `工具 · ${part.name}${result?.isError ? '（失败）' : ''}`;
      bubble.append(makeDetails(title, argsText + outText, result?.isError ? 'tool error' : 'tool'));
    } else if (part.type === 'text' && part.text) {
      const textEl = document.createElement('div');
      textEl.className = 'text';
      textEl.innerHTML = renderMarkdown(part.text);
      bubble.append(textEl);
    }
  }
  if (errorMessage) {
    const err = document.createElement('div');
    err.className = 'error-bar';
    err.textContent = errorMessage;
    bubble.append(err);
  }
  if (!bubble.childNodes.length) {
    const textEl = document.createElement('div');
    textEl.className = 'text';
    bubble.append(textEl);
  }
  wrap.append(bubble);
  return wrap;
}

function ensureLiveBubble() {
  if (liveBubble && liveBubble.el.isConnected) return liveBubble;
  messagesEl.querySelector('.empty')?.remove();
  const wrap = document.createElement('div');
  wrap.className = 'msg assistant';
  const bubble = document.createElement('div');
  bubble.className = 'bubble';
  wrap.append(bubble);
  messagesEl.append(wrap);
  liveBubble = { el: wrap, bubble, textRaw: '', textEl: null, thinkRaw: '', thinkEl: null, tools: new Map() };
  return liveBubble;
}

function renderMessages(list, toolResults) {
  liveBubble = null;
  messagesEl.replaceChildren();
  if (!list.length) {
    messagesEl.innerHTML = '<div class="empty"><h2>PiWeb</h2><p>输入消息开始对话</p></div>';
    return;
  }
  for (const msg of list) {
    if (msg.role === 'user') {
      const text = typeof msg.content === 'string'
        ? msg.content
        : Array.isArray(msg.content) ? msg.content.filter(p => p.type === 'text').map(p => p.text).join('\n') : '';
      messagesEl.append(renderUserMessage(text));
    } else if (msg.role === 'assistant') {
      messagesEl.append(renderAssistantMessage(msg.content, toolResults, msg.errorMessage));
    }
  }
  scrollBottom();
}

async function api(path, options) {
  const res = await fetch(path, options);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `请求失败 (${res.status})`);
  return data;
}

async function refreshSessions() {
  const data = await api('/api/sessions');
  sessions = data.sessions || [];
  renderSessions();
}

async function loadSession(id) {
  showError('');
  const data = await api(`/api/sessions/${encodeURIComponent(id)}`);
  currentId = data.id;
  currentModel = data.model;
  streaming = !!data.streaming;
  titleEl.textContent = data.title || '新对话';
  renderModels();
  renderSessions();
  renderMessages(data.messages || [], data.toolResults || {});
  syncControls();
}

async function createSession() {
  showError('');
  const data = await api('/api/sessions', { method: 'POST' });
  currentId = data.id;
  currentModel = data.model;
  streaming = false;
  titleEl.textContent = data.title || '新对话';
  renderModels();
  renderMessages([], {});
  await refreshSessions();
  syncControls();
  inputEl.focus();
}

async function deleteSession(id) {
  try {
    await api(`/api/sessions/${encodeURIComponent(id)}`, { method: 'DELETE' });
    await refreshSessions();
    if (id === currentId) {
      if (sessions.length) await loadSession(sessions[0].id);
      else await createSession();
    }
  } catch (error) {
    showError(error.message);
  }
}

async function sendPrompt() {
  const text = inputEl.value.trim();
  if (!text || streaming || !currentId) return;
  showError('');
  inputEl.value = '';
  resizeInput();
  messagesEl.querySelector('.empty')?.remove();
  messagesEl.append(renderUserMessage(text));
  scrollBottom();
  streaming = true;
  syncControls();
  try {
    await api(`/api/sessions/${encodeURIComponent(currentId)}/prompt`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ text }),
    });
  } catch (error) {
    streaming = false;
    inputEl.value = text;
    resizeInput();
    syncControls();
    showError(error.message);
  }
}

async function stopPrompt() {
  if (!currentId) return;
  try {
    await api(`/api/sessions/${encodeURIComponent(currentId)}/abort`, { method: 'POST' });
  } catch (error) {
    showError(error.message);
  }
}

function connectEvents() {
  const es = new EventSource('/api/events');
  es.onmessage = event => {
    const msg = JSON.parse(event.data);
    if (msg.type === 'sessions') {
      void refreshSessions();
      return;
    }
    if (msg.sessionId !== currentId) return;
    const stick = nearBottom();
    if (msg.type === 'status') {
      streaming = !!msg.streaming;
      syncControls();
      if (!streaming) {
        liveBubble = null;
        void loadSession(currentId);
      }
    } else if (msg.type === 'delta') {
      const live = ensureLiveBubble();
      if (!live.textEl) {
        live.textEl = document.createElement('div');
        live.textEl.className = 'text';
        live.bubble.append(live.textEl);
      }
      live.textRaw += msg.text;
      live.textEl.innerHTML = renderMarkdown(live.textRaw);
      if (stick) scrollBottom();
    } else if (msg.type === 'thinking_delta') {
      const live = ensureLiveBubble();
      if (!live.thinkEl) {
        const d = makeDetails('思考过程', '', 'thinking');
        live.thinkEl = d.querySelector('.block-body');
        live.bubble.append(d);
      }
      live.thinkRaw += msg.text;
      live.thinkEl.textContent = live.thinkRaw;
      if (stick) scrollBottom();
    } else if (msg.type === 'tool_start') {
      const live = ensureLiveBubble();
      const argsText = msg.args ? JSON.stringify(msg.args, null, 2) : '';
      const d = makeDetails(`工具 · ${msg.name}（执行中…）`, argsText, 'tool');
      live.tools.set(msg.toolCallId, { el: d, argsText });
      live.bubble.append(d);
      live.textEl = null;
      live.textRaw = '';
      if (stick) scrollBottom();
    } else if (msg.type === 'tool_end') {
      const live = ensureLiveBubble();
      const entry = live.tools.get(msg.toolCallId);
      if (entry) {
        entry.el.querySelector('summary').textContent = `工具 · ${msg.name}${msg.isError ? '（失败）' : ''}`;
        if (msg.isError) entry.el.classList.add('error');
        const out = msg.output ? `\n\n--- 输出 ---\n${msg.output}` : '';
        entry.el.querySelector('.block-body').textContent = entry.argsText + out;
      }
      if (stick) scrollBottom();
    } else if (msg.type === 'model') {
      currentModel = msg.model;
      renderModels();
    } else if (msg.type === 'error') {
      showError(msg.message);
    }
  };
}

messagesEl.addEventListener('click', event => {
  const btn = /** @type {HTMLElement|null} */ (event.target)?.closest('.code-copy');
  if (!btn) return;
  const code = btn.parentElement?.querySelector('code')?.textContent || '';
  void navigator.clipboard.writeText(code).then(() => {
    btn.textContent = '已复制';
    setTimeout(() => { btn.textContent = '复制'; }, 1200);
  });
});

inputEl.addEventListener('input', () => { resizeInput(); syncControls(); });
inputEl.addEventListener('keydown', event => {
  if (event.isComposing) return;
  if (event.key === 'Enter' && !event.shiftKey) {
    event.preventDefault();
    void sendPrompt();
  }
});
sendBtn.onclick = () => void sendPrompt();
stopBtn.onclick = () => void stopPrompt();
newChatBtn.onclick = () => {
  document.body.classList.remove('nav-open');
  void createSession();
};
modelSelect.onchange = async () => {
  if (!currentId || !modelSelect.value) return;
  const slash = modelSelect.value.indexOf('/');
  const provider = modelSelect.value.slice(0, slash);
  const id = modelSelect.value.slice(slash + 1);
  try {
    const res = await api(`/api/sessions/${encodeURIComponent(currentId)}/model`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ provider, id }),
    });
    currentModel = res.model;
  } catch (error) {
    showError(error.message);
    renderModels();
  }
};

const isMobile = () => window.matchMedia('(max-width: 768px)').matches;
$('#openSidebar').onclick = () => {
  if (isMobile()) document.body.classList.add('nav-open');
  else document.body.classList.remove('collapsed');
};
$('#closeSidebar').onclick = () => {
  if (isMobile()) document.body.classList.remove('nav-open');
  else document.body.classList.add('collapsed');
};
$('#backdrop').onclick = () => document.body.classList.remove('nav-open');

async function boot() {
  connectEvents();
  try {
    const [modelsData, sessionsData] = await Promise.all([api('/api/models'), api('/api/sessions')]);
    models = modelsData.models || [];
    sessions = sessionsData.sessions || [];
    renderModels();
    if (sessions.length) await loadSession(sessions[0].id);
    else await createSession();
  } catch (error) {
    showError(error.message);
  }
}

void boot();
