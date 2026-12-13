import { t } from '../../shared/i18n.js';
import { formatUserError } from '../../shared/error-format.js';
import { PiChatOutbox } from '../core/chat-outbox.js';
import { PiUI } from '../core/ui-common.js';

export function createComposerDelivery({stream, messages, session, request, storageKey, setAIStatus, setStatus}) {
  const {addUser} = messages;
  const outbox = PiChatOutbox.create({
    request, storageKey,
    storageWarning:textSaved => setStatus('warning', t(textSaved ? 'msg.outboxImagesMemoryOnly' : 'msg.outboxMemoryOnly')),
    changed:item => {
      if (!session.loading()) paintOutgoing(item);
      if (item.state === 'handled') {
        outbox.forget(item.id, item.sessionId);
        if (session.id() === item.sessionId && !session.loading()) messages.showEmpty();
      }
      if (item.state === 'failed' && item.sessionId === session.id()) setAIStatus('error');
    },
  });
  function paintOutgoing(item) {
    if (item.sessionId !== session.id()) return;
    if (item.state === 'handled') { item.el?.remove(); return; }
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
      const retry = PiUI.components.button(t('common.retry'), {onClick:() => { if (!outbox.busy(session.id()) && !session.streaming()) void deliverOutgoing(item); }});
      status.append(retry);
    }
    if (item.state === 'unknown' || item.state === 'failed') {
      status.append(PiUI.components.button(t('chat.remove'), {onClick:() => {
        item.el.remove();
        outbox.forget(item.id, item.sessionId);
        if (!stream.querySelector('.msg')) messages.showEmpty();
      }}));
    }
  }
  function deliverOutgoing(item) {
    if (session.archived() || session.loading() || session.switching() || item.sessionId !== session.id()) return;
    return outbox.deliver(item);
  }
  function receiveDelivery(delivery, sessionId) {
    outbox.receive(delivery, sessionId);
  }

  function reconcileOutgoing(snapshotMessages, deliveries = [], streaming = false) {
    const sessionId = session.id();
    const ids = new Set(snapshotMessages.map(message => message.requestId).filter(Boolean));
    const receipts = new Set(deliveries.map(delivery => delivery.requestId));
    for (const delivery of deliveries) receiveDelivery(delivery, sessionId);
    for (const item of outbox.values()) {
      if (item.sessionId !== sessionId) continue;
      if (ids.has(item.id) || item.state === 'accepted') outbox.forget(item.id, item.sessionId);
      else {
        if (!streaming && !receipts.has(item.id)) outbox.unknown(item);
        paintOutgoing(item);
      }
    }
  }

  function receiveUser(message) {
    const item = outbox.get(message.requestId, session.id());
    const previous = item?.el;
    if (message.entryId && stream.querySelector(`.user[data-entry-id="${CSS.escape(message.entryId)}"]`)) {
      previous?.remove();
      if (item) outbox.forget(item.id, item.sessionId);
      return;
    }
    stream.querySelector('.empty')?.remove();
    const row = addUser(message.content, message.images || [], message.timestamp, message.entryId);
    if (previous?.isConnected) previous.replaceWith(row);
    if (item) outbox.forget(item.id, item.sessionId);
  }

  return {
    busy:() => outbox.busy(session.id()),
    track(item) { outbox.track(item); paintOutgoing(item); },
    send:deliverOutgoing,
    reconcile:reconcileOutgoing,
    receiveDelivery,
    receiveUser,
  };
}
