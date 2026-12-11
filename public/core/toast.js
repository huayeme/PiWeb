import { PiCoreRules } from './core-rules.js';
import { ICON } from './icons.js';
import { formatUserError } from '../../shared/error-format.js';

/* Global notices: one at a time; a newer notice replaces the current one and restarts its timer. Embedded panels forward them to the host. */
export const PiToast = (() => {
  const rules = PiCoreRules.notice;
  const defaultMs = rules.durationMs ?? 2200;
  const levelDurations = rules.durations || {};
  const exitMs = 180;
  const levelIcon = {
    notice: ICON.info,
    success: ICON.check,
    warning: ICON.alert,
    error: ICON.alert,
  };

  let host = null, polite = null, assertive = null, current = null;

  function mount() {
    if (host) return host;
    host = document.createElement('div');
    host.className = 'toast-host';
    polite = document.createElement('div');
    polite.className = 'toast-region';
    polite.setAttribute('role', 'status');
    polite.setAttribute('aria-live', 'polite');
    assertive = document.createElement('div');
    assertive.className = 'toast-region';
    assertive.setAttribute('role', 'alert');
    assertive.setAttribute('aria-live', 'assertive');
    host.append(polite, assertive);
    return host;
  }

  // Keep notices in the dialog for accessibility, but outside its clipping region.
  const popoverOpen = node => typeof node?.hidePopover === 'function' && node.matches(':popover-open');
  function place() {
    const node = mount();
    const overlay = [...document.querySelectorAll('.sheet-back:not([hidden]),.modal-back:not([hidden]),.chat-image-viewer:not([hidden])')]
      .filter(el => {
        const d = el.matches('[role="dialog"]') ? el : el.querySelector(':scope > [role="dialog"]');
        return !d || d.open !== false;
      }).at(-1);
    const modal = overlay ? (overlay.matches('[role="dialog"]') ? overlay : overlay.querySelector(':scope > [role="dialog"]')) : null;
    const target = modal ?? document.body;
    if (node.parentNode !== target) {
      if (popoverOpen(node)) node.hidePopover();
      target.append(node);
    }
    if (modal && typeof node.showPopover === 'function') {
      node.setAttribute('popover', 'manual');
      if (!popoverOpen(node)) node.showPopover();
    } else node.removeAttribute('popover');
  }

  function rehome() {
    if (!host) return;
    if (current) { place(); return; }
    if (!host.isConnected || host.closest('[hidden]')) {
      if (popoverOpen(host)) host.hidePopover();
      host.removeAttribute('popover');
      document.body.append(host);
    }
  }

  const region = level => (level === 'error' ? assertive : polite);
  const reducedMotion = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

  function remove(row, { immediate = true } = {}) {
    clearTimeout(row.timer);
    clearTimeout(row.exitTimer);
    row.timer = null;
    row.exitTimer = null;
    const finalize = () => {
      row.element?.remove();
      row.element = null;
      row.textEl = null;
      if (current === row) {
        current = null;
        if (popoverOpen(host)) host.hidePopover();
      }
    };
    if (immediate || !row.element || reducedMotion()) {
      finalize();
      return;
    }
    row.closing = true;
    row.element.classList.remove('on');
    row.exitTimer = setTimeout(finalize, exitMs);
  }

  function arm(row, ms = row.duration) {
    clearTimeout(row.timer);
    row.timer = null;
    row.remaining = ms;
    if (ms > 0) {
      row.startedAt = Date.now();
      row.timer = setTimeout(() => remove(row, { immediate: false }), ms);
    }
  }

  function pause(row) {
    if (!row.timer || row.closing) return;
    clearTimeout(row.timer);
    row.timer = null;
    row.remaining = Math.max(800, row.remaining - (Date.now() - row.startedAt));
  }

  function resume(row) {
    if (row.timer || row.closing || !(row.remaining > 0)) return;
    arm(row, row.remaining);
  }

  function paint(row) {
    place();
    const element = document.createElement('div');
    element.className = 'toast';
    element.dataset.level = row.level;
    const iconHtml = levelIcon[row.level] || ICON.info;
    const icon = document.createElement('span');
    icon.className = 'toast-icon';
    icon.setAttribute('aria-hidden', 'true');
    icon.innerHTML = iconHtml;
    const label = document.createElement('span');
    label.className = 'toast-text';
    label.textContent = row.text;
    element.append(icon, label);
    element.addEventListener('click', () => remove(row, { immediate: true }));
    element.addEventListener('pointerenter', () => pause(row));
    element.addEventListener('pointerleave', () => resume(row));
    region(row.level).append(element);
    row.element = element;
    row.textEl = label;
    requestAnimationFrame(() => { if (!row.closing) element.classList.add('on'); });
  }

  let bridge;
  function embedded() {
    return Boolean(bridge?.embedded) && typeof bridge.notify === 'function';
  }

  function show(text, { level = 'notice', duration, id = null } = {}) {
    const raw = String(text ?? '').trim();
    if (!raw) return false;
    const value = level === 'error' || level === 'warning' ? formatUserError(raw, null) : raw;
    if (!value) return false;
    if (embedded()) {
      try {
        bridge.notify('toast', { level, text: value, id, duration });
        return true;
      } catch {}
    }
    const key = id ? `id:${id}` : value;
    const ms = duration ?? levelDurations[level] ?? defaultMs;
    if (current) {
      if (!current.closing && current.key === key && current.level === level) {
        place();
        current.text = value;
        current.duration = ms;
        if (current.textEl) current.textEl.textContent = value;
        arm(current, ms);
        return true;
      }
      remove(current, { immediate: true });
    }
    const row = { key, level, text: value, duration: ms, remaining: ms, startedAt: 0, closing: false, element: null, textEl: null, timer: null, exitTimer: null };
    current = row;
    paint(row);
    arm(row, ms);
    return true;
  }

  function hide(id) {
    if (embedded()) {
      try {
        bridge.notify('toast', { id, hide: true });
        return true;
      } catch {}
    }
    if (current?.key === `id:${id}`) remove(current, { immediate: true });
  }

  function clear() {
    if (current) remove(current, { immediate: true });
  }

  // The host window receives forwarded notices from panels and shows them here.
  function attachPanel(panelBridge) {
    bridge = panelBridge;
    if (bridge.onHost && !bridge.embedded) {
      bridge.onHost('toast', data => (data?.hide ? hide(data.id) : show(data?.text, { level: data?.level, id: data?.id, duration: data?.duration })));
    }
  }

  return Object.freeze({ show, hide, clear, rehome, attachPanel });
})();
