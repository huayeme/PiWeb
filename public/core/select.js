import { t } from '../../shared/i18n.js';
import { ICON } from './icons.js';

let openSelect = null;
const selectParts = new WeakMap();

export function closeSelect() {
  if (!openSelect) return;
  const { button, menu, modal, onModalClose } = openSelect;
  openSelect = null;
  modal?.removeEventListener('close', onModalClose);
  menu.remove();
  button.setAttribute('aria-expanded', 'false');
}

// Keyboard resize and pan can change the visible rectangle without resizing the layout viewport.
export function visibleViewport() {
  const view = window.visualViewport;
  const root = document.documentElement;
  return {
    left: view?.offsetLeft ?? 0,
    top: view?.offsetTop ?? 0,
    width: view?.width ?? root.clientWidth,
    height: view?.height ?? root.clientHeight,
  };
}

function placeSelect(state, view) {
  const { button, menu } = state;
  const rect = button.getBoundingClientRect();
  const gap = 6;
  const margin = 8;
  const right = view.left + view.width;
  const bottom = view.top + view.height;
  if (
    !button.isConnected || !menu.isConnected || !rect.width || !rect.height ||
    rect.bottom <= view.top || rect.top >= bottom || rect.right <= view.left || rect.left >= right
  ) {
    closeSelect();
    return false;
  }
  menu.style.maxWidth = `${Math.max(1, view.width - 2 * margin)}px`;
  menu.style.width = `${Math.max(rect.width, 200)}px`;
  const above = rect.top - view.top - gap - margin;
  const below = bottom - rect.bottom - gap - margin;
  const natural = menu.scrollHeight + menu.offsetHeight - menu.clientHeight;
  const upwards = natural > below && above > below;
  const height = Math.floor(Math.min(upwards ? above : below, 480, view.height * 0.6));
  if (height < 1) {
    closeSelect();
    return false;
  }
  menu.style.maxHeight = `${height}px`;
  menu.style.left = `${Math.max(view.left + margin, Math.min(rect.left, right - menu.offsetWidth - margin))}px`;
  menu.style.top = `${upwards ? rect.top - gap - menu.offsetHeight : rect.bottom + gap}px`;
  state.rect = rect;
  return true;
}

export function syncViewport() {
  const view = visibleViewport();
  const style = document.documentElement.style;
  for (const [name, value] of Object.entries(view)) style.setProperty(`--view-${name}`, `${value}px`);
  if (openSelect) placeSelect(openSelect, view);
}

export function installSelectListeners() {
  document.addEventListener('pointerdown', event => {
    if (openSelect && !openSelect.menu.contains(event.target) && !openSelect.button.contains(event.target)) {
      closeSelect();
    }
  }, true);
  document.addEventListener('keydown', event => {
    if (openSelect && event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      const { button } = openSelect;
      closeSelect();
      button.focus();
    }
  }, true);
  window.addEventListener('resize', syncViewport);
  window.visualViewport?.addEventListener('resize', syncViewport);
  window.visualViewport?.addEventListener('scroll', syncViewport);
  syncViewport();
  document.addEventListener('scroll', event => {
    if (!openSelect || openSelect.menu.contains(event.target)) return;
    const rect = openSelect.button.getBoundingClientRect();
    if (Math.abs(rect.top - openSelect.rect.top) < 1 && Math.abs(rect.left - openSelect.rect.left) < 1) return;
    closeSelect();
  }, true);
}

