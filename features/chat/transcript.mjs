// Only public extension output belongs to the browser transcript. Never expose details.
export function visibleCustom(message) {
  if (message?.role !== 'custom' || message.display !== true) return null;
  const parts = typeof message.content === 'string' ? [{type:'text', text:message.content}] : message.content;
  if (!Array.isArray(parts)) return null;
  const content = [];
  for (const part of parts) {
    if (part?.type === 'text' && typeof part.text === 'string' && part.text.trim()) {
      content.push({type:'text', text:part.text});
    } else if (part?.type === 'image' && typeof part.data === 'string' && /^image\/(png|jpeg|gif|webp)$/i.test(part.mimeType)) {
      content.push({type:'image', data:part.data, mimeType:part.mimeType});
    }
  }
  return content.length ? {role:'custom', content, timestamp:message.timestamp, standalone:true} : null;
}

export function visibleEntries(entries) {
  return entries.filter(entry =>
    entry.type === 'message' && ['user', 'assistant'].includes(entry.message.role) ||
    entry.type === 'custom_message' && entry.display === true);
}

export function visibleMessages(entry, convert) {
  if (entry.type === 'custom_message') return convert(entry).map(visibleCustom).filter(Boolean);
  return convert(entry).filter(message => ['user','assistant'].includes(message.role));
}
