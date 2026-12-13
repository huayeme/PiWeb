import { expectApiJson } from '../core/api-json.js';
import { t } from '../../shared/i18n.js';
import { attachmentStrip } from './message-attachments.js';
import { PiUI } from '../core/ui-common.js';

export function createComposerAttachments({
  composer,
  attsEl,
  imgInput,
  fileInput,
  pickImageBtn,
  pickFileBtn,
  input,
  session,
  drafts,
  activeTarget,
  request,
  setStatus,
}) {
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
  }

  async function downscale(file, signal, max = 1568) {
    const url = URL.createObjectURL(file);
    const img = new Image();
    const cancel = () => { img.src = ''; };
    signal.addEventListener('abort', cancel, {once:true});
    try {
      img.src = url;
      await img.decode();
      signal.throwIfAborted();
      const ratio = Math.min(1, max / Math.max(img.width, img.height));
      const width = Math.max(1, Math.round(img.width * ratio));
      const height = Math.max(1, Math.round(img.height * ratio));
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      canvas.getContext('2d').drawImage(img, 0, 0, width, height);
      const mimeType = file.type === 'image/png' && ratio === 1 ? 'image/png' : 'image/jpeg';
      const dataUrl = canvas.toDataURL(mimeType, 0.9);
      return {data:dataUrl.split(',')[1], mimeType};
    } finally {
      signal.removeEventListener('abort', cancel);
      URL.revokeObjectURL(url);
    }
  }

  async function prepare(target, item) {
    const {sessionId, workspaceId} = target;
    const controller = new AbortController();
    const pending = {...item, controller, state:'preparing'};
    if (!drafts.replaceAttachment(target, item, pending)) return;
    if (target === activeTarget()) render();
    try {
      let result;
      if (item.kind === 'image') result = await downscale(item.file, controller.signal);
      else {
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
      const reason = item.kind === 'image' ? t('att.imageOpenFailed') : error.message || t('att.uploadFailed');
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
      return {kind, name:file.name || t(kind === 'image' ? 'att.image' : 'att.file'), file, state:'preparing'};
    });
    const attachments = [...drafts.read(target).attachments, ...items];
    if (drafts.update(target, {attachments})) {
      for (const item of items) void prepare(target, item);
    }
  }

  /** @param {HTMLButtonElement} button @param {HTMLInputElement} picker @param {(file: File) => boolean} [filter] */
  function bindPicker(button, picker, filter = () => true) {
    let target;
    button.onclick = () => {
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
    if (!event.dataTransfer?.files?.length) return;
    event.preventDefault();
    composer.classList.remove('drop');
    addFiles([...event.dataTransfer.files]);
  });
  return Object.freeze({render});
}
