import crypto from 'node:crypto';
import { PiChatRules } from '../../shared/chat-rules.js';
import { t } from '../../core/i18n.mjs';
import { configuredModel } from './session-models.mjs';
import { createPromptReceipts } from './prompt-receipts.mjs';

const fail = (message, status = 409) => { throw Object.assign(new Error(message), {status}); };
const validId = id => typeof id === 'string' && /^[a-zA-Z0-9-]{16,80}$/.test(id);

function planPrompt(body) {
  const text = String(body.message || '');
  const images = (Array.isArray(body.images) ? body.images : [])
    .filter(image => image && typeof image.data === 'string' && typeof image.mimeType === 'string' && /^image\//.test(image.mimeType))
    .map(({data, mimeType}) => ({type:'image', data, mimeType}));
  if (!text.trim() && !images.length) fail(t('error.emptyMessage'), 400);
  return {text, images, extension:false};
}

export function createSessionRoutes({tasks, host, archived, emit, onError = _error => {}, onChanged = _record => {}, rememberFailure,
  tree = null, acceptSession = _record => {}, queue = undefined}) {
  const receipts = createPromptReceipts({emit, onError, onChanged, rememberFailure});
  const admissions = new Map();
  const executingFiles = new Map();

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

  async function execute(record, release, {text, images, extension}, delivery, restoreUnsentEdit, queued) {
    try {
      host.assertLive(record);
      await tasks.prompt(record, release, text, {
        ...(images.length ? {images} : {}),
        ...(extension ? {extensionOnly:true} : {}),
        preflightResult: result => receipts.preflight(record, delivery, result),
      });
      receipts.settle(record, delivery);
    } catch (error) {
      const message = error?.message || String(error);
      const retry = receipts.settle(record, delivery, message, queued);
      emit(record, {kind:'error', message});
      return retry;
    } finally {
      try { restoreUnsentEdit?.(); }
      catch (error) { onError(error); }
      finally {
        executingFiles.delete(record.session.sessionId);
        release();
      }
    }
  }

  function verifyModel(record, prompt) {
    const unavailable = prompt.extension ? null : record.session.unavailableModel;
    if (unavailable) fail(t('model.explicitUnavailable', {model:`${unavailable.provider}/${unavailable.id}`}));
    if (!prompt.extension && !configuredModel(record.session)) fail(t('error.noModel'));
  }

  function prepareExecution(record, prompt, requestId, restoreUnsentEdit = undefined, queued = false) {
    const release = tasks.beginPrompt(record, prompt);
    if (prompt.files?.length) executingFiles.set(record.session.sessionId, prompt.files);
    const delivery = receipts.begin(record, requestId);
    return () => execute(record, release, prompt, delivery, restoreUnsentEdit, queued);
  }

  async function startQueued(record, {prompt, requestId}, shouldStart) {
    host.assertLive(record);
    if (await archived(record.session.sessionId)) fail(t('error.archivedNoSend'), 403);
    if (!shouldStart()) return null;
    host.assertLive(record);
    if (tasks.busy(record)) return null;
    verifyModel(record, prompt);
    const manager = record.session.sessionManager;
    const fromLeafId = prompt.branchLeafId ?? manager.getLeafId();
    if (prompt.branchLeafId != null) tree.selectPromptBranch(record, prompt.branchLeafId, true);
    const execute = prepareExecution(record, prompt, requestId, undefined, true);
    return async () => {
      const failure = await execute();
      const status = receipts.find(record, requestId)?.status;
      const leafId = manager.getLeafId();
      const confirmed = failure || status === 'accepted' || status === 'handled';
      const nextLeafId = confirmed && leafId && fromLeafId && leafId !== fromLeafId &&
        manager.getBranch(leafId).some(entry => entry.id === fromLeafId) ? leafId : null;
      return {failure, fromLeafId, nextLeafId};
    };
  }

  async function enqueue(record, body, ack) {
    const {requestId, runId, sessionId} = body;
    if (!queue || !validId(requestId) || sessionId !== record.session.sessionId ||
        (runId != null && !validId(runId)) || body.extension || body.steer) {
      fail(t('chat.queueInvalid'), 400);
    }
    assertSelected(record);
    if (await archived(sessionId)) fail(t('error.archivedNoSend'), 403);
    assertSelected(record);
    const existing = receipts.find(record, requestId);
    if (existing?.steer || admissions.has(`${sessionId}:${requestId}`)) fail(t('error.steerRequestConflict'));
    if (existing && existing.status !== 'failed') {
      ack({ok:true, requestId, status:existing.status});
      return;
    }
    const prompt = planPrompt(body);
    prompt.files = attachments(body);
    const command = /^\/([^\s/]+)(?=\s|$)/.exec(prompt.text.trimStart())?.[1];
    if (command && (PiChatRules.webCommands.includes(command) || record.session.hasExtensionCommand?.(prompt.text))) {
      fail(t('chat.queueInvalid'), 400);
    }
    if (body.branchLeafId != null) prompt.branchLeafId = body.branchLeafId;
    queue.insert(record, requestId, prompt, runId);
    ack({ok:true, requestId, status:'queued', queue:queue.view(record)});
  }

  async function send(record, load, _panel, ack, {retry = false} = {}) {
    host.assertLive(record);
    const arrivalRunId = tasks.steerRun(record);
    const body = await load();
    const sessionId = record.session.sessionId;
    if (!body || typeof body !== 'object') fail(t('error.emptyMessage'), 400);
    const edit = body.editEntryId != null;
    if (edit && (retry || body.steer || body.queue || body.extension || body.branchLeafId != null || body.sessionId !== sessionId)) {
      fail(t('tree.changed'));
    }
    if (body.retryEntryId != null || (body.branchLeafId != null &&
        (retry || body.steer === true || body.sessionId !== sessionId || typeof body.serverEpoch !== 'string'))) {
      fail(t('error.legacyPromptRoute'), 400);
    }
    if (body.sessionId != null && body.sessionId !== sessionId) fail(t('error.sessionChangedNotSent'));
    if (body.queue === true) {
      if (retry) fail(t('chat.queueInvalid'), 400);
      return enqueue(record, body, ack);
    }
    if (retry && (body.sessionId !== sessionId || !validId(body.requestId) || body.steer != null)) fail(t('error.sendFailed'), 400);
    if (body.steer === true) return sendSteer(record, body, arrivalRunId, ack);
    if (body.runId != null || (body.steer != null && body.steer !== false)) fail(t('error.steerInvalid'), 400);
    if (body.requestId != null && !validId(body.requestId)) fail(t('error.sendFailed'), 400);
    const requestId = body.requestId ?? null;
    if (requestId && queue?.find(record, requestId)) {
      ack({ok:true, requestId, status:'queued', queue:queue.view(record)});
      return;
    }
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
      const prompt = retry ? tree.prepareRetry(record, body) : planPrompt(body);
      prompt.files = attachments(body, prompt.text);
      const command = !retry && /^\/([^\s/]+)(?:\s|$)/.exec(prompt.text)?.[1];
      if (command && PiChatRules.webCommands.includes(command)) fail(t('cmd.useMenu'), 400);
      if (command && record.session.hasExtensionCommand?.(prompt.text) && (prompt.images.length || !body.extension)) {
        fail(t('cmd.noAttachments'), 400);
      }
      if (!retry && body.extension === true) {
        if (!record.session.hasExtensionCommand?.(prompt.text)) fail(t('error.unknownCommand'), 400);
        prompt.extension = true;
      }
      verifyModel(record, prompt);
      const restoreUnsentEdit = edit ? tree.prepareEdit(record, body.editEntryId) : undefined;
      if (!edit && (retry || body.branchLeafId != null)) tree.selectPromptBranch(record,
        retry ? prompt.parentId : body.branchLeafId, !retry);
      preflight();
      let run;
      try { run = prepareExecution(record, prompt, requestId, restoreUnsentEdit); }
      catch (error) { restoreUnsentEdit?.(); throw error; }
      queueMicrotask(() => { void run().catch(onError); });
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
    acceptSession(record);
    tasks.userPersisted(record, entry);
    receipts.userPersisted(record, entry);
  }

  function snapshot(record) {
    const value = receipts.snapshot(record);
    return {...value, deliveries:[...value.deliveries, ...(queue?.receipts(record) ?? [])]};
  }
  function attachments(body, text = '') {
    return Array.isArray(body.files) ? body.files.filter(file => typeof file === 'string') :
      text.split('\n').filter(line => /(?:^|[\\/])\d{13}-[a-f\d]{6}-[^\\/]+$/u.test(line));
  }
  async function steerQueued(record, requestId, runId) {
    if (!queue || !validId(requestId)) fail(t('chat.queueChanged'), 409);
    const sessionId = record.session.sessionId;
    const arrivalRunId = tasks.steerRun(record);
    const item = queue.peek(sessionId, requestId);
    if (!item) fail(t('chat.queueChanged'), 409);
    const { text = '', images = [], files = [] } = item.prompt;
    if (!text.trim() || text.trimStart().startsWith('/') || images.length || files.length) {
      fail(t('error.steerInvalid'), 400);
    }
    const targetRunId = validId(runId) ? runId : arrivalRunId;
    if (!validId(targetRunId)) fail(t('error.steerNotRunning'), 409);
    await sendSteer(record, {
      message: text,
      images: [],
      extension: false,
      sessionId,
      requestId: crypto.randomUUID(),
      runId: targetRunId,
    }, arrivalRunId, () => {});
    if (queue.peek(sessionId, requestId)) {
      return queue.remove(sessionId, requestId, receipts.discardQueued);
    }
    return queue.view(record);
  }

  return Object.freeze({send, userPersisted, snapshot, startQueued,
    discardQueued:(sessionId, requestId) => queue.discardBlocked(sessionId, requestId, receipts.discardQueued),
    removeQueued:(sessionId, requestId) => queue.remove(sessionId, requestId, receipts.discardQueued),
    steerQueued,
    protects:file => [...executingFiles.values()].some(files => files.includes(file))});
}
