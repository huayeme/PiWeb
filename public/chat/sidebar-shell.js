import { t } from '../../shared/i18n.js';
import { activateDrawer, restoreFocus } from '../core/overlay.js';
import { ICON } from '../core/icons.js';

export function createSidebarShell({ openButton, closeButton, backdrop, side, onCloseNav }) {
  const narrow = matchMedia('(max-width: 820px)');
  let rail = false;
  let dismissDrawer;

  function syncRailHandle() {
    const handle = document.getElementById('side-resizer');
    if (!handle) return;
    handle.title = rail ? t('sidebar.expandHint') : t('sidebar.resizeHint');
    handle.setAttribute('aria-label', rail ? t('sidebar.expand') : t('sidebar.resize'));
  }

  function syncNav() {
    const expanded = narrow.matches ? !!dismissDrawer : !rail;
    openButton.setAttribute('aria-expanded', String(expanded));
    if (narrow.matches) openButton.setAttribute('aria-haspopup', 'dialog');
    else openButton.removeAttribute('aria-haspopup');
    closeButton.classList.toggle('ui-touch', narrow.matches);
    openButton.title = openButton.ariaLabel = t('sidebar.expand');
    closeButton.title = closeButton.ariaLabel = t(narrow.matches ? 'sidebar.close' : 'sidebar.collapse');
  }

  function closeNav({restore = true} = {}) {
    onCloseNav?.();
    if (!dismissDrawer) return false;
    document.body.classList.remove('nav');
    const dismiss = dismissDrawer;
    dismissDrawer = null;
    syncNav();
    dismiss({restore});
    return true;
  }

  function applyRail() {
    document.body.classList.toggle('rail', rail);
    syncNav();
    syncRailHandle();
  }

  const setRail = value => {
    rail = value;
    applyRail();
  };

  const syncCloseIcon = () => { closeButton.innerHTML = narrow.matches ? ICON.close : ICON.sidebar; };
  syncCloseIcon();
  applyRail();
  narrow.addEventListener('change', () => {
    syncCloseIcon();
    if (!narrow.matches) closeNav({restore:rail});
    else if (side.contains(document.activeElement)) restoreFocus(openButton);
    applyRail();
  });

  function openDrawer() {
    if (!narrow.matches || dismissDrawer) return;
    document.body.classList.add('nav');
    dismissDrawer = activateDrawer(side, {backdrop, focus:closeButton, invoker:openButton, requestClose:closeNav});
    syncNav();
  }
  openButton.onclick = () => {
    if (narrow.matches) openDrawer();
    else { setRail(false); restoreFocus(closeButton); }
  };

  closeButton.onclick = () => {
    if (narrow.matches) closeNav();
    else { setRail(true); restoreFocus(openButton); }
  };

  const handle = document.createElement('div');
  handle.id = 'side-resizer';
  handle.tabIndex = 0;
  handle.setAttribute('role', 'separator');
  handle.setAttribute('aria-label', t('sidebar.resize'));
  handle.setAttribute('aria-orientation', 'vertical');
  handle.title = t('sidebar.resizeHint');
  side.append(handle);

  let width = null;
  let drag = null;
  const desktop = matchMedia('(min-width:821px)');
  const rem = () => parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
  const minimum = () => 16 * rem();
  const maximum = () => Math.max(minimum(), Math.min(26 * rem(), innerWidth * 0.35));
  const clampWidth = value => Math.max(minimum(), Math.min(maximum(), value));

  function applyWidth() {
    if (width) document.documentElement.style.setProperty('--sidebar-width', `${clampWidth(width)}px`);
    else document.documentElement.style.removeProperty('--sidebar-width');
    handle.setAttribute('aria-valuemin', String(Math.round(minimum())));
    handle.setAttribute('aria-valuemax', String(Math.round(maximum())));
    handle.setAttribute('aria-valuenow', String(Math.round(side.getBoundingClientRect().width)));
    dispatchEvent(new Event('workbenchresize'));
  }

  function setWidth(value) {
    width = clampWidth(value);
    applyWidth();
  }

  syncRailHandle();
  handle.addEventListener('pointerdown', event => {
    if (document.body.classList.contains('rail')) {
      if (event.button === 0) { event.preventDefault(); setRail(false); }
      return;
    }
    if (event.button !== 0 || !desktop.matches) return;
    event.preventDefault();
    drag = { id: event.pointerId, x: event.clientX, width: side.getBoundingClientRect().width };
    handle.setPointerCapture(event.pointerId);
    document.body.classList.add('side-dragging');
  });
  handle.addEventListener('pointermove', event => {
    if (drag?.id === event.pointerId) setWidth(drag.width + event.clientX - drag.x);
  });
  const finish = () => { drag = null; document.body.classList.remove('side-dragging'); };
  for (const name of ['pointerup', 'pointercancel', 'lostpointercapture']) handle.addEventListener(name, finish);
  handle.addEventListener('dblclick', () => { width = null; applyWidth(); });
  handle.addEventListener('keydown', event => {
    if (document.body.classList.contains('rail')) {
      if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); setRail(false); }
      return;
    }
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    setWidth(
      event.key === 'Home' ? minimum()
        : event.key === 'End' ? maximum()
          : side.getBoundingClientRect().width + (event.key === 'ArrowLeft' ? -16 : 16)
    );
  });
  addEventListener('resize', () => { if (!desktop.matches) finish(); applyWidth(); });
  applyWidth();

  return Object.freeze({ closeNav, openDrawer });
}
