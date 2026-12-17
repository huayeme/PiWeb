import { expectApiJson } from '../core/api-json.js';
import { t } from '../../shared/i18n.js';
import { attachmentStrip } from './message-attachments.js';
import { PiUI } from '../core/ui-common.js';
import { PiChatRules } from '../../shared/chat-rules.js';

const inlineTypes = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif']);
const MAX_DROPPED_FOLDER_FILES = 30;
const IGNORED_FOLDER_FILES = new Set(['.ds_store', 'thumbs.db', 'desktop.ini']);

function readDirectoryEntries(reader) {
  return new Promise((resolve, reject) => reader.readEntries(resolve, reject));
}

function readEntryFile(entry) {
  return new Promise((resolve, reject) => entry.file(resolve, reject));
}

async function collectDroppedFiles(entries) {
  const files = [];
  let overflow = false;
  async function walk(entry) {
    if (!entry || overflow) return;
    if (entry.isFile) {
      if (IGNORED_FOLDER_FILES.has(String(entry.name || '').toLowerCase())) return;
      if (files.length >= MAX_DROPPED_FOLDER_FILES) { overflow = true; return; }
      files.push(await readEntryFile(entry));
      return;
    }
    if (!entry.isDirectory) return;
    const reader = entry.createReader();
    while (!overflow) {
      const batch = await readDirectoryEntries(reader);
      if (!batch.length) break;
      for (const child of batch) {
        await walk(child);
        if (overflow) break;
      }
    }
  }
  for (const entry of entries) {
    await walk(entry);
    if (overflow) break;
  }
  return { files, overflow };
}

async function imagePayload(blob, mimeType, signal) {
  signal.throwIfAborted();
  if (4 * Math.ceil(blob.size / 3) >= PiChatRules.maxPromptJsonBytes) {
    throw Object.assign(new Error(t('body.tooLarge')), {code:'imageTooLarge'});
  }
  const reader = new FileReader();
  const abort = () => reader.abort();
  signal.addEventListener('abort', abort, {once:true});
  try {
    const url = await new Promise((resolve, reject) => {
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(reader.error);
      reader.onabort = () => reject(signal.reason);
      reader.readAsDataURL(blob);
    });
    return {data:url.slice(url.indexOf(',') + 1), mimeType};
  } finally { signal.removeEventListener('abort', abort); }
}

export async function prepareImageAttachment(file, autoResize, signal) {
  signal.throwIfAborted();
  const mimeType = file.type === 'image/jpg' ? 'image/jpeg' : file.type;
  const supported = inlineTypes.has(mimeType);
  if (!autoResize && supported) return imagePayload(file, mimeType, signal);
  const url = URL.createObjectURL(file);
  const img = new Image();
  const cancel = () => { img.src = ''; };
  signal.addEventListener('abort', cancel, {once:true});
  try {
    img.src = url;
    await img.decode();
    signal.throwIfAborted();
    const ratio = autoResize ? Math.min(1, 1568 / Math.max(img.naturalWidth, img.naturalHeight)) : 1;
    if (ratio === 1 && supported) return imagePayload(file, mimeType, signal);
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(img.naturalWidth * ratio));
    canvas.height = Math.max(1, Math.round(img.naturalHeight * ratio));
    canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
    const format = mimeType === 'image/jpeg' ? mimeType : 'image/png';
    const blob = await new Promise(resolve => canvas.toBlob(resolve, format, 0.9));
    if (!(blob instanceof Blob)) throw new Error(t('att.imageOpenFailed'));
    return imagePayload(blob, blob.type, signal);
  } finally {
    signal.removeEventListener('abort', cancel);
    URL.revokeObjectURL(url);
  }
}

