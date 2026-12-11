import { t } from '../../shared/i18n.js';
import { PiChatHistorySync } from '../core/chat-history-sync.js';
import { PiData } from '../core/app-data.js';
import { PiUI } from '../core/ui-common.js';
import { PiChatRules } from '../../shared/chat-rules.js';

export function isChatHidden(chat) {
  return document.hidden || !!chat.closest('[hidden]') || !!window.frameElement?.closest('[hidden]');
}

// Owns snapshot ordering, history paging, and the viewport's position across history changes.
export function createChatHistory({chat, stream, sendBtn, session, appData, chatPanelId, messages, traceChat, viewActions}) {
  const chatPaintHidden = () => isChatHidden(chat);
  const historySync = PiChatHistorySync.create();
  let loadingState = true, initialSnapshotStarted = false;
  let treeBrowsing = false;
  let treeViewLeaf = null;

  const atBottom = () => chat.scrollHeight - chat.scrollTop - chat.clientHeight < 60;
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
  function savePosition() {
    if (!session.id() || leavingPage || pendingPositionRestore || restoringScroll || loadingState || treeBrowsing || !chat.clientHeight || chatPaintHidden()) return;
    const messages = [...stream.querySelectorAll('.msg')];
    const index = messages.findIndex(element => element.offsetTop + element.offsetHeight > chat.scrollTop);
    const anchor = messages[index];
    sessionStorage.setItem(scrollKey(session.id()), JSON.stringify({version:2,top:chat.scrollTop,bottom:stick,index,entryId:anchor?.dataset.entryId,offset:anchor ? chat.scrollTop-anchor.offsetTop : 0}));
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

      if (session.id()) {
        const events = historySync.drain(version);
        for (const event of events) viewActions.receiveEvent(event);
        if (!historySync.current(version)) return;
      }
      traceChat('reload-error',{durationMs:performance.now()-traceStarted,version});
      if (e.name === 'AbortError') return;
      throw e;
    }
    if (version !== historySync.version) return;
    traceChat('snapshot-read',{version,sequence:s.sequence || 0,durationMs:performance.now()-traceStarted,rows:s.messages.length});
    viewActions.observeSnapshot(s);

    const fingerprint = PiData.fingerprint({...s,sequence:undefined,log:undefined});
    const reconciliation = historySync.snapshot(version, s, {
      reason:view.reason, fingerprint, streaming:session.streaming(), preview:treeBrowsing, currentSessionId:session.id(),
    });
    if (reconciliation.unchanged) {
      loadingState = false;
      const events = historySync.drain(version);
      for (const event of events) viewActions.receiveEvent(event);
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

    treeViewLeaf = s.viewLeafId ?? s.leafId;

    viewActions.selectSnapshot(s);

    restoringScroll = true;
    stick = !savedPosition || !!savedPosition.bottom;

    messages.replaceHistory(s);
    viewActions.afterMessages(s);
    if (!s.messages.length) messages.showEmpty();

    loadingState = false;
    document.body.classList.remove('chat-loading');
    sendBtn.disabled = false;
    const events = historySync.drain(version);
    for (const event of events) viewActions.receiveEvent(event);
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
    if (!document.body.classList.contains('app-booting')) viewActions.refreshSessions();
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
    const token = ++olderLoadToken, version = historySync.version, sessionId = session.id();
    let loaded = false;
    try {
      const params = new URLSearchParams({rounds:String(rounds), before:historyPaging.before});
      const page = await appData.read('state', {scope:chatPanelId + ':older', url:'/api/state?' + params});
      if (token !== olderLoadToken || version !== historySync.version || page.sessionId !== sessionId || sessionId !== session.id()) return;
      const existing = [...stream.children];
      const anchor = existing.find(el => el.offsetTop + el.offsetHeight > chat.scrollTop) || existing[0];
      const offset = anchor ? anchor.offsetTop - chat.scrollTop : 0;
      const wasRestoring = restoringScroll;
      restoringScroll = true;
      try {
        messages.prependHistory(page);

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
        restoringScroll = wasRestoring;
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

  let stateRetryTimer = null, stateRetryDelay = 1500;
  function stateLoadFailed(error) {
    const terminal = error.status >= 400 && error.status < 500;
    const message = t('error.chatLoad', { message: error.message });
    messages.showLoadError(message, () => location.reload());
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
        resolve();
      }
      observer.observe(chat);
      window.addEventListener('workbenchresize', check);
      document.addEventListener('visibilitychange', check);
      check();
    });
  }

  return Object.freeze({
    load: loadState, failed: stateLoadFailed, waitForChatVisible,
    get loading() { return loadingState; },
    get started() { return initialSnapshotStarted; },
    get browsing() { return treeBrowsing; },
    get leaf() { return treeViewLeaf; },
    get version() { return historySync.version; },
    startSnapshot() { initialSnapshotStarted = true; },
    acceptEvent(event) { return historySync.event(event, {loading:loadingState,currentSessionId:session.id()}); },
    invalidateSnapshot() { historySync.invalidate(); },
    follow(value) { stick = value; },
    get restoringScroll() { return restoringScroll; },
    scroll, schedule,
  });
}
