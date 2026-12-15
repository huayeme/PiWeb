import { t } from '../../shared/i18n.js';
import { ICON } from './icons.js';
import { activateOverlay, bindOverlayControls, showOverlay } from './overlay.js';
import {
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

let nextFieldId = 0;
function appendDescription(node, id) {
  const ids = node.getAttribute('aria-describedby')?.split(/\s+/).filter(Boolean) ?? [];
  if (!ids.includes(id)) node.setAttribute('aria-describedby', [...ids, id].join(' '));
}

function createSwitch(label, { legacy = false, checked = false, onChange = undefined } = {}) {
  const control = element(legacy ? 'button' : 'span', legacy ? 'settings-switch sw' : 'settings-switch');
  const input = legacy ? control : element('input');
  if (legacy) input.type = 'button';
  else { input.type = 'checkbox'; control.append(input); }
  input.setAttribute('role', 'switch');
  input.setAttribute('aria-label', label || t('ui.switch'));
  const track = element('span', 'settings-switch-track');
  track.setAttribute('aria-hidden', 'true');
  control.append(track);
  function setChecked(value) {
    if (legacy) input.setAttribute('aria-checked', String(Boolean(value)));
    else input.checked = Boolean(value);
  }
  setChecked(checked);
  if (legacy) input.onclick = () => {
    const next = input.getAttribute('aria-checked') !== 'true';
    setChecked(next);
    onChange?.(next);
  };
  else if (onChange) input.addEventListener('change', () => onChange(input.checked));
  return {input, control, setChecked};
}

/** @param {{title:string, tip?:string, okText?:string, danger?:boolean, value?:string, notice?:boolean, cancelText?:string}} options */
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
    const okButton = components.button(okText, { kind: danger ? 'danger-solid' : 'primary', type: 'submit' });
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

/** @param {string} message @param {{title?:string, okText?:string, danger?:boolean, cancelText?:string}} [options] */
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

/** @param {string|HTMLImageElement} source */
function viewImage(source) {
  const viewer = element('div', 'chat-image-viewer');
  viewer.setAttribute('role', 'dialog');
  viewer.setAttribute('aria-modal', 'true');
  viewer.setAttribute('aria-label', t('ui.imageAlt'));
  viewer.tabIndex = -1;
  const image = document.createElement('img');
  const candidates = typeof source === 'string' ? [] :
    [...source.closest('.msg')?.querySelectorAll('img.output-image, .atts .att img') ?? []]
      .filter(item => item instanceof HTMLImageElement);
  /** @type {Array<string|HTMLImageElement>} */
  const items = candidates.length ? candidates : [source];
  let index = Math.max(0, items.indexOf(source));
  const close = document.createElement('button');
  close.type = 'button';
  close.className = 'ghost';
  close.setAttribute('aria-label', t('ui.closeImage'));
  close.innerHTML = ICON.close;
  let lifecycle = null;
  close.onclick = () => lifecycle.close();
  viewer.append(image, close);
  function navButton(key, icon, direction) {
    const button = element('button', 'image-viewer-nav');
    button.type = 'button';
    button.ariaLabel = t(key);
    button.innerHTML = icon;
    button.onclick = () => show(index + direction);
    return button;
  }
  const previous = navButton('ui.previousImage', ICON.chevronLeft, -1);
  const next = navButton('ui.nextImage', ICON.chevronRight, 1);
  function show(position) {
    if (position < 0 || position >= items.length) return;
    index = position;
    const item = items[index];
    image.src = typeof item === 'string' ? item : item.currentSrc || item.src;
    image.alt = typeof item === 'string' ? t('ui.imageAlt') : item.alt || t('ui.imageAlt');
    previous.disabled = index === 0;
    next.disabled = index === items.length - 1;
  }
  if (items.length > 1) {
    previous.classList.add('image-viewer-prev');
    viewer.append(previous, next);
    viewer.addEventListener('keydown', event => {
      if (!['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
      event.preventDefault();
      show(index + (event.key === 'ArrowLeft' ? -1 : 1));
    });
    let touch;
    image.addEventListener('touchstart', event => { touch = event.touches.length === 1 ? event.touches[0] : null; }, {passive:true});
    image.addEventListener('touchend', event => {
      if (!touch || event.touches.length) return;
      const end = event.changedTouches[0];
      const horizontal = end.clientX - touch.clientX;
      if (Math.abs(horizontal) >= 45 && Math.abs(horizontal) > Math.abs(end.clientY - touch.clientY)) {
        show(index + (horizontal < 0 ? 1 : -1));
      }
      touch = null;
    }, {passive:true});
  }
  show(index);
  lifecycle = showOverlay(viewer, { focus: close, onEscape: () => lifecycle.close(), dismissOnBackdrop: true });
}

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
    button.innerHTML = ICON[button.getAttribute('data-ui-icon')];
  }
  for (const field of document.querySelectorAll('.ui-guided-field')) {
    syncGuidedField(field, field.querySelector('input,textarea'));
  }
  document.addEventListener('click', event => {
    if (!(event.target instanceof Element)) return;
    const trigger = event.target.closest('.output-image-preview');
    const image = trigger?.querySelector('img.output-image') || event.target.closest('img.output-image');
    if (!(image instanceof HTMLImageElement)) return;
    if (image.complete && !image.naturalWidth && image.closest('a[download]')) return;
    event.preventDefault();
    if (trigger instanceof HTMLElement) trigger.focus({preventScroll:true});
    viewImage(image);
  });
  installSelectListeners();
}

function dialogFrame({title = '', label = '', className = '', sheet = true}) {
  const back = element('div', 'sheet-back');
  const dialog = element('div', (sheet ? 'sheet' : 'ui-dialog') + ' ui-scope');
  if (className) dialog.classList.add(...className.split(/\s+/).filter(Boolean));
  dialog.setAttribute('role', 'dialog');
  dialog.setAttribute('aria-modal', 'true');
  dialog.setAttribute('aria-label', label || title);
  const head = element('div', 'sheet-head');
  const heading = element('h2', 'sheet-title', title);
  heading.tabIndex = -1;
  const close = components.iconButton(t('ui.close'), {icon:ICON.close});
  close.classList.add('x');
  head.append(heading, close);
  const body = element('div', 'sheet-body');
  const foot = element('div', 'sheet-foot');
  dialog.append(head, body);
  back.append(dialog);
  return {back, dialog, head, heading, body, foot, close};
}

const components = Object.freeze({
  /** @param {{label?:string, options?:{text:string, value:string}[], value?:string, onChange?:(value:string)=>void}} [config] */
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
    /** @param {{name?:string, glyph?:string|null, src?:string}} [next] */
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
  /** @param {{placeholder?:string, label?:string, value?:string, onChange?:(value:string)=>void}} [config] */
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
    const update = () => { clear.hidden = !input.value; onChange?.(input.value); };
    input.addEventListener('input', event => {
      if (!event.isComposing) update();
    });
    input.addEventListener('compositionend', update);
    clear.onclick = () => { input.focus(); clearValue(); };
    root.append(glyph, input, clear);
    return { root, input, clearValue };
  },
  /** @param {string} label @param {{kind?:string, onClick?:(event:MouseEvent)=>void, disabled?:boolean, type?:'button'|'submit'|'reset', title?:string, size?:string, touch?:boolean}} [config] */
  button(label, { kind = 'secondary', onClick = undefined, disabled = false, type = 'button', title = '', size = '', touch = false } = {}) {
    const variant = kind === 'danger-solid' ? ' ui-primary primary ui-danger-solid'
      : kind === 'primary' ? ' ui-primary primary' : kind === 'danger' ? ' ui-danger danger' : kind === 'quiet' ? ' ui-quiet' : '';
    const button = element('button', 'ui-button' + variant, label);
    button.type = type === 'submit' || type === 'reset' ? type : 'button';
    button.disabled = disabled;
    if (size) button.classList.add(`ui-${size}`);
    if (touch) button.classList.add('ui-touch');
    if (title) button.title = button.ariaLabel = title;
    if (onClick) button.addEventListener('click', onClick);
    return button;
  },
  iconButton(label, { icon = '', onClick = undefined, disabled = false, size = '', touch = false } = {}) {
    const button = element('button', 'ui-icon');
    button.type = 'button';
    button.disabled = disabled;
    button.title = button.ariaLabel = label;
    button.innerHTML = icon || '';
    if (size) button.classList.add(`ui-${size}`);
    if (touch) button.classList.add('ui-touch');
    if (onClick) button.addEventListener('click', onClick);
    return button;
  },
  notice(text = '', { tone = 'status' } = {}) {
    const notice = element('p', 'ui-notice', text);
    notice.dataset.tone = tone;
    notice.setAttribute('role', tone === 'error' ? 'alert' : 'status');
    notice.hidden = !text;
    return notice;
  },
  paintStar(button, selected) {
    button.classList.add('ui-star');
    let shape = button.querySelector('.ui-star-shape');
    if (!shape) { shape = element('span', 'ui-star-shape'); button.prepend(shape); }
    shape.innerHTML = selected ? ICON.starFilled : ICON.star;
    button.setAttribute('aria-pressed', String(Boolean(selected)));
  },
  input({ label = '', value = '', multiline = false, placeholder = '' } = {}) {
    const input = element(multiline ? 'textarea' : 'input', multiline ? 'ta' : 'txt');
    if (!multiline) input.type = 'text';
    input.value = value;
    input.placeholder = placeholder;
    if (label) input.setAttribute('aria-label', label);
    return input;
  },
  /** @param {HTMLInputElement|HTMLTextAreaElement} input @param {{id?:string, hint?:string, example?:string, control?:HTMLElement}} [config] */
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
  section(title) {
    const section = element('section', 'set-sec');
    const head = element('div', 'set-sec-head');
    head.append(element('h3', 'st', title));
    section.append(head);
    return section;
  },
  group(...items) { const group = element('div', 'set-group'); group.append(...items); return group; },
  toolbar(...items) { const row = element('div', 'set-acts ui-toolbar'); row.append(...items); return row; },
  /** @param {{label?:string, options?:{text:string, value:string, disabled?:boolean, reason?:string}[], value?:string, onChange?:(value:string)=>void, disabled?:boolean, readOnly?:boolean}} [config] */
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
        current = option.value;
        paint();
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
    function setDisabled(next) {
      group.setAttribute('aria-disabled', String(next));
      buttons.forEach((button, index) => { button.disabled = next || !!options[index].disabled; });
      paint();
    }
    setDisabled(disabled);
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
    return Object.assign(group, { setDisabled, setValue(next) { current = next; paint(); } });
  },
  /** @param {{label?:string, value?:string|number, min?:number, max?:number, step?:number, fallback?:number, onChange?:(value:number)=>void}} [config] */
  stepper({ label, value, min, max, step = 1, fallback = 0, onChange } = {}) {
    const box = element('div', 'step');
    const input = element('input');
    input.type = 'number';
    input.inputMode = 'numeric';
    input.value = String(value ?? '');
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
      input.value = String(next ?? '');
      onChange?.(next);
      box.dispatchEvent(new Event('input', {bubbles:true}));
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
  toggle({label = undefined, checked = false, onChange = undefined} = {}) {
    const {input, setChecked} = createSwitch(label, {legacy:true, checked, onChange});
    return Object.assign(input, {setChecked});
  },
  switch(label) { return createSwitch(label); },
  field(label, { control = undefined, description = '', inline = false, associate = /** @type {boolean | 'group'} */ (false), kind = '' } = {}) {
    const item = element('div', 'set-item');
    if (kind) item.classList.add(`ui-field-${kind}`);
    const head = element('div', 'set-head');
    // Association is opt-in while old callers still replace/move .set-label themselves.
    const inputs = 'input:not([type="hidden"]),select,textarea,button[role="switch"]';
    const target = !associate ? null : control?.matches(inputs) ? control
      : control?.matches('.settings-switch,.input-wrap') ? control.querySelector(inputs) : null;
    const id = associate ? `pi-field-${++nextFieldId}` : '';
    const text = element(target ? 'label' : 'div', 'set-label', label);
    const ctl = element('div', 'set-ctl');
    head.append(text);
    item.append(head);
    (inline ? head : item).append(ctl);
    if (control) ctl.append(control);
    const help = description ? element('div', 'set-desc', description) : null;
    if (help) item.append(help);
    let error, invalid = false;
    const group = associate === 'group' ? (control?.matches('[role="radiogroup"],[role="group"]') ? control : ctl) : null;
    const owner = group ?? target ?? (associate ? control : null);
    if (associate && owner) {
      text.id = `${id}-label`;
      if (group === ctl) group.setAttribute('role', 'group');
      if (target) {
        target.id ||= `${id}-control`;
        text.htmlFor = target.id;
      }
      if (!owner.hasAttribute('aria-labelledby')) owner.setAttribute('aria-labelledby', text.id);
      if (help) {
        help.id = `${id}-description`;
        appendDescription(owner, help.id);
      }
    }
    function setError(message = '', {field = Boolean(target)} = {}) {
      if (!error && !message) return;
      if (!error) {
        error = components.notice('', {tone:'error'});
        error.classList.add('set-err');
        if (id) { error.id = `${id}-error`; if (owner) appendDescription(owner, error.id); }
        item.append(error);
      }
      if (target && invalid) target.removeAttribute('aria-invalid');
      invalid = Boolean(field && target && message);
      if (invalid) target.setAttribute('aria-invalid', 'true');
      error.hidden = !message;
      error.textContent = message;
    }
    return { item, head, label: text, control: ctl, setError };
  },
  sheet({ title = '', onClose = undefined, onEscape = undefined, className = '' } = {}) {
    const frame = dialogFrame({title, className});
    const {back, dialog, foot, close} = frame;
    dialog.append(foot);
    const requestClose = () => onClose?.();
    close.onclick = requestClose;
    bindOverlayControls(back, {root:dialog, requestClose, onEscape:() => {
      if (!onEscape?.()) requestClose();
    }, backdropEvent:'click'});
    return {...frame, sheet:dialog, open:options => activateOverlay(back, options.focus, options.fallback)};
  },
  modal({ title = '', label = '', className = '', sheet = true, footer = false, onClose = undefined, onEscape = undefined, dismissOnBackdrop = false } = {}) {
    const frame = dialogFrame({title, label, className, sheet});
    const {back, dialog, heading, foot, close} = frame;
    back.hidden = true;
    dialog.tabIndex = -1;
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
    bindOverlayControls(back, {root:dialog, requestClose, onEscape:() => {
      if (!onEscape?.()) requestClose();
    }, backdropEvent:dismissOnBackdrop ? 'mousedown' : ''});
    return {
      ...frame,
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