export function enhanceSelect(select) {
  if (select.dataset.enhanced) return;
  select.dataset.enhanced = '1';
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'sel custom-sel';
  if (select.classList.contains('ui-toolbar-kit-select')) button.classList.add('ui-toolbar-kit-select');
  button.setAttribute('aria-haspopup', 'listbox');
  button.setAttribute('aria-expanded', 'false');
  button.setAttribute('aria-label', select.getAttribute('aria-label') || '');
  const label = document.createElement('span');
  button.append(label);

  const sync = () => {
    const option = select.selectedOptions[0];
    label.textContent = option ? option.textContent : '';
    button.disabled = select.disabled;
    button.hidden = select.hidden;
  };
  sync();
  const observer = new MutationObserver(sync);
  observer.observe(select, { childList: true, subtree: true, attributes: true, attributeFilter: ['disabled', 'hidden'] });
  selectParts.set(select, { button, sync });
  if (select.parentNode) select.after(button);
  select.classList.add('native-select');

  button.onclick = () => {
    if (openSelect && openSelect.button === button) {
      closeSelect();
      return;
    }
    closeSelect();
    const menu = document.createElement('div');
    menu.className = 'menu dd';
    menu.setAttribute('role', 'listbox');
    menu.tabIndex = -1;

    for (const option of [...select.options]) {
      const item = document.createElement('button');
      item.type = 'button';
      item.className = 'item';
      item.setAttribute('role', 'option');
      item.setAttribute('aria-checked', String(option.selected));
      item.disabled = option.disabled;
      item.innerHTML = `${ICON.tick}<span class="label"></span>`;
      item.querySelector('.label').textContent = option.textContent;
      item.onclick = () => {
        select.value = option.value;
        select.dispatchEvent(new Event('change', { bubbles: true }));
        closeSelect();
        button.focus();
        sync();
      };
      menu.append(item);
    }

    const modal = button.closest('[role="dialog"]');
    (modal || document.body).append(menu);
    if (modal && typeof menu.showPopover === 'function') {
      // Keep focus within the dialog while escaping its clipping region.
      menu.setAttribute('popover', 'manual');
      menu.showPopover();
    }
    menu.onkeydown = event => {
      const items = [...menu.querySelectorAll('.item:not(:disabled)')];
      const index = items.indexOf(document.activeElement);
      if (event.key === 'ArrowDown') {
        event.preventDefault();
        (items[index + 1] || items[0])?.focus();
      } else if (event.key === 'ArrowUp') {
        event.preventDefault();
        (items[index - 1] || items.at(-1))?.focus();
      }
    };

    const state = { button, menu, modal, onModalClose: closeSelect };
    openSelect = state;
    if (!placeSelect(state, visibleViewport())) return;
    modal?.addEventListener('close', state.onModalClose, { once: true });
    button.setAttribute('aria-expanded', 'true');
    requestAnimationFrame(() => menu.classList.add('on'));
    (menu.querySelector('[aria-checked="true"]') || menu.firstElementChild)?.focus({ preventScroll: true });
  };

  button.onkeydown = event => {
    if (['ArrowDown', 'ArrowUp'].includes(event.key)) {
      event.preventDefault();
      button.click();
    }
  };
  return button;
}

export function enhanceSelects(root = document) {
  for (const select of root.querySelectorAll('select.sel:not([data-enhanced])')) enhanceSelect(select);
}

export function syncSelects(root = document) {
  for (const select of root.querySelectorAll('select.sel[data-enhanced]')) selectParts.get(select)?.sync();
}

export function createSelectManager() {
  return ({ label, options, value, onChange }) => {
    const select = document.createElement('select');
    select.className = 'sel';
    select.setAttribute('aria-label', label || t('ui.select'));
    options.forEach((option, index) => {
      const node = document.createElement('option');
      node.textContent = option.text;
      node.value = String(index);
      select.append(node);
    });
    select.value = String(options.findIndex(option => Object.is(option.value, value)));
    select.onchange = () => onChange?.(options[Number(select.value)]?.value);
    const button = enhanceSelect(select);
    if (select.selectedIndex < 0) button.firstElementChild.textContent = String(value ?? t('ui.notSet'));
    return button;
  };
}

export function canSegment(options) {
  return options.length > 0 && options.length <= 4 && options.every(option =>
    [...String(option.text).normalize('NFC')].reduce((length, character) =>
      length + (/\p{Mark}/u.test(character) ? 0 : character.codePointAt(0) <= 127 ? 1 : 2), 0) <= 12);
}
