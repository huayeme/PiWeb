import { AsyncLocalStorage } from 'node:async_hooks';
import { isSessionDraft } from './session-files.mjs';
import { sessionContextOf } from './panel-bindings.mjs';

export function createPanelRequests({pool, panels, directory, getCurrentCwd, onReady, sendFor, selection, onRecoveryError}) {
  const sessionContext = new AsyncLocalStorage();
  const panelMutations = new Map();
  const {beginRequest, finishRequest, isCurrent} = pool;
  const {bind:bindPanel, touch:touchPanel, binding:panelBinding} = panels;
  const slot = () => sessionContext.getStore()?.slot || selection.current;
  function isSelected(record) {
    const panel = sessionContext.getStore()?.panel;
    return record === (panelBinding(panel) ? panels.current(panel) : selection.current);
  }

  function select(record) {
    if (!record || !isCurrent(record) || !directory.allows(record.session.sessionManager.getCwd())) return false;
    const context = sessionContext.getStore();
    if (context?.panel) bindPanel(context.panel, record);
    else { selection.current = record; selection.idle = null; }
    if (context) {
      if (context.active && context.slot !== record) {
        finishRequest(context.slot);
        beginRequest(record);
      }
      context.slot = record;
    }
    sendFor(record, {kind:'reset', panelId:context?.panel, reason:'panel-switch'});
    return true;
  }
  async function init() {
    const cwd = getCurrentCwd();
    selection.current = (selection.idle?.cwd === cwd && await directory.open(selection.idle.sessionId, cwd)) || await directory.latest(cwd);
    selection.idle = null;
    if (selection.current) onReady(selection.current);
  }

  let defaultSessionPromise = null;
  function ensureDefaultSession() {
    if (selection.current) return Promise.resolve();
    if (!defaultSessionPromise) defaultSessionPromise = init().finally(() => { defaultSessionPromise = null; });
    return defaultSessionPromise;
  }

  async function resolve({method, panel, requested, cwd}) {
    if (!panel && !selection.current && !requested && (cwd === undefined || cwd === getCurrentCwd())) {
      await ensureDefaultSession();
      if (!selection.current) return null;
    }
    while (!pool.stopping) {
      touchPanel(panel);
      const bound = panel ? panelBinding(panel) : null;
      if (bound && cwd !== undefined && bound.cwd !== cwd) return null;
      const id = method === 'GET' && bound ? bound.sessionId : requested || bound?.sessionId;
      if (id) return directory.open(id, cwd, method);
      const selected = !panel && selection.current;
      const record = selected && (cwd === undefined || selected.session.sessionManager.getCwd() === cwd)
        ? selected : await directory.latest(cwd ?? getCurrentCwd());
      if (!record || !directory.allows(record.session.sessionManager.getCwd())) return null;
      if (await pool.ready(record, method) && isCurrent(record)) return record;
    }
    return null;
  }

  async function runRequest(context, handler) {
    const {panel, switchView} = context;
    if (!switchView) return runBoundRequest(context, handler);
    const pending = panelMutations.get(panel);
    const change = Promise.resolve(pending).catch(() => {}).then(() => runBoundRequest(context, handler));
    panelMutations.set(panel, change);
    try { return await change; }
    finally { if (panelMutations.get(panel) === change) panelMutations.delete(panel); }
  }

  async function runBoundRequest({method, panel, requested, cwd}, handler) {
    if (pool.stopping) return false;
    let record;
    do {
      record = await resolve({method, panel, requested, cwd});
      if (!record || pool.stopping) return false;
    } while (!pool.canUse(record, method));
    // A stale tab must not mutate a background session after switching away.
    const bound = panel && panelBinding(panel);
    if (method === 'POST' && requested && bound && bound.sessionId !== record.session.sessionId) return false;
    const context = {slot:record, panel, active:true};
    beginRequest(record);
    try { await sessionContext.run(context, handler); }
    finally {
      context.active = false;
      finishRequest(context.slot);
      touchPanel(panel);
      if (!pool.stopping) for (const closing of pool.evictOverflow()) void closing.catch(onRecoveryError);
    }
    return true;
  }

  function bindRequestPanel() {
    const context = sessionContext.getStore();
    if (!context) return;
    const firstBinding = context.panel && !panelBinding(context.panel);
    bindPanel(context.panel, context.slot, {onlyIfAbsent:true});
    if (firstBinding && isSessionDraft(context.slot.session.sessionManager)) directory.save(context.slot);
  }

  async function readPanelSelection(panel) {
    const pending = panelMutations.get(panel);
    if (pending) await pending.catch(() => {});
    touchPanel(panel);
    return panels.read(panel);
  }

  return {
    slot, isSelected, select,
    selectSession:async (id, cwd) => select(await directory.open(id, cwd)),
    selectLatest:async cwd => select(await directory.latest(cwd)), runRequest, bindRequestPanel,
    readRequestContext:() => sessionContextOf(slot(), getCurrentCwd()),
    readPanelSelection,
    currentSessionId:panel => panels.read(panel).sessionId,
    panel:() => sessionContext.getStore()?.panel,
    clear:() => { panelMutations.clear(); panels.records.clear(); selection.current = selection.idle = null; },
  };
}
