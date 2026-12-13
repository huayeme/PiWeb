import { t } from '../../shared/i18n.js';
import { PiChatConnection } from '../core/chat-connection.js';

const summaryKinds = new Set(['streaming', 'done', 'session']);
const transcriptKinds = new Set([
  'message_start', 'message_update', 'message_end', 'entry_appended',
  'tool_execution_start', 'tool_execution_update', 'tool_execution_end',
]);

export function createChatEvents({
  panelBridge, view, historyView, appData, messages, composer, transport,
  reportModuleFault, setArchivedView, setStreaming, refreshSessions, refreshHistory,
  applySelectedModel, loadModels, loadCommands, chatPaintHidden, handleAuth, switching,
}) {
  const reload = reason => historyView.load({reason}).catch(historyView.failed);
  let summaryTimer = null, summaryTargets = false;

  async function refreshForkTargets() {
    if (historyView.loading) return;
    const scope = view.scope;
    const version = historyView.version;
    try {
      const state = await appData.read('targets', {scope:`${scope}:${version}`});
      if (!historyView.loading && historyView.version === version && scope === view.scope && state.sessionId === view.id) {
        messages.bindForkTargets(state.messages);
      }
    } catch {}
  }

  function scheduleSummaryRefresh(targets = false) {
    summaryTargets ||= targets;
    if (summaryTimer !== null) return;
    summaryTimer = setTimeout(() => {
      summaryTimer = null;
      const refreshTargets = summaryTargets;
      summaryTargets = false;
      appData.invalidate(['dirs']);
      void refreshSessions();
      if (refreshTargets) void refreshForkTargets();
    }, 100);
  }

  function receive(event) {
    const {kind, sessionId, panelId} = event;
    if (kind === 'connection-state') {
      if (historyView.observeConnection(event.serverEpoch) && historyView.started) {
        appData.invalidate(['models', 'commands']);
        if (!historyView.loading) {
          appData.invalidate(['state']);
          void reload('sse-reconnect');
        }
      }
      return;
    }
    if (kind === 'module-error') { reportModuleFault(event); return; }
    if (kind === 'auth') { handleAuth(event.event); return; }
    if (kind === 'star') {
      appData.invalidate(['dirs']);
      void refreshSessions(); void refreshHistory(); return;
    }
    if (kind === 'reset') {
      if (panelId && panelId !== panelBridge.panelId) return;
      if (historyView.started && !panelBridge.state.restoring && !switching() &&
          (!sessionId || sessionId === view.id || panelId === panelBridge.panelId)) {
        appData.invalidate(['state', 'targets', 'commands']);
        void reload('server-reset');
      }
      return;
    }
    if (kind === 'model' && !sessionId) {
      appData.invalidate(['models', 'commands']);
      if (historyView.started) { void loadModels(); void loadCommands(); }
      return;
    }

    if (!historyView.started && chatPaintHidden()) {
      if (summaryKinds.has(kind)) scheduleSummaryRefresh();
      if (kind === 'archive') { void refreshSessions(); void refreshHistory(); }
      if (kind === 'done' || kind === 'error') {
        const level = kind === 'done' ? 'done' : 'error';
        panelBridge.notify('session-notice', {sessionId, level, text:t(level === 'done' ? 'notice.done' : 'notice.failed')});
      }
      return;
    }

    const disposition = historyView.acceptEvent(event);
    if (disposition === 'resync') { appData.invalidate(['state']); void reload('sse-reconnect'); return; }
    if (disposition === 'foreign' && summaryKinds.has(kind)) scheduleSummaryRefresh();
    if (disposition !== 'accepted') return;

    if (kind === 'archive') {
      appData.invalidate(['dirs']);
      if (event.archiveSessionId === view.id) {
        historyView.invalidateSnapshot();
        setArchivedView(event.archived);
      }
      void refreshSessions();
      void refreshHistory();
    } else if (kind === 'model' || kind === 'thinking') {
      historyView.invalidateSnapshot();
      if (event.selectedModel) applySelectedModel(event.selectedModel, sessionId);
      appData.invalidate(['commands']);
      void loadCommands();
    } else if (kind === 'event') {
      if (transcriptKinds.has(event.event?.type)) historyView.invalidateSnapshot();
      messages.handleEvent(event.event);
    } else if (kind === 'prompt-delivery') {
      historyView.invalidateSnapshot();
      composer.receiveDelivery(event.delivery, sessionId);
    } else if (kind === 'user') {
      historyView.invalidateSnapshot();
      composer.receiveUser(event.message);
      scheduleSummaryRefresh();
    } else if (kind === 'streaming') {
      if (event.value) panelBridge.notify('notice-clear');
      setStreaming(event.value);
      scheduleSummaryRefresh();
    } else if (kind === 'error') {
      panelBridge.notify('notice', {level:'error', text:t('notice.failed')});
      messages.systemError(event.message);
    } else if (kind === 'done') {
      setStreaming(false);
      scheduleSummaryRefresh(true);
    } else if (kind === 'session') {
      historyView.invalidateSnapshot();
      scheduleSummaryRefresh();
      void refreshHistory();
    }
  }

  const connect = () => PiChatConnection.create({
    open:transport.events,
    receive,
    reconnect:() => {
      appData.invalidate(['state', 'dirs']);
      void reload('sse-reconnect').finally(() => {
        void refreshSessions();
        void refreshHistory();
      });
    },
  });
  return {receive, connect, scheduleSummaryRefresh};
}
