import { t } from '../../shared/i18n.js';
import { PiUI } from '../core/ui-common.js';

export function renderMentionText(text) {
  const mentionFilePrefix = t('mention.fileLabel', { path: '' });
  const mentionFolderPrefix = t('mention.folderLabel', { path: '' });
  const fragment = document.createDocumentFragment();
  const source = String(text || '');
  const pattern = /\[([^\[\]\n]+)\]\(<([^>\n]+)>\)/g;
  let lastIndex = 0, match;

  while ((match = pattern.exec(source))) {
    const [raw, label, target] = match;
    const isFolder = Boolean(mentionFolderPrefix && label.startsWith(mentionFolderPrefix));
    const isFile = !isFolder && Boolean(mentionFilePrefix && label.startsWith(mentionFilePrefix));
    if (!isFolder && !isFile) continue;
    if (match.index > lastIndex) fragment.append(document.createTextNode(source.slice(lastIndex, match.index)));
    const prefix = isFolder ? mentionFolderPrefix : mentionFilePrefix;
    const name = label.slice(prefix.length).trim() || label;
    const decoded = target.replace(/%3E/gi, '>').replace(/%3C/gi, '<').replace(/%25/g, '%');
    const chip = document.createElement('span');
    chip.className = 'mention-chip';
    chip.title = PiUI.shortPath(decoded);
    const icon = document.createElement('span');
    icon.className = 'ui-icon';
    icon.innerHTML = isFolder ? PiUI.icons.folder : PiUI.icons.file;
    const textNode = document.createElement('span');
    textNode.className = 'mention-chip-name';
    textNode.textContent = name;
    chip.append(icon, textNode);
    fragment.append(chip);
    lastIndex = match.index + raw.length;
  }

  if (lastIndex < source.length) fragment.append(document.createTextNode(source.slice(lastIndex)));
  return fragment;
}
