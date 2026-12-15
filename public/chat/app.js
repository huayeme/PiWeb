import { createChatSelection } from './chat-selection.js';
import { createChatRequests } from './chat-requests.js';
import { createModelPicker } from './model-picker.js';
import { apiAcknowledged, expectApiJson } from '../core/api-json.js';
import { PiI18n, t, thinkingLevelLabel } from '../../shared/i18n.js';
import { PiChatTransport } from '../core/chat-transport.js';
import { createChatEvents } from './chat-events.js';
import { PiData } from '../core/app-data.js';
import { PiUI } from '../core/ui-common.js';
import { hasOpenPopover } from '../core/overlay.js';
import { PiAppearance } from '../core/appearance.js';
import { createViewportLayout } from '../core/viewport-layout.js';
import { PiUserMember } from '../core/member-identity.js';
import { PiWorkspaceUI } from './workspace-ui.js';
import { PiAccountsUI } from '../settings/accounts-ui.js';
import { PiSettingsUI } from '../settings/settings-ui.js';

import { createChatMessages } from './chat-messages.js';
import { createChatComposer } from './chat-composer.js';
import { createChatHistory, isChatHidden } from './chat-history.js';
import { createSessionTree } from './session-tree.js';
import { mountGlobalSearch } from './global-search.js';
import { createSessionManagement } from './session-management.js';

const katex = await import('/vendor/katex/katex.mjs').then(module => module.default, () => null);

const $ = (s) => document.querySelector(s);

function randomId() {
  return crypto.randomUUID
    ? crypto.randomUUID()
    : [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, "0")).join("");
}

PiUI.initialize();
PiI18n.apply();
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

const appearance = PiAppearance.create();

const chatPaintHidden = () => isChatHidden(chat);
const { placePanel, forgetPanel, resizeInput, refreshViewport } = createViewportLayout({
  chatPane: $("#chat-pane"),
  chat,
  footer: $("footer"),
  input,
  isHidden: chatPaintHidden,
});

// Do not reuse a server binding when a link or a tab is duplicated.
const chatPanelId = randomId();
const view = createChatSelection(location.href);
Object.defineProperty(window, 'chatSessionId', {get:() => view.id});
const chatTransport = PiChatTransport.create({panelId:chatPanelId, selection:view.requestScope});
const operations = createChatRequests({
  transport:chatTransport, view, getData:() => appData,
  seedDraft:(target, draft) => composer.seedDraft(target, draft),
  loadState:options => { closeMenu(); return loadState(options); },
  stateLoadFailed:error => stateLoadFailed(error),
  onSwitchingChange:() => composer.updateSteerButton(),
});
const {request:chatFetch} = operations;
const appData = PiData.create({
  fetch:chatFetch,
  routes:{state:'/api/state', dirs:'/api/dirs', models:'/api/models', commands:'/api/commands', settings:'/api/settings'},
});
const dataScope = () => view.scope;

