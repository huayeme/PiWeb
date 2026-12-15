import { t } from '../../shared/i18n.js';
import { formatUserError } from '../../shared/error-format.js';
import { PiChatOutbox } from '../core/chat-outbox.js';
import { PiUI } from '../core/ui-common.js';

export function createComposerDelivery({stream, messages, session, request, storageKey, setAIStatus, setStatus,
  steerChanged, retainsSteer, onChanged, onBranchSent}) {
  const {addUser} = messages;
  const sentActions = new WeakMap();
  const confirmSent = item => {
    const onSent = sentActions.get(item);
    sentActions.delete(item);
    onSent?.();
  };
  const current = item => item.sessionId === session.id() && item.workspaceId === session.workspaceId();
  const forget = item => outbox.forget(item.id, item.sessionId, item.workspaceId);
  const busy = () => outbox.busy(session.id(), session.workspaceId());
  const outbox = PiChatOutbox.create({
    request, storageKey,
    storageWarning:textSaved => setStatus('warning', t(textSaved ? 'msg.outboxImagesMemoryOnly' : 'msg.outboxMemoryOnly')),
    changed:item => {
      if (item.state === 'accepted') confirmSent(item);
      if (item.steer) {
        steerChanged(item);
        if (item.state === 'unknown' && !retainsSteer(item)) {
          outbox.abandonSteer(item.id, item.sessionId, item.workspaceId);
        } else if (['accepted', 'handled', 'failed'].includes(item.state)) forget(item);
        if (current(item)) onChanged();
        return;
      }
      if (!session.loading()) paintOutgoing(item);
      if (item.state === 'handled' || item.state === 'queued') {
        if (item.state === 'handled') forget(item);
        if (current(item) && !session.loading()) messages.showEmpty();
      }
      if (current(item)) {
        if (item.state === 'failed') setAIStatus('error');
        onChanged();
      }
    },
  });
  for (const item of outbox.values()) {
    if (!item.steer || retainsSteer(item)) continue;
    if (item.state === 'unknown') outbox.abandonSteer(item.id, item.sessionId, item.workspaceId);
    else forget(item);
  }
  function paintOutgoing(item) {
    if (!current(item) || item.steer) return;
    if (item.queue && ['sending', 'received'].includes(item.state)) return;
    const preview = session.preview();
    if (preview && preview.leafId !== item.branchLeafId) return;
    if (item.state === 'handled' || item.state === 'queued') { item.el?.remove(); return; }
    if (!item.el?.isConnected) {
      stream.querySelector('.empty')?.remove();
      item.el = addUser(item.text, item.images, item.timestamp, null);
    }
    const meta = item.el.querySelector('.meta');
    let status = meta.querySelector('.delivery-status');
    if (!status) { status = document.createElement('span'); status.className = 'delivery-status'; status.setAttribute('role', 'status'); meta.append(status); }
    const pending = item.state !== 'accepted';
    meta.toggleAttribute('data-pending', pending);
    status.replaceChildren();
    status.removeAttribute('title');
    if (!pending) return;
    const label = {sending:'msg.sending', received:'msg.sending', failed:'msg.sendFailed', unknown:'msg.sendUnknown'};
    status.textContent = t(label[item.state]);
    if (item.missingImages) status.append(' ', t('msg.outboxImagesMissing'));
    if (item.state === 'failed' && item.error) status.append(' · ', formatUserError(item.error));
    if (item.state === 'failed' && !item.missingImages) {
      const retry = PiUI.components.button(t('common.retry'), {onClick:() => {
        if (!busy() && (!session.streaming() || item.queue)) void deliverOutgoing(item);
      }});
      status.append(retry);
    }
    if (item.state === 'unknown' || item.state === 'failed') {
      status.append(PiUI.components.button(t('chat.remove'), {onClick:() => {
        item.el.remove();
        forget(item);
        if (!stream.querySelector('.msg')) messages.showEmpty();
      }}));
    }
  }
  async function deliverOutgoing(item) {
    if (session.archived() || session.loading() || session.switching() || !current(item)) return;
    const sent = await outbox.deliver(item);
    if (sent && (item.branchLeafId || item.editEntryId) && !item.queue) await onBranchSent(item);
    return sent;
  }
  function receiveDelivery(delivery, sessionId) {
    return outbox.receive(delivery, sessionId, session.workspaceId());
  }

  function reconcileOutgoing(snapshotMessages, deliveries = [], streaming = false) {
    const sessionId = session.id();
    const ids = new Set(snapshotMessages.map(message => message.requestId).filter(Boolean));
    const receipts = new Set(deliveries.map(delivery => delivery.requestId));
    for (const delivery of deliveries) receiveDelivery(delivery, sessionId);
    for (const item of outbox.values()) {
      if (!current(item)) continue;
      if (ids.has(item.id) || item.state === 'accepted') {
        confirmSent(item);
        if (item.steer) steerChanged({...item, state:'accepted'});
        forget(item);
      } else if (item.steer && (item.state === 'handled' || item.state === 'failed')) {
        // A refresh may land between persisting the receipt and releasing the draft.
        steerChanged(item);
        forget(item);
      } else {
        if (!streaming && !receipts.has(item.id)) outbox.unknown(item);
        paintOutgoing(item);
      }
    }
  }

  function receiveUser(message, paint = true) {
    const item = outbox.get(message.requestId, session.id(), session.workspaceId());
    const previous = item?.el;
    if (item) confirmSent(item);
    if (item?.steer) steerChanged({...item, state:'accepted'});
    if (!paint) {
      previous?.remove();
      if (item) { forget(item); onChanged(); }
      return;
    }
    if (message.entryId && stream.querySelector(`.user[data-entry-id="${CSS.escape(message.entryId)}"]`)) {
      previous?.remove();
      if (item) { forget(item); onChanged(); }
      return;
    }
    stream.querySelector('.empty')?.remove();
    const row = addUser(message.content, message.images || [], message.timestamp, message.entryId);
    if (previous?.isConnected) previous.replaceWith(row);
    if (item) { forget(item); onChanged(); }
  }

  return {
    pending:workspaceId => [...outbox.values()].filter(item => !item.steer && item.workspaceId === workspaceId &&
      !['accepted', 'queued'].includes(item.state))
      .map(item => ({id:item.sessionId, workspaceId, title:item.text.slice(0,60), modified:item.timestamp, messageCount:0, draft:true})),
    canAbandonSteer:({sessionId, workspaceId}, id) => outbox.canAbandonSteer(id, sessionId, workspaceId),
    abandonSteer:({sessionId, workspaceId}, id) => outbox.abandonSteer(id, sessionId, workspaceId),
    recoverable:outbox.recoverable,
    recover:outbox.recover,
    clear:() => outbox.clear(),
    busy,
    track(item, releaseDraft, onSent = undefined) {
      if (onSent) sentActions.set(item, onSent);
      outbox.track(item, releaseDraft);
      paintOutgoing(item);
    },
    send:deliverOutgoing,
    reconcile:reconcileOutgoing,
    receiveDelivery,
    receiveUser,
  };
}
