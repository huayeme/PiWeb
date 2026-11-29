import { t } from '../../core/i18n.mjs';

export function retryTarget(manager, entryId) {
  const entry = manager.getEntry(entryId);
  if (entry?.type !== 'message' || entry.message.role !== 'assistant') throw new Error(t('retry.onlyAssistant'));
  let user = entry;
  while (user && !(user.type === 'message' && user.message.role === 'user')) user = manager.getEntry(user.parentId);
  if (!user) throw new Error(t('retry.noPrompt'));
  const content = user.message.content;
  const text = typeof content === 'string' ? content : content.filter(c => c.type === 'text').map(c => c.text).join('\n');
  const images = Array.isArray(content) ? content.filter(c => c.type === 'image').map(({data,mimeType}) => ({type:'image',data,mimeType})) : [];
  if (!text.trim() && !images.length) throw new Error(t('retry.emptyPrompt'));
  return {parentId:user.parentId,text,images};
}
