import { t } from '../../shared/i18n.js';
import { PiUI } from '../core/ui-common.js';

export function attachmentStrip(list, onRemove, {content = (_item, _cell, renderImage) => renderImage()} = {}) {
  const box = document.createElement('div');
  box.className = 'atts';
  for (const im of list) {
    const cell = /** @type {HTMLDivElement & {quoteImage?: typeof im}} */ (document.createElement('div'));
    cell.className = onRemove ? 'att att-editable' : 'att';
    content(im, cell, () => {
      cell.quoteImage = im;
      const img = document.createElement('img');
      img.src = im.url || `data:${im.mimeType || 'image/png'};base64,${im.data}`;
      img.alt = im.name || t('chat.imageAlt');
      const preview = PiUI.element('button', 'attachment-preview');
      preview.type = 'button';
      preview.title = preview.ariaLabel = t('chat.previewImage', {name:img.alt});
      preview.append(img);
      preview.onclick = event => {
        event.stopPropagation();
        preview.focus({preventScroll:true});
        PiUI.viewImage(img);
      };
      cell.append(preview);
    });
    if (onRemove) {
      const x = PiUI.components.iconButton(im.name ? `${t('chat.remove')} ${im.name}` : t('chat.removeImage'),
        {icon:PiUI.icons.close, size:'small', touch:true, onClick:() => onRemove(im)});
      x.classList.add('rm');
      cell.append(x);
    }
    box.appendChild(cell);
  }
  return box;
}
