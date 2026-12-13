import { createChatSelection } from './chat-selection.js';
import { createChatRequests } from './chat-requests.js';
import { createModelPicker } from './model-picker.js';
import { apiAcknowledged, expectApiJson } from '../core/api-json.js';
import { PiI18n, t } from '../../shared/i18n.js';
import { PiPanelBridge } from '../core/panel-bridge.js';
import { PiToast } from '../core/toast.js';
import { PiChatTransport } from '../core/chat-transport.js';
import { createChatEvents } from './chat-events.js';
import { PiData } from '../core/app-data.js';
import { PiUI } from '../core/ui-common.js';
import { PiAppearance } from '../core/appearance.js';
import { createViewportLayout } from '../core/viewport-layout.js';
import { PiUserMember } from '../core/member-identity.js';
import { PiWorkspaceUI } from './workspace-ui.js';
import { PiAccountsUI } from '../settings/accounts-ui.js';
import { PiSettingsUI } from '../settings/settings-ui.js';

import { createChatMessages } from './chat-messages.js';
import { createChatComposer } from './chat-composer.js';
import { createChatHistory, isChatHidden } from './chat-history.js';

const katex = await import('/vendor/katex/katex.mjs').then(module => module.default, () => null);

const $ = (s) => document.querySelector(s);

function randomId() {
  return crypto.randomUUID
    ? crypto.randomUUID()
    : [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, "0")).join("");
}

PiUI.initialize();
PiI18n.apply();
PiToast.attachPanel(PiPanelBridge);
const chat = $("#chat"), stream = $("#stream"), input = $("#input");
const sendBtn = $("#send"), statusEl = $("#status"), totalEl = $("#total");

function updateThinkingVisibility(value) {
  const visible = value !== false;
  document.documentElement.dataset.showThinking = String(visible);
}
updateThinkingVisibility();

function updateToolPanelDefault(value) {
  document.documentElement.dataset.toolPanelDefault = value === 'expanded' ? 'expanded' : 'collapsed';
}
updateToolPanelDefault();

PiAppearance.create();

const chatPaintHidden = () => isChatHidden(chat);
const { placePanel, forgetPanel, resizeInput, refreshViewport } = createViewportLayout({
  chatPane: $("#chat-pane"),
  chat,
  footer: $("footer"),
  input,
  isHidden: chatPaintHidden,
});

const panelBridge = PiPanelBridge;
const chatPanelId = panelBridge.panelId;
const view = createChatSelection(location.href, new URLSearchParams(location.search).get('panel') || 'chat');
const chatTransport = PiChatTransport.create({panelId:chatPanelId, selection:view.requestScope});
const operations = createChatRequests({
  transport:chatTransport, view, getData:() => appData,
  loadState:options => { closeMenu(); return loadState(options); },
  stateLoadFailed:error => stateLoadFailed(error),
});
const {request:chatFetch} = operations;
const appData = PiData.create({
  fetch:chatFetch,
  routes:{state:'/api/state', targets:'/api/targets', dirs:'/api/dirs', models:'/api/models', commands:'/api/commands', settings:'/api/settings'},
});
const dataScope = () => view.scope;
panelBridge.handle('workspace-refresh', () => refreshSessions());
panelBridge.handle('status', data => setStatus(data.level, data.text));

const sessionView = {
  id: () => view.id, workspaceId: () => view.workspaceId,
  archived: () => view.archived, model: () => modelPicker.selected(),
  streaming: () => messages.streaming,
  loading: () => historyView.loading || !!view.pending, started: () => historyView.started,
  switching: () => operations.switching,
};
const panels = {place:placePanel, forget:forgetPanel};
const messages = createChatMessages({stream, totalEl, katex, session:sessionView,
  viewport:{scroll:() => historyView.scroll(), schedule:() => historyView.schedule(),
    hidden:chatPaintHidden, restoring:() => historyView.restoringScroll},
  actions:{status:setStatus, activity:setAIStatus, settled:() => scheduleSummaryRefresh(true),
    quote:value => composer.quote(value), fork:forkMessage},
});
const composer = createChatComposer({stream, input, sendBtn, session:sessionView, request:chatFetch,
  outboxKey:'pi-chat-outbox:' + (new URLSearchParams(location.search).get('panel') || 'chat'),
  data:appData, dataScope, capabilities:chatTransport.capabilities, mentions:chatTransport.mentions, panels, messages, randomId,
  actions:{status:setStatus, activity:setAIStatus, resize:resizeInput, openModel:query => openMenu(query),
    openSettings:() => $("#settings").click(), newSession:() => newSession(), loadModels:() => loadModels()},
});
const historyView = createChatHistory({chat, stream, sendBtn, session:sessionView, appData, chatPanelId, messages,
  viewActions:{observeSnapshot, selectSnapshot, afterMessages, status:setStatus, refreshSessions,
    pendingSelection:() => view.pending, receiveEvent:event => chatEvents.receive(event)},
});
const {load:loadState, failed:stateLoadFailed} = historyView;
const {loadCommands, updateInputDeviceSetting} = composer;