let activeRunId = null, running = false, canSteer = false, currentDraft = false;
const sessionView = {
  runId:() => activeRunId,
  canSteer:() => canSteer,
  id: () => view.id, workspaceId: () => view.workspaceId,
  archived: () => view.archived, model: () => modelPicker.selected(),
  streaming: () => running,
  preview: () => historyView.preview,
  serverEpoch:() => historyView.serverEpoch,
  loading: () => historyView.loading || !!view.pending, started: () => historyView.started,
  switching: () => operations.switching,
};
const sessionManagement = createSessionManagement({ui:PiUI, request:chatFetch, session:sessionView, dataScope,
  createSession,
  selectSession:row => workspaceUI.openSession(row), status:setStatus,
  refresh:() => loadState({reason:'server-reset'}).catch(stateLoadFailed),
});
const panels = {place:placePanel, forget:forgetPanel};
const messages = createChatMessages({stream, totalEl, katex, session:sessionView, panels,
  viewport:{scroll:() => historyView.scroll(), schedule:() => historyView.schedule(),
    hidden:chatPaintHidden, restoring:() => historyView.restoringScroll},
  actions:{status:setStatus, activity:setAIStatus, settled:() => scheduleSummaryRefresh(),
    quote:value => composer.quote(value), editPrompt:value => composer.editPrompt(value), fork:forkMessage,
    regenerate:row => { if (row.isConnected) void tree.retry(row.dataset.entryId); }},
});
const composer = createChatComposer({stream, input, sendBtn, session:sessionView, request:chatFetch,
  outboxKey:'pi-chat-outbox:v2',
  data:appData, dataScope, capabilities:chatTransport.capabilities, mentions:chatTransport.mentions, panels, messages, randomId,
  actions:{status:setStatus, activity:setAIStatus, resize:resizeInput, openModel:query => openMenu(query, true),
    openTree:() => tree.open(), openSessions:() => workspaceUI.openDrawer(),
    branchSent:item => {
      if (item.editEntryId && view.id === item.sessionId && view.workspaceId === item.workspaceId) {
        return historyView.load({reason:'tree-navigation', clearPreview:true}).catch(stateLoadFailed);
      }
      const preview = historyView.preview;
      if (preview?.leafId === item.branchLeafId && preview.sessionId === item.sessionId && preview.workspaceId === item.workspaceId) {
        return historyView.returnCurrent().catch(stateLoadFailed);
      }
    },
    downloadSession:sessionManagement.download,
    openSettings:() => $("#settings").click(), newSession:() => newSession(),
    loadModels:() => Promise.all([loadModels(), refreshViewPreferences()])},
});
const historyView = createChatHistory({chat, stream, session:sessionView, appData, chatPanelId, messages,
  viewActions:{observeSnapshot, selectSnapshot, afterMessages, status:setStatus, refreshSessions,
    onLoadingChange:composer.updateSteerButton,
    pendingSelection:() => view.pending, awaitServerSelection:view.awaitServerSelection,
    requestedSessionId:() => view.requestScope().sessionId,
    readPanelSelection:operations.readPanelSelection, receiveEvent:event => chatEvents.receive(event)},
});
const {load:loadState, failed:stateLoadFailed} = historyView;
const {loadCommands, updateInputDeviceSetting} = composer;
const tree = createSessionTree({trigger:$('#treePreviewToggle'), host:$('#chat-pane'), session:sessionView, scope:dataScope,
  request:chatFetch, randomId, seedDraft:composer.seedCurrentDraft, status:setStatus, unavailable:() => forkBusy,
  preview:() => historyView.preview, reveal:historyView.revealEntry, returnCurrent:historyView.returnCurrent});

const modelPicker = createModelPicker({
  view, request:chatFetch, appData, dataScope, panels, canSelect:chatTransport.capabilities.modelSelection,
  closeCommands:composer.closeCmds, switching:() => operations.switching,
  openModelSettings:() => settingsUI.open('model'),
});
const {open:openMenu, close:closeMenu, load:loadModels, applySelectedModel} = modelPicker;

function applyViewPreferences({values, effectiveImageAutoResize, uploadMode = 'select'}) {
  updateInputDeviceSetting(values?.detectInputDevice);
  updateThinkingVisibility(values?.showThinking);
  document.documentElement.dataset.expandThinking = String(values?.expandThinking === true);
  document.documentElement.dataset.showMessageTiming = String(values?.showMessageTiming === true);
  updateToolPanelDefault(values?.toolPanelDefault);
  composer.updateImageAutoResize(effectiveImageAutoResize ?? values?.imageAutoResize);
  composer.updateRunningSendMode(values?.runningSendMode);
  composer.updateUploadMode(uploadMode);
  completionSound = values?.completionSound === true;
}

let completionSound = false, completionAudio, pendingRead;
function enableCompletionAudio() {
  if (!completionSound || !window.AudioContext) return;
  completionAudio ??= new AudioContext();
  if (completionAudio.state === 'suspended') void completionAudio.resume().catch(() => {});
}
document.addEventListener('pointerdown', enableCompletionAudio, {passive:true});
document.addEventListener('keydown', enableCompletionAudio);

