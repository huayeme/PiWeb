import { t } from '../../shared/i18n.js';
import { ICON } from './icons.js';
import { activateOverlay, showOverlay, trapFocus } from './overlay.js';
import {
  canSegment,
  createSelectManager,
  enhanceSelect,
  enhanceSelects,
  installSelectListeners,
  syncSelects,
} from './select.js';
import { PiToast } from './toast.js';

const esc = s => String(s).replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
const attribute = value => esc(value).replace(/"/g, '&quot;');
const shortPath = p => String(p || '').replace(/^(?:\/(?:home|Users)\/[^/]+|[A-Za-z]:[\\/]+Users[\\/][^\\/]+)/i, '~');

function element(tag, cls, text) {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text != null) node.textContent = text;
  return node;
}

function decision({ title, tip = '', okText = t('ui.ok'), danger = false, value, notice = false, cancelText = t('ui.cancel') }) {
  return new Promise(resolve => {
    const dialog = element('div', 'modal-back' + (danger ? ' danger-confirm' : ''));
    dialog.setAttribute('role', 'dialog');
    dialog.setAttribute('aria-modal', 'true');
    dialog.setAttribute('aria-label', title);
    dialog.tabIndex = -1;
    const content = tip || value !== undefined ? `<div class="modal-content"><p class="tip">${tip}</p></div>` : '';
    dialog.innerHTML = `<form class="modal"><h3>${esc(title)}</h3>${content}</form>`;
    const cancelButton = components.button(cancelText);
    const okButton = components.button(okText, { kind: 'primary', type: 'submit' });
    const acts = element('div', 'modal-acts ui-toolbar ui-actions-end');
    acts.append(cancelButton, okButton);
    dialog.querySelector('form').append(acts);
    if (notice) cancelButton.hidden = true;
    let input;
    if (value !== undefined) {
      input = document.createElement('input');
      input.className = 'txt';
      input.value = String(value);
      input.setAttribute('aria-label', title);
      dialog.querySelector('.modal-content').append(input);
    }
    let lifecycle = null;
    let settled = false;
    const finish = result => {
      if (settled) return;
      settled = true;
      lifecycle.close();
      resolve(result);
    };
    dialog.querySelector('form').onsubmit = event => {
      event.preventDefault();
      finish(input ? input.value : true);
    };
    cancelButton.onclick = () => finish(input ? null : false);
    lifecycle = showOverlay(dialog, {
      focus: input || (danger ? cancelButton : okButton),
      onEscape: () => finish(input ? null : false),
      dismissOnBackdrop: true,
    });
    input?.select();
  });
}

function askConfirm(title, tip, okText, options = {}) {
  return decision({ title, tip, okText, ...options });
}

function askPrompt(title, value = '') {
  return decision({ title, value });
}

function confirmText(message, { title = t('ui.confirmTitle'), okText = t('ui.ok'), danger = false, cancelText } = {}) {
  return askConfirm(title, esc(message), okText, { danger, cancelText });
}

function aiStatus(event) {
  if (event.type === 'tool_execution_start') return t('activity.executing');
  if (event.type === 'message_update') {
    const type = event.assistantMessageEvent?.type || '';
    if (type.startsWith('thinking_')) return t('activity.thinking');
    if (type.startsWith('text_')) return t('activity.output');
  }
  return null;
}

function viewImage(source) {
  const viewer = element('div', 'chat-image-viewer');
  viewer.setAttribute('role', 'dialog');
  viewer.setAttribute('aria-modal', 'true');
  viewer.setAttribute('aria-label', t('ui.imageAlt'));
  viewer.tabIndex = -1;
  const image = document.createElement('img');
  image.src = source;
  image.alt = t('ui.imageAlt');
  const close = document.createElement('button');
  close.type = 'button';
  close.className = 'ghost';
  close.setAttribute('aria-label', t('ui.closeImage'));
  close.innerHTML = ICON.close;
  let lifecycle = null;
  close.onclick = () => lifecycle.close();
  viewer.append(image, close);
  lifecycle = showOverlay(viewer, { focus: close, onEscape: () => lifecycle.close(), dismissOnBackdrop: true });
}

