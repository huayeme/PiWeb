import { ICONS } from './icons.js';

export function el(tag, className = '', text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
}

export function iconEl(name, className = '') {
  const span = el('span', className ? `ui-icon ${className}` : 'ui-icon');
  span.innerHTML = ICONS[name] || '';
  return span;
}

export function createButton(label, { variant = 'default', size = 'md', icon = '', disabled = false, type = 'button', onClick } = {}) {
  const classes = ['ui-btn', variant !== 'default' ? variant : '', size === 'sm' ? 'sm' : ''].filter(Boolean).join(' ');
  const btn = el('button', classes);
  btn.type = type;
  btn.disabled = disabled;
  if (icon) btn.innerHTML = ICONS[icon] || '';
  if (label) btn.append(document.createTextNode(label));
  if (onClick) btn.onclick = onClick;
  return btn;
}

export function createIconButton(icon, { label = '', size = 'md', disabled = false, onClick } = {}) {
  const btn = el('button', size === 'sm' ? 'ui-icon-btn sm' : 'ui-icon-btn');
  btn.type = 'button';
  btn.disabled = disabled;
  if (label) btn.title = btn.ariaLabel = label;
  btn.innerHTML = ICONS[icon] || '';
  if (onClick) btn.onclick = onClick;
  return btn;
}

export function createSwitch({ checked = false, disabled = false, label = '', onChange } = {}) {
  const wrap = el('label', 'ui-switch');
  const input = document.createElement('input');
  input.type = 'checkbox';
  input.checked = checked;
  input.disabled = disabled;
  if (label) input.ariaLabel = label;
  input.onchange = () => onChange?.(input.checked);
  const track = el('span', 'ui-switch-track');
  wrap.append(input, track);
  return { root: wrap, input };
}

export function createSegmented({ options, value, label = '', onChange } = {}) {
  const group = el('div', 'ui-segmented');
  group.setAttribute('role', 'radiogroup');
  if (label) group.ariaLabel = label;
  let current = value;
  const buttons = options.map(opt => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.setAttribute('role', 'radio');
    if (opt.icon) btn.innerHTML = ICONS[opt.icon] || '';
    btn.append(document.createTextNode(opt.label));
    btn.onclick = () => {
      if (current === opt.value) return;
      current = opt.value;
      sync();
      onChange?.(current);
    };
    group.append(btn);
    return { btn, value: opt.value };
  });
  function sync() {
    for (const item of buttons) item.btn.setAttribute('aria-checked', String(item.value === current));
  }
  sync();
  return {
    root: group,
    setValue(next) { current = next; sync(); },
  };
}

export function createPasswordInput({ placeholder = '', value = '' } = {}) {
  const wrap = el('div', 'ui-input-wrap');
  const input = el('input', 'ui-input');
  input.type = 'password';
  input.placeholder = placeholder;
  input.value = value;
  let visible = false;
  const toggle = createIconButton('eye', {
    label: '显示密码',
    size: 'sm',
    onClick() {
      visible = !visible;
      input.type = visible ? 'text' : 'password';
      toggle.innerHTML = ICONS[visible ? 'eyeOff' : 'eye'];
      toggle.title = toggle.ariaLabel = visible ? '隐藏密码' : '显示密码';
    },
  });
  toggle.classList.add('ui-input-action');
  wrap.append(input, toggle);
  return { root: wrap, input };
}

export function createSearchInput({ placeholder = '搜索', onChange } = {}) {
  const wrap = el('div', 'ui-search');
  const icon = iconEl('search', 'ui-search-icon');
  const input = el('input', 'ui-input');
  input.type = 'search';
  input.placeholder = placeholder;
  const clear = createIconButton('close', {
    label: '清空',
    size: 'sm',
    onClick() {
      input.value = '';
      clear.hidden = true;
      onChange?.('');
      input.focus();
    },
  });
  clear.classList.add('ui-search-clear');
  clear.hidden = true;
  input.oninput = () => {
    clear.hidden = !input.value;
    onChange?.(input.value);
  };
  wrap.append(icon, input, clear);
  return { root: wrap, input };
}

let activeMenu = null;
export function closeMenu() {
  if (!activeMenu) return;
  const { menu, trigger } = activeMenu;
  activeMenu = null;
  menu.remove();
  trigger.setAttribute('aria-expanded', 'false');
}

document.addEventListener('pointerdown', event => {
  if (!activeMenu) return;
  const target = /** @type {Node} */ (event.target);
  if (!activeMenu.menu.contains(target) && !activeMenu.trigger.contains(target)) closeMenu();
});
document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && activeMenu) {
    const trigger = activeMenu.trigger;
    closeMenu();
    trigger.focus();
  }
});
window.addEventListener('resize', () => {
  if (activeMenu) closeMenu();
});
document.addEventListener('scroll', event => {
  if (!activeMenu) return;
  if (event.target instanceof Node && activeMenu.menu.contains(event.target)) return;
  closeMenu();
}, true);

