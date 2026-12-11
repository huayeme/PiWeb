import { apiAcknowledged, expectApiJson } from '../core/api-json.js';
import { PiI18n, t } from '../../shared/i18n.js';
import { PiApi } from '../core/api-base.js';
import { PiPanelBridge } from '../core/panel-bridge.js';
import { PiToast } from '../core/toast.js';
import { PiChatTransport } from '../core/chat-transport.js';
import { PiChatConnection } from '../core/chat-connection.js';
import { PiData } from '../core/app-data.js';
import { PiUI } from '../core/ui-common.js';
import { PiAppearance } from '../core/appearance.js';
import { PiLocalPrefs } from '../core/local-prefs.js';
import { PiUserMember } from '../core/member-identity.js';
import { PiWorkspaceUI } from './workspace-ui.js';
import { PiSessionTree } from './session-tree.js';
import { PiChatManagement } from './chat-management.js';
import { PiGlobalSearch } from './global-search.js';
import { PiAccountsUI } from '../settings/accounts-ui.js';
import { PiSettingsUI } from '../settings/settings-ui.js';

import { createChatMessages } from './chat-messages.js';
import { createChatComposer } from './chat-composer.js';
import { createChatHistory, isChatHidden } from './chat-history.js';

// Rendering math is optional; a missing vendor asset must not block chat.
const katex = await import('/vendor/katex/katex.mjs').then(module => module.default, () => null);

const $ = (s) => document.querySelector(s);

function randomId() {
  return crypto.randomUUID
    ? crypto.randomUUID()
    : [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, "0")).join("");
}

const {icons:ICON,escape:esc} = PiUI;
PiUI.initialize();
PiI18n.apply();
PiToast.attachPanel(PiPanelBridge);
const chat = $("#chat"), stream = $("#stream"), input = $("#input");
const sendBtn = $("#send"), statusEl = $("#status"), totalEl = $("#total");

function updateThinkingVisibility(value) {
  const visible = value !== false;
  document.documentElement.dataset.showThinking = String(visible);
  PiLocalPrefs.set("pi-show-thinking", String(visible));
}
updateThinkingVisibility(PiLocalPrefs.get("pi-show-thinking") !== 'false');

function updateToolPanelDefault(value) {
  const mode = value === 'expanded' ? 'expanded' : 'collapsed';
  document.documentElement.dataset.toolPanelDefault = mode;
  PiLocalPrefs.set("pi-tool-panel-default", mode);
}
updateToolPanelDefault(PiLocalPrefs.get("pi-tool-panel-default"));

PiLocalPrefs.subscribe("pi-show-thinking", next => {
  document.documentElement.dataset.showThinking = String(next !== 'false');
});
PiLocalPrefs.subscribe("pi-tool-panel-default", next => {
  document.documentElement.dataset.toolPanelDefault = next === 'expanded' ? 'expanded' : 'collapsed';
});

const appearance = PiAppearance.create();

const chatPaintHidden = () => isChatHidden(chat);

