import { t } from '../../shared/i18n.js';
import { PiUI } from '../core/ui-common.js';

export function attachmentStrip(list, onRemove, {content = (_item, _cell, renderImage) => renderImage()} = {}) {
  const box = document.createElement('div');
  box.className = 'atts';
  for (const im of list) {
    const cell = /** @type {HTMLDivElement & {quoteImage?: typeof im}} */ (document.createElement('div'));
    cell.className = 'att';
    content(im, cell, () => {
      cell.quoteImage = im;
      const img = document.createElement('img');
      img.src = im.url || `data:${im.mimeType || 'image/png'};base64,${im.data}`;
      img.alt = im.name || t('chat.imageAlt');
      img.onclick = event => { event.preventDefault(); event.stopPropagation(); PiUI.viewImage(img.src); };
      cell.appendChild(img);
    });
    if (onRemove) {
      const x = document.createElement('button');
      x.type = 'button';
      x.className = 'rm ui-icon';
      x.title = t('chat.remove');
      x.innerHTML = PiUI.icons.close;
      x.setAttribute('aria-label', im.name ? `${t('chat.remove')} ${im.name}` : t('chat.removeImage'));
      x.onclick = () => onRemove(im);
      cell.appendChild(x);
    }
    box.appendChild(cell);
  }
  return box;
}