function markCurrentResultRead() {
  if (!pendingRead || document.visibilityState !== 'visible' || pendingRead.sessionId !== view.id || chatPaintHidden()) return;
  const value = pendingRead;
  pendingRead = null;
  void chatFetch('/api/session/read', {
    method:'POST', headers:{'content-type':'application/json'}, body:JSON.stringify(value),
  }).then(response => {
    if (!response.ok && view.id === value.sessionId) pendingRead ??= value;
  }).catch(() => { if (view.id === value.sessionId) pendingRead ??= value; });
}
document.addEventListener('visibilitychange', markCurrentResultRead);

function onCompleted({sessionId, unread}) {
  if (sessionId === view.id) {
    pendingRead = {sessionId, marker:unread};
    markCurrentResultRead();
  }
  if (!completionSound || completionAudio?.state !== 'running') return;
  const oscillator = completionAudio.createOscillator(), gain = completionAudio.createGain();
  const start = completionAudio.currentTime;
  oscillator.frequency.value = 660;
  gain.gain.setValueAtTime(0.04, start);
  gain.gain.exponentialRampToValueAtTime(0.001, start + 0.14);
  oscillator.connect(gain).connect(completionAudio.destination);
  oscillator.start(start);
  oscillator.stop(start + 0.15);
}

function loadViewPreferences() {
  const workspaceId = view.workspaceId;
  const revision = appData.revision('settings');
  return appData.read('settings', {scope:workspaceId ?? ''}).then(data => {
    if (view.workspaceId === workspaceId && revision === appData.revision('settings')) applyViewPreferences(data);
  }).catch(() => {});
}

function refreshViewPreferences() {
  appData.invalidate(['settings']);
  return loadViewPreferences();
}
void loadViewPreferences();

function setArchivedView(archived) {
  view.setArchived(archived);
  document.body.classList.toggle('session-readonly', view.archived);
  input.readOnly = view.archived;
  $('.archive-readonly').hidden = !view.archived;
  $('.composer').hidden = view.archived;
  messages.updateArchived();
  composer.updateSteerButton();
  $("#model").disabled = view.archived;
  $('#thinkingLevel').disabled = view.archived || messages.streaming;
  if (view.archived) { composer.suspendVoice(); composer.closeCmds(); composer.closeEmoji(); closeMenu(); }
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

function applyThinkingLevel({thinkingLevel}) {
  const thinking = $('#thinkingLevel');
  thinking.hidden = !thinkingLevel;
  thinking.dataset.level = thinkingLevel || '';
  const label = thinkingLevelLabel(thinkingLevel);
  $('#thinkingLevelName').textContent = label;
  thinking.title = thinking.ariaLabel = label ? t('chat.thinkingLevelNow', {level:label}) : t('cmd.desc.thinking');
}
$('#thinkingLevel').onclick = () => {
  if ($('#thinkingLevel').getAttribute('aria-expanded') === 'true') composer.closeCmds();
  else void composer.openThinking();
};

function setStreaming(value, runId = null, steer = false) {
  running = value;
  activeRunId = value ? runId : null;
  canSteer = value && steer;
  $('#thinkingLevel').disabled = view.archived || value;
  messages.setStreaming(value && !historyView.preview);
  composer.setStreaming(value);
  sessionManagement.syncStreaming();
  if (value || statusEl.dataset.state !== 'error') setAIStatus(value ? 'running' : 'idle');
}

function setSteering(steer, runId) {
  if (!runId || activeRunId !== runId) return;
  canSteer = steer === true;
  composer.updateSteerButton();
}

const workspaceUI = PiWorkspaceUI.create({ui:PiUI, request:chatFetch, data:appData,
  panelId:chatPanelId, capabilities:chatTransport.capabilities, status:setStatus,
  onArchive:(id,value)=>{if(id===view.id)setArchivedView(value);},
  onSessionAction:sessionManagement.action,
  onTrustChange:() => Promise.all([loadCommands(), refreshViewPreferences()]),
  listDrafts:composer.listDrafts, currentSession:() => view.id, currentDraft:() => currentDraft && !view.archived,
  currentWorkspaceId:() => view.workspaceId, recoverableDrafts:composer.recoverableDrafts, recoverDraft:composer.recoverDraft, createSession,
});
const closeNav = workspaceUI.closeNav;
function refreshSessions(){return workspaceUI.refresh();}
function refreshHistory(){return workspaceUI.refreshHistory();}

document.addEventListener("click", (e) => {
  if (!(e.target instanceof Element)) return;
  if (!e.target.closest("#picker")) closeMenu();
  if (!e.target.closest(".composer")) composer.closeCmds();
});
document.addEventListener('keydown', event => {
  if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing || event.keyCode === 229 ||
      hasOpenPopover() || document.body.classList.contains('sheet-open')) return;
  if (closeMenu() || composer.closeCmds() || composer.closeEmoji(true)) {
    event.preventDefault();
    return;
  }
  if (tree.close()) event.preventDefault();
});