const floatingPanels = new Map();
function placePanel(panel, anchor, { above = false, matchWidth = false, exactWidth = false, align = 'start' } = {}) {
  floatingPanels.set(panel, { anchor, above, matchWidth, exactWidth, align });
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
  const below = a.bottom + 6, upper = a.top - h - 6;
  const y = above ? (upper >= top ? upper : below) : (below + h <= top + height ? below : upper);
  const targetLeft = align === 'end' ? a.right - w : a.left;
  panel.style.left = `${Math.max(left, Math.min(targetLeft, left + width - w))}px`;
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

    if (response.ok && viewMutation) await expectApiJson(response.clone(), {validate:apiAcknowledged});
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
export const appData = PiData.create({
  trace: detail => traceChat('snapshot-read', {durationMs:detail.durationMs,rows:detail.bytes}),
  fetch: (url, options) => chatFetch(url, options),
  routes: {state:'/api/state',targets:'/api/targets',dirs:'/api/dirs',models:'/api/models',commands:'/api/commands',settings:'/api/settings'},
});
const dataScope = () => currentSessionId || chatPanelId;
panelBridge.handle('workspace-refresh', () => refreshSessions());
panelBridge.handle('status', data => setStatus(data.level,data.text));
let currentSessionId = null, currentWorkspaceId = null;
let currentArchived = false;

// Share read-only session context. Each component owns its own mutable state.
const sessionView = {
  id: () => currentSessionId, workspaceId: () => currentWorkspaceId,
  archived: () => currentArchived, model: () => currentModel,
  streaming: () => messages.streaming, browsing: () => historyView.browsing,
  loading: () => historyView.loading, started: () => historyView.started, leaf: () => historyView.leaf,
};
const panels = {place:placePanel, forget:panel => floatingPanels.delete(panel)};
const messages = createChatMessages({stream, totalEl, katex, session:sessionView, panels,
  viewport:{scroll:() => historyView.scroll(), schedule:() => historyView.schedule(),
    hidden:chatPaintHidden, restoring:() => historyView.restoringScroll},
  actions:{status:setStatus, activity:setAIStatus, settled:() => scheduleSummaryRefresh(true),
    quote:value => composer.quote(value), fork:forkMessage, retry:retryMessage},
});
const composer = createChatComposer({stream, input, sendBtn, session:sessionView, request:chatFetch,
  data:appData, dataScope, capabilities:chatTransport.capabilities, mentions:chatTransport.mentions, panels, messages, randomId,
  actions:{status:setStatus, activity:setAIStatus, resize:resizeInput, load:view => historyView.load(view),
    loadFailed:error => historyView.failed(error), openModel:query => openMenu(query), closeModel:() => closeMenu(),
    openTree:() => treeUI.open(), openSettings:() => $("#settings").click(), newSession:() => newSession(), loadModels},
});
const historyView = createChatHistory({chat, stream, sendBtn, session:sessionView, appData, chatPanelId, messages, traceChat,
  viewActions:{observeSnapshot, selectSnapshot, afterMessages, status:setStatus, refreshSessions, receiveEvent:receiveSessionEvent},
});
const {load:loadState, failed:stateLoadFailed} = historyView;
const {loadCommands, updateInputDeviceSetting} = composer;

appData.read('settings').then(data => {
  if (!data.error) {
    updateInputDeviceSetting(data.flat?.detectInputDevice ?? data.values?.detectInputDevice);
    updateThinkingVisibility(data.flat?.showThinking ?? data.values?.showThinking);
    updateToolPanelDefault(data.flat?.toolPanelDefault ?? data.values?.toolPanelDefault);
  }
}).catch(() => {});

function setArchivedView(archived) {
  currentArchived = !!archived;
  document.body.classList.toggle('session-readonly', currentArchived);
  input.readOnly = currentArchived;
  document.querySelector('.archive-readonly').hidden = !currentArchived;
  document.querySelector('.composer').hidden = currentArchived;
  messages.updateArchived();
  if (currentArchived) { composer.cancelVoice(); composer.closeCmds(); closeMenu(); composer.closeEmoji(); }
}

function reportModuleFault(fault) {
  const text = fault?.module ? t('fault.module', { module: fault.module, message: fault.message }) : t('fault.generic', { message: fault?.message || fault });
  try { PiUI.showNotice(text, { level: 'error' }); } catch { console.error('[module]', text); }
}

async function reportModuleFaults() {
  try {
    const response = await PiApi.fetch('/api/modules', { headers: { accept: 'application/json' } });
    const data = await expectApiJson(response);
    for (const fault of data.modules || []) reportModuleFault(fault);
  } catch {}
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

function setStreaming(value) {
  messages.setStreaming(value);
  composer.setStreaming(value);
  if (value || statusEl.dataset.state !== 'error') setAIStatus(value ? 'running' : 'idle');
}

const workspaceUI = PiWorkspaceUI.create({ui:PiUI, request:chatFetch, data:appData, bridge:panelBridge,
  panelId:chatPanelId, capabilities:chatTransport.capabilities, status:setStatus, error:messages.systemError,
  onArchive:(id,value)=>{if(id===currentSessionId)setArchivedView(value);},
  onSessionSettings:(id,trigger)=>{if(id===currentSessionId)void chatManagement.open(trigger);},
  onSessionCompact:(id)=>{if(id===currentSessionId)return chatManagement.compact();},
  onSessionExport:(id,format,title)=>{if(id===currentSessionId)return chatManagement.exportChat(format,title);},
});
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
    const field = PiUI.components.searchField({label:t('model.search'),placeholder:t('model.searchPlaceholder'),value:modelQuery,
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
      b.innerHTML = `${ICON.tick}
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
          const result = await expectApiJson(response, {fallback:'model.switchFailed',
            validate:data => apiAcknowledged(data) && typeof data.model === 'string' && typeof data.provider === 'string'});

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
  composer.closeEmoji();
  modelQuery = query || "";
  $("#picker").classList.add("open");
  renderModelMenu();
  placePanel($("#modelMenu"), $("#model"), { above: true, matchWidth: true });
  $("#model").setAttribute("aria-expanded", "true");

  if (!models.length) await loadModels();
  placePanel($("#modelMenu"), $("#model"), { above: true, matchWidth: true });
};
const closeMenu = () => {
  const menu = $("#modelMenu"), trigger = $("#model");
  const restoreFocus = menu.contains(document.activeElement);
  floatingPanels.delete(menu);
  $("#picker").classList.remove("open");
  trigger.setAttribute("aria-expanded", "false");
  if (restoreFocus) trigger.focus({preventScroll:true});
};
$("#model").onclick = (e) => { e.stopPropagation(); $("#picker").classList.contains("open") ? closeMenu() : openMenu(); };

document.addEventListener("click", (e) => {
  closeMenu();
  if (!e.target.closest("#emojiPicker")) composer.closeEmoji();
  if (!e.target.closest(".composer")) composer.closeCmds();
});
document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !document.querySelector('.session-menu:popover-open')) { closeMenu(); composer.closeEmoji(); closeNav(); composer.closeCmds(); } });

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

function observeSnapshot(s) {
  messages.setManagement(s.management);
  if (!s.preview) {
    const page = new URL(location.href);
    if (s.workspaceId) page.searchParams.set('workspace', s.workspaceId);
    if (page.searchParams.has('session') && page.searchParams.get('session') !== s.sessionId) page.searchParams.delete('session');
    if (page.href !== location.href) history.replaceState(history.state, '', page);
  }
}

function selectSnapshot(s) {
  setArchivedView(s.archived);
  document.body.classList.toggle('tree-browsing', historyView.browsing);
  treeUI.syncReturn();
  composer.switchSession(s.sessionId);
  currentSessionId = s.sessionId;
  window.chatSessionId = s.sessionId;
  modelSelectionVersion++;
  currentModel = s.model || null;
  currentProvider = s.modelProvider || null;
  currentWorkspaceId = s.workspaceId;
  loadCommands();
  $("#modelName").textContent = modelLabel();
  renderModelMenu();
}

function afterMessages(s) {
  composer.reconcileOutgoing(s.messages);
  messages.bindForkTargets(s.messages);
  setAIStatus(s.streaming ? 'running' : 'idle');
  setStreaming(s.streaming);
}

let forkBusy = false, treeMutationBusy = false;

export let lastForkMetrics;
async function forkMessage(el, fork, isUser) {
  if (forkBusy || currentArchived) return;
  if (messages.streaming) { setStatus('notice', t('chat.stopBeforeFork')); return; }
  if (composer.hasDraft()) {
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
    const result = await expectApiJson(response, {fallback:'chat.forkFailed', validate:apiAcknowledged});
    timings.server = result.timings;
    const historyStarted = performance.now();
    await loadState();
    timings.historyMs = Math.round(performance.now() - historyStarted);
    composer.restoreDraft(result);
    closeNav(); input.focus();
    setStatus('notice', isUser ? t('chat.forkCreatedUser') : t('chat.forkCreated'), { id: 'fork' });
  } catch (e) { setStatus("error", e.message, { id: 'fork' }); }
  finally {
    timings.totalMs = Math.round(performance.now() - started);
    lastForkMetrics = timings;
    console.info('[fork]', timings);
    forkBusy = false; fork.disabled = currentArchived || !el.dataset.entryId;
  }
}

async function retryMessage(el, retry) {
  if (forkBusy || currentArchived || historyView.loading) return;
  if (messages.streaming || composer.busy(currentSessionId)) { setStatus('notice', t('chat.stopBeforeRetry')); return; }
  forkBusy = true; retry.disabled = true;
  const sessionId = currentSessionId;
  try {
    const response = await chatFetch('/api/prompt', {method:'POST', headers:{'content-type':'application/json','x-session-id':sessionId}, body:JSON.stringify({sessionId,retryEntryId:el.dataset.entryId,requestId:randomId()})});
    await expectApiJson(response, {fallback:'chat.retryFailed', validate:apiAcknowledged});
    if (sessionId === currentSessionId) await loadState({reason:'retry-answer'});
  } catch (error) { setStatus('error', error.message); }
  finally { forkBusy = false; retry.disabled = currentArchived || !el.dataset.entryId; }
}

function refreshForkTargets() {
  if (historyView.loading || historyView.browsing) return;
  const sessionId = currentSessionId, version = historyView.version;
  return appData.run('targets', JSON.stringify([sessionId,version]), async () => {
    try {
      const state = await appData.read('targets', {scope:JSON.stringify([sessionId,version])});
      if (!historyView.loading && !historyView.browsing && historyView.version === version && sessionId === currentSessionId && state.sessionId === sessionId) messages.bindForkTargets(state.messages);
    } catch {}
  });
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
  if ((!historyView.started || panelBridge.state.restoring) && ['reset','model','thinking'].includes(d.kind)) return;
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
  if (!historyView.started && chatPaintHidden()) {

    if (['streaming','done','session'].includes(d.kind)) scheduleSummaryRefresh();
    if (d.kind === 'done') panelBridge.notify('session-notice', {sessionId:d.sessionId,level:'done',text:t('notice.done')});
    else if (d.kind === 'error') panelBridge.notify('session-notice', {sessionId:d.sessionId,level:'error',text:t('notice.failed')});
    return;
  }

  if (d.kind === 'user') composer.confirm(d.message.requestId, d.sessionId);
  const disposition = historyView.acceptEvent(d);
  if (disposition === 'foreign') {
    if (d.kind === "done" || d.kind === "streaming") scheduleSummaryRefresh();
    return;
  }
  if (disposition !== 'accepted') return;
  if (d.kind === 'error') chatNotice('error', t('notice.failed'));
  if (d.kind === 'streaming' && d.value) panelBridge.notify('notice-clear');
  if (d.kind === 'done' || d.kind === 'session') refreshTree();
  if (historyView.browsing) {
    if (d.kind === 'streaming') setStreaming(d.value);
    else if (d.kind === 'done') setStreaming(false);
    return;
  }
  if (d.kind === "event") {
    if (['message_start','message_update','message_end','tool_execution_start','tool_execution_update','tool_execution_end'].includes(d.event?.type)) historyView.invalidateSnapshot();
    messages.handleEvent(d.event);
  }
  else if (d.kind === "user") {
    historyView.invalidateSnapshot();
    composer.receiveUser(d.message);
  }
  else if (d.kind === "streaming") { setStreaming(d.value); scheduleSummaryRefresh(); }
  else if (d.kind === "error") messages.systemError(d.message);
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

async function newSession() {
  try {
    const response = await chatFetch('/api/new', {method:'POST', headers:{'content-type':'application/json'}, body:JSON.stringify({workspaceId:currentWorkspaceId})});
    await expectApiJson(response, {fallback:'session.createFailed', validate:apiAcknowledged});
  } catch (error) { setStatus('error', error.message); }
}

const accountsUI = PiAccountsUI.create({ui:PiUI, request:chatFetch, status:setStatus,
  reload:loadState, reloadModels:loadModels,
});
const settingsUI = PiSettingsUI.create({ui:PiUI, appearanceRows:appearance.settingsRows, request:chatFetch, data:appData, accounts:accountsUI,
  getModels:()=>models, status:setStatus,
  reloadModels:loadModels, reloadCommands:loadCommands, updateInputDeviceSetting, updateThinkingVisibility, updateToolPanelDefault,
});

PiGlobalSearch.mount({request:chatFetch, readSettings:() => appData.read('settings', {fresh:false}),
  openSession:workspaceUI.openSession, openSetting:settingsUI.open});

(async () => {
  setStatus('busy', t('chat.loading'));
  void reportModuleFaults();
  const events = connectEvents();
  await events.ready;
  await panelBridge.ready;
  const modelsReady = loadModels();
  const accountReady = chatFetch('/api/account', {cache:'no-store'})
    .then(response => response.ok ? expectApiJson(response, {validate:data => typeof data?.name === 'string'}) : null)
    .then(profile => { if (profile) PiUserMember.set(profile); })
    .catch(() => {});
  if (chatPaintHidden()) {
    await historyView.waitForChatVisible();
  }
  events.startSnapshot();
  historyView.startSnapshot();

  try { await loadState(); } catch (error) { stateLoadFailed(error); }
  try { await Promise.allSettled([modelsReady, accountReady, refreshSessions()]); }
  finally { document.body.classList.remove('app-booting'); }
})();

refreshViewport();
const composerObserver = new ResizeObserver(() => resizeInput());
composerObserver.observe($(".bar"));
composerObserver.observe($("#statusbar"));

const treeUI = PiSessionTree.create({bridge:panelBridge, request:chatFetch,
  chat, stream, input, sendBtn, reload:loadState, status:setStatus, resizeInput, follow:historyView.follow,
  treeHost:document.getElementById('chat-pane'), triggerAnchor:document.getElementById('total'),
  session:{id:()=>currentSessionId, archived:()=>currentArchived, browsing:sessionView.browsing,
    streaming:sessionView.streaming, setBranchMutation:value=>{treeMutationBusy=value;}},
});
window.openSessionTree = treeUI.open;
function refreshTree() { treeUI.refresh(); }

const chatManagement = PiChatManagement.create({request:chatFetch,session:{id:()=>currentSessionId,archived:()=>currentArchived},changed:async()=>{appData.invalidate(['state','models']);await loadState({reason:'chat-management'});}});
panelBridge.handle('can-close',()=>chatManagement.canClose());
