/* Global notices: one at a time; a newer notice replaces the current one and restarts its timer. Embedded panels forward them to the host. */
(() => {
  const rules = globalThis.PiCoreRules?.notice ?? {};
  const defaultMs = rules.durationMs ?? 2000;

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

  // A dialog's animation can make it the fixed-position containing block and clip the
  // notice. Keep the notice in the modal for accessibility, but position it in the top layer.
  const popoverOpen = node => typeof node?.hidePopover === 'function' && node.matches(':popover-open');
  function place() {
    const node = mount();
    const overlay = [...document.querySelectorAll('.sheet-back:not([hidden]),.modal-back,.chat-image-viewer')].at(-1);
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

  const region = level => (level === 'error' ? assertive : polite);

  function remove(row) {
    clearTimeout(row.timer);
    row.timer = null;
    row.element?.remove();
    row.element = null;
    if (current === row) {
      current = null;
      if (popoverOpen(host)) host.hidePopover();
    }
  }

  function arm(row) {
    clearTimeout(row.timer);
    row.timer = row.duration > 0 ? setTimeout(() => remove(row), row.duration) : null;
  }

  function paint(row) {
    place();
    const element = document.createElement('div');
    element.className = 'toast';
    element.dataset.level = row.level;
    element.textContent = row.text;
    element.addEventListener('click', () => remove(row));
    region(row.level).append(element);
    row.element = element;
    requestAnimationFrame(() => element.classList.add('on'));
  }

  function embedded() {
    const bridge = globalThis.PiPanelBridge;
    return Boolean(bridge?.embedded) && typeof bridge.notify === 'function';
  }

  function show(text, { level = 'notice', duration, id = null } = {}) {
    const value = String(text ?? '').trim();
    if (!value) return false;
    if (embedded()) {
      try {
        globalThis.PiPanelBridge.notify('toast', { level, text: value, id, duration });
        return true;
      } catch {}
    }
    const key = id ? `id:${id}` : value;
    const ms = duration ?? defaultMs;
    if (current) {
      if (current.key === key && current.level === level) {
        place();
        current.text = value;
        current.duration = ms;
        current.element.textContent = value;
        arm(current);
        return true;
      }
      remove(current);
    }
    const row = { key, level, text: value, duration: ms, element: null, timer: null };
    current = row;
    paint(row);
    arm(row);
    return true;
  }

  function hide(id) {
    if (embedded()) {
      try {
        globalThis.PiPanelBridge.notify('toast', { id, hide: true });
        return true;
      } catch {}
    }
    if (current?.key === `id:${id}`) remove(current);
  }

  function clear() {
    if (current) remove(current);
  }

  // The host window receives forwarded notices from panels and shows them here.
  const bridge = globalThis.PiPanelBridge;
  if (bridge?.onHost && !bridge.embedded) {
    bridge.onHost('toast', data => (data?.hide ? hide(data.id) : show(data?.text, { level: data?.level, id: data?.id, duration: data?.duration })));
  }

  globalThis.PiToast = Object.freeze({ show, hide, clear });
})();
