import { apiAcknowledged, expectApiJson } from '../core/api-json.js';
import { t } from '../../shared/i18n.js';
import { createComposerDelivery } from './composer-delivery.js';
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

  const sessionDrafts = new Map();
  let messageQuote = null, pendingMentions = [];
  const composerMentions = PiUI.element('div', 'composer-mentions');
  composerMentions.hidden = true;
  input.before(composerMentions);
  function renderMentions() {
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
        pendingMentions.splice(index, 1);
        renderMentions();
        input.focus();
      };
      chip.append(icon, name, remove);
      composerMentions.append(chip);
    }
    placeMentions();
  }
  const quoteDrafts = new Map();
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
  function setMessageQuote(quote) {
    messageQuote = quote;
    const box = $("#messageQuote"); box.hidden = !quote; box.replaceChildren();
    if (!quote) return;
    const text = document.createElement('span'); text.textContent = plainPreview(quote.text);
    const cancel = PiUI.element('button','ui-icon'); cancel.type = 'button'; cancel.innerHTML = ICON.close; cancel.title = cancel.ariaLabel = t('chat.cancelQuote');
    cancel.onclick = () => setMessageQuote(null); box.append(text, cancel);

    if (quote.images?.length) box.append(attachmentStrip(quote.images));
  }

  function switchComposerSession(sessionId) {
    if (sessionId === session.id()) return;
    cancelVoice();
    closeMentions();
    if (session.id()) {
      if (messageQuote) quoteDrafts.set(session.id(), messageQuote); else quoteDrafts.delete(session.id());
      if (input.value || pendingMentions.length) sessionDrafts.set(session.id(), { text: input.value, mentions: [...pendingMentions] });
      else sessionDrafts.delete(session.id());
    }
    const draft = sessionDrafts.get(sessionId);
    input.value = draft?.text || "";
    attachments.activate(sessionId);
    pendingMentions = [...(draft?.mentions || [])];
    setMessageQuote(quoteDrafts.get(sessionId) || null);
    renderMentions();
    commands.close();
    resizeInput();
  }

  const composer = $(".composer");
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
    request,
    setStatus,
  });

  const voiceUI = PiVoiceInput.create({input, request, session});
  function cancelVoice(){voiceUI.cancel();}

  const delivery = createComposerDelivery({request, storageKey:outboxKey, session, messages, stream, setAIStatus, setStatus});

  async function send(text0) {
    if (session.archived() || !session.started() || session.loading() || session.switching()) return;
    if (delivery.busy()) return;
    if (session.streaming()) { setStatus('notice', t('chat.stopBeforeSend')); return; }
    let text = (typeof text0 === "string" ? text0 : input.value).trim();

    if (!text && !attachments.count() && !pendingMentions.length) return;
    const blocked = attachments.blocked();
    if (blocked) {
      setStatus(blocked === 'failed' ? 'error' : 'notice', t(blocked === 'failed' ? 'att.retryBeforeSend' : 'att.preparing'));
      return;
    }

    let extension = false;
    if (!messageQuote && !attachments.count() && !pendingMentions.length && text.startsWith("/")) {
      const route = commands.route(text);
      extension = route === "server";
      if (route === "builtin") {
        input.value = "";
        input.style.height = "auto";
        commands.close();
        return commands.runBuiltin(text);
      }
    }
    const quoteImages = messageQuote?.images || [];
    if (!extension && !session.model()) { setStatus('error', t('error.noModel')); return; }
    if (pendingMentions.length) {
      const prefix = pendingMentions.map(item => item.markdown).join(' ');
      text = text ? `${prefix} ${text}` : prefix;
    }
    if (messageQuote) text = PiChatQuote.format(messageQuote.text, quoteImages.length, text);
    const files = attachments.list().filter(item => item.kind === 'file').map(item => item.path);
    if (files.length) text = [text, ...files].filter(Boolean).join('\n');
    const images = [...quoteImages, ...attachments.list().filter(item => item.kind === 'image')]
      .map(({data, mimeType}) => ({data, mimeType}));
    const item = {id:randomId(), text, images, extension, sessionId:session.id(), timestamp:Date.now(), state:'sending'};
    delivery.track(item);
    setMessageQuote(null); quoteDrafts.delete(session.id());
    attachments.clear(); pendingMentions = []; renderMentions(); input.value = ''; resizeInput(); commands.close();
    await delivery.send(item);

  }
  async function stopReply() {
    const scope = dataScope();
    const markStopped = captureReplyStop();
    try {
      const response = await request('/api/abort', { method: 'POST' });
      await expectApiJson(response, {fallback:'chat.stopFailed', validate:apiAcknowledged});
      if (scope === dataScope()) { markStopped(); setStatus('notice', t('chat.stopped')); }
    } catch (error) { if (scope === dataScope()) setStatus('error', error.message); }
  }
  sendBtn.onclick = () => (session.streaming() ? stopReply() : send());
  input.addEventListener("keydown", (e) => {
    if (composingInput(e) || (e.key === "Enter" && enterCreatesNewline())) return;
    if (commands.handleKeydown(e)) return;
    if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); send(); }
  });
  input.addEventListener("input", () => {
    resizeInput();
    commands.onInput();
  });

  const mentionMenu = $('#mentionMenu');
  let mentionVersion = 0, mentionItems = [], mentionSelected = 0, mentionTimer, mentionEmptyTimer;
  function mentionQuery() {
    const end = input.selectionStart;
    if (end !== input.selectionEnd) return null;
    const before = input.value.slice(0, end);
    const match = /(?:^|\s)@([^\n@]*)$/.exec(before);
    return match ? {start:end - match[1].length - 1, end, query:match[1]} : null;
  }
  function closeMentions() { ++mentionVersion; clearTimeout(mentionTimer); clearTimeout(mentionEmptyTimer); mentionMenu.hidden = true; mentionItems = []; }
  function placeMentions() { if (!mentionMenu.hidden) placePanel(mentionMenu, $('.composer'), {above:true, matchWidth:true}); }
  function selectMention(entry, browse = false) {
    const q = mentionQuery(); if (!q) return closeMentions();
    if (entry.member) { input.setRangeText('@' + entry.name + ' ', q.start, q.end, 'end'); closeMentions(); input.focus(); resizeInput(); return; }
    if (browse) {
      input.setRangeText('@' + entry.relative + '/', q.start, q.end, 'end');
      input.focus(); updateMentions(); return;
    }
    const label = t(entry.directory ? 'mention.folderLabel' : 'mention.fileLabel', { path: entry.relative }).replace(/[\[\]\n]/g, '');
    const target = entry.path.replace(/%/g, '%25').replace(/</g, '%3C').replace(/>/g, '%3E');
    const markdown = `[${label}](<${target}>)`;
    if (!pendingMentions.some(item => item.path === entry.path)) {
      pendingMentions.push({ name: entry.name, path: entry.path, relative: entry.relative, directory: !!entry.directory, markdown });
    }
    input.setRangeText('', q.start, q.end, 'end');
    renderMentions();
    closeMentions(); input.focus(); resizeInput();
  }
  async function updateMentions() {
    const q = mentionQuery(); if (!q || session.archived()) return closeMentions();
    const version = ++mentionVersion, sessionId = session.id();
    commands.close(); mentionItems = []; mentionSelected = 0;
    try {
      const data = await mentions(q.query);
      if (version !== mentionVersion || sessionId !== session.id()) return;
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
    if (event.key === 'Backspace' && !composingInput(event) && mentionMenu.hidden && pendingMentions.length && input.selectionStart === 0 && input.selectionEnd === 0) {
      pendingMentions.pop();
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

  function restoreDraft({text, images}) {
    attachments.restoreImages(images);
    input.value = text || "";
    resizeInput();
  }

  function setStreaming(value) {
    sendBtn.textContent = value ? t('chat.stop') : t('chat.send');
    sendBtn.classList.toggle('stop', value);
  }

  return Object.freeze({
    closeCmds: commands.close, cancelVoice, loadCommands: commands.load, receiveUser:delivery.receiveUser, reconcileOutgoing:delivery.reconcile,
    restoreDraft, setStreaming, switchSession: switchComposerSession,
    updateInputDeviceSetting: inputKeyboard.update,
    receiveDelivery:delivery.receiveDelivery,
    hasDraft: () => Boolean(input.value.trim() || attachments.count() || pendingMentions.length),
    quote(value) { setMessageQuote(value); input.focus(); },
  });
}
