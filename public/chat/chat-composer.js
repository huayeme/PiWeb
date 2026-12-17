import { apiAcknowledged, expectApiJson } from '../core/api-json.js';
import { formatUserError } from '../../shared/error-format.js';
import { t } from '../../shared/i18n.js';
import { createComposerDrafts, steeringText } from './composer-drafts.js';
import { createComposerDelivery } from './composer-delivery.js';
import { createComposerRecovery, readyImages } from './composer-recovery.js';
import { PiUI } from '../core/ui-common.js';
import { PiInputKeyboard } from '../core/input-keyboard.js';
import { PiChatQuote } from './chat-quote.js';
import { PiVoiceInput } from './voice-input.js';

import { attachmentStrip } from './message-attachments.js';
import { createComposerAttachments } from './composer-attachments.js';
import { createComposerCommands } from './composer-commands.js';

export function createChatComposer({stream, input, sendBtn, session, request, outboxKey, data, dataScope, capabilities,
  mentions, panels, messages, actions, randomId}) {
  const $ = selector => document.querySelector(selector);
  const {icons:ICON} = PiUI;
  const {place: placePanel, forget: forgetPanel} = panels;
  const inputKeyboard = PiInputKeyboard.create(input);
  const {enterCreatesNewline, composingInput} = inputKeyboard;
  const {status: setStatus, activity: setAIStatus, resize: resizeInput} = actions;
  const {captureReplyStop} = messages;

  const drafts = createComposerDrafts({
    key:outboxKey + ':drafts', warn:() => setStatus('warning', t('draft.storageLimited')),
  });
  let activeDraft = null, pendingDraftFocus = null;
  const matchesDraft = target => !!activeDraft && !!target &&
    target.sessionId === activeDraft.sessionId && target.workspaceId === activeDraft.workspaceId &&
    !!target.editing === !!activeDraft.editing;
  const currentDraft = () => drafts.read(activeDraft);
  const updateText = () => {
    const detached = drafts.updateText(activeDraft, input.value);
    if (detached) {
      drafts.flush();
      delivery.abandonSteer(activeDraft, detached);
    }
    updateSteerButton();
  };
  window.addEventListener('pagehide', drafts.flush);
  document.addEventListener('visibilitychange', () => { if (document.hidden) drafts.flush(); });
  const composerMentions = PiUI.element('div', 'composer-mentions');
  composerMentions.hidden = true;
  input.before(composerMentions);
  function renderMentions() {
    const target = activeDraft, {mentions:pendingMentions} = drafts.read(target);
    composerMentions.replaceChildren();
    composerMentions.hidden = !pendingMentions.length;
    for (const [index, item] of pendingMentions.entries()) {
      const chip = PiUI.element('span', 'mention-chip composer-mention-chip');
      chip.title = PiUI.shortPath(item.path);
      const icon = PiUI.element('span', 'ui-icon');
      icon.innerHTML = item.directory ? ICON.folder : ICON.file;
      const name = PiUI.element('span', 'mention-chip-name', item.relative || item.name);
      const remove = PiUI.element('button', 'mention-chip-remove');
      remove.type = 'button';
      remove.innerHTML = ICON.close;
      remove.title = remove.ariaLabel = t('common.remove');
      remove.onclick = () => {
        if (!matchesDraft(target)) return;
        drafts.update(target, {mentions:pendingMentions.filter((_, position) => position !== index)});
        renderMentions();
        input.focus();
      };
      chip.append(icon, name, remove);
      composerMentions.append(chip);
    }
    placeMentions();
    updateSteerButton();
  }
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
  function renderQuote() {
    const target = activeDraft, {quote} = drafts.read(target);
    const box = $("#messageQuote"); box.hidden = !quote; box.replaceChildren();
    if (!quote) { updateSteerButton(); return; }
    const text = document.createElement('span'); text.textContent = plainPreview(quote.text);
    const cancel = PiUI.element('button','ui-icon'); cancel.type = 'button'; cancel.innerHTML = ICON.close; cancel.title = cancel.ariaLabel = t('chat.cancelQuote');
    cancel.onclick = () => {
      if (!matchesDraft(target)) return;
      drafts.update(target, {quote:null});
      renderQuote();
    };
    box.append(text, cancel);

    if (quote.images?.length) box.append(attachmentStrip(quote.images));
    updateSteerButton();
  }

  function switchComposerSession(sessionId, workspaceId) {
    const target = {sessionId, workspaceId};
    if (activeDraft?.sessionId === sessionId && activeDraft.workspaceId === workspaceId) return false;
    cancelEdit();
    voiceUI.switchSession(sessionId);
    closeMentions();
    attachments.closeMenu();
    drafts.flush();
    activeDraft = target;
    setQueue();
    renderDraft();
    if (drafts.warnIncomplete(target)) setStatus('warning', t('draft.incomplete'));
    if (matchesDraft(pendingDraftFocus)) {
      pendingDraftFocus = null;
      return true;
    }
    return false;
  }

  function renderDraft() {
    input.value = currentDraft().text;
    attachments.render();
    renderQuote();
    renderMentions();
    commands.close();
    resizeInput();
    updateSteerButton();
  }

  const composer = $(".composer");
  const stopBtn = $("#stopReply");
  const queueDisplay = $("#queueDisplay");
  const queueToggle = /** @type {HTMLButtonElement|null} */ ($("#queueToggle"));
  const queueStatus = $("#queueStatus");
  const queueList = $("#queueList");
  const resumeQueueBtn = /** @type {HTMLButtonElement} */ ($("#resumeQueue"));
  const discardBlockedQueueBtn = /** @type {HTMLButtonElement} */ ($("#discardBlockedQueueItem"));
  let runningSendMode = 'queue', queueState, resumingQueue = false, queueExpanded = true;
  const steerRecovery = $("#steerRecovery");
  const commands = createComposerCommands({
    input,
    cmdEl: $("#cmdMenu"),
    composer,
    session,
    request,
    data,
    dataScope,
    capabilities,
    panels,
    actions,
  });
  const attachments = createComposerAttachments({
    composer,
    attsEl: $("#atts"),
    imgInput: $("#imgInput"),
    fileInput: $("#fileInput"),
    attachTrigger: $("#attachTrigger"),
    attachMenu: $("#attachMenu"),
    pickImageBtn: $("#pickImage"),
    pickFileBtn: $("#pickFile"),
    input,
    session,
    drafts,
    activeTarget:() => activeDraft,
    request,
    setStatus,
    panels,
    dismissMenus() { commands.close(); closeMentions(); actions.closeModel?.(); },
    onChanged:() => updateSteerButton(),
  });

  const voiceUI = PiVoiceInput.create({input, request, session});
  function suspendVoice(){voiceUI.switchSession(session.id());}

  const delivery = createComposerDelivery({
    request, storageKey:outboxKey, session, messages, stream, setAIStatus, setStatus,
    steerChanged, retainsSteer:item => drafts.read(item).steerId === item.id, onChanged:updateSteerButton,
    onBranchSent:actions.branchSent,
    onFailed(item) {
      setStatus('error', item.error ? `${t('msg.sendFailed')} · ${formatUserError(item.error)}` : t('msg.sendFailed'));
      if (!activeDraft || item.sessionId !== activeDraft.sessionId || item.workspaceId !== activeDraft.workspaceId) return;
      const draft = currentDraft();
      if (!draft.text.trim() && !draft.attachments.length && !draft.mentions.length && !draft.quote && (item.text || item.images?.length)) {
        drafts.update(activeDraft, {text: item.text || '', attachments: readyImages(item.images || [])});
        renderDraft();
      }
    },
  });
  const recovery = createComposerRecovery({drafts, delivery});

  function steerChanged(item) {
    const settled = drafts.settleSteer(item);
    if (!matchesDraft(item)) return;
    if (settled && (item.state === 'accepted' || item.state === 'handled')) {
      input.value = currentDraft().text;
      resizeInput();
    }
    if (item.state === 'failed') setStatus('error', item.error || t('error.sendFailed'));
  }

  function reconcileSteer(requestId, state, error) {
    if (!requestId || requestId !== currentDraft().steerId) return;
    steerChanged({...activeDraft, id:requestId, state, error});
    updateSteerButton();
  }

  const available = () => !!activeDraft?.sessionId && !!activeDraft.workspaceId &&
    !session.archived() && session.started() && !session.loading() && !session.switching();
  function canSubmit() {
    if (!available() || delivery.busy()) return false;
    if (currentDraft().steerId) {
      setStatus('warning', t('chat.steerUnknown'));
      return false;
    }
    return true;
  }

  function canSteerDraft() {
    const running = session.streaming() && !session.archived();
    const live = !session.preview() && session.canSteer() && !!session.runId();
    const draft = currentDraft();
    const text = draft.text.trim();
    return running && live && !!text && !text.startsWith('/') && !draft.attachments.length &&
      !draft.mentions.length && !draft.quote && !delivery.busy() && !draft.steerId;
  }

  function updateSteerButton() {
    const running = session.streaming() && !session.archived();
    const draft = currentDraft();
    const hasDraft = !!draft.text.trim() || draft.attachments.length > 0 || draft.mentions.length > 0;
    const primary = runningSendMode === 'steer' && canSteerDraft() ? 'chat.steer' : 'chat.queueSend';
    sendBtn.hidden = running && !hasDraft;
    if (stopBtn) stopBtn.hidden = !running;
    sendBtn.textContent = t(running ? primary : 'chat.send');
    steerRecovery.hidden = !canResolveSteer(activeDraft);
    renderQueue();
  }

  function canResolveSteer(target) {
    const id = drafts.read(target).steerId;
    return !!id && delivery.canAbandonSteer(target, id);
  }

  function resolveUncertainSteer(target, discardText = false) {
    const id = drafts.read(target).steerId;
    if (!id || !delivery.abandonSteer(target, id) || !drafts.releaseSteer(target, id, discardText)) return false;
    if (matchesDraft(target)) renderDraft();
    return true;
  }

  async function steer() {
    const runId = session.runId();
    if (session.preview() || !session.canSteer() || !runId || !canSubmit()) return;
    const text = steeringText(currentDraft());
    if (text === null) return setStatus('notice', t('chat.steerTextOnly'));
    if (!text) return;
    const target = activeDraft;
    const item = {id:randomId(), text, images:[], steer:true, runId, ...target, timestamp:Date.now(), state:'sending'};
    if (!drafts.beginSteer(target, item.id)) return;
    delivery.track(item, undefined, voiceUI.releaseOnSend());
    commands.close();
    closeMentions();
    await delivery.send(item);
    updateSteerButton();
  }

  let preparingSend = false;
  async function send(queued = false) {
    if ((!queued && session.streaming()) || !canSubmit()) return false;
    if (preparingSend) return false;
    const target = activeDraft;
    if (target.editing && queued) return setStatus('notice', t('chat.queueInvalid'));
    const before = currentDraft();
    if (before.attachments.some(item => item.state === 'deferred')) {
      preparingSend = true;
      try { await attachments.uploadDeferred(target, before.attachments); }
      finally { preparingSend = false; }
      if (!matchesDraft(target) || !canSubmit() || (!queued && session.streaming())) return false;
      const after = currentDraft();
      if (after.text !== before.text || after.quote !== before.quote || after.mentions !== before.mentions ||
          after.attachments.length !== before.attachments.length) {
        return setStatus('notice', t('att.draftChanged'));
      }
    }
    const draft = currentDraft();
    const {text:raw, quote:messageQuote, mentions:pendingMentions, attachments:items} = draft;
    let text = raw.trim();
    if (!text && !items.length && !pendingMentions.length) return false;
    const blocked = items.find(item => item.state !== 'ready')?.state;
    if (blocked) {
      setStatus(blocked === 'failed' ? 'error' : 'notice', t(blocked === 'failed' ? 'att.retryBeforeSend' : 'att.preparing'));
      return;
    }

    let extension = false;
    if (text.startsWith("/")) {
      const route = commands.route(text);
      if (queued && route !== 'send') return setStatus('notice', t('chat.queueInvalid'));
      if (route !== 'send' && (target.editing || messageQuote || items.length || pendingMentions.length)) {
        return setStatus('notice', t('cmd.noAttachments'));
      }
      extension = route === "server";
      if (route === "builtin") {
        drafts.updateText(activeDraft, '');
        drafts.flush();
        input.value = '';
        input.style.height = "auto";
        commands.close();
        return commands.runBuiltin(text);
      }
    }
    const quoteImages = messageQuote?.images || [];
    if (!extension && !queued && !session.model()) { setStatus('error', t('error.noModel')); return; }
    if (pendingMentions.length) {
      const prefix = pendingMentions.map(item => item.markdown).join(' ');
      text = text ? `${prefix} ${text}` : prefix;
    }
    if (messageQuote) text = PiChatQuote.format(messageQuote.text, quoteImages.length, text);
    const files = items.filter(item => item.kind === 'file').map(item => item.path);
    if (files.length) text = [text, ...files].filter(Boolean).join('\n');
    const images = [...quoteImages, ...items.filter(item => item.kind === 'image')]
      .map(({data, mimeType}) => ({data, mimeType}));
    const preview = session.preview();
    const item = {id:randomId(), text, images, extension,
      ...(files.length ? {files} : {}),
      ...(queued ? {queue:true, runId:session.runId() ?? undefined} : {}),
      ...(target.editing ? {editEntryId:target.entryId, serverEpoch:session.serverEpoch()} :
        preview ? {branchLeafId:preview.leafId, serverEpoch:preview.serverEpoch} : {}),
      sessionId:target.sessionId, workspaceId:target.workspaceId, timestamp:Date.now(), state:'sending'};
    delivery.track(item, () => { if (target.editing) cancelEdit(); else drafts.discard(target); }, voiceUI.releaseOnSend());
    renderDraft();
    await delivery.send(item);
    updateSteerButton();
    return true;
  }
  async function stopReply() {
    const scope = dataScope();
    const runId = session.runId();
    if (!runId) return setStatus('notice', t('error.runChanged'));
    const markStopped = captureReplyStop();
    const sameReply = () => {
      const currentRunId = session.runId();
      return scope === dataScope() && (!currentRunId || currentRunId === runId);
    };
    try {
      const response = await request('/api/abort', {method:'POST', headers:{'x-run-id':runId}});
      await expectApiJson(response, {fallback:'chat.stopFailed', validate:apiAcknowledged});
      if (sameReply()) { markStopped(); setStatus('notice', t('chat.stopped')); }
    } catch (error) { if (sameReply()) setStatus('error', error.message); }
  }
  const sendPrimary = () => session.streaming() ? (runningSendMode === 'steer' && canSteerDraft() ? steer() : send(true)) : send();
  sendBtn.onclick = () => void sendPrimary();
  if (stopBtn) stopBtn.onclick = () => void stopReply();

  function renderQueue() {
    if (!queueDisplay || !resumeQueueBtn) return;
    const value = queueState;
    const items = Array.isArray(value?.items) ? value.items : [];
    const count = value?.count || items.length;
    const visible = count > 0 && !session.archived();
    queueDisplay.hidden = !visible;
    if (!visible) {
      queueList?.replaceChildren();
      return;
    }
    queueStatus.textContent = t(value.paused ? 'chat.queuePaused' : 'chat.queueCount', {count});
    if (value.error && !items.some(item => item.blocked)) queueStatus.textContent += ' · ' + formatUserError(value.error);
    resumeQueueBtn.hidden = !value.paused;
    resumeQueueBtn.disabled = resumingQueue;
    if (discardBlockedQueueBtn) {
      discardBlockedQueueBtn.hidden = !value.blockedId;
      discardBlockedQueueBtn.disabled = resumingQueue;
    }
    if (queueToggle) queueToggle.setAttribute('aria-expanded', String(queueExpanded));
    if (!queueList) return;
    queueList.hidden = !queueExpanded || !items.length;
    queueList.replaceChildren();
    if (!queueExpanded || !items.length) return;
    const canSteerNow = session.streaming() && !session.archived() && !session.preview() &&
      session.canSteer() && !!session.runId();
    for (const [index, item] of items.entries()) {
      const row = PiUI.element('div', 'queue-item');
      if (item.blocked) row.dataset.blocked = 'true';
      const copy = PiUI.element('div', 'queue-item-copy');
      const line = PiUI.element('div', 'queue-item-line');
      line.append(PiUI.element('span', 'queue-item-index', String(index + 1)));
      if (item.text) {
        const preview = PiUI.element('span', 'queue-item-text', item.text.replace(/\s+/g, ' '));
        preview.title = item.text;
        line.append(preview);
      }
      if (item.imageCount) line.append(PiUI.element('span', 'queue-item-tag', t('chat.queueImages', {count:item.imageCount})));
      if (item.fileCount) line.append(PiUI.element('span', 'queue-item-tag', t('chat.queueFiles', {count:item.fileCount})));
      copy.append(line);
      if (item.blocked && value.error) {
        copy.append(PiUI.element('div', 'queue-item-error', formatUserError(value.error)));
      }
      const rowActions = PiUI.element('div', 'queue-item-actions');
      if (item.canSteer && canSteerNow) {
        const steerItemBtn = PiUI.element('button', 'queue-item-steer', t('chat.steer'));
        steerItemBtn.type = 'button';
        steerItemBtn.title = t('chat.queueSteer');
        steerItemBtn.disabled = resumingQueue;
        steerItemBtn.onclick = () => void mutateQueue('steer', item.requestId);
        rowActions.append(steerItemBtn);
      }
      const removeBtn = PiUI.element('button', 'queue-item-remove');
      removeBtn.type = 'button';
      removeBtn.innerHTML = ICON.close;
      removeBtn.title = removeBtn.ariaLabel = t('chat.queueRemove');
      removeBtn.disabled = resumingQueue;
      removeBtn.onclick = () => void mutateQueue('remove', item.requestId);
      rowActions.append(removeBtn);
      row.append(copy, rowActions);
      queueList.append(row);
    }
  }

  function setQueue(value = null) {
    queueState = value;
    renderQueue();
  }

  async function mutateQueue(action, requestId = null) {
    if (!available() || resumingQueue) return;
    const target = activeDraft;
    if (action !== 'resume' && !requestId) return;
    resumingQueue = true;
    renderQueue();
    try {
      if (action === 'discard-blocked' && !await PiUI.confirmText(t('chat.discardBlockedQueueConfirm'), {
        title:t('chat.discardBlockedQueueItem'), okText:t('chat.remove'), danger:true,
      })) return;
      if (!matchesDraft(target) || (action === 'discard-blocked' && requestId !== queueState?.blockedId)) return;
      const before = queueState;
      const endpoint = {
        resume: '/api/queue/resume',
        'discard-blocked': '/api/queue/discard-blocked',
        remove: '/api/queue/remove',
        steer: '/api/queue/steer',
      }[action];
      const payload = {
        sessionId: target.sessionId,
        ...(requestId ? {requestId} : {}),
        ...(action === 'steer' && session.runId() ? {runId:session.runId()} : {}),
      };
      const response = await request(endpoint, {
        method:'POST', headers:{'content-type':'application/json'}, body:JSON.stringify(payload),
      });
      const result = await expectApiJson(response, {validate:apiAcknowledged});
      if (matchesDraft(target) && queueState === before) setQueue(result.queue);
    } catch (error) {
      if (matchesDraft(target)) setStatus('error', error.message);
    } finally {
      resumingQueue = false;
      renderQueue();
    }
  }
  if (queueToggle) queueToggle.onclick = () => { queueExpanded = !queueExpanded; renderQueue(); };
  if (resumeQueueBtn) resumeQueueBtn.onclick = () => void mutateQueue('resume');
  if (discardBlockedQueueBtn) discardBlockedQueueBtn.onclick = () => void mutateQueue('discard-blocked', queueState?.blockedId);

  function cancelEdit() {
    if (!activeDraft?.editing) return;
    const {sessionId, workspaceId} = activeDraft;
    drafts.discard(activeDraft);
    activeDraft = {sessionId, workspaceId};
    $('#editingPrompt').hidden = true;
    renderDraft();
  }
  if ($('#cancelPromptEdit')) $('#cancelPromptEdit').onclick = () => { cancelEdit(); input.focus(); };

  function editPrompt({entryId, text, quote, images}) {
    if (!available() || session.streaming() || !entryId) return;
    if (activeDraft.editing) cancelEdit();
    activeDraft = {...activeDraft, editing:true, entryId};
    drafts.update(activeDraft, {text, quote, attachments:readyImages(images)});
    $('#editingPrompt').hidden = false;
    renderDraft();
    input.focus();
  }
  function resolveCurrentSteer(discardText) {
    if (session.loading() || session.switching()) return;
    if (resolveUncertainSteer(activeDraft, discardText) && !session.archived()) input.focus();
  }
  $("#keepSteerDraft").onclick = () => resolveCurrentSteer(false);
  $("#discardSteerDraft").onclick = () => resolveCurrentSteer(true);
  input.addEventListener("keydown", (e) => {
    if (composingInput(e) || (e.key === "Enter" && enterCreatesNewline())) return;
    if (!session.streaming() && commands.handleKeydown(e)) return;
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      void sendPrimary();
    }
  });
  input.addEventListener("input", () => {
    resizeInput();
    updateText();
    if (!session.streaming()) commands.onInput();
  });

  const mentionMenu = $('#mentionMenu');
  let mentionVersion = 0, mentionItems = [], mentionSelected = 0, mentionTimer, mentionEmptyTimer;
  function mentionQuery() {
    if (session.streaming()) return null;
    const end = input.selectionStart;
    if (end !== input.selectionEnd) return null;
    const before = input.value.slice(0, end);
    const match = /(?:^|\s)@([^\n@]*)$/.exec(before);
    return match ? {start:end - match[1].length - 1, end, query:match[1]} : null;
  }
  function closeMentions() {
    ++mentionVersion;
    clearTimeout(mentionTimer);
    clearTimeout(mentionEmptyTimer);
    forgetPanel(mentionMenu);
    mentionMenu.hidden = true;
    mentionItems = [];
  }
  function placeMentions() { if (!mentionMenu.hidden) placePanel(mentionMenu, $('.composer'), {above:true, matchWidth:true}); }
  function selectMention(entry, browse = false) {
    const q = mentionQuery(); if (!q) return closeMentions();
    if (entry.member) {
      input.setRangeText('@' + entry.name + ' ', q.start, q.end, 'end');
      updateText();
      closeMentions(); input.focus(); resizeInput(); return;
    }
    if (browse) {
      input.setRangeText('@' + entry.relative + '/', q.start, q.end, 'end');
      updateText();
      input.focus(); updateMentions(); return;
    }
    const label = t(entry.directory ? 'mention.folderLabel' : 'mention.fileLabel', { path: entry.relative }).replace(/[\[\]\n]/g, '');
    const target = entry.path.replace(/%/g, '%25').replace(/</g, '%3C').replace(/>/g, '%3E');
    const markdown = `[${label}](<${target}>)`;
    const pendingMentions = currentDraft().mentions;
    if (!pendingMentions.some(item => item.path === entry.path)) drafts.update(activeDraft, {mentions:[
      ...pendingMentions, {name:entry.name, path:entry.path, relative:entry.relative, directory:!!entry.directory, markdown},
    ]});
    input.setRangeText('', q.start, q.end, 'end');
    updateText();
    renderMentions();
    closeMentions(); input.focus(); resizeInput();
  }
  async function updateMentions() {
    const q = mentionQuery(); if (!q || session.archived()) return closeMentions();
    const version = ++mentionVersion, target = activeDraft;
    commands.close(); mentionItems = []; mentionSelected = 0;
    try {
      const data = await mentions(q.query);
      if (version !== mentionVersion || target !== activeDraft) return;
      mentionItems = data.entries || [];
      if (!mentionItems.length) {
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
      const setMentionSelected = index => {
        if (index === mentionSelected) return;
        mentionSelected = index;
        mentionMenu.querySelectorAll('[role=option]').forEach((btn, idx) => btn.setAttribute('aria-selected', String(idx === mentionSelected)));
      };
      for (const [i, entry] of mentionItems.entries()) {
        const row = document.createElement('div'); row.className = 'mention-row';
        row.addEventListener('pointerenter', () => setMentionSelected(i));
        const button = document.createElement('button'); button.type = 'button'; button.className = 'item'; button.role = 'option';
        const icon = PiUI.element('span', 'ui-icon');
        icon.innerHTML = entry.member ? PiUI.icons.user : (entry.directory ? PiUI.icons.folder : PiUI.icons.file);
        const name = PiUI.element('span', 'mention-name', entry.name);
        button.append(icon, name);
        button.title = entry.relative || entry.name; button.onclick = () => selectMention(entry);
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
    const pendingMentions = currentDraft().mentions;
    if (event.key === 'Backspace' && !composingInput(event) && mentionMenu.hidden && pendingMentions.length && input.selectionStart === 0 && input.selectionEnd === 0) {
      drafts.update(activeDraft, {mentions:pendingMentions.slice(0, -1)});
      renderMentions();
      return;
    }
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

  function seedDraft(target, {text, images}) {
    if (drafts.read(target).modified) return false;
    if (!drafts.update(target, {text, attachments:readyImages(images)})) return false;
    pendingDraftFocus = target;
    drafts.flush();
    return true;
  }

  function recoverDraft(source, target, choice) {
    if (!available() || !matchesDraft(target) || target.sessionId !== session.id() ||
      target.workspaceId !== session.workspaceId() || input.value || !recovery.move(source, target, choice)) return false;
    renderDraft();
    if (currentDraft().incomplete) setStatus('warning', t('draft.incomplete'));
    input.focus();
    return true;
  }

  function setStreaming(value) {
    if (value) { commands.close(); closeMentions(); }
    updateSteerButton();
  }

  return Object.freeze({
    closeCmds: commands.close, closeAttach:attachments.closeMenu, suspendVoice, loadCommands: commands.load, updateSteerButton,
    seedDraft, recoverableDrafts:recovery.choices, recoverDraft,
    seedCurrentDraft(target, draft) {
      if (!matchesDraft(target) || !seedDraft(target, draft)) return false;
      pendingDraftFocus = null;
      renderDraft();
      input.focus();
      return true;
    },
    setStreaming, switchSession: switchComposerSession,
    setQueue,
    editPrompt,
    updateRunningSendMode(value) {
      runningSendMode = value === 'steer' ? 'steer' : 'queue';
      updateSteerButton();
    },
    updateInputDeviceSetting: inputKeyboard.update,
    updateImageAutoResize: attachments.updateImageAutoResize,
    updateUploadMode: attachments.updateUploadMode,
    receiveUser(message, paint = true) {
      delivery.receiveUser(message, paint);
      reconcileSteer(message.requestId, 'accepted');
    },
    receiveDelivery(receipt, sessionId) {
      if (!delivery.receiveDelivery(receipt, sessionId) && sessionId === activeDraft?.sessionId && receipt.steer) {
        reconcileSteer(receipt.requestId, receipt.status, receipt.error);
      }
    },
    reconcileOutgoing(messages, receipts = [], streaming = false) {
      delivery.reconcile(messages, receipts, streaming);
      const id = currentDraft().steerId;
      if (!id) return;
      if (messages.some(message => message.requestId === id)) reconcileSteer(id, 'accepted');
      else {
        const receipt = receipts.find(receipt => receipt.requestId === id && receipt.steer);
        if (receipt && ['accepted', 'handled', 'failed'].includes(receipt.status)) reconcileSteer(id, receipt.status, receipt.error);
      }
    },
    openThinking() {
      if (session.archived() || session.streaming() || session.loading() || session.switching()) return;
      return commands.runBuiltin('/thinking', {fromThinkingButton:true});
    },
    listDrafts:workspaceId => [...delivery.pending(workspaceId), ...drafts.list(workspaceId)],
    clearDrafts() {
      cancelEdit();
      voiceUI.clear();
      activeDraft = pendingDraftFocus = null;
      drafts.clear();
      delivery.clear();
      closeMentions();
      renderDraft();
    },
    quote(value) {
      if (!available()) return;
      drafts.update(activeDraft, {quote:value});
      renderQuote();
      input.focus();
    },
  });
}
