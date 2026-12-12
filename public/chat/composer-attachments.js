import { expectApiJson } from '../core/api-json.js';
import { t } from '../../shared/i18n.js';
import { attachmentStrip } from './chat-messages.js';

// Owns pending image attachments, image downscaling, file uploads, and paste/drag-drop bindings.
export function createComposerAttachments({
  composer,
  attsEl,
  imgInput,
  fileInput,
  pickImageBtn,
  pickFileBtn,
  input,
  session,
  sessionDrafts,
  request,
  insertAt,
  setStatus,
}) {
  let pending = [];

  function render() {
    attsEl.innerHTML = '';
    attsEl.hidden = !pending.length;
    if (pending.length) {
      attsEl.appendChild(attachmentStrip(pending, image => {
        pending = pending.filter(item => item !== image);
        render();
      }));
    }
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

  function reportFailures(failed) {
    if (!failed.length) return;
    const names = failed.map(item => item.name);
    const detail = failed.length === 1
      ? t('att.failedOne', { name: names[0], reason: failed[0].reason })
      : t('att.summary', {
          names: names.slice(0, 3).join(t('common.listSep')) + (names.length > 3 ? t('common.etc') : ''),
          total: names.length,
        });
    setStatus('error', t('att.failed', { detail }));
  }

  async function addImages(files) {
    const sessionId = session.id();
    const failed = [];
    for (const file of files) {
      if (!file.type.startsWith('image/')) continue;
      try {
        const image = await downscale(file);
        if (session.id() === sessionId) pending.push(image);
        else {
          const draft = sessionDrafts.get(sessionId) || { text: '', images: [] };
          draft.images.push(image);
          sessionDrafts.set(sessionId, draft);
        }
      } catch {
        failed.push({ name: file.name || t('att.image'), reason: t('att.imageOpenFailed') });
      }
    }
    render();
    reportFailures(failed);
  }

  async function uploadFiles(files) {
    const sessionId = session.id();
    const paths = [];
    const failed = [];
    for (const file of files) {
      try {
        const response = await request(`/api/upload?name=${encodeURIComponent(file.name)}`, {
          method: 'POST',
          headers: { 'x-session-id': sessionId },
          body: file,
        });
        const data = await expectApiJson(response, {
          fallback: 'att.serverRejected',
          validate: payload => typeof payload.path === 'string' && !!payload.path,
        });
        paths.push(data.path);
      } catch (error) {
        failed.push({ name: file.name || t('att.file'), reason: error.message || t('att.uploadFailed') });
      }
    }
    reportFailures(failed);
    if (!paths.length) return;
    if (sessionId !== session.id()) {
      const draft = sessionDrafts.get(sessionId) || { text: '', images: [] };
      draft.text += (draft.text && !draft.text.endsWith('\n') ? '\n' : '') + paths.join('\n');
      sessionDrafts.set(sessionId, draft);
      return;
    }
    insertAt(input, (input.value && !input.value.endsWith('\n') ? '\n' : '') + paths.join('\n'));
    input.focus();
  }

  function sendFiles(files) {
    if (session.archived()) return;
    addImages(files.filter(f => f.type.startsWith('image/')));
    uploadFiles(files.filter(f => !f.type.startsWith('image/')));
  }

  pickImageBtn.onclick = () => imgInput.click();
  imgInput.onchange = () => { addImages([...imgInput.files]); imgInput.value = ''; };
  input.addEventListener('paste', event => {
    const files = [...(event.clipboardData?.files || [])].filter(f => f.type.startsWith('image/'));
    if (!files.length) return;
    event.preventDefault();
    addImages(files);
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
    sendFiles([...event.dataTransfer.files]);
  });
  pickFileBtn.onclick = () => fileInput.click();
  fileInput.onchange = () => { sendFiles([...fileInput.files]); fileInput.value = ''; };

  return Object.freeze({
    list: () => pending,
    count: () => pending.length,
    set(images) {
      pending = [...(images || [])];
      render();
    },
    clear() {
      pending = [];
      render();
    },
    render,
  });
}