// Every short notice goes through the global queue; controls that show results inline must not use it.
function showNotice(text, options) {
  return PiToast.show(text, options);
}

function syncGuidedField(field, input) {
  if (!field || !input || field.dataset.guidedBound) return;
  field.dataset.guidedBound = '1';
  const sync = () => { field.dataset.filled = input.value.length > 0 ? 'true' : 'false'; };
  input.addEventListener('input', sync);
  input.addEventListener('change', sync);
  input.form?.addEventListener('reset', () => queueMicrotask(sync));
  sync();
}

let initialized = false;
function initialize() {
  if (initialized) return;
  initialized = true;
  for (const button of document.querySelectorAll('[data-ui-icon]')) {
    button.innerHTML = ICON[button.dataset.uiIcon];
  }
  for (const field of document.querySelectorAll('.ui-guided-field')) {
    syncGuidedField(field, field.querySelector('input,textarea'));
  }
  document.addEventListener('click', event => {
    const image = event.target.closest?.('img.output-image');
    if (!image) return;
    event.preventDefault();
    viewImage(image.currentSrc || image.src);
  });
  installSelectListeners();
}

const components = Object.freeze({
  listToolbar({ title = '', count = '', options = [], value, onChange, actions = [] } = {}) {
    const root = element('div', 'ui-toolbar-kit');
    const head = element('div', 'ui-toolbar-kit-head');
    const heading = element('h2', '', title);
    const counter = element('span', 'ui-toolbar-kit-count', count);
    const actionBox = element('div', 'ui-toolbar-kit-actions');
    actionBox.append(...actions);
    head.append(heading, counter, actionBox);
    const controls = element('div', 'ui-toolbar-kit-controls');
    if (options.length) {
      controls.append(canSegment(options)
        ? components.segmented({ label: t('ui.viewOf', { title }), options, value, onChange })
        : createSelectManager()({ label: t('ui.viewOf', { title }), options, value, onChange }));
    }
    root.append(head, controls);
    return { root, head, heading, counter, actions: actionBox, controls };
  },
  select({ label = '', options = [], value, onChange } = {}) {
    const select = element('select', 'sel ui-toolbar-kit-select');
    select.setAttribute('aria-label', label || t('ui.select'));
    for (const item of options) {
      const option = element('option', '', item.text);
      option.value = item.value;
      select.append(option);
    }
    if (value !== undefined) select.value = value;
    select.onchange = () => onChange?.(select.value);
    return select;
  },
  // One avatar: an optional image over a fallback of initials or a glyph.
  avatar({ name = '', src = '', glyph = null, className = '' } = {}) {
    const root = element('span', 'ui-avatar' + (className ? ' ' + className : ''));
    root.setAttribute('aria-hidden', 'true');
    const image = element('img', 'ui-avatar-image');
    image.alt = '';
    const fallback = element('span', 'ui-avatar-fallback');
    root.append(image, fallback);
    const initial = () => [...String(name || '')][0] || '';
    const showImage = () => { image.hidden = false; fallback.hidden = true; root.classList.add('avatar-ready'); };
    const showFallback = () => { image.hidden = true; fallback.hidden = false; root.classList.remove('avatar-ready'); };
    image.onload = showImage;
    image.onerror = showFallback;
    function set(next = {}) {
      if ('name' in next) name = next.name;
      if ('glyph' in next) glyph = next.glyph;
      if (glyph != null) fallback.innerHTML = glyph;
      else fallback.textContent = initial();
      image.alt = name;
      if (next.src) {
        if (image.getAttribute('src') !== next.src) image.src = next.src;
        showFallback();
        if (image.complete && image.naturalWidth > 0) showImage();
      } else {
        image.removeAttribute('src');
        showFallback();
      }
    }
    set({ src });
    return { root, set };
  },
  searchField({ placeholder = t('ui.search'), label = placeholder, value = '', onChange } = {}) {
    const root = element('div', 'ui-search-field');
    const input = element('input');
    input.type = 'search';
    input.placeholder = placeholder;
    input.value = value;
    input.setAttribute('aria-label', label);
    const glyph = element('span', 'ui-search-glyph');
    glyph.innerHTML = ICON.search;
    glyph.setAttribute('aria-hidden', 'true');
    const clear = element('button', 'ui-icon ui-search-clear');
    clear.type = 'button';
    clear.hidden = !input.value;
    clear.title = t('ui.clearSearch');
    clear.setAttribute('aria-label', clear.title);
    clear.innerHTML = ICON.close;
    const clearValue = () => {
      input.value = '';
      input.dispatchEvent(new Event('input', { bubbles: true }));
    };
    input.addEventListener('input', () => {
      clear.hidden = !input.value;
      onChange?.(input.value);
    });
    clear.onclick = () => { input.focus(); clearValue(); };
    root.append(glyph, input, clear);
    return { root, input, clearValue };
  },
  button(label, { kind = 'secondary', onClick, disabled = false, type = 'button', title = '' } = {}) {
    const variant = kind === 'primary' ? ' ui-primary primary' : kind === 'danger' ? ' ui-danger danger' : '';
    const button = element('button', 'ui-button' + variant, label);
    button.type = type;
    button.disabled = disabled;
    if (title) button.title = button.ariaLabel = title;
    if (onClick) button.addEventListener('click', onClick);
    return button;
  },
  input({ label = '', value = '', multiline = false, placeholder = '' } = {}) {
    const input = element(multiline ? 'textarea' : 'input', multiline ? 'ta' : 'txt');
    if (!multiline) input.type = 'text';
    input.value = value;
    input.placeholder = placeholder;
    if (label) input.setAttribute('aria-label', label);
    return input;
  },
  guidedField(input, { id, hint, example, control = input } = {}) {
    if (!hint && !example) return control;
    const field = element('div', 'ui-guided-field');
    const guide = element('div', 'ui-field-guide');
    guide.id = id;
    if (hint) guide.append(element('div', 'ui-field-hint', hint));
    if (example) {
      const sample = element('div', 'ui-field-example');
      sample.append(element('span', '', t('ui.fieldExample')), element('code', '', example));
      guide.append(sample);
    }
    input.setAttribute('aria-describedby', [id, input.getAttribute('aria-describedby')].filter(Boolean).join(' '));
    field.append(guide, control);
    syncGuidedField(field, input);
    return field;
  },
  passwordToggle(input) {
    if (input.dataset.pwToggle) return input.parentElement;
    input.dataset.pwToggle = '1';
    const wrap = element('span', 'input-wrap');
    const button = element('button', 'ui-icon pw-toggle');
    button.type = 'button';
    button.setAttribute('aria-pressed', 'false');
    button.innerHTML = `<span class="pw-eye">${ICON.eye}</span><span class="pw-eye-off">${ICON.eyeOff}</span>`;
    const show = value => {
      input.type = value ? 'text' : 'password';
      button.setAttribute('aria-pressed', String(value));
      button.setAttribute('aria-label', t(value ? 'site.hidePassword' : 'site.showPassword'));
    };
    if (input.parentNode) input.before(wrap);
    wrap.append(input, button);
    show(false);
    button.onclick = () => show(input.type === 'password');
    input.form?.addEventListener('reset', () => show(false));
    return wrap;
  },
  toggle({ label, checked = false, onChange } = {}) {
    const button = element('button', 'sw');
    button.type = 'button';
    button.setAttribute('role', 'switch');
    button.setAttribute('aria-label', label || t('ui.switch'));
    button.setAttribute('aria-checked', String(checked));
    button.append(element('i'));
    Object.defineProperty(button, 'checked', {
      get: () => button.getAttribute('aria-checked') === 'true',
      set: value => button.setAttribute('aria-checked', String(Boolean(value))),
    });
    button.onclick = () => {
      const value = button.getAttribute('aria-checked') !== 'true';
      button.setAttribute('aria-checked', String(value));
      onChange?.(value);
    };
    return button;
  },
  canSegment,
  segmented({ label, options = [], value, onChange, disabled = false, readOnly = false } = {}) {
    const group = element('div', 'ui-segmented');
    group.setAttribute('role', 'radiogroup');
    group.setAttribute('aria-label', label || t('ui.options'));
    let current = value;
    const buttons = options.map(option => {
      const button = element('button', '', option.text);
      button.type = 'button';
      button.setAttribute('role', 'radio');
      button.disabled = disabled || !!option.disabled;
      if (option.reason) button.title = option.reason;
      button.onclick = () => {
        if (button.disabled || readOnly || Object.is(current, option.value)) return;
        group.value = option.value;
        onChange?.(option.value);
      };
      group.append(button);
      return button;
    });
    const paint = () => {
      let entry = buttons.findIndex((button, index) => !button.disabled && Object.is(options[index].value, current));
      if (entry < 0) entry = buttons.findIndex(button => !button.disabled);
      buttons.forEach((button, index) => {
        button.setAttribute('aria-checked', String(Object.is(options[index].value, current)));
        button.tabIndex = index === entry ? 0 : -1;
      });
    };
    Object.defineProperty(group, 'value', { get: () => current, set: next => { current = next; paint(); } });
    group.setAttribute('aria-disabled', String(disabled));
    group.setAttribute('aria-readonly', String(readOnly));
    group.onkeydown = event => {
      if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) return;
      const enabled = buttons.filter(button => !button.disabled);
      if (!enabled.length) return;
      event.preventDefault();
      const index = enabled.indexOf(document.activeElement);
      const next = event.key === 'Home' ? enabled[0]
        : event.key === 'End' ? enabled.at(-1)
        : enabled[(index + (event.key === 'ArrowLeft' || event.key === 'ArrowUp' ? -1 : 1) + enabled.length) % enabled.length];
      next.focus();
      next.click();
    };
    paint();
    return group;
  },
  stepper({ label, value, min, max, step = 1, fallback = 0, onChange } = {}) {
    const box = element('div', 'step');
    const input = element('input');
    input.type = 'number';
    input.inputMode = 'numeric';
    input.value = value ?? '';
    input.placeholder = t('ui.notSet');
    input.step = String(step);
    input.setAttribute('aria-label', label || t('ui.number'));
    if (min !== undefined) input.min = String(min);
    if (max !== undefined) input.max = String(max);
    const apply = next => {
      if (next !== undefined) {
        if (min !== undefined) next = Math.max(min, next);
        if (max !== undefined) next = Math.min(max, next);
      }
      input.value = next ?? '';
      onChange?.(next);
    };
    const make = (direction, icon, text) => {
      const button = element('button');
      button.type = 'button';
      button.innerHTML = icon;
      button.setAttribute('aria-label', text + (label || t('ui.number')));
      button.onclick = () => apply(Number(input.value || fallback) + direction * step);
      return button;
    };
    input.onchange = () => {
      if (input.value === '' || input.validity.badInput) apply(undefined);
      else if (Number.isFinite(input.valueAsNumber)) apply(input.valueAsNumber);
    };
    box.append(make(-1, ICON.minus, t('ui.decrease')), input, make(1, ICON.plus, t('ui.increase')));
    return box;
  },
  chips({ label, options = [], values = [], onChange } = {}) {
    const group = element('div', 'chips');
    const selected = new Set(values);
    group.setAttribute('role', 'group');
    group.setAttribute('aria-label', label || t('ui.multi'));
    for (const option of options) {
      const button = element('button', 'chip', option);
      button.type = 'button';
      const paint = () => {
        button.classList.toggle('on', selected.has(option));
        button.setAttribute('aria-pressed', String(selected.has(option)));
      };
      paint();
      button.onclick = () => {
        if (selected.has(option)) selected.delete(option);
        else selected.add(option);
        paint();
        onChange?.([...selected]);
      };
      group.append(button);
    }
    return group;
  },
  section(title, { note = '' } = {}) {
    const section = element('section', 'set-sec');
    const head = element('div', 'set-sec-head');
    head.append(element('h3', 'st', title));
    if (note) head.append(element('span', 'sn', note));
    section.append(head);
    return section;
  },
  groupFields(root) {
    const sections = [...(root.matches?.('.set-sec') ? [root] : []), ...root.querySelectorAll('.set-sec')];
    for (const section of sections) {
      let group = null;
      for (const child of [...section.children]) {
        if (!child.classList.contains('set-item')) { group = null; continue; }
        if (!group) { group = element('div', 'set-group'); child.before(group); }
        group.append(child);
      }
    }
    return root;
  },
  group(...items) { const group = element('div', 'set-group'); group.append(...items); return group; },
  toolbar(...items) { const row = element('div', 'set-acts ui-toolbar'); row.append(...items); return row; },
  stack(...items) { const stack = element('div', 'ui-stack'); stack.append(...items); return stack; },
  formGrid(...items) { const grid = element('div', 'ui-form-grid'); grid.append(...items); return grid; },
  field(label, { control, description = '', inline = false } = {}) {
    const item = element('div', 'set-item');
    const head = element('div', 'set-head');
    const text = element('div', 'set-label', label);
    const ctl = element('div', 'set-ctl');
    head.append(text);
    item.append(head);
    (inline ? head : item).append(ctl);
    if (control) ctl.append(control);
    if (description) item.append(element('div', 'set-desc', description));
    return { item, head, label: text, control: ctl };
  },
  sheet({ title, search = false, onClose, className = '' } = {}) {
    const back = element('div', 'sheet-back');
    const sheet = element('div', 'sheet ui-scope');
    if (className) sheet.classList.add(...className.split(/\s+/).filter(Boolean));
    sheet.setAttribute('role', 'dialog');
    sheet.setAttribute('aria-modal', 'true');
    sheet.setAttribute('aria-label', title || '');
    const head = element('div', 'sheet-head');
    const close = element('button', 'x ui-icon');
    close.type = 'button';
    close.title = t('ui.close');
    close.setAttribute('aria-label', t('ui.close'));
    close.innerHTML = ICON.close;
    head.append(element('h2', 'sheet-title', title), close);
    sheet.append(head);
    let searchInput = null;
    if (search) {
      const row = element('div', 'sheet-search');
      const field = components.searchField({ label: t('ui.searchSettings') });
      searchInput = field.input;
      searchInput.spellcheck = false;
      row.append(field.root);
      sheet.append(row);
    }
    const body = element('div', 'sheet-body');
    const foot = element('div', 'sheet-foot');
    sheet.append(body, foot);
    back.append(sheet);
    const dismiss = () => onClose?.();
    close.onclick = dismiss;
    back.onclick = event => { if (event.target === back) dismiss(); };
    back.addEventListener('keydown', event => {
      if (event.defaultPrevented) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        dismiss();
      } else if (event.key === 'Tab') {
        trapFocus(sheet, event);
      }
    });
    return {
      back, sheet, body, foot, search: searchInput,
      open: options => activateOverlay(back, options.focus, options.fallback),
    };
  },
  settingsNavigator({ dialog, head, body, pages, onSelect }) {
    const compact = matchMedia('(max-width:760px)');
    const layout = element('div', 'settings-layout');
    const sidebar = element('div', 'settings-sidebar');
    const nav = element('nav', 'settings-nav');
    nav.setAttribute('aria-label', t('settings.categories'));
    sidebar.append(nav);
    layout.append(sidebar, body);
    head.after(layout);
    dialog.classList.add('settings-navigator');

    const title = head.querySelector('.sheet-title');
    const detail = element('span', 'settings-detail-title');
    detail.tabIndex = -1;
    title.replaceChildren(element('span', 'settings-window-title', title.textContent), detail);
    const back = element('button', 'ui-icon settings-back');
    back.type = 'button';
    back.ariaLabel = back.title = t('common.back');
    back.innerHTML = ICON.chevronLeft;
    head.prepend(back);

    const buttons = new Map();
    let selected;
    function syncCurrentPage() {
      const current = !compact.matches || layout.classList.contains('settings-detail') ? selected : null;
      for (const [item, button] of buttons) {
        if (item === current) button.setAttribute('aria-current', 'page');
        else button.removeAttribute('aria-current');
      }
    }
    function select(page, { showDetail = true, focus = false } = {}) {
      selected = page;
      detail.textContent = t(page.title);
      for (const item of buttons.keys()) item.content.hidden = item !== page;
      layout.classList.toggle('settings-detail', showDetail);
      syncCurrentPage();
      onSelect?.(page);
      body.scrollTop = 0;
      if (focus && compact.matches) (showDetail ? detail : buttons.get(page)).focus({ preventScroll: true });
    }
    for (const page of pages) {
      const button = element('button', 'settings-nav-item ui-nav-row');
      button.type = 'button';
      const icon = element('span', 'settings-nav-icon');
      icon.innerHTML = ICON[page.icon];
      const arrow = element('span', 'settings-nav-arrow');
      arrow.innerHTML = ICON.chevronRight;
      button.append(icon, element('span', '', t(page.title)), arrow);
      button.onclick = () => select(page, { focus: true });
      buttons.set(page, button);
      nav.append(button);
    }
    back.onclick = () => {
      layout.classList.remove('settings-detail');
      syncCurrentPage();
      buttons.get(selected)?.focus({ preventScroll: true });
    };
    dialog.addEventListener('keydown', event => {
      if (event.key !== 'Escape' || !compact.matches || !layout.classList.contains('settings-detail')) return;
      event.preventDefault();
      back.click();
    });
    function reset(options) {
      compact.addEventListener('change', syncCurrentPage);
      select(pages[0], options);
    }
    dialog.addEventListener('close', () => compact.removeEventListener('change', syncCurrentPage));
    reset({ showDetail: false });
    return {
      reset,
      setDisabled: value => { for (const button of buttons.values()) button.disabled = value; },
    };
  },
  modal({ title = '', label = '', className = '', sheet = true, footer = false, onClose, dismissOnBackdrop = false } = {}) {
    const back = element('div', 'sheet-back');
    back.hidden = true;
    const dialog = element('div', (sheet ? 'sheet ' : 'ui-dialog ') + 'ui-scope' + (className ? ' ' + className : ''));
    dialog.setAttribute('role', 'dialog');
    dialog.setAttribute('aria-modal', 'true');
    dialog.setAttribute('aria-label', label || title);
    dialog.tabIndex = -1;
    back.append(dialog);
    const head = element('div', 'sheet-head');
    const heading = element('h2', 'sheet-title', title);
    heading.tabIndex = -1;
    const close = element('button', 'x ui-icon');
    close.type = 'button';
    close.title = t('ui.close');
    close.setAttribute('aria-label', t('ui.close'));
    close.innerHTML = ICON.close;
    head.append(heading, close);
    const body = element('div', 'sheet-body');
    const foot = element('div', 'sheet-foot');
    dialog.append(head, body);
    if (footer) dialog.append(foot);

    let deactivate = null;
    const requestClose = () => { if (onClose) onClose(); else dialog.close(); };
    const closeDialog = () => {
      if (!deactivate?.()) return false;
      deactivate = null;
      dialog.dispatchEvent(new Event('close'));
      return true;
    };
    Object.defineProperty(dialog, 'open', { get: () => back.isConnected && !back.hidden });
    dialog.close = closeDialog;
    close.onclick = requestClose;
    back.addEventListener('keydown', event => {
      if (back.hidden) return;
      if (event.key === 'Escape') {
        if (event.defaultPrevented) return;
        event.preventDefault();
        event.stopPropagation();
        requestClose();
      } else if (event.key === 'Tab') {
        trapFocus(dialog, event);
      }
    });
    if (dismissOnBackdrop) {
      back.addEventListener('mousedown', event => { if (event.target === back && !back.hidden) requestClose(); });
    }
    return {
      dialog, back, head, heading, body, foot, close,
      open() {
        if (!back.hidden) return;
        deactivate = activateOverlay(back, dialog.querySelector('[autofocus]') || heading);
      },
    };
  },
});

export const PiUI = {
  initialize,
  createSelectManager,
  components,
  enhanceSelect,
  enhanceSelects,
  syncSelects,
  icons: ICON,
  escape: esc,
  attribute,
  shortPath,
  aiStatus,
  viewImage,
  showNotice,
  confirm: askConfirm,
  confirmText,
  prompt: askPrompt,
  element,
  passwordToggle: components.passwordToggle,
};
