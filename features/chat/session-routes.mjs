import { t } from '../../core/i18n.mjs';
import { configuredModel } from './session-models.mjs';
import { createPromptReceipts } from './prompt-receipts.mjs';

const fail = (message, status = 409) => { throw Object.assign(new Error(message), {status}); };
const validId = id => typeof id === 'string' && /^[a-zA-Z0-9-]{16,80}$/.test(id);

function planPrompt(body) {
  const text = String(body.message || '');
  const images = (Array.isArray(body.images) ? body.images : [])
    .filter(image => image && typeof image.data === 'string' && /^image\//.test(String(image.mimeType || '')))
    .map(({data, mimeType}) => ({type:'image', data, mimeType}));
  if (!text.trim() && !images.length) fail(t('error.emptyMessage'), 400);
  return {text, images};
}

export function createSessionRoutes({tasks, host, archived, emit, onError = () => {}, onChanged = () => {}, rememberFailure}) {
  const receipts = createPromptReceipts({emit, onError, onChanged, rememberFailure});
  const admissions = new Map();

  async function execute(record, release, {text, images, extension}, delivery) {
    try {
      host.assertLive(record);
      await tasks.prompt(record, release, text, {
        ...(images.length ? {images} : {}),
        ...(extension ? {extensionOnly:true} : {}),
        preflightResult: result => receipts.preflight(record, delivery, result),
      });
      receipts.settle(record, delivery);
    } catch (error) {
      receipts.settle(record, delivery, error?.message || String(error));
      emit(record, {kind:'error', message:error?.message || String(error)});
    } finally {
      release();
      emit(record, {kind:'streaming', value:false});
      emit(record, {kind:'done'});
    }
  }

  async function send(record, load, _panel, ack) {
    host.assertLive(record);
    const body = await load();
    const sessionId = record.session.sessionId;
    if (!body || typeof body !== 'object') fail(t('error.emptyMessage'), 400);
    if (body.branchLeafId != null || body.retryEntryId != null) fail(t('error.legacyPromptRoute'), 400);
    if (body.sessionId != null && body.sessionId !== sessionId) fail(t('error.sessionChangedNotSent'));
    if (body.requestId != null && !validId(body.requestId)) fail(t('error.sendFailed'), 400);
    const requestId = body.requestId ?? null;
    const key = requestId ? `${sessionId}:${requestId}` : null;
    if (key && admissions.has(key)) {
      await admissions.get(key);
      ack({ok:true, requestId, status:receipts.find(record, requestId)?.status || 'received'});
      return;
    }
    const existing = receipts.find(record, requestId);
    if (existing && existing.status !== 'failed') {
      ack({ok:true, requestId, status:existing.status});
      return;
    }
    if (!host.isSelected(record)) fail(t('error.sessionChangedNotSent'));

    const preflight = tasks.begin(record, 'prompt-preflight');
    const admission = key ? Promise.withResolvers() : null;
    if (admission) {
      admissions.set(key, admission.promise);
      void admission.promise.catch(() => {});
    }
    try {
      if (await archived(sessionId)) fail(t('error.archivedNoSend'), 403);
      host.assertLive(record);
      if (tasks.cancelled(record, preflight)) fail(t('chat.stopped'));
      if (!host.isSelected(record)) fail(t('error.sessionChangedNotSent'));
      const prompt = planPrompt(body);
      if (body.extension === true) {
        if (!record.session.hasExtensionCommand?.(prompt.text)) fail(t('error.unknownCommand'), 400);
        prompt.extension = true;
      }
      const unavailable = prompt.extension ? null : record.session.unavailableModel;
      if (unavailable) fail(t('model.explicitUnavailable', {model:`${unavailable.provider}/${unavailable.id}`}));
      if (!prompt.extension && !configuredModel(record.session)) fail(t('error.noModel'));
      preflight();
      const release = tasks.beginPrompt(record);
      const delivery = receipts.begin(record, requestId);
      // A lost HTTP acknowledgement leaves the same operation running and discoverable.
      queueMicrotask(() => { void execute(record, release, prompt, delivery).catch(onError); });
      admission?.resolve();
      try { emit(record, {kind:'streaming', value:true}); } catch (error) { onError(error); }
      ack({ok:true, requestId, status:'received'});
    } catch (error) {
      admission?.reject(error);
      throw error;
    } finally {
      if (admission) admissions.delete(key);
      preflight();
    }
  }

  return Object.freeze({send, userPersisted:receipts.userPersisted, snapshot:receipts.snapshot});
}
