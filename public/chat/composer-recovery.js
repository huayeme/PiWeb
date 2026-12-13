import { t } from '../../shared/i18n.js';

export function readyImages(images) {
  return (images || []).map(image => ({...image, kind:'image', name:t('att.image'), state:'ready'}));
}

export function createComposerRecovery({drafts, delivery}) {
  function draftChoice(source) {
    const row = drafts.read(source);
    if (!drafts.canRecover(source, row.steerId) ||
      (row.steerId && !delivery.canAbandonSteer(source, row.steerId))) return null;
    return {
      kind:'draft', revision:row.revision, timestamp:row.modified,
      state:row.steerId ? 'unknown' : 'unsent',
      text:row.text.trim() || row.quote?.text || row.attachments[0]?.name || row.mentions[0]?.name || '',
    };
  }

  function choices(source) {
    const draft = draftChoice(source);
    const outgoing = delivery.recoverable(source);
    return draft ? [draft, ...outgoing] : outgoing;
  }

  function move(source, target, choice) {
    if (source.workspaceId !== target.workspaceId || source.sessionId === target.sessionId) return false;
    if (choice.kind === 'delivery') {
      return delivery.recover(source, choice, item => drafts.importDraft(target, {
        text:item.text,
        attachments:readyImages(item.images),
        incomplete:!!item.missingImages,
        preparedText:item.plainText !== true,
      }));
    }
    const latest = draftChoice(source);
    if (!latest || latest.revision !== choice.revision) return false;
    const {steerId} = drafts.read(source);
    if (!drafts.recover(source, target, steerId)) return false;
    if (steerId) delivery.abandonSteer(source, steerId);
    return true;
  }

  return {choices, move};
}
