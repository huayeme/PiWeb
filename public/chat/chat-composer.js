import { apiAcknowledged, expectApiJson, readApiJson } from '../core/api-json.js';
import { t } from '../../shared/i18n.js';
import { PiChatOutbox } from '../core/chat-outbox.js';
import { PiUI } from '../core/ui-common.js';
import { PiInputKeyboard } from '../core/input-keyboard.js';
import { PiChatRules } from '../../shared/chat-rules.js';
import { PiChatQuote } from './chat-quote.js';
import { PiVoiceInput } from './voice-input.js';

import { attachmentStrip } from './chat-messages.js';

// Owns the input, per-session drafts, and optimistic delivery until messages are acknowledged.
export function createChatComposer({stream, input, sendBtn, session, request, data, dataScope, capabilities,
  mentions, panels, messages, actions, randomId}) {
  const $ = selector => document.querySelector(selector);
  const {icons:ICON,escape:esc} = PiUI;
  const {place: placePanel, forget: forgetPanel} = panels;
  const inputKeyboard = PiInputKeyboard.create(input);
  const {enterCreatesNewline, composingInput} = inputKeyboard;
  const {status: setStatus, activity: setAIStatus, resize: resizeInput} = actions;
  const {addUser, captureReplyStop} = messages;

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
  // The pending quote keeps the original markdown for the message it becomes; the strip above the
  // composer is a one-line preview, so it shows the words instead of **markers**.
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
      if (input.value || pending.length || pendingMentions.length) sessionDrafts.set(session.id(), { text: input.value, images: [...pending], mentions: [...pendingMentions] });
      else sessionDrafts.delete(session.id());
    }
    const draft = sessionDrafts.get(sessionId);
    input.value = draft?.text || "";
    pending = [...(draft?.images || [])];
    pendingMentions = [...(draft?.mentions || [])];
    setMessageQuote(quoteDrafts.get(sessionId) || null);
    renderAtts();
    renderMentions();
    closeCmds();
    resizeInput();
  }

  const EMOJI = ["😀", "😄", "😁", "😆", "😅", "🤣", "😊", "🙂", "😉", "😍", "🤔", "🤨", "😐", "😴", "😮", "😢", "😭", "😤", "😡", "🥳", "😎", "🤯", "🙏", "👍", "👎", "👌", "✌️", "🤝", "💪", "👀", "🧠", "🔥", "✨", "🎉", "❤️", "💔", "✅", "❌", "⚠️", "❓", "💡", "📌", "🚀", "🐛", "📎", "🖼️", "📝", "⏰"];
  function renderEmojiMenu() {
    const menu = $("#emojiMenu");
    menu.innerHTML = "";
    for (const e of EMOJI) {
      const b = document.createElement("button");
      b.type = "button";
      b.textContent = e;
      b.onclick = () => { insertAt(input, e); closeEmoji(); input.focus(); };
      menu.appendChild(b);
    }
  }
  const closeEmoji = () => { forgetPanel($("#emojiMenu")); $("#emojiPicker").classList.remove("open"); };
  $("#emoji").onclick = (e) => {
    e.stopPropagation();
    const on = $("#emojiPicker").classList.toggle("open");
    if (on) { actions.closeModel(); placePanel($("#emojiMenu"), $(".composer"), { above: true }); }
    else forgetPanel($("#emojiMenu"));
  };

  function insertAt(el, s) {
    const a = el.selectionStart ?? el.value.length, b = el.selectionEnd ?? a;
    el.setRangeText(s, a, b, "end");
    el.dispatchEvent(new Event("input"));
  }
  renderEmojiMenu();

  let CMDS = [], cmdOpen = false, cmdSel = 0, cmdFiltered = [];
  const cmdEl = $("#cmdMenu");

  const SOURCE_LABEL = { builtin: t('cmd.source.builtin'), extension: t('cmd.source.extension'), skill: t('cmd.source.skill'), prompt: t('cmd.source.prompt') };

  const THINK_LEVELS = PiChatRules.thinkingLevels;

  async function loadCommands() {
    if (!capabilities.commands) { CMDS = []; return; }
    try { CMDS = (await data.read('commands', {scope:dataScope()})).commands || []; }
    catch (error) { if (error.name !== 'AbortError') CMDS = []; }
  }

  function matchCmds(q) {
    const s = q.toLowerCase();
    const hit = q ? CMDS.filter((c) => c.name.toLowerCase().includes(s)) : CMDS;
    return hit.slice(0, 60);
  }

  // An uploaded file arrives as an absolute path, which starts with "/" like a command but
  // ends in folders: a path is text to send, never a command to complete or run.
  const isPathToken = token => token.includes('/');
  function cmdQuery() {
    const v = input.value, c = input.selectionStart ?? 0;
    if (c !== (input.selectionEnd ?? c)) return null;
    const before = v.slice(0, c);
    if (!before.startsWith("/")) return null;
    const first = before.split(/\s/)[0];
    if (first !== before || isPathToken(first.slice(1))) return null;
    return { q: before.slice(1), len: before.length };
  }

  function renderCmds() {
    const q = cmdQuery();
    if (!q) return closeCmds();
    cmdFiltered = matchCmds(q.q);
    cmdSel = Math.min(cmdSel, Math.max(0, cmdFiltered.length - 1));
    cmdEl.innerHTML = "";
    if (!cmdFiltered.length) {
      const d = document.createElement("div");
      d.className = "none";
      d.textContent = q.q ? t('cmd.noSuch', { q: q.q }) : t('cmd.none');
      cmdEl.appendChild(d);
    } else {
      cmdFiltered.forEach((c, i) => {
        const b = document.createElement("button");
        b.type = "button";
        b.className = "item" + (i === cmdSel ? " sel" : "");
        b.setAttribute("role", "option");
        b.innerHTML = `<span class="cmd">/${esc(c.name)}${c.argumentHint ? ` <span class="hint">${esc(c.argumentHint)}</span>` : ""}</span>` +
          `<span class="label">${esc(c.description || "")}</span>` +
          `<span class="src">${SOURCE_LABEL[c.source] || ""}</span>`;
        b.onmousedown = (e) => e.preventDefault();
        b.onclick = () => pickCmd(i, true);
        cmdEl.appendChild(b);
      });
    }
    cmdEl.hidden = false;
    placePanel(cmdEl, $(".composer"), { above: true, matchWidth: true });
    cmdOpen = true;
    const sel = cmdEl.querySelector(".item.sel");
    if (sel) sel.scrollIntoView({ block: "nearest" });
  }

  function closeCmds() { forgetPanel(cmdEl); cmdOpen = false; cmdEl.hidden = true; cmdEl.innerHTML = ""; }

  function pickCmd(i, use) {
    const c = cmdFiltered[i];
    if (!c) return;
    const q = cmdQuery();
    if (!q) return closeCmds();

    const rest = input.value.slice(q.len);
    input.value = "/" + c.name + rest;
    input.setSelectionRange(input.value.length, input.value.length);
    resizeInput();
    if (use) { closeCmds(); input.focus(); }
    else renderCmds();
  }

  async function runBuiltin(text) {
    setAIStatus('executing');
    let r;
    try { r = await readApiJson(await request("/api/command", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text }) }), {validate:data => typeof data.command === 'string'}); }
    catch (e) { return setStatus('error', t('cmd.failed', { message: e?.message || e })); }
    if (r.copy) { try { await navigator.clipboard.writeText(r.copy); } catch {} }
    if (r.text) setStatus("notice", r.text);
    else if (r.error) setStatus("error", r.error);
    else setAIStatus(session.streaming() ? 'running' : 'idle');

    if (r.open === "model") actions.openModel(r.query);
    else if (r.open === "thinking") openThinkingMenu(r.levels);
    else if (r.open === "tree") actions.openTree();
    else if (r.open === "settings") actions.openSettings();
    else if (r.open === "new") actions.newSession();
    else if (r.open === "resume") document.body.classList.add("nav");
    else if (r.open === "reload") { await loadCommands(); await actions.loadModels(); setStatus('notice', t('cmd.reloaded')); }

    return r;
  }

  function openThinkingMenu(levels) {
    const list = levels && levels.length ? levels : THINK_LEVELS;
    cmdFiltered = list.map((l) => ({ name: `thinking ${l}`, description: l, source: "builtin", thinking: l }));
    cmdEl.innerHTML = "";
    cmdFiltered.forEach((c, i) => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "item";
      b.innerHTML = `<span class="cmd">/${esc(c.name)}</span><span class="label">${esc(t('cmd.thinkingLevel'))}</span><span class="src">${esc(t('cmd.pick'))}</span>`;
      b.onmousedown = (e) => e.preventDefault();
      b.onclick = () => { closeCmds(); runBuiltin(`/thinking ${c.thinking}`); };
      cmdEl.appendChild(b);
    });
    cmdEl.hidden = false;
    placePanel(cmdEl, $(".composer"), { above: true, matchWidth: true });
    cmdOpen = true;
  }

  function routeCommand(text) {
    const m = /^\/([^\s]+)/.exec(text);
    if (!m || isPathToken(m[1])) return "send";

    return CMDS.some((c) => c.source === "builtin" && c.name === m[1]) ? "builtin" : "send";
  }

  const composer = $(".composer"), attsEl = $("#atts"), imgInput = $("#imgInput"), fileInput = $("#fileInput");
  let pending = [];

  function renderAtts() {
    attsEl.innerHTML = "";
    attsEl.hidden = !pending.length;
    if (pending.length) attsEl.appendChild(attachmentStrip(pending, (im) => { pending = pending.filter((p) => p !== im); renderAtts(); }));
  }

  async function downscale(file, max = 1568) {
    const url = URL.createObjectURL(file);
    try {
      const img = await new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = no; i.src = url; });
      const k = Math.min(1, max / Math.max(img.width, img.height));
      const w = Math.max(1, Math.round(img.width * k)), h = Math.max(1, Math.round(img.height * k));
      const c = document.createElement("canvas");
      c.width = w; c.height = h;
      c.getContext("2d").drawImage(img, 0, 0, w, h);
      const mimeType = file.type === "image/png" && k === 1 ? "image/png" : "image/jpeg";
      const dataUrl = c.toDataURL(mimeType, 0.9);
      return { data: dataUrl.split(",")[1], mimeType, url: dataUrl };
    } finally { URL.revokeObjectURL(url); }
  }

  function reportAttachmentFailures(failed) {
    if (!failed.length) return;
    const names = failed.map(item => item.name);
    const detail = failed.length === 1
      ? t('att.failedOne', { name: names[0], reason: failed[0].reason })
      : t('att.summary', { names: names.slice(0, 3).join(t('common.listSep')) + (names.length > 3 ? t('common.etc') : ''), total: names.length });
    setStatus('error', t('att.failed', { detail }));
  }

  async function addImages(files) {
    const sessionId = session.id();
    const failed = [];
    for (const f of files) {
      if (!f.type.startsWith("image/")) continue;
      try {
        const image = await downscale(f);
        if (session.id() === sessionId) pending.push(image);
        else {
          const draft = sessionDrafts.get(sessionId) || { text: "", images: [] };
          draft.images.push(image);
          sessionDrafts.set(sessionId, draft);
        }
      } catch { failed.push({ name: f.name || t('att.image'), reason: t('att.imageOpenFailed') }); }
    }
    renderAtts();
    reportAttachmentFailures(failed);
  }

  $("#pickImage").onclick = () => imgInput.click();
  imgInput.onchange = () => { addImages([...imgInput.files]); imgInput.value = ""; };
  input.addEventListener("paste", (e) => {
    const files = [...(e.clipboardData?.files || [])].filter((f) => f.type.startsWith("image/"));
    if (!files.length) return;
    e.preventDefault();
    addImages(files);
  });
  for (const ev of ["dragenter", "dragover"]) document.addEventListener(ev, (e) => {
    if (![...(e.dataTransfer?.types || [])].includes("Files")) return;
    e.preventDefault();
    composer.classList.add("drop");
  });
  document.addEventListener("dragleave", (e) => { if (e.relatedTarget === null) composer.classList.remove("drop"); });
  document.addEventListener("drop", (e) => {
    if (!e.dataTransfer?.files?.length) return;
    e.preventDefault();
    composer.classList.remove("drop");
    sendFiles([...e.dataTransfer.files]);
  });

  $("#pickFile").onclick = () => fileInput.click();
  fileInput.onchange = () => { sendFiles([...fileInput.files]); fileInput.value = ""; };

  function sendFiles(files) {
    if (session.archived()) return;
    addImages(files.filter((f) => f.type.startsWith("image/")));
    uploadFiles(files.filter((f) => !f.type.startsWith("image/")));
  }

  async function uploadFiles(files) {
    const sessionId = session.id();
    const paths = [], failed = [];
    for (const f of files) {
      try {
        const r = await request(`/api/upload?name=${encodeURIComponent(f.name)}`, { method: "POST", headers:{'x-session-id':sessionId}, body: f });
        const d = await expectApiJson(r, {fallback:'att.serverRejected', validate:data => typeof data.path === 'string' && !!data.path});
        paths.push(d.path);
      } catch (error) { failed.push({ name: f.name || t('att.file'), reason: error.message || t('att.uploadFailed') }); }
    }
    reportAttachmentFailures(failed);
    if (!paths.length) return;
    if (sessionId !== session.id()) {
      const draft = sessionDrafts.get(sessionId) || { text: "", images: [] };
      draft.text += (draft.text && !draft.text.endsWith("\n") ? "\n" : "") + paths.join("\n");
      sessionDrafts.set(sessionId, draft);
      return;
    }
    insertAt(input, (input.value && !input.value.endsWith("\n") ? "\n" : "") + paths.join("\n"));
    input.focus();
  }

  const voiceUI = PiVoiceInput.create({input, request, session});
  function cancelVoice(){voiceUI.cancel();}

  const outgoingMessages = PiChatOutbox.create({
    request,
    changed:item => {
      if (!session.loading()) paintOutgoing(item);
      if (item.state === 'failed' && item.sessionId === session.id()) setAIStatus('error');
    },
  });
  function paintOutgoing(item) {
    if (item.sessionId !== session.id()) return;
    if (!item.el?.isConnected) {

      if (item.state === 'sent') return;
      stream.querySelector('.empty')?.remove();
      item.el = addUser(item.text, item.images, item.timestamp, null);
    }
    const meta = item.el.querySelector('.meta');
    let status = meta.querySelector('.delivery-status');
    if (!status) { status = document.createElement('span'); status.className = 'delivery-status'; status.setAttribute('role', 'status'); meta.append(status); }
    // Sending state and message meta share one row: show one or the other, never both.
    const pending = item.state !== 'sent';
    meta.toggleAttribute('data-pending', pending);
    status.replaceChildren();
    if (!pending) return;
    status.textContent = item.state === 'sending' ? t('msg.sending') : t('msg.sendFailed');
    if (item.state === 'failed') {
      status.title = item.error || '';
      const retry = PiUI.components.button(t('common.retry'), {onClick:() => { if (!outgoingMessages.busy(session.id()) && !session.streaming()) void deliverOutgoing(item); }});
      status.append(retry);
    }
  }
  async function deliverOutgoing(item) {
    if (session.archived() || item.sessionId !== session.id()) return;
    const delivered = await outgoingMessages.deliver(item);
    if (delivered && item.sessionId === session.id() && (item.branchLeafId || session.browsing())) {
      try { await actions.load({reason:'branch-send'}); } catch (error) { actions.loadFailed(error); }
    }
  }
  async function send(text0) {
    if (session.archived() || !session.started() || session.loading()) return;
    if (outgoingMessages.busy(session.id())) return;
    if (session.streaming()) { setStatus('notice', t('chat.stopBeforeSend')); return; }
    let text = (typeof text0 === "string" ? text0 : input.value).trim();

    if (!text && !pending.length && !pendingMentions.length) return;

    if (!messageQuote && !pending.length && !pendingMentions.length && text.startsWith("/")) {
      const route = routeCommand(text);
      if (route === "builtin" || route === "server") {
        input.value = "";
        input.style.height = "auto";
        closeCmds();
        return runBuiltin(text);
      }
    }
    const quoteImages = messageQuote?.images || [];
    if (!session.model()) { setStatus('error', t('error.noModel')); return; }
    if (pendingMentions.length) {
      const prefix = pendingMentions.map(item => item.markdown).join(' ');
      text = text ? `${prefix} ${text}` : prefix;
    }
    if (messageQuote) text = PiChatQuote.format(messageQuote.text, quoteImages.length, text);
    const item = { id:randomId(), text, images:[...quoteImages, ...pending].map(({ data, mimeType }) => ({ data, mimeType })), sessionId:session.id(), branchLeafId:session.browsing() ? session.leaf() : null, timestamp:Date.now(), state:'sending' };
    outgoingMessages.track(item);
    paintOutgoing(item);
    setMessageQuote(null); quoteDrafts.delete(session.id());
    pending = []; pendingMentions = []; renderAtts(); renderMentions(); input.value = ''; resizeInput(); closeCmds();
    await deliverOutgoing(item);

  }
  async function stopReply() {
    const markStopped = captureReplyStop();
    try {
      const response = await request('/api/abort', { method: 'POST' });
      await expectApiJson(response, {fallback:'chat.stopFailed', validate:apiAcknowledged});
      markStopped();
      setStatus('notice', t('chat.stopped'));
    } catch (error) { setStatus('error', error.message); }
  }
  sendBtn.onclick = () => (session.streaming() ? stopReply() : send());
  input.addEventListener("keydown", (e) => {
    if (composingInput(e) || (e.key === "Enter" && enterCreatesNewline())) return;

    if (cmdOpen) {
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        const n = cmdFiltered.length;
        if (n) { cmdSel = (cmdSel + (e.key === "ArrowDown" ? 1 : n - 1)) % n; renderCmds(); }
        return;
      }
      if (e.key === "Tab") { e.preventDefault(); if (cmdFiltered.length) pickCmd(cmdSel, true); return; }
      if (e.key === "Enter" && !e.shiftKey) {

        if (cmdFiltered.length && !input.value.slice(0, input.selectionStart ?? 0).includes(" ")) {
          e.preventDefault();
          pickCmd(cmdSel, true);
          return;
        }
      }
      if (e.key === "Escape") { e.preventDefault(); closeCmds(); return; }
    }
    if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); send(); }
  });
  input.addEventListener("input", () => {
    resizeInput();
    cmdSel = 0;
    renderCmds();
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
    closeCmds(); mentionItems = []; mentionSelected = 0;
    try {
      const data = await mentions(q.query);
      if (version !== mentionVersion || sessionId !== session.id()) return;
      mentionItems = data.entries || [];
      if (!mentionItems.length) {
        // "Nothing here" and "nothing matched" are different states.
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

  function reconcileOutgoing(snapshotMessages) {
    for (const item of outgoingMessages.values()) {
      if (item.sessionId !== session.id()) continue;
      const acknowledged = snapshotMessages.some(message => {
        if (message.role !== 'user' || !(message.timestamp >= item.timestamp - 2000)) return false;
        const parts = Array.isArray(message.content) ? message.content : null;
        const text = parts ? parts.filter(part => part.type === 'text').map(part => part.text || '').join('') : message.content || '';
        const images = (parts || []).filter(part => part.type === 'image').map(({data,mimeType}) => ({data,mimeType}));
        return text === item.text && JSON.stringify(images) === JSON.stringify(item.images);
      });
      if (acknowledged || item.state === 'sent') outgoingMessages.forget(item.id);
      else paintOutgoing(item);
    }
  }

  function receiveUser(message) {
    const item = outgoingMessages.get(message.requestId);
    if (item) { item.state = 'sent'; paintOutgoing(item); }
    else addUser(message.content, message.images || [], message.timestamp, null);
  }

  function restoreDraft({text, images}) {
    pending = [...(images || [])];
    renderAtts();
    input.value = text || "";
    resizeInput();
  }

  function setStreaming(value) {
    sendBtn.textContent = value ? t('chat.stop') : t('chat.send');
    sendBtn.classList.toggle('stop', value);
  }

  return Object.freeze({
    closeCmds, closeEmoji, cancelVoice, loadCommands, receiveUser, reconcileOutgoing,
    restoreDraft, setStreaming, switchSession: switchComposerSession,
    updateInputDeviceSetting: inputKeyboard.update,
    busy: outgoingMessages.busy,
    confirm: outgoingMessages.confirm,
    hasDraft: () => Boolean(input.value.trim() || pending.length || pendingMentions.length),
    quote(value) { setMessageQuote(value); input.focus(); },
  });
}