function observeSnapshot(snapshot) {
  view.observe(snapshot, snapshot.draft === false);
}

function selectSnapshot(snapshot) {
  const workspaceChanged = view.workspaceId !== snapshot.workspaceId;
  if (composer.switchSession(snapshot.sessionId, snapshot.workspaceId)) input.focus();
  view.select(snapshot);
  currentDraft = snapshot.draft === true;
  sessionManagement.selectionChanged();
  setArchivedView(snapshot.archived);
  modelPicker.snapshot(snapshot);
  applyThinkingLevel(snapshot);
  if (workspaceChanged) {
    void loadViewPreferences();
    void settingsUI.refreshAgent();
  }
  void loadCommands().then(settingsUI.refreshAgent);
}

function afterMessages(s) {
  pendingRead = s.unread ? {sessionId:s.sessionId, marker:s.unread} : null;
  markCurrentResultRead();
  composer.setQueue(s.queue);
  composer.reconcileOutgoing(s.messages, s.promptDeliveries, s.streaming);
  setAIStatus(s.streaming ? 'running' : 'idle');
  setStreaming(s.streaming, s.runId, s.canSteer);
  tree.snapshot(s);
}

let forkBusy = false;

async function forkMessage(el, fork) {
  if (forkBusy || view.archived || operations.switching) return;
  const entryId = el.dataset.entryId;
  if (!el.isConnected || !entryId) return;
  if (messages.streaming) { setStatus('notice', t('chat.stopBeforeFork')); return; }
  const isUser = el.classList.contains('user');
  const preview = historyView.preview;
  forkBusy = true;
  fork.disabled = true;
  setStatus('notice', t('chat.forking'), { id: 'fork' });
  try {
    const response = await chatFetch('/api/fork', {
      method:'POST', headers:{'content-type':'application/json'}, body:JSON.stringify({entryId, sessionId:view.id,
        ...(preview ? {viewLeafId:preview.leafId, serverEpoch:preview.serverEpoch} : {})}),
    });
    await expectApiJson(response, {fallback:'chat.forkFailed', validate:apiAcknowledged});
    closeNav();
    setStatus('notice', isUser ? t('chat.forkCreatedUser') : t('chat.forkCreated'), { id: 'fork' });
  } catch (error) {
    const rejected = error.name === 'AbortError' || (error.status >= 400 && error.status < 500 && error.status !== 408);
    setStatus('error', rejected ? error.message : t('chat.forkUncertain'), {id:'fork'});
  } finally {
    forkBusy = false; fork.disabled = view.archived || !el.dataset.entryId;
  }
}

