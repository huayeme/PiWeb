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
  request,
  setStatus,
}) {
  const drafts = new Map();
  let activeId;
  function list() { return drafts.get(activeId) || []; }

  function remove(item) {
    item.controller?.abort();
    const remaining = list().filter(entry => entry !== item);
    if (remaining.length) drafts.set(activeId, remaining);
    else drafts.delete(activeId);
    render();
  }

  function render() {
    const items = list();
    attsEl.hidden = !items.length;
    const pending = attachmentStrip(items, remove, {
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
          const retry = PiUI.components.button(t('common.retry'), {onClick:() => prepare(activeId, item)});
          retry.title = item.error;
          cell.append(retry);
        }
      },
    });
    attsEl.replaceChildren(...(items.length ? [pending] : []));
  }

  async function downscale(file, max = 1568) {
    const url = URL.createObjectURL(file);
    try {
      const img = await new Promise((resolve, reject) => {
        const image = new Image();
        image.onload = () => resolve(image);
        image.onerror = reject;
        image.src = url;
      });
      const ratio = Math.min(1, max / Math.max(img.width, img.height));
      const width = Math.max(1, Math.round(img.width * ratio));
      const height = Math.max(1, Math.round(img.height * ratio));
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      canvas.getContext('2d').drawImage(img, 0, 0, width, height);
      const mimeType = file.type === 'image/png' && ratio === 1 ? 'image/png' : 'image/jpeg';
      const dataUrl = canvas.toDataURL(mimeType, 0.9);
      return { data: dataUrl.split(',')[1], mimeType, url: dataUrl };
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  async function prepare(sessionId, item) {
    const included = () => drafts.get(sessionId)?.includes(item);
    if (!included()) return;
    const controller = new AbortController();
    item.controller = controller;
    item.state = 'preparing';
    if (activeId === sessionId) render();
    try {
      if (item.kind === 'image') Object.assign(item, await downscale(item.file));
      else {
        const response = await request(`/api/upload?name=${encodeURIComponent(item.name)}`, {
          method:'POST',
          headers:{'x-session-id':sessionId},
          body:item.file,
          signal:controller.signal,
        });
        const data = await expectApiJson(response, {
          fallback:'att.serverRejected',
          validate:payload => typeof payload.path === 'string' && !!payload.path,
        });
        item.path = data.path;
      }
      if (!included()) return;
      item.state = 'ready';
      item.file = null;
    } catch (error) {
      if (!included()) return;
      item.state = 'failed';
      item.error = item.kind === 'image' ? t('att.imageOpenFailed') : error.message || t('att.uploadFailed');
      if (activeId === sessionId) setStatus('error', t('att.failed', {
        detail:t('att.failedOne', {name:item.name, reason:item.error}),
      }));
    } finally {
      item.controller = null;
      if (included() && activeId === sessionId) render();
    }
  }

  function addFiles(files) {
    const sessionId = activeId;
    if (!sessionId || session.archived() || session.loading() || !files.length) return;
    const items = files.map(file => {
      const kind = file.type.startsWith('image/') ? 'image' : 'file';
      return {kind, name:file.name || t(kind === 'image' ? 'att.image' : 'att.file'), file, state:'preparing'};
    });
    drafts.set(sessionId, [...list(), ...items]);
    for (const item of items) void prepare(sessionId, item);
  }

  pickImageBtn.onclick = () => imgInput.click();
  imgInput.onchange = () => { addFiles([...imgInput.files].filter(file => file.type.startsWith('image/'))); imgInput.value = ''; };
  input.addEventListener('paste', event => {
    const files = [...(event.clipboardData?.files || [])].filter(f => f.type.startsWith('image/'));
    if (!files.length || !activeId || session.archived() || session.loading()) return;
    event.preventDefault();
    const text = event.clipboardData.getData('text/plain').replace(/\r\n?/g, '\n');
    if (text) {
      input.setRangeText(text, input.selectionStart, input.selectionEnd, 'end');
      input.dispatchEvent(new InputEvent('input', {bubbles:true, inputType:'insertFromPaste', data:text}));
    }
    addFiles(files);
  });
  for (const type of ['dragenter', 'dragover']) {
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
  pickFileBtn.onclick = () => fileInput.click();
  fileInput.onchange = () => { addFiles([...fileInput.files]); fileInput.value = ''; };

  return Object.freeze({
    list,
    count: () => list().length,
    blocked: () => list().find(item => item.state !== 'ready')?.state,
    activate(id) { activeId = id; render(); },
    restoreImages(images) {
      for (const item of list()) item.controller?.abort();
      drafts.set(activeId, (images || []).map(image => ({...image, kind:'image', name:t('att.image'), state:'ready'})));
      render();
    },
    clear() {
      for (const item of list()) item.controller?.abort();
      drafts.delete(activeId);
      render();
    },
  });
}
