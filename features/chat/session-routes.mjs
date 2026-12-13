import { PiChatRules } from '../../shared/chat-rules.js';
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
  // The browser records this before composing references and attachments into the text.
  const plainText = body.plainText === true && typeof body.message === 'string' &&
    (body.images == null || (Array.isArray(body.images) && !body.images.length));
  return {text, images, extension:false, plainText};
}

export function createSessionRoutes({tasks, host, archived, emit, onError = _error => {}, onChanged = _record => {}, rememberFailure}) {
  const receipts = createPromptReceipts({emit, onError, onChanged, rememberFailure});
  const admissions = new Map();

  function assertSelected(record) {
    host.assertLive(record);
    if (!host.isSelected(record)) fail(t('error.sessionChangedNotSent'));
  }

  function reserve(key, runId = null) {
    if (!key) return null;
    const admission = Promise.withResolvers();
    admissions.set(key, {runId, promise:admission.promise});
    void admission.promise.catch(() => {});
    return admission;
  }

  function acknowledgeSteer(ack, requestId, receipt) {
    ack({ok:true, requestId, status:receipt.status, ...(receipt.error ? {error:receipt.error} : {})});
  }

  async function sendSteer(record, body, arrivalRunId, ack) {
    const {message, images, extension, sessionId, requestId, runId} = body;
    if (!validId(requestId) || !validId(runId) || sessionId == null || typeof message !== 'string' ||
        !message.trim() || message.trimStart().startsWith('/') ||
        (images != null && (!Array.isArray(images) || images.length)) || (extension != null && extension !== false)) {
      fail(t('error.steerInvalid'), 400);
    }
    assertSelected(record);
    if (await archived(sessionId)) fail(t('error.archivedNoSend'), 403);
    assertSelected(record);

    const key = `${sessionId}:${requestId}`;
    const pending = admissions.get(key);
    if (pending) {
      if (pending.runId !== runId) fail(t('error.steerRequestConflict'));
      await pending.promise;
      assertSelected(record);
      acknowledgeSteer(ack, requestId, receipts.find(record, requestId));
      return;
    }
    const existing = receipts.find(record, requestId);
    if (existing) {
      if (!existing.steer || existing.runId !== runId) fail(t('error.steerRequestConflict'));
      acknowledgeSteer(ack, requestId, existing);
      return;
    }
    if (runId !== arrivalRunId || runId !== tasks.steerRun(record)) fail(t('error.steerNotRunning'));

    const admission = reserve(key, runId);
    let delivery;
    function finish(status, details) {
      try { receipts.finishSteer(record, delivery, status, details); }
      catch (error) { onError(error); }
    }
    try {
      delivery = receipts.beginSteer(record, requestId, runId);
      const result = await tasks.steer(record, runId, message, {
        validate:() => assertSelected(record),
        recheck:async () => { if (await archived(sessionId)) fail(t('error.archivedNoSend'), 403); },
        queued:message => receipts.queuedSteer(delivery, message),
        dropped:() => finish('failed', {error:t('error.steerNotDelivered')}),
      });
      if (result === 'handled') finish('handled');
      admission.resolve(undefined);
    } catch (error) {
      if (delivery) finish('failed', {error:error?.message || String(error)});
      admission.reject(error);
      throw error;
    } finally {
      admissions.delete(key);
    }
    acknowledgeSteer(ack, requestId, delivery);
  }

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
    }
  }

  async function send(record, load, _panel, ack) {
    host.assertLive(record);
    const arrivalRunId = tasks.steerRun(record);
    const body = await load();
    const sessionId = record.session.sessionId;
    if (!body || typeof body !== 'object') fail(t('error.emptyMessage'), 400);
    if (body.branchLeafId != null || body.retryEntryId != null) fail(t('error.legacyPromptRoute'), 400);
    if (body.sessionId != null && body.sessionId !== sessionId) fail(t('error.sessionChangedNotSent'));
    if (body.steer === true) return sendSteer(record, body, arrivalRunId, ack);
    if (body.runId != null || (body.steer != null && body.steer !== false)) fail(t('error.steerInvalid'), 400);
    if (body.requestId != null && !validId(body.requestId)) fail(t('error.sendFailed'), 400);
    const requestId = body.requestId ?? null;
    const key = requestId ? `${sessionId}:${requestId}` : null;
    if (key && admissions.has(key)) {
      const pending = admissions.get(key);
      if (pending.runId) fail(t('error.steerRequestConflict'));
      await pending.promise;
      ack({ok:true, requestId, status:receipts.find(record, requestId)?.status || 'received'});
      return;
    }
    const existing = receipts.find(record, requestId);
    if (existing?.steer) fail(t('error.steerRequestConflict'));
    if (existing && existing.status !== 'failed') {
      ack({ok:true, requestId, status:existing.status});
      return;
    }
    if (!host.isSelected(record)) fail(t('error.sessionChangedNotSent'));

    const preflight = tasks.begin(record, 'prompt-preflight');
    const admission = reserve(key);
    try {
      if (await archived(sessionId)) fail(t('error.archivedNoSend'), 403);
      host.assertLive(record);
      if (tasks.cancelled(record, preflight)) fail(t('chat.stopped'));
      if (!host.isSelected(record)) fail(t('error.sessionChangedNotSent'));
      const prompt = planPrompt(body);
      const command = /^\/([^\s/]+)(?:\s|$)/.exec(prompt.text)?.[1];
      if (command && PiChatRules.webCommands.includes(command)) fail(t('cmd.useMenu'), 400);
      if (command && PiChatRules.retiredCommands.includes(command) && !record.session.hasExtensionCommand?.(prompt.text) &&
          !record.session.getPrompts?.().some(item => item.name === command)) fail(t('cmd.retired'), 400);
      if (command && record.session.hasExtensionCommand?.(prompt.text) && (prompt.images.length || !body.extension)) {
        fail(t('cmd.noAttachments'), 400);
      }
      if (body.extension === true) {
        if (!record.session.hasExtensionCommand?.(prompt.text)) fail(t('error.unknownCommand'), 400);
        prompt.extension = true;
      }
      const unavailable = prompt.extension ? null : record.session.unavailableModel;
      if (unavailable) fail(t('model.explicitUnavailable', {model:`${unavailable.provider}/${unavailable.id}`}));
      if (!prompt.extension && !configuredModel(record.session)) fail(t('error.noModel'));
      preflight();
      const release = tasks.beginPrompt(record, prompt);
      const delivery = receipts.begin(record, requestId, prompt);
      // A lost HTTP acknowledgement leaves the same operation running and discoverable.
      queueMicrotask(() => { void execute(record, release, prompt, delivery).catch(onError); });
      admission?.resolve(undefined);
      ack({ok:true, requestId, status:'received'});
    } catch (error) {
      admission?.reject(error);
      throw error;
    } finally {
      if (admission) admissions.delete(key);
      preflight();
    }
  }

  function userPersisted(record, entry) {
    tasks.userPersisted(record, entry);
    receipts.userPersisted(record, entry);
  }

  return Object.freeze({send, userPersisted, snapshot:receipts.snapshot, canAutoRegenerate:receipts.canAutoRegenerate});
}
