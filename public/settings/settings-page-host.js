import { t } from '../../shared/i18n.js';
import { settingsNavItem } from './settings-presentation.js';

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
      removeAll();
    };
    page.addEventListener('keydown', event => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      event.preventDefault();
      event.stopPropagation();
      back.click();
    });
    name.focus({ preventScroll: true });
    return {...entry, close, heading:name, back, closeButton};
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
    const closing = stack.splice(0).reverse();
    for (const entry of closing) { entry.removed = true; entry.el.remove(); }
    setBehind(false);
    if (first.returnFocus?.isConnected) first.returnFocus.focus({ preventScroll: true });
    for (const entry of closing) entry.onClose();
  }

  return { push, removeAll, get depth() { return stack.length; } };
}

export function mountSettingsSections(ui, view, panes, {content, openFirst = false}) {
  const layout = ui.element('div', 'settings-layout');
  const sidebar = ui.element('aside', 'settings-sidebar');
  const nav = ui.element('nav', 'settings-nav');
  nav.setAttribute('aria-label', t('settings.categories'));
  sidebar.append(nav);
  view.el.classList.add('settings-categorized-page');
  view.body.before(layout);
  layout.append(sidebar, view.body);
  view.body.append(content);

  const compact = matchMedia('(max-width:760px)');
  const title = view.heading.textContent;
  let selected = panes[0], detail = openFirst;
  const items = new Map();
  for (const pane of panes) {
    const {page, name, id, icon} = pane;
    page.id = id;
    page.dataset.category = id;
    const item = settingsNavItem(ui, {page, name, icon, onSelect:() => select(pane)});
    items.set(pane, item);
    nav.append(item);
  }

  function sync() {
    const mobileDetail = compact.matches && detail;
    layout.classList.toggle('settings-detail', mobileDetail);
    view.heading.textContent = mobileDetail ? selected.name : title;
    for (const pane of panes) {
      pane.page.hidden = pane !== selected;
      const item = items.get(pane);
      if (pane === selected && (!compact.matches || mobileDetail)) item.setAttribute('aria-current', 'page');
      else item.removeAttribute('aria-current');
    }
  }

  function select(pane, focus = true) {
    selected = pane;
    detail = true;
    sync();
    view.body.scrollTop = 0;
    if (focus && compact.matches) view.heading.focus({preventScroll:true});
  }

  view.back.onclick = () => {
    if (!compact.matches || !detail) { view.close(); return; }
    detail = false;
    sync();
    items.get(selected).focus({preventScroll:true});
  };
  const viewport = new AbortController();
  compact.addEventListener('change', () => {
    if (compact.matches && view.body.contains(document.activeElement)) detail = true;
    sync();
    if (compact.matches && detail && sidebar.contains(document.activeElement)) view.heading.focus({preventScroll:true});
  }, {signal:viewport.signal});
  sync();
  return {select, dispose:() => viewport.abort(), get detailVisible() { return !compact.matches || detail; }};
}
