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
import { createComposerEmoji } from './composer-emoji.js';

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
    updateSteerButton();
    for (const [index, item] of pendingMentions.entries()) {
      const chip = PiUI.element('span', 'mention-chip composer-mention-chip');
      chip.title = PiUI.shortPath(item.path);
      const icon = PiUI.element('span', 'ui-icon');
      icon.innerHTML = item.directory ? ICON.folder : ICON.file;
      const name = PiUI.element('span', 'mention-chip-name', item.relative || item.name);
      const remove = PiUI.components.iconButton(t('common.remove'), {icon:ICON.close, size:'small', touch:true});
      remove.classList.add('mention-chip-remove');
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
    updateSteerButton();
    if (!quote) return;
    const text = document.createElement('span'); text.textContent = plainPreview(quote.text);
    const cancel = PiUI.components.iconButton(t('chat.cancelQuote'), {icon:ICON.close, touch:true});
    cancel.onclick = () => {
      if (!matchesDraft(target)) return;
      drafts.update(target, {quote:null});
      renderQuote();
    };
    box.append(text, cancel);

    if (quote.images?.length) box.append(attachmentStrip(quote.images));
  }

  function switchComposerSession(sessionId, workspaceId) {
    const target = {sessionId, workspaceId};
    if (activeDraft?.sessionId === sessionId && activeDraft.workspaceId === workspaceId) return false;
    cancelEdit();
    voiceUI.switchSession(sessionId);
    closeMentions();
    emoji.close();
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
  const steerBtn = $("#steer");
  const stopBtn = $("#stopReply");
  const sendHint = PiUI.components.notice();
  sendHint.id = 'composer-send-hint';
  sendHint.classList.add('composer-send-hint');
  composer.before(sendHint);
  let preparingSend = false;
  const queueDisplay = $("#queueDisplay");
  const queueStatus = $("#queueStatus");
  const resumeQueueBtn = /** @type {HTMLButtonElement} */ ($("#resumeQueue"));
  const discardBlockedQueueBtn = /** @type {HTMLButtonElement} */ ($("#discardBlockedQueueItem"));
  let runningSendMode = 'queue', queueState, resumingQueue = false;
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
    pickImageBtn: $("#pickImage"),
    pickFileBtn: $("#pickFile"),
    input,
    session,
    drafts,
    activeTarget:() => activeDraft,
    request,
    setStatus,
    onChange:updateSteerButton,
  });

  const voiceUI = PiVoiceInput.create({input, request, session});
  function suspendVoice(){voiceUI.switchSession(session.id());}

  const delivery = createComposerDelivery({
    request, storageKey:outboxKey, session, messages, stream, setAIStatus, setStatus,
    steerChanged, retainsSteer:item => drafts.read(item).steerId === item.id, onChanged:updateSteerButton,
    onBranchSent:actions.branchSent,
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
  const emoji = createComposerEmoji({input, trigger:$('#emoji'), menu:$('#emojiMenu'), panels, available,
    dismissMenus() { commands.close(); closeMentions(); }});
  function canSubmit() {
    if (!available() || delivery.busy()) return false;
    if (currentDraft().steerId) {
      setStatus('warning', t('chat.steerUnknown'));
      return false;
    }
    return true;
  }

  const liveSteering = () => !session.preview() && session.canSteer() && !!session.runId();
  function updateSteerButton() {
    const running = session.streaming() && !session.archived();
    const ready = available();
    const busy = ready && delivery.busy();
    const draft = currentDraft();
    const text = steeringText(draft);
    const hint = !ready || !running ? '' : busy ? 'msg.sending'
      : draft.steerId ? 'chat.steerUnknown' : !liveSteering() ? 'chat.steerUnavailable'
      : text === null ? 'chat.steerTextOnly' : !text ? 'chat.steerNeedsText' : '';
    const primarySteers = running && runningSendMode === 'steer';
    const supplement = primarySteers ? sendBtn : steerBtn;
    const regular = primarySteers ? steerBtn : sendBtn;
    steerBtn.hidden = !running;
    if (stopBtn) stopBtn.hidden = !running;
    const regularLabel = t(running ? 'chat.queueSend' : 'chat.send');
    const supplementLabel = t('chat.steer');
    if (regular.textContent !== regularLabel) regular.textContent = regularLabel;
    if (supplement.textContent !== supplementLabel) supplement.textContent = supplementLabel;
    regular.disabled = !ready || busy || preparingSend || !!draft.steerId ||
      !(draft.text.trim() || draft.mentions.length || draft.attachments.length) || (running && !!activeDraft?.editing);
    supplement.disabled = !running || !ready || !!hint;
    regular.setAttribute('aria-busy', String(busy || preparingSend));
    supplement.setAttribute('aria-busy', String(busy));
    const message = hint && !(hint === 'chat.steerUnknown' && canResolveSteer(activeDraft)) ? t(hint) : '';
    if (sendHint.textContent !== message) sendHint.textContent = message;
    sendHint.hidden = !message;
    supplement.title = hint ? t(hint) : supplementLabel;
    regular.removeAttribute('title');
    if (message) supplement.setAttribute('aria-describedby', sendHint.id);
    else supplement.removeAttribute('aria-describedby');
    regular.removeAttribute('aria-describedby');
    steerRecovery.hidden = !canResolveSteer(activeDraft);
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
    if (!liveSteering() || !canSubmit()) return;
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

  async function send(queued = false) {
    if ((!queued && session.streaming()) || !canSubmit()) return false;
    if (preparingSend) return false;
    const target = activeDraft;
    if (target.editing && queued) return setStatus('notice', t('chat.queueInvalid'));
    const before = currentDraft();
    if (before.attachments.some(item => item.state === 'deferred')) {
      preparingSend = true;
      updateSteerButton();
      try { await attachments.uploadDeferred(target, before.attachments); }
      finally { preparingSend = false; updateSteerButton(); }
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
  const sendPrimary = () => session.streaming() ? runningSendMode === 'steer' ? steer() : send(true) : send();
  sendBtn.onclick = () => void sendPrimary();
  steerBtn.onclick = () => void (runningSendMode === 'steer' ? send(true) : steer());
  if (stopBtn) stopBtn.onclick = () => void stopReply();

  function setQueue(value = null) {
    queueState = value;
    if (!queueDisplay || !resumeQueueBtn) return;
    queueDisplay.hidden = !value?.count || session.archived();
    queueStatus.textContent = !value?.count ? '' : t(value.paused ? 'chat.queuePaused' : 'chat.queueCount', {count:value.count});
    if (value?.error) queueStatus.textContent += ' · ' + formatUserError(value.error);
    resumeQueueBtn.hidden = !value?.paused;
    resumeQueueBtn.disabled = resumingQueue;
    if (discardBlockedQueueBtn) {
      discardBlockedQueueBtn.hidden = !value?.blockedId;
      discardBlockedQueueBtn.disabled = resumingQueue;
    }
  }
  async function changeQueue(discard = false) {
    if (!available() || resumingQueue) return;
    const target = activeDraft;
    const requestId = discard ? queueState?.blockedId : null;
    if (discard && !requestId) return;
    resumingQueue = true;
    setQueue(queueState);
    try {
      if (discard && !await PiUI.confirmText(t('chat.discardBlockedQueueConfirm'), {
        title:t('chat.discardBlockedQueueItem'), okText:t('chat.remove'), danger:true,
      })) return;
      if (!matchesDraft(target) || (discard && requestId !== queueState?.blockedId)) return;
      const before = queueState;
      const response = await request(discard ? '/api/queue/discard-blocked' : '/api/queue/resume', {
        method:'POST', headers:{'content-type':'application/json'}, body:JSON.stringify({sessionId:target.sessionId, requestId}),
      });
      const result = await expectApiJson(response, {validate:apiAcknowledged});
      if (matchesDraft(target) && queueState === before) setQueue(result.queue);
    } catch (error) {
      if (matchesDraft(target)) setStatus('error', error.message);
    } finally {
      resumingQueue = false;
      setQueue(queueState);
    }
  }
  if (resumeQueueBtn) resumeQueueBtn.onclick = () => void changeQueue();
  if (discardBlockedQueueBtn) discardBlockedQueueBtn.onclick = () => void changeQueue(true);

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
    closeCmds: commands.close, closeEmoji:emoji.close, suspendVoice, loadCommands: commands.load, updateSteerButton,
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
