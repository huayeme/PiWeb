import { PiToast } from './toast.js';
import { closeSelect } from './select.js';

const FOCUSABLE = 'a[href],button,input,select,textarea,summary,[tabindex]';
const overlays = [];
const drawers = [];
const isolated = new Set();
let overlayObserver;
const topLayer = () => overlays.at(-1) ?? drawers.at(-1);
export const hasOpenPopover = () => !!document.querySelector('[popover="auto"]:popover-open');

const tabbableItems = root => [...root.querySelectorAll(FOCUSABLE)].filter(el =>
  el.tabIndex >= 0 && !el.matches(':disabled') && !el.closest('[inert]') &&
  el.getClientRects().length && getComputedStyle(el).visibility === 'visible');

export function trapFocus(root, event) {
  const items = tabbableItems(root);
  const active = document.activeElement;
  const direction = event.shiftKey ? Node.DOCUMENT_POSITION_FOLLOWING : Node.DOCUMENT_POSITION_PRECEDING;
  if (root.contains(active) && items.some(el => el.compareDocumentPosition(active) & direction)) return;
  event.preventDefault();
  (event.shiftKey ? items.at(-1) : items[0])?.focus();
}

function syncOverlayBackground() {
  const top = topLayer();
  const keep = new Set();
  const parents = new Set();
  for (const branch of [top?.back, top?.backdrop]) {
    for (let node = branch; node?.parentElement && node !== document.body; node = node.parentElement) {
      keep.add(node);
      parents.add(node.parentElement);
    }
  }
  const background = new Set();
  overlayObserver?.disconnect();
  for (const parent of parents) {
    overlayObserver ??= new MutationObserver(syncOverlayBackground);
    overlayObserver.observe(parent, {childList:true});
    for (const node of parent.children) {
      if (node instanceof HTMLElement && !keep.has(node) && !(top.backdrop && node.classList.contains('toast-host'))) {
        background.add(node);
      }
    }
  }
  for (const node of isolated) {
    if (background.has(node)) continue;
    node.inert = false;
    isolated.delete(node);
  }
  for (const node of background) {
    if (node.inert) continue;
    node.inert = true;
    isolated.add(node);
  }
  document.body.classList.toggle('sheet-open', !!top);
}

export function restoreFocus(target, allowTemporaryTabIndex = false) {
  if (!target?.isConnected || target.closest('[inert]') || !target.getClientRects().length) return false;
  const temporary = allowTemporaryTabIndex && target.tabIndex < 0 && !target.hasAttribute('tabindex');
  if (temporary) target.tabIndex = -1;
  target.focus({ preventScroll: true });
  const focused = document.activeElement === target;
  if (temporary) {
    const cleanup = () => { if (target.getAttribute('tabindex') === '-1') target.removeAttribute('tabindex'); };
    if (focused) target.addEventListener('blur', cleanup, { once: true });
    else cleanup();
  }
  return focused;
}

function closePopovers() {
  for (const node of document.querySelectorAll('[popover]:popover-open')) {
    if (!(node instanceof HTMLElement) || node.classList.contains('toast-host') || node.classList.contains('menu')) continue;
    try { node.hidePopover(); } catch {}
  }
}

export function activateOverlay(back, focus, fallback) {
  const active = document.activeElement;
  const previous = active === document.body ? null : active;
  const scope = previous?.closest('[role="dialog"],main');
  closeSelect();
  closePopovers();
  document.body.append(back);
  back.hidden = false;
  const entry = { back, focus };
  overlays.push(entry);
  PiToast.rehome();
  syncOverlayBackground();
  restoreFocus(focus);
  return (remove = false) => {
    const index = overlays.indexOf(entry);
    if (index < 0) return false;
    const wasTop = index === overlays.length - 1;
    overlays.splice(index, 1);
    closeSelect();
    closePopovers();
    if (remove) back.remove();
    else back.hidden = true;
    PiToast.rehome();
    syncOverlayBackground();
    if (wasTop && !restoreFocus(previous)) {
      const top = topLayer();
      const candidates = top
        ? [scope && top.back.contains(scope) ? scope.querySelector('.sheet-title,h1,h2') : null, top.focus]
        : [fallback?.(), scope?.querySelector('h1,h2'), scope, document.querySelector('main'), document.querySelector('header'), document.body];
      candidates.some(target => restoreFocus(target, true));
    }
    return true;
  };
}

// Keep a covering drawer in its layout tree. Sheets still take precedence over it.
export function activateDrawer(back, {backdrop, focus, invoker, requestClose, fallback = null}) {
  const entry = {back, backdrop, focus};
  const listeners = new AbortController();
  const options = {signal:listeners.signal};
  const isTop = () => topLayer() === entry;
  // A docked panel that becomes a drawer on resize must not cover an already open drawer.
  drawers.unshift(entry);
  back.setAttribute('role', 'dialog');
  back.setAttribute('aria-modal', 'true');
  if (isTop()) { closeSelect(); closePopovers(); }
  syncOverlayBackground();
  const active = document.activeElement;
  if (isTop() && (!back.contains(active) || !active.getClientRects().length)) restoreFocus(focus);
  backdrop.addEventListener('mousedown', event => event.preventDefault(), options);
  backdrop.addEventListener('click', () => { if (isTop()) requestClose(); }, options);
  document.addEventListener('keydown', event => {
    if (!isTop() || event.defaultPrevented) return;
    if (event.key === 'Tab') trapFocus(back, event);
    if (event.key !== 'Escape' || event.isComposing || event.keyCode === 229 || hasOpenPopover()) return;
    event.preventDefault();
    event.stopPropagation();
    requestClose();
  }, options);
  return ({restore = true} = {}) => {
    const index = drawers.indexOf(entry);
    if (index < 0) return;
    const wasTop = isTop();
    drawers.splice(index, 1);
    listeners.abort();
    back.removeAttribute('role');
    back.removeAttribute('aria-modal');
    if (wasTop) { closeSelect(); closePopovers(); }
    syncOverlayBackground();
    if (!wasTop) return;
    const top = topLayer();
    if (top) {
      if (!top.back.contains(document.activeElement)) restoreFocus(top.focus, true);
    } else if (restore) {
      if (!restoreFocus(invoker)) restoreFocus(fallback || document.querySelector('main'), true);
    }
  };
}

export function bindOverlayControls(back, { root = back, requestClose, onEscape = requestClose, backdropEvent = '' }) {
  back.addEventListener('keydown', event => {
    if (event.defaultPrevented || back.hidden || back.inert) return;
    if (event.key === 'Escape') {
      if (hasOpenPopover()) return;
      event.stopPropagation();
      if (event.isComposing || event.keyCode === 229) return;
      event.preventDefault();
      onEscape();
    } else if (event.key === 'Tab') {
      trapFocus(root, event);
    }
  });
  if (backdropEvent === 'click') back.addEventListener('mousedown', event => {
    if (event.target === back) event.preventDefault();
  });
  if (backdropEvent) back.addEventListener(backdropEvent, event => {
    if (!back.hidden && !back.inert && event.target === back) requestClose();
  });
}

export function showOverlay(back, { focus = null, onEscape = null, dismissOnBackdrop = false } = {}) {
  const deactivate = activateOverlay(back, focus || back.querySelector('[autofocus]') || back);
  const close = () => deactivate(true);
  bindOverlayControls(back, {requestClose:onEscape || close, backdropEvent:dismissOnBackdrop ? 'mousedown' : ''});
  return { close };
}