export function openPopoverMenu({ trigger, groups, value, searchable = false, searchPlaceholder = '搜索…', above = false, onSelect }) {
  if (activeMenu?.trigger === trigger) { closeMenu(); return; }
  closeMenu();
  const menu = el('div', 'ui-menu');
  menu.setAttribute('role', 'listbox');
  let query = '';

  const listEl = el('div', 'ui-menu-list');
  function renderList() {
    listEl.replaceChildren();
    const q = query.trim().toLowerCase();
    let count = 0;
    for (const group of groups) {
      const items = !q ? group.items : group.items.filter(item =>
        `${group.label || ''} ${item.label} ${item.meta || ''}`.toLowerCase().includes(q));
      if (!items.length) continue;
      if (group.label) listEl.append(el('div', 'ui-menu-group', group.label));
      for (const item of items) {
        count++;
        const btn = el('button', 'ui-menu-item');
        btn.type = 'button';
        btn.setAttribute('role', 'option');
        btn.setAttribute('aria-selected', String(item.value === value));
        btn.append(iconEl('check', 'ui-menu-tick'), el('span', 'ui-menu-label', item.label));
        if (item.meta) btn.append(el('span', 'ui-menu-meta', item.meta));
        btn.onclick = () => {
          closeMenu();
          onSelect?.(item);
        };
        listEl.append(btn);
      }
    }
    if (!count) listEl.append(el('div', 'ui-menu-group', '无匹配结果'));
  }

  if (searchable) {
    const search = createSearchInput({
      placeholder: searchPlaceholder,
      onChange: next => { query = next; renderList(); },
    });
    const wrap = el('div', 'ui-menu-search');
    wrap.append(search.root);
    menu.append(wrap);
    queueMicrotask(() => search.input.focus());
  }
  renderList();
  menu.append(listEl);
  document.body.append(menu);

  const rect = trigger.getBoundingClientRect();
  const gap = 6;
  const margin = 8;
  const menuWidth = Math.max(rect.width, searchable ? 260 : 168);
  menu.style.width = `${Math.min(menuWidth, window.innerWidth - margin * 2)}px`;
  const h = menu.offsetHeight;
  const fitsAbove = rect.top - gap - h >= margin;
  const fitsBelow = rect.bottom + gap + h <= window.innerHeight - margin;
  const placeUp = above ? (fitsAbove || !fitsBelow) : (!fitsBelow && fitsAbove);
  const top = placeUp ? Math.max(margin, rect.top - gap - h) : Math.min(window.innerHeight - margin - h, rect.bottom + gap);
  const left = Math.max(margin, Math.min(rect.left, window.innerWidth - margin - menu.offsetWidth));
  menu.style.top = `${top}px`;
  menu.style.left = `${left}px`;
  trigger.setAttribute('aria-expanded', 'true');
  activeMenu = { menu, trigger };
}

export function createSelect({ options, value, label = '', onChange } = {}) {
  let current = value;
  const trigger = el('button', 'ui-select-trigger');
  trigger.type = 'button';
  trigger.setAttribute('aria-haspopup', 'listbox');
  trigger.setAttribute('aria-expanded', 'false');
  if (label) trigger.ariaLabel = label;
  const text = el('span', 'ui-select-label');
  const caret = iconEl('chevronDown', 'ui-select-caret');
  trigger.append(text, caret);
  function sync() {
    const hit = options.find(opt => opt.value === current);
    text.textContent = hit ? hit.label : '';
  }
  sync();
  trigger.onclick = () => {
    openPopoverMenu({
      trigger,
      groups: [{ items: options }],
      value: current,
      onSelect(item) {
        current = item.value;
        sync();
        onChange?.(current);
      },
    });
  };
  return { root: trigger, setValue(next) { current = next; sync(); } };
}

export function createSettingRow(label, control) {
  const row = el('div', 'ui-row');
  row.append(el('span', 'ui-row-label', label));
  const right = el('div', 'ui-row-control');
  if (Array.isArray(control)) right.append(...control);
  else right.append(control);
  row.append(right);
  return row;
}

let toastHost = null;
let toastTimer = null;
export function showToast(message, tone = 'info') {
  if (!toastHost) {
    toastHost = el('div', 'ui-toast-host');
    document.body.append(toastHost);
  }
  clearTimeout(toastTimer);
  toastHost.replaceChildren();
  const icon = tone === 'success' ? 'check' : tone === 'error' ? 'alert' : 'info';
  const toast = el('div', 'ui-toast');
  toast.dataset.tone = tone;
  toast.innerHTML = ICONS[icon];
  toast.append(el('span', '', message));
  toast.onclick = () => toast.remove();
  toastHost.append(toast);
  toastTimer = setTimeout(() => toast.remove(), 2600);
}
