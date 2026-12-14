import { t } from '../../shared/i18n.js';
import { PiChatConnection } from '../core/chat-connection.js';

const summaryKinds = new Set(['streaming', 'done', 'session']);
const transcriptKinds = new Set([
  'message_start', 'message_update', 'message_end', 'entry_appended',
  'tool_execution_start', 'tool_execution_update', 'tool_execution_end',
]);

export function createChatEvents({
  chatPanelId, view, historyView, appData, messages, composer, transport,
  reportModuleFault, setArchivedView, setStreaming, setSteering, refreshSessions, refreshHistory,
  applySelectedModel, loadModels, loadCommands, chatPaintHidden, applyThinkingLevel, handleAuth, switching, recoverSelection,
  refreshAgentSettings = () => {}, refreshViewPreferences = () => {},
  refreshSharedPreferences = () => {}, refreshAppearance = () => {}, showPending = _pending => {},
  updateTree = _event => {}, completed = _event => {}, updateAvailable = _latest => {},
}) {
  const reload = reason => historyView.load({reason}).catch(historyView.failed);
  let summaryTimer = null;

  function scheduleSummaryRefresh() {
    if (summaryTimer !== null) return;
    summaryTimer = setTimeout(() => {
      summaryTimer = null;
      appData.invalidate(['dirs']);
      void refreshSessions();
    }, 100);
  }

  function receive(event) {
    const {kind, sessionId, panelId} = event;
    if (kind === 'connection-state') {
      const restarted = historyView.observeConnection(event.serverEpoch);
      if (historyView.started) {
        void refreshSharedPreferences();
        void refreshAppearance();
      }
      if (historyView.started && sessionId && view.id && sessionId !== view.id && !switching()) {
        void recoverSelection();
      } else if (restarted && historyView.started) {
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
    if (kind === 'view-settings') { void refreshSharedPreferences(); return; }
    if (kind === 'appearance') { void refreshAppearance(); return; }
    if (kind === 'pending-settings') { showPending(event.pending); return; }
    if (kind === 'update-available') { updateAvailable(event.latest); return; }
    if (kind === 'session-read' || kind === 'workspace-list') { scheduleSummaryRefresh(); return; }
    if (kind === 'star') {
      appData.invalidate(['dirs']);
      void refreshSessions(); void refreshHistory(); return;
    }
    if (kind === 'reset') {
      if (panelId && panelId !== chatPanelId) return;
      if (event.reason === 'tree-navigation' && sessionId === view.id && historyView.started) {
        if (switching()) return;
        if (historyView.preview) { updateTree(event); return; }
        appData.invalidate(['state']);
        void reload('tree-navigation');
        return;
      }
      if (historyView.started && !switching()) {
        if (event.reason === 'panel-switch' && panelId === chatPanelId && sessionId && sessionId !== view.id) {
          void recoverSelection();
        } else if (!sessionId || sessionId === view.id || panelId === chatPanelId) {
          appData.invalidate(['state', 'commands']);
          void reload('server-reset');
        }
      }
      return;
    }
    if (kind === 'model' && !sessionId) {
      appData.invalidate(['models', 'commands']);
      void refreshViewPreferences();
      if (historyView.started) void Promise.allSettled([loadModels(), loadCommands()]).then(refreshAgentSettings);
      return;
    }

    if (!historyView.started && chatPaintHidden()) {
      if (summaryKinds.has(kind)) scheduleSummaryRefresh();
      if (kind === 'archive') { void refreshSessions(); void refreshHistory(); }
      return;
    }

    const disposition = historyView.acceptEvent(event);
    if (disposition === 'resync') { appData.invalidate(['state']); void reload('sse-reconnect'); return; }
    if (disposition === 'foreign' && summaryKinds.has(kind)) scheduleSummaryRefresh();
    if ((disposition === 'foreign' || disposition === 'accepted') && kind === 'done' && event.unread) completed(event);
    if (disposition !== 'accepted') return;

    if (Object.hasOwn(event, 'treeLeafId') || kind === 'archive' || kind === 'streaming') updateTree(event);

    if (Object.hasOwn(event, 'thinkingLevel')) applyThinkingLevel?.(event);
    const modelChanged = Object.hasOwn(event, 'selectedModel') &&
      applySelectedModel?.(event.selectedModel, sessionId, event.unavailableModel);
    if (modelChanged || kind === 'thinking') {
      appData.invalidate(['commands']);
      void loadCommands();
    }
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
      scheduleSummaryRefresh();
    } else if (kind === 'event') {
      if (transcriptKinds.has(event.event?.type)) historyView.invalidateSnapshot();
      if (!historyView.preview) {
        if (historyView.readingOlder) messages.updateUsage(event.event, true);
        else messages.handleEvent(event.event);
      }
    } else if (kind === 'prompt-delivery') {
      historyView.invalidateSnapshot();
      composer.receiveDelivery(event.delivery, sessionId);
    } else if (kind === 'queue') {
      historyView.invalidateSnapshot();
      composer.setQueue?.(event.queue);
    } else if (kind === 'user') {
      view.formalize?.();
      historyView.invalidateSnapshot();
      historyView.noteUserMessage?.(event.message.entryId);
      if (!historyView.preview) composer.receiveUser(event.message, !historyView.readingOlder);
      scheduleSummaryRefresh();
    } else if (kind === 'streaming') {
      setStreaming(event.value, event.runId, event.canSteer);
      scheduleSummaryRefresh();
    } else if (kind === 'steering') {
      setSteering?.(event.canSteer, event.runId);
    } else if (kind === 'error') {
      if (!historyView.preview) messages.systemError(event.message);
    } else if (kind === 'done') {
      scheduleSummaryRefresh();
      void refreshAgentSettings();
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
