import { closeSelect } from '../core/select.js';
import { restoreFocus } from '../core/overlay.js';
import { t } from '../../shared/i18n.js';

export function createSettingsPageHost(root, ui, {base, fallback, requestExit, transition}) {
  const stack = [];
  const title = root.getAttribute('aria-label');
  const top = () => stack.at(-1);

  function sync() {
    const active = top();
    for (const node of base) node.inert = !!active;
    for (const item of stack) item.el.inert = item !== active;
    root.setAttribute('aria-label', active?.title || title);
  }

  function exitState(entries = stack) {
    const states = entries.map(entry => entry.getExitState());
    return {busy:states.some(state => state.busy), labels:states.flatMap(state => state.labels)};
  }

  function removeFrom(index, focus = true) {
    closeSelect();
    const removed = stack.splice(index);
    const origin = removed[0]?.returnFocus;
    removed.reverse();
    for (const entry of removed) {
      entry.el.inert = true;
      entry.el.remove();
    }
    sync();
    if (focus && removed.length) {
      const anchor = typeof origin === 'function' ? origin() : origin;
      [anchor, top()?.heading, fallback()].some(node => restoreFocus(node));
    }
    for (const entry of removed) entry.onClose();
  }

  function leave(entry, branch = false) {
    const index = stack.indexOf(entry);
    if (index < 0 || (!branch && entry !== top())) return Promise.resolve(false);
    return transition(() => exitState(stack.slice(index)), () => removeFrom(index));
  }

  function push({title, search = null, footer = false, onClose = () => {}, clearSearch = () => false,
    getExitState = () => ({busy:false, labels:[]}), instant = false,
    invoker = /** @type {Element | (() => Element)} */ (document.activeElement)}) {
    const page = ui.element('section', instant ? 'sheet-page settings-subpage sheet-page-instant' : 'sheet-page settings-subpage');
    const head = ui.element('div', 'sheet-head');
    const heading = ui.element('h2', 'sheet-title ui-panel-title', title);
    heading.tabIndex = -1;
    const back = ui.components.iconButton(t('common.back'), { icon:ui.icons.chevronLeft, touch:true });
    back.classList.add('settings-page-back');
    const closeButton = ui.components.iconButton(t('ui.close'), { icon:ui.icons.close, touch:true });
    closeButton.classList.add('x');
    head.append(back, heading, closeButton);
    const body = ui.element('div', 'sheet-body');
    const foot = ui.element('div', 'sheet-foot');
    page.append(head);
    if (search) page.append(search);
    page.append(body);
    if (footer) page.append(foot);
    const entry = {title, el:page, heading, returnFocus:invoker, clearSearch, onClose, getExitState};
    const close = () => leave(entry);
    back.onclick = () => void close();
    closeButton.onclick = () => void requestExit();

    closeSelect();
    root.append(page);
    if (!instant) {
      void page.offsetWidth;
      page.classList.add('in');
    }
    stack.push(entry);
    sync();
    restoreFocus(heading);
    return {el:page, body, foot, heading, closeButton, close, closeBranch:() => leave(entry, true)};
  }

  function handleEscape() {
    const entry = top();
    if (!entry) return false;
    if (!entry.clearSearch()) void leave(entry);
    return true;
  }

  return {push, exitState, handleEscape, removeAll:(focus = false) => removeFrom(0, focus), get depth() { return stack.length; }};
}