export function createComposerAttachments({
  composer,
  attsEl,
  imgInput,
  fileInput,
  attachTrigger,
  attachMenu,
  pickImageBtn,
  pickFileBtn,
  input,
  session,
  drafts,
  activeTarget,
  request,
  setStatus,
  panels,
  dismissMenus,
  onChanged = () => {},
}) {
  let autoResize = true, uploadMode = 'select';
  function render() {
    const target = activeTarget();
    const items = drafts.read(target).attachments;
    attsEl.hidden = !items.length;
    const pending = attachmentStrip(items, item => {
      if (drafts.replaceAttachment(target, item, null) && target === activeTarget()) render();
    }, {
      content(item, cell, renderImage) {
        if (item.kind === 'image' && item.state === 'ready') { renderImage(); return; }
        cell.classList.add('att-item');
        const label = document.createElement('span');
        label.textContent = item.name;
        label.title = item.name;
        cell.append(label);
        if (item.state === 'preparing') {
          const status = document.createElement('span');
          status.setAttribute('role', 'status');
          status.textContent = t('att.preparing');
          cell.append(status);
        }
        if (item.state === 'failed') {
          const retry = PiUI.components.button(t('common.retry'), {onClick:() => {
            if (canAdd(target)) void prepare(target, item);
          }});
          retry.title = item.error;
          cell.append(retry);
        }
      },
    });
    attsEl.replaceChildren(...(items.length ? [pending] : []));
    onChanged();
  }

  async function prepare(target, item) {
    const {sessionId, workspaceId} = target;
    const controller = new AbortController();
    const pending = {...item, controller, state:'preparing'};
    if (!drafts.replaceAttachment(target, item, pending)) return;
    if (target === activeTarget()) render();
    try {
      let result;
      if (item.kind === 'image') result = await prepareImageAttachment(item.file, autoResize, controller.signal);
      else {
        if (item.file.size === 0 && !item.file.type) {
          try { await item.file.slice(0, 1).arrayBuffer(); }
          catch {
            if (drafts.replaceAttachment(target, pending, null) && isCurrent(target)) {
              render();
              setStatus('error', t('att.folderReadFailed'));
            }
            return;
          }
        }
        const params = new URLSearchParams({name:item.name, workspace:workspaceId});
        const response = await request('/api/upload?' + params, {
          method:'POST',
          headers:{'x-session-id':sessionId},
          body:item.file,
          signal:controller.signal,
        });
        const data = await expectApiJson(response, {
          fallback:'att.serverRejected',
          validate:payload => typeof payload.path === 'string' && !!payload.path,
        });
        result = {path:data.path};
      }
      const ready = {kind:item.kind, name:item.name, state:'ready', ...result};
      if (drafts.replaceAttachment(target, pending, ready) && isCurrent(target)) render();
    } catch (error) {
      const reason = item.kind === 'image'
        ? (error.code === 'imageTooLarge' ? error.message : t('att.imageOpenFailed'))
        : error.message || t('att.uploadFailed');
      const failed = {...item, error:reason, state:'failed'};
      if (drafts.replaceAttachment(target, pending, failed) && isCurrent(target)) {
        render();
        setStatus('error', t('att.failed', {
          detail:t('att.failedOne', {name:item.name, reason}),
        }));
      }
    }
  }

  function isCurrent(target) {
    const active = activeTarget();
    return active?.sessionId === target.sessionId && active.workspaceId === target.workspaceId;
  }

  function canAdd(target) {
    return target === activeTarget() && !!target && !session.archived() && !session.loading() && !session.switching();
  }

  function addFiles(files, target = activeTarget()) {
    if (!canAdd(target) || !files.length) return;
    const items = files.map(file => {
      const kind = file.type.startsWith('image/') ? 'image' : 'file';
      const state = kind === 'file' && uploadMode === 'send' ? 'deferred' : 'preparing';
      return {kind, name:file.name || t(kind === 'image' ? 'att.image' : 'att.file'), file, state};
    });
    const attachments = [...drafts.read(target).attachments, ...items];
    if (drafts.update(target, {attachments})) {
      for (const item of items) if (item.state !== 'deferred') void prepare(target, item);
      if (items.some(item => item.state === 'deferred')) render();
    }
  }

  function closeMenu(restoreFocus = false) {
    if (!attachMenu || attachMenu.hidden) return false;
    attachMenu.hidden = true;
    attachTrigger?.setAttribute('aria-expanded', 'false');
    panels?.forget(attachMenu);
    if (restoreFocus) attachTrigger?.focus({preventScroll:true});
    return true;
  }

  if (attachTrigger && attachMenu) {
    const menuItems = () => /** @type {HTMLButtonElement[]} */ ([...attachMenu.querySelectorAll('[role="menuitem"]:not(:disabled)')]);
    attachTrigger.onclick = event => {
      event.stopPropagation();
      if (closeMenu() || !canAdd(activeTarget())) return;
      dismissMenus?.();
      attachMenu.hidden = false;
      attachTrigger.setAttribute('aria-expanded', 'true');
      panels?.place(attachMenu, attachTrigger, {above:true});
      if (event.detail === 0) menuItems()[0]?.focus({preventScroll:true});
    };
    document.addEventListener('pointerdown', event => {
      const target = /** @type {Node|null} */ (event.target);
      if (!attachTrigger.contains(target) && !attachMenu.contains(target)) closeMenu();
    });
    attachMenu.addEventListener('keydown', event => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        closeMenu(true);
        return;
      }
      const items = menuItems();
      if (!items.length || !['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) return;
      const current = items.indexOf(/** @type {HTMLButtonElement} */ (document.activeElement));
      let next = 0;
      if (event.key === 'End') next = items.length - 1;
      else if (event.key === 'ArrowUp') next = (current + items.length - 1) % items.length;
      else if (event.key === 'ArrowDown') next = (current + 1) % items.length;
      event.preventDefault();
      items[next]?.focus();
    });
    attachMenu.addEventListener('focusout', event => {
      const next = /** @type {Node|null} */ (event.relatedTarget);
      if (!next || next === attachTrigger || attachMenu.contains(next)) return;
      closeMenu();
    });
  }

  /** @param {HTMLButtonElement} button @param {HTMLInputElement} picker @param {(file: File) => boolean} [filter] */
  function bindPicker(button, picker, filter = () => true) {
    let target;
    button.onclick = () => {
      closeMenu();
      target = activeTarget();
      if (canAdd(target)) picker.click();
    };
    picker.onchange = () => {
      if (target) addFiles([...picker.files].filter(filter), target);
      target = null;
      picker.value = '';
    };
  }
  bindPicker(pickImageBtn, imgInput, file => file.type.startsWith('image/'));
  bindPicker(pickFileBtn, fileInput);
  input.addEventListener('paste', event => {
    const files = [...(event.clipboardData?.files || [])].filter(f => f.type.startsWith('image/'));
    if (!files.length || !canAdd(activeTarget())) return;
    event.preventDefault();
    const text = event.clipboardData.getData('text/plain').replace(/\r\n?/g, '\n');
    if (text) {
      input.setRangeText(text, input.selectionStart, input.selectionEnd, 'end');
      input.dispatchEvent(new InputEvent('input', {bubbles:true, inputType:'insertFromPaste', data:text}));
    }
    addFiles(files);
  });
  for (const type of /** @type {const} */ (['dragenter', 'dragover'])) {
    document.addEventListener(type, event => {
      if (![...(event.dataTransfer?.types || [])].includes('Files')) return;
      event.preventDefault();
      composer.classList.add('drop');
    });
  }
  document.addEventListener('dragleave', event => {
    if (event.relatedTarget === null) composer.classList.remove('drop');
  });
  document.addEventListener('drop', event => {
    const dt = event.dataTransfer;
    if (!dt?.files?.length && !dt?.items?.length) return;
    const entries = [...(dt.items || [])]
      .filter(item => item.kind === 'file' && typeof item.webkitGetAsEntry === 'function')
      .map(item => item.webkitGetAsEntry())
      .filter(Boolean);
    const fallbackFiles = [...(dt.files || [])];
    if (!entries.length && !fallbackFiles.length) return;
    event.preventDefault();
    composer.classList.remove('drop');
    const target = activeTarget();
    if (!canAdd(target)) return;
    if (!entries.some(entry => entry.isDirectory)) {
      addFiles(fallbackFiles, target);
      return;
    }
    void collectDroppedFiles(entries).then(({ files, overflow }) => {
      if (!canAdd(target)) return;
      if (overflow) {
        setStatus('warning', t('att.folderTooMany', { max: MAX_DROPPED_FOLDER_FILES }));
        return;
      }
      if (!files.length) {
        setStatus('notice', t('att.folderEmpty'));
        return;
      }
      addFiles(files, target);
    }).catch(() => {
      if (canAdd(target)) setStatus('error', t('att.folderReadFailed'));
    });
  });
  return Object.freeze({
    render, closeMenu, updateImageAutoResize:value => { autoResize = value !== false; },
    updateUploadMode:value => { uploadMode = value === 'send' ? 'send' : 'select'; },
    uploadDeferred:(target, items) => Promise.all(items.filter(item => item.state === 'deferred').map(item => prepare(target, item))),
  });
}
