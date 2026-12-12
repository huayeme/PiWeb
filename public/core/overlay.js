import { PiToast } from './toast.js';
import { closeSelect } from './select.js';

// Overlays share background isolation and focus restoration without native dialogs.
const FOCUSABLE = 'a[href],button,input,select,textarea,summary,[tabindex]';
const overlays = [];
const isolated = new Set(); // Only undo inert attributes owned here.
let overlayObserver;

const tabbableItems = root => [...root.querySelectorAll(FOCUSABLE)].filter(el =>
  el.tabIndex >= 0 && !el.matches(':disabled') && !el.closest('[inert]') &&
  el.getClientRects().length && getComputedStyle(el).visibility === 'visible');

export function trapFocus(root, event) {
  const items = tabbableItems(root);
  const active = document.activeElement;
  const direction = event.shiftKey ? Node.DOCUMENT_POSITION_FOLLOWING : Node.DOCUMENT_POSITION_PRECEDING;
  // A programmatically focused heading or dialog can also be a tab boundary.
  if (root.contains(active) && items.some(el => el.compareDocumentPosition(active) & direction)) return;
  event.preventDefault();
  (event.shiftKey ? items.at(-1) : items[0])?.focus();
}

function syncOverlayBackground() {
  const top = overlays.at(-1)?.back;
  for (const node of isolated) {
    if (!top || node === top || node.parentElement !== document.body) {
      node.inert = false;
      isolated.delete(node);
    }
  }
  if (top) {
    for (const node of document.body.children) {
      if (node !== top && !node.inert) {
        node.inert = true;
        isolated.add(node);
      }
    }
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
    if (node.classList.contains('toast-host') || node.classList.contains('menu')) continue;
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
  overlayObserver ??= new MutationObserver(syncOverlayBackground);
  overlayObserver.observe(document.body, { childList: true });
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
    if (!overlays.length) overlayObserver.disconnect();
    if (wasTop && !restoreFocus(previous)) {
      const top = overlays.at(-1);
      const candidates = top
        ? [scope?.querySelector('.sheet-title,h1,h2'), top.focus]
        : [fallback?.(), scope?.querySelector('h1,h2'), scope, document.querySelector('main'), document.querySelector('header'), document.body];
      candidates.some(target => restoreFocus(target, true));
    }
    return true;
  };
}

export function showOverlay(back, { focus = null, onEscape = null, dismissOnBackdrop = false } = {}) {
  const deactivate = activateOverlay(back, focus || back.querySelector('[autofocus]') || back);
  const close = () => deactivate(true);
  const escape = () => (onEscape || close)();
  back.addEventListener('keydown', event => {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      escape();
    } else if (event.key === 'Tab') {
      trapFocus(back, event);
    }
  });
  if (dismissOnBackdrop) {
    back.addEventListener('mousedown', event => { if (event.target === back) escape(); });
  }
  return { close };
}