const modelPicker = createModelPicker({
  view, request:chatFetch, appData, dataScope, panels, canSelect:chatTransport.capabilities.modelSelection,
  closeCommands:composer.closeCmds, switching:() => operations.switching,
});
const {open:openMenu, close:closeMenu, load:loadModels, applySelectedModel} = modelPicker;

function applyViewPreferences(values) {
  updateInputDeviceSetting(values?.detectInputDevice);
  updateThinkingVisibility(values?.showThinking);
  updateToolPanelDefault(values?.toolPanelDefault);
}

appData.read('settings').then(data => {
  if (!data.error) applyViewPreferences(data.values);
}).catch(() => {});

function setArchivedView(archived) {
  view.setArchived(archived);
  document.body.classList.toggle('session-readonly', view.archived);
  input.readOnly = view.archived;
  document.querySelector('.archive-readonly').hidden = !view.archived;
  document.querySelector('.composer').hidden = view.archived;
  messages.updateArchived();
  $("#model").disabled = view.archived;
  if (view.archived) { composer.cancelVoice(); composer.closeCmds(); closeMenu(); }
}

function reportModuleFault(fault) {
  const text = fault?.module ? t('fault.module', { module: fault.module, message: fault.message }) : t('fault.generic', { message: fault?.message || fault });
  try { PiUI.showNotice(text, { level: 'error' }); } catch { console.error('[module]', text); }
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

const workspaceUI = PiWorkspaceUI.create({ui:PiUI, request:chatFetch, data:appData,
  panelId:chatPanelId, capabilities:chatTransport.capabilities, status:setStatus,
  onArchive:(id,value)=>{if(id===view.id)setArchivedView(value);},
  onTrustChange:loadCommands,
});
const closeNav = workspaceUI.closeNav;
function refreshSessions(){return workspaceUI.refresh();}
function refreshHistory(){return workspaceUI.refreshHistory();}

document.addEventListener("click", (e) => {
  if (!e.target.closest("#picker")) closeMenu();
  if (!e.target.closest(".composer")) composer.closeCmds();
});
document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !document.querySelector('.session-menu:popover-open')) { closeMenu(); closeNav(); composer.closeCmds(); } });

function observeSnapshot(snapshot) {
  view.observe(snapshot);
}

function selectSnapshot(snapshot) {
  const draft = view.draftFor(snapshot.sessionId);
  composer.switchSession(snapshot.sessionId);
  view.select(snapshot);
  window.chatSessionId = snapshot.sessionId;
  setArchivedView(snapshot.archived);
  modelPicker.snapshot(snapshot);
  if (draft) {
    composer.restoreDraft(draft);
    input.focus();
  }
  void loadCommands();
}

function afterMessages(s) {
  composer.reconcileOutgoing(s.messages, s.promptDeliveries, s.streaming);
  messages.bindForkTargets(s.messages);
  setAIStatus(s.streaming ? 'running' : 'idle');
  setStreaming(s.streaming);
}

let forkBusy = false;

async function forkMessage(el, fork, isUser) {
  if (forkBusy || view.archived || operations.switching) return;
  const sourceScope = view.scope;
  const entryId = el.dataset.entryId;
  if (messages.streaming) { setStatus('notice', t('chat.stopBeforeFork')); return; }
  if (composer.hasDraft()) {
    if (!(await PiUI.confirm(t('chat.forkTitle'), t('chat.forkConfirm'), t('chat.forkTitle')))) return;
  }
  if (sourceScope !== view.scope || operations.switching || !el.isConnected || !entryId) return;
  forkBusy = true;
  fork.disabled = true;
  setStatus('notice', t('chat.forking'), { id: 'fork' });
  try {
    const response = await chatFetch("/api/fork", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ entryId, sessionId:view.id }) });
    await expectApiJson(response, {fallback:'chat.forkFailed', validate:apiAcknowledged});
    closeNav();
    setStatus('notice', isUser ? t('chat.forkCreatedUser') : t('chat.forkCreated'), { id: 'fork' });
  } catch (e) { setStatus("error", e.message, { id: 'fork' }); }
  finally {
    forkBusy = false; fork.disabled = view.archived || !el.dataset.entryId;
  }
}

const chatEvents = createChatEvents({
  panelBridge, view, historyView, appData, messages, composer, transport:chatTransport,
  reportModuleFault, setArchivedView, setStreaming, refreshSessions, refreshHistory,
  applySelectedModel, loadModels, loadCommands, chatPaintHidden,
  handleAuth:event => accountsUI.handleEvent(event),
  switching:() => forkBusy || operations.switching,
});
const {connect:connectEvents, scheduleSummaryRefresh} = chatEvents;

async function newSession() {
  try {
    const response = await chatFetch('/api/new', {method:'POST', headers:{'content-type':'application/json'}, body:JSON.stringify({workspaceId:view.workspaceId})});
    await expectApiJson(response, {fallback:'session.createFailed', validate:apiAcknowledged});
  } catch (error) { setStatus('error', error.message); }
}

const accountsUI = PiAccountsUI.create({ui:PiUI, request:chatFetch, status:setStatus,
  reload:loadState, reloadModels:loadModels,
});
PiSettingsUI.create({ui:PiUI, request:chatFetch, accounts:accountsUI, status:setStatus});

(async () => {
  setStatus('busy', t('chat.loading'));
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
