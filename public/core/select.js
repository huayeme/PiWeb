import { t } from '../../shared/i18n.js';
import { ICON } from './icons.js';
import { nextChoice } from './choice-navigation.js';
import { placeAnchoredPanel, visibleViewport } from './viewport-layout.js';

export { visibleViewport } from './viewport-layout.js';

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

function placeSelect(state, view) {
  state.rect = placeAnchoredPanel(state.menu, state.button, {matchWidth:true, minimumWidth:200,
    maxHeight:`min(480px, ${view.height * 0.6}px)`, view});
  if (!state.rect) closeSelect();
  return !!state.rect;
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
      if (event.isComposing || event.keyCode === 229) return;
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
  const associations = ['aria-label', 'aria-labelledby', 'aria-describedby', 'aria-invalid', 'aria-required'];
  function mirror(name) {
    const value = select.getAttribute(name);
    if (value === null) button.removeAttribute(name);
    else button.setAttribute(name, value);
  }
  for (const name of associations) mirror(name);
  if (select.id && select.hasAttribute('aria-labelledby')) {
    button.id = `${select.id}-trigger`;
    for (const fieldLabel of select.labels) {
      if (fieldLabel.htmlFor === select.id) fieldLabel.htmlFor = button.id;
    }
  }
  const label = document.createElement('span');
  button.append(label);

  const sync = () => {
    const option = select.selectedOptions[0];
    label.textContent = option ? option.textContent : '';
    button.disabled = select.disabled;
    button.hidden = select.hidden;
  };
  sync();
  const observer = new MutationObserver(records => {
    for (const {target, attributeName} of records) {
      if (target === select && associations.includes(attributeName)) mirror(attributeName);
    }
    sync();
  });
  observer.observe(select, { childList: true, subtree: true, attributes: true, attributeFilter: ['disabled', 'hidden', ...associations] });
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
      item.setAttribute('aria-selected', String(option.selected));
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
      menu.setAttribute('popover', 'manual');
      menu.showPopover();
    }
    menu.onkeydown = event => {
      const items = [...menu.querySelectorAll('button')].filter(item => item.classList.contains('item') && !item.disabled);
      const current = items.findIndex(item => item === document.activeElement);
      const next = nextChoice(event, current, items.length);
      if (next === null) return;
      event.preventDefault();
      items[next].focus();
    };

    const state = { button, menu, modal, onModalClose: closeSelect };
    openSelect = state;
    if (!placeSelect(state, visibleViewport())) return;
    modal?.addEventListener('close', state.onModalClose, { once: true });
    button.setAttribute('aria-expanded', 'true');
    requestAnimationFrame(() => menu.classList.add('on'));
    const selected = menu.querySelector('[aria-selected="true"]:not(:disabled)') || menu.querySelector('button:not(:disabled)') || menu;
    if (selected instanceof HTMLElement) selected.focus({ preventScroll:true });
  };

  button.onkeydown = event => {
    if (['ArrowDown', 'ArrowUp'].includes(event.key) && nextChoice(event, -1, 1) !== null) {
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
