import { t } from '../../shared/i18n.js';

export function createSettingsPageHost(root, ui) {
  const stack = [];
  const behind = () => [...root.children].filter(node => !node.classList.contains('sheet-page'));
  const setBehind = on => { for (const node of behind()) node.inert = on; };

  function push({title, search = null, onClose = () => {}, canClose = () => true, instant = false, closeCurrent = false}) {
    const page = document.createElement('section');
    page.className = instant ? 'sheet-page settings-subpage sheet-page-instant' : 'sheet-page settings-subpage';
    page.setAttribute('role', 'dialog');
    page.setAttribute('aria-label', title || '');
    page.setAttribute('aria-modal', 'true');
    const head = document.createElement('div');
    head.className = 'sheet-head';
    const back = document.createElement('button');
    back.type = 'button';
    back.className = 'back';
    back.title = t('common.back');
    back.setAttribute('aria-label', t('common.back'));
    back.innerHTML = ui.icons.chevronLeft;
    const name = document.createElement('h2');
    name.className = 'sheet-title';
    name.tabIndex = -1;
    name.textContent = title || '';
    const closeButton = document.createElement('button');
    closeButton.type = 'button';
    closeButton.className = 'x ui-icon';
    closeButton.title = t('ui.close');
    closeButton.setAttribute('aria-label', t('ui.close'));
    closeButton.innerHTML = ui.icons.close;
    head.append(back, name, closeButton);
    const body = document.createElement('div');
    body.className = 'sheet-body';
    page.append(head);
    if (search) page.append(search);
    page.append(body);
    const entry = { el: page, body, returnFocus: document.activeElement, removed: false, onClose, canClose, instant };
    root.append(page);
    if (!instant) {
      void page.offsetWidth;
      page.classList.add('in');
    }
    const previous = stack.at(-1);
    if (previous) previous.el.inert = true;
    if (!stack.length) setBehind(true);
    stack.push(entry);
    function close() {
      if (entry.removed || stack.at(-1) !== entry || !entry.canClose()) return false;
      pop();
      entry.onClose();
      return true;
    }
    back.onclick = close;
    closeButton.onclick = closeCurrent ? close : () => {
      if (entry.removed || stack.at(-1) !== entry || !entry.canClose()) return;
      const closing = [...stack].reverse();
      removeAll();
      for (const item of closing) item.onClose();
    };
    page.addEventListener('keydown', event => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      event.preventDefault();
      event.stopPropagation();
      back.click();
    });
    name.focus({ preventScroll: true });
    return {...entry, close};
  }

  function pop() {
    const entry = stack[stack.length - 1];
    if (!entry) return;
    stack.pop();
    entry.removed = true;
    entry.el.classList.remove('in');
    entry.el.inert = true;
    entry.el.setAttribute('aria-hidden', 'true');
    const restore = () => {
      if (stack.length) {
        stack.at(-1).el.inert = false;
        if (entry.returnFocus?.isConnected) entry.returnFocus.focus({ preventScroll: true });
        else stack[stack.length - 1].el.querySelector('.back')?.focus({ preventScroll: true });
        return;
      }
      setBehind(false);
      if (entry.returnFocus?.isConnected) entry.returnFocus.focus({ preventScroll: true });
    };
    restore();
    if (entry.instant || matchMedia('(prefers-reduced-motion: reduce)').matches) entry.el.remove();
    else setTimeout(() => entry.el.remove(), 320);
  }

  function removeAll() {
    if (!stack.length) return;
    const first = stack[0];
    for (const entry of stack) { entry.removed = true; entry.el.remove(); }
    stack.length = 0;
    setBehind(false);
    if (first.returnFocus?.isConnected) first.returnFocus.focus({ preventScroll: true });
  }

  return { push, removeAll, get depth() { return stack.length; } };
}