const chatEvents = createChatEvents({
  chatPanelId, view, historyView, appData, messages, composer, transport:chatTransport,
  reportModuleFault, setArchivedView, setStreaming, setSteering, refreshSessions, refreshHistory,
  applySelectedModel, loadModels, loadCommands, chatPaintHidden, applyThinkingLevel,
  refreshAgentSettings: () => settingsUI.refreshAgent(),
  refreshViewPreferences,
  refreshSharedPreferences: () => settingsUI.refreshPreferences() ?? refreshViewPreferences(),
  refreshAppearance: () => appearance.refresh().then(values => settingsUI.syncAppearance(values)).catch(() => {}),
  showPending: pending => settingsUI.showPending(pending),
  completed:onCompleted,
  updateAvailable:setAvailableUpdate,
  updateTree:tree.update,
  handleAuth:event => {
    accountsUI.handleEvent(event);
    if (event.type === 'done') settingsUI.refreshModels();
  },
  switching:() => forkBusy || operations.switching,
  recoverSelection:operations.recoverSelection,
});
const {connect:connectEvents, scheduleSummaryRefresh} = chatEvents;

function setAvailableUpdate(latest) {
  const button = $('#settings');
  button.toggleAttribute('data-update-available', !!latest);
  button.ariaDescription = latest ? t('update.available', {version:latest}) : null;
}

void chatFetch('/api/updates', {cache:'no-store'})
  .then(response => expectApiJson(response))
  .then(value => { if (value.newer) setAvailableUpdate(value.latest); })
  .catch(() => {});

async function createSession(workspaceId, copyFrom = null) {
  const response = await chatFetch('/api/new', {
    method:'POST', headers:{'content-type':'application/json'}, body:JSON.stringify({workspaceId, ...(copyFrom ? {copyFrom} : {})}),
  });
  return expectApiJson(response, {fallback:'session.createFailed', validate:apiAcknowledged});
}

async function newSession() {
  try {
    await createSession(view.workspaceId);
  } catch (error) { setStatus('error', error.message); }
}

const accountsUI = PiAccountsUI.create({ui:PiUI, request:chatFetch, status:setStatus,
  reload:loadState, reloadModels:() => { appData.invalidate(['models']); return loadModels(); },
});
const settingsUI = PiSettingsUI.create({ui:PiUI, appearance, request:chatFetch, accounts:accountsUI,
  onPreferences:(data, workspaceId) => {
    appData.invalidate(['settings']);
    if (workspaceId === view.workspaceId) applyViewPreferences(data);
    else void loadViewPreferences();
  },
  currentWorkspaceId:() => view.workspaceId, status:setStatus, onLogout:composer.clearDrafts});

mountGlobalSearch({
  ui:PiUI, request:chatFetch, currentWorkspaceId:() => view.workspaceId,
  settingsCatalog:async workspace => {
    const [system, project] = await Promise.all([settingsUI.searchEntries(), workspaceUI.searchSettings(workspace)]);
    return workspace === view.workspaceId ? [...system, ...project] : system;
  },
  async openSession(session) {
    if (session.workspaceId !== view.workspaceId || operations.switching) return;
    if (session.id !== view.id && !await workspaceUI.openSession(session)) return;
    if ((!session.entryId && session.messageOrdinal == null) || session.id !== view.id || session.workspaceId !== view.workspaceId) return;
    try {
      const found = await historyView.revealEntry(session, true);
      if (!found && session.id === view.id) setStatus('notice', t('search.messageUnavailable'));
    } catch (error) {
      if (session.id === view.id && error.name !== 'AbortError') setStatus('error', error.message);
    }
  },
});

(async () => {
  setStatus('busy', t('chat.loading'));
  const events = connectEvents();
  await events.ready;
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
  const sidebarReady = async () => {
    let revision;
    do {
      revision = appData.revision('dirs');
      await refreshSessions();
    } while (revision !== appData.revision('dirs'));
  };
  try { await Promise.allSettled([modelsReady, view.id && loadModels(), accountReady, sidebarReady()]); }
  finally { document.body.classList.remove('app-booting'); }
})();

refreshViewport();
const composerObserver = new ResizeObserver(() => resizeInput());
for (const selector of ['.bar', '#statusbar', '#queueDisplay', '#editingPrompt', '#steerRecovery',
  '#composer-send-hint', '#atts', '#messageQuote', '.composer-mentions']) composerObserver.observe($(selector));
