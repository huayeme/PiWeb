import { t } from '../../shared/i18n.js';
import { PiChatHistorySync } from '../core/chat-history-sync.js';
import { PiData } from '../core/app-data.js';
import { PiUI } from '../core/ui-common.js';
import { PiChatRules } from '../../shared/chat-rules.js';
import { restoreFocus } from '../core/overlay.js';

export function isChatHidden(chat) {
  return document.hidden || !!chat.closest('[hidden]') || !!window.frameElement?.closest('[hidden]');
}

export function createChatHistory({chat, stream, session, appData, chatPanelId, messages, viewActions}) {
  const chatPaintHidden = () => isChatHidden(chat);
  const historySync = PiChatHistorySync.create();
  let loadingState = true, initialSnapshotStarted = false, preview = null;
  function setLoading(value) {
    loadingState = value;
    viewActions.onLoadingChange?.();
  }

  const atBottom = () => !historyPaging?.after && chat.scrollHeight - chat.scrollTop - chat.clientHeight < 60;
  let stick = true, raf = null;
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
  function readPosition(id) {
    if (!id) return null;
    try {
      const position = JSON.parse(sessionStorage.getItem(scrollKey(id)) || 'null');
      return position?.version === 2 ? position : null;
    } catch { return null; }
  }
  function savePosition({restored = false} = {}) {
    if (!session.id() || preview || leavingPage || loadingState || !chat.clientHeight || chatPaintHidden()) return;
    if (!restored && (pendingPositionRestore || restoringScroll)) return;
    const messages = [...stream.querySelectorAll('.msg')];
    const index = messages.findIndex(element => element.offsetTop + element.offsetHeight > chat.scrollTop);
    const anchor = messages[index];
    try {
      sessionStorage.setItem(scrollKey(session.id()), JSON.stringify({
        version:2, top:chat.scrollTop, bottom:stick && !historyPaging?.after, index, entryId:anchor?.dataset.entryId,
        offset:anchor ? chat.scrollTop-anchor.offsetTop : 0,
      }));
    } catch { /* Scroll restoration must never block switching conversations. */ }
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

  async function loadState({reason = undefined, reveal = null, clearPreview = false, readingTarget = null} = {}) {
    if (historySync.version) savePosition();
    const selection = viewActions.pendingSelection();
    if (selection) {
      reason = 'view-mutation';
      document.body.classList.add('chat-loading');
    }
    const version = historySync.begin();
    const requestedPreview = selection || clearPreview ? null : reveal ?? preview;
    olderLoadToken++;
    olderLoading = false;
    updateHistoryMore();
    pendingPositionRestore = null;
    restoringScroll = false;
    setLoading(true);
    let s, savedPosition, expected;
    try {
      expected = selection?.sessionId === null ? await viewActions.readPanelSelection() : selection ?? requestedPreview;
      if (!historySync.current(version)) return;
      const params = new URLSearchParams({rounds:String(PiChatRules.history.rounds)});
      if (readingTarget) params.set('readingTarget', readingTarget);
      const positionSessionId = expected?.sessionId ?? viewActions.requestedSessionId();
      if (reason !== 'tree-navigation' && !requestedPreview && !clearPreview && !readingTarget) {
        savedPosition = readPosition(positionSessionId);
        if (savedPosition?.entryId && !savedPosition.bottom) params.set('from', savedPosition.entryId);
      }
      if (expected?.sessionId) {
        params.set('sessionId', expected.sessionId);
        if (expected.workspaceId) params.set('workspace', expected.workspaceId);
      }
      if (requestedPreview) {
        if (requestedPreview.entryId) params.set('entryId', requestedPreview.entryId);
        else if (requestedPreview.messageOrdinal != null) params.set('messageOrdinal', String(requestedPreview.messageOrdinal));
        if (!reveal && preview?.leafId) params.set('viewLeafId', preview.leafId);
      }
      s = await appData.read('state', {scope:chatPanelId, url:'/api/state?' + params});
      if (!historySync.current(version)) return;
      if (expected?.sessionId && s.sessionId !== expected.sessionId) throw new Error(t('chat.sessionChanged'));
      if (s.sessionId !== positionSessionId ||
          (params.has('from') && !s.messages.some(message => message.entryId === savedPosition.entryId))) {
        savedPosition = null;
      }
    }
    catch (e) {
      if (!historySync.current(version)) return;
      setLoading(false);

      if (session.id()) {
        const events = historySync.drain(version);
        for (const event of events) viewActions.receiveEvent(event);
        if (!historySync.current(version)) return;
      }
      if (e.name === 'AbortError') {
        if (selection) retryStateSoon();
        return;
      }
      if (expected?.sessionId && e.status === 409 && !requestedPreview) {
        viewActions.awaitServerSelection();
        retryStateSoon();
        return;
      }
      throw e;
    }
    if (version !== historySync.version) return;
    const fingerprint = PiData.fingerprint({...s,sequence:undefined,log:undefined});
    const reconciliation = historySync.snapshot(version, s, {
      reason, fingerprint, streaming:session.streaming(), currentSessionId:session.id(),
    });
    if (reconciliation.retry) {
      setLoading(false);
      retryStateSoon();
      return;
    }
    if (reconciliation.unchanged || reconciliation.stale) {
      setLoading(false);
      const events = historySync.drain(version);
      for (const event of events) viewActions.receiveEvent(event);
      if (selection) retryStateSoon();
      return s;
    }
    preview = s.preview && requestedPreview ? {...requestedPreview, entryId:s.previewEntryId || requestedPreview.entryId,
      leafId:s.viewLeafId, serverEpoch:s.serverEpoch} : null;
    previewBanner.hidden = !preview;
    document.body.classList.toggle('tree-browsing', !!preview);
    viewActions.observeSnapshot(s);
    historyPaging = s.history || null;
    reading = s.reading ?? null;
    serverEpoch = s.serverEpoch;
    updateHistoryMore();
    viewActions.selectSnapshot(s);

    restoringScroll = true;
    stick = readingTarget ? readingTarget === 'latest' : !savedPosition || !!savedPosition.bottom;

    messages.replaceHistory(s);
    viewActions.afterMessages(s);
    if (!s.messages.length) messages.showEmpty();

    setLoading(false);
    clearTimeout(stateRetryTimer);
    stateRetryTimer = null;
    stateRetryDelay = 1500;
    document.body.classList.remove('chat-loading');
    const events = historySync.drain(version);
    for (const event of events) viewActions.receiveEvent(event);
    const revealed = preview && (findEntry(preview.entryId) || (s.previewAnchorId && findEntry(s.previewAnchorId)));
    if (revealed) {
      for (let group = revealed.closest('details'); group; group = group.parentElement?.closest('details')) group.open = true;
      if (reveal) {
        revealed.classList.add('tree-location-highlight');
        setTimeout(() => revealed.classList.remove('tree-location-highlight'), 1400);
      }
    }
    const restore = () => {
      if (version !== historySync.version) return;
      if (!chat.clientHeight) { pendingPositionRestore = restore; return; }
      if (readingTarget) {
        if (readingTarget === 'latest') chat.scrollTop = chat.scrollHeight;
        else {
          const target = findEntry(readingTarget);
          if (target) target.scrollIntoView({block:'start'});
          else chat.scrollTop = 0;
        }
        // A reconnect can start before the scroll event or the next frame.
        savePosition({restored:true});
      } else if (revealed?.isConnected) {
        stick = false;
        revealed.scrollIntoView({block:'center'});
      } else if (stick) chat.scrollTop = chat.scrollHeight;
      else {
        const rows = [...stream.querySelectorAll('.msg')];
        const anchor = rows.find(row => row.dataset.entryId === savedPosition?.entryId) || (!s.history ? rows[savedPosition?.index] : null);
        chat.scrollTop = anchor ? anchor.offsetTop + savedPosition.offset : savedPosition?.top || 0;
      }
    };
    restore();
    if (revealed && reveal?.focus) restoreFocus(revealed, true);
    requestAnimationFrame(() => {
      if (!historySync.current(version)) return;
      restore(); restoringScroll = false; scheduleHistoryFill();
    });
    for (const image of stream.querySelectorAll('img')) if (!image.complete) image.addEventListener('load', () => { if (version === historySync.version && (restoringScroll || stick)) restore(); }, {once:true});
    if (reason !== 'sse-reconnect' && !document.body.classList.contains('app-booting')) viewActions.refreshSessions();
    return s;
  }

  function findEntry(entryId) {
    const id = CSS.escape(entryId);
    return stream.querySelector(`[data-search-entry-id="${id}"],.msg[data-entry-id="${id}"]`);
  }

  async function revealEntry({id:sessionId, workspaceId, entryId, messageOrdinal}, focus = false) {
    if (session.id() !== sessionId || session.workspaceId() !== workspaceId || viewActions.pendingSelection()) return false;
    const state = await loadState({reason:'tree-preview', reveal:{sessionId, workspaceId, entryId, messageOrdinal, focus}});
    return session.id() === sessionId && !!state?.preview;
  }

  let historyPaging = null, olderLoading = false, olderLoadToken = 0, serverEpoch = null;
  let reading = null;
  const navigator = PiUI.element('div', 'history-navigator');
  navigator.hidden = true;
  const start = PiUI.components.iconButton(t('history.first'), {icon:PiUI.icons.chevronDown, touch:true, onClick:() => jump(reading?.first)});
  start.classList.add('history-first');
  const end = PiUI.components.iconButton(t('history.latest'), {icon:PiUI.icons.chevronDown, touch:true, onClick:() => jump('latest')});
  const index = PiUI.components.button('', {kind:'quiet', touch:true, onClick:() => void openIndex()});
  index.setAttribute('aria-haspopup', 'dialog');
  navigator.append(start, index, end);
  chat.after(navigator);

  function jump(readingTarget) {
    if (!readingTarget || loadingState || viewActions.pendingSelection()) return;
    loadState({reason:'reading-position', readingTarget}).catch(stateLoadFailed);
  }

  async function openIndex() {
    if (loadingState || !session.id()) return;
    const sessionId = session.id(), leafId = preview?.leafId;
    const panel = PiUI.components.modal({title:t('history.questionDirectory'), className:'reading-directory',
      onClose:() => panel.dialog.close(), dismissOnBackdrop:true});
    panel.dialog.addEventListener('close', () => { panel.back.remove(); restoreFocus(index); }, {once:true});
    panel.body.textContent = t('common.loading');
    panel.open();
    try {
      const params = new URLSearchParams({rounds:'1', sessionId, readingIndex:'1'});
      if (preview) {
        params.set('entryId', preview.entryId);
        params.set('viewLeafId', preview.leafId);
      }
      const result = await appData.read('state', {scope:chatPanelId + ':reading-index', url:'/api/state?' + params});
      if (!panel.dialog.open) return;
      if (result.sessionId !== session.id() || leafId !== preview?.leafId) return panel.dialog.close();
      const list = PiUI.element('ol', 'reading-index-list');
      list.setAttribute('role', 'list');
      for (const [index, entry] of result.reading.entries.entries()) {
        const item = PiUI.element('li');
        const row = PiUI.element('button', 'ui-nav-row reading-index-row');
        row.type = 'button';
        const number = PiUI.element('span', 'reading-index-number', String(index + 1));
        number.setAttribute('aria-hidden', 'true');
        row.append(number, PiUI.element('span', '', entry.text || t('history.imageQuestion')));
        row.onclick = () => { panel.dialog.close(); jump(entry.id); };
        item.append(row);
        list.append(item);
      }
      panel.body.replaceChildren(list.children.length ? list : PiUI.components.notice(t('history.noQuestions')));
    } catch (error) {
      if (panel.dialog.open) panel.body.replaceChildren(PiUI.components.notice(error.message, {tone:'error'}),
        PiUI.components.button(t('common.retry'), {onClick:() => { panel.dialog.close(); void openIndex(); }}));
    }
  }
  const historyMore = PiUI.components.button(t('history.loadOlder'), {onClick:() => loadOlderHistory()});
  const historyNewer = PiUI.components.button(t('history.loadNewer'), {onClick:() => loadOlderHistory(undefined, true)});
  const returnCurrent = () => loadState({reason:'tree-return', clearPreview:true});
  const previewBanner = PiUI.element('div', 'tree-preview-return');
  previewBanner.setAttribute('role', 'group');
  previewBanner.setAttribute('aria-label', t('tree.previewTitle'));
  previewBanner.hidden = true;
  const returnButton = PiUI.components.button(t('tree.returnCurrent'), {touch:true, onClick:async () => {
    try {
      await returnCurrent();
      if (!preview && (document.activeElement === document.body || previewBanner.contains(document.activeElement))) {
        restoreFocus(document.getElementById('treePreviewToggle'));
      }
    } catch (error) { stateLoadFailed(error); }
  }});
  previewBanner.append(PiUI.element('span', '', t('tree.previewTitle')), returnButton);
  chat.before(previewBanner);
  historyMore.classList.add('history-more'); historyMore.hidden = true;
  historyNewer.classList.add('history-more'); historyNewer.hidden = true;
  stream.before(historyMore);
  stream.after(historyNewer);
  function updateHistoryMore() {
    historyMore.hidden = !historyPaging?.hasMore;
    historyMore.disabled = olderLoading;
    historyMore.textContent = olderLoading ? t('history.loadingOlder') : t('history.loadOlder');
    historyNewer.hidden = !historyPaging?.after;
    historyNewer.disabled = olderLoading;
    historyNewer.textContent = t('history.loadNewer');
    index.textContent = t('history.questions', {count:reading?.count ?? 0});
    navigator.hidden = !(reading?.count && (historyPaging?.hasMore || historyPaging?.after ||
      chat.scrollHeight > chat.clientHeight + 1));
  }
  chat.addEventListener('scroll', () => {
    if (performance.now() <= scrollIntentUntil && chat.scrollTop < 160 && !restoringScroll && !loadingState && !chatPaintHidden()) void loadOlderHistory();
  });
  let historyFillFrame = null;
  function scheduleHistoryFill() {
    if (historyFillFrame !== null) return;
    historyFillFrame = requestAnimationFrame(() => {
      historyFillFrame = null;
      if (loadingState || restoringScroll || olderLoading || !historyPaging?.hasMore || !chat.clientHeight || chatPaintHidden()) return;

      if (chat.scrollHeight <= chat.clientHeight + 1) void loadOlderHistory(PiChatRules.history.fillRounds);
    });
  }
  new ResizeObserver(scheduleHistoryFill).observe(chat);
  new ResizeObserver(updateHistoryMore).observe(stream);
  window.addEventListener('workbenchresize', scheduleHistoryFill);
  /** @param {number} [rounds] */
  async function loadOlderHistory(rounds = PiChatRules.history.rounds, newer = false) {
    const cursor = newer ? historyPaging?.after : historyPaging?.hasMore && historyPaging.before;
    if (olderLoading || loadingState || viewActions.pendingSelection() || !cursor) return;
    olderLoading = true; updateHistoryMore();
    const token = ++olderLoadToken, version = historySync.version, sessionId = session.id();
    let loaded = false;
    try {
      const params = new URLSearchParams({rounds:String(rounds), [newer ? 'after' : 'before']:cursor, sessionId});
      if (preview) {
        params.set('entryId', preview.entryId);
        params.set('viewLeafId', preview.leafId);
      }
      const page = await appData.read('state', {scope:chatPanelId + ':older', url:'/api/state?' + params});
      if (token !== olderLoadToken || version !== historySync.version || page.sessionId !== sessionId || sessionId !== session.id() || page.serverEpoch !== serverEpoch) return;
      const existing = [...stream.children];
      const anchor = existing.find(el => el.offsetTop + el.offsetHeight > chat.scrollTop) || existing[0];
      const offset = anchor ? anchor.offsetTop - chat.scrollTop : 0;
      const wasRestoring = restoringScroll;
      restoringScroll = true;
      try {
        if (newer) {
          messages.appendHistory(page);
          historyPaging = {...historyPaging, after:page.history?.after};
        } else {
          messages.prependHistory(page);
          historyPaging = page.history && {...page.history, after:historyPaging?.after};
        }
        updateHistoryMore();
        if (stick) chat.scrollTop = chat.scrollHeight;
        else if (anchor) chat.scrollTop = anchor.offsetTop - offset;
        loaded = true;
        const intent = scrollIntentUntil;
        for (const image of stream.querySelectorAll('img')) if (!image.complete) image.addEventListener('load', () => {
          if (anchor?.isConnected && token === olderLoadToken && version === historySync.version && scrollIntentUntil === intent) chat.scrollTop = stick ? chat.scrollHeight : anchor.offsetTop - offset;
        }, {once:true});
      } finally {
        restoringScroll = wasRestoring;
      }
    } catch (error) {
      if (token === olderLoadToken && error.name !== 'AbortError') {
        (newer ? historyNewer : historyMore).textContent = t('history.loadFailedRetry');
      }
    } finally {
      if (token === olderLoadToken) {
        olderLoading = false; historyMore.disabled = false;
        historyNewer.disabled = false;
        if ((newer ? historyNewer : historyMore).textContent !== t('history.loadFailedRetry')) updateHistoryMore();
        if (loaded) scheduleHistoryFill();
      }
    }
  }

  let stateRetryTimer = null, stateRetryDelay = 1500;
  function stateLoadFailed(error) {
    const terminal = error.status >= 400 && error.status < 500;
    const message = t('error.chatLoad', { message: error.message });
    const preserveHistory = !!viewActions.pendingSelection();
    const retry = preserveHistory
      ? () => { void loadState().catch(stateLoadFailed); }
      : () => location.reload();
    messages.showLoadError(message, retry, {preserveHistory});
    if (!terminal) retryStateSoon();
  }
  function retryStateSoon() {
    if (stateRetryTimer) return;
    viewActions.status('notice', t('notice.reconnecting'));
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
        resolve(undefined);
      }
      observer.observe(chat);
      window.addEventListener('workbenchresize', check);
      document.addEventListener('visibilitychange', check);
      check();
    });
  }

  return Object.freeze({
    load: loadState, failed: stateLoadFailed, waitForChatVisible, revealEntry, returnCurrent,
    get preview() { return preview; },
    get readingOlder() { return !!historyPaging?.after; },
    get serverEpoch() { return serverEpoch; },
    get loading() { return loadingState; },
    get started() { return initialSnapshotStarted; },
    get version() { return historySync.version; },
    startSnapshot() { initialSnapshotStarted = true; },
    observeConnection:historySync.connection,
    acceptEvent(event) { return historySync.event(event, {loading:loadingState,currentSessionId:session.id()}); },
    invalidateSnapshot() { historySync.invalidate(); },
    noteUserMessage(entryId) {
      if (!preview && reading && entryId) {
        reading = {count:reading.count + 1, first:reading.first ?? entryId};
        updateHistoryMore();
      }
    },
    get restoringScroll() { return restoringScroll; },
    scroll, schedule,
  });
}
