import { ICONS } from '../icons/index.js';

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

export function createButton(label, { variant = 'default', size = 'md', radius = 'auto', icon = '', disabled = false, loading = false, type = 'button', onClick } = {}) {
  if (variant === 'submit') variant = 'primary';
  const classes = [
    'ui-btn', variant,
    size === 'sm' ? 'sm' : '', radius === 'xl' ? 'radius-xl' : '',
  ].filter(Boolean).join(' ');
  const btn = el('button', classes);
  btn.type = type;

  function renderContent(isLoading) {
    btn.replaceChildren();
    if (isLoading) btn.append(el('span', 'ui-spinner'));
    else if (icon) btn.append(iconEl(icon));
    if (label) btn.append(el('span', 'ui-btn-label', label));
    btn.dataset.loading = isLoading ? 'true' : 'false';
    btn.disabled = disabled || isLoading;
  }

  renderContent(loading);
  btn.setLoading = next => renderContent(Boolean(next));
  if (onClick) btn.onclick = onClick;
  return btn;
}

export function createIconButton(icon, { label = '', size = 'md', selected = false, disabled = false, onClick } = {}) {
  const btn = el('button', size === 'sm' ? 'ui-icon-btn sm' : 'ui-icon-btn');
  btn.type = 'button';
  btn.disabled = disabled;
  if (selected) btn.setAttribute('aria-pressed', 'true');
  if (label) btn.title = btn.ariaLabel = label;
  btn.append(iconEl(icon));
  if (onClick) btn.onclick = onClick;
  btn.setSelected = next => {
    if (next) btn.setAttribute('aria-pressed', 'true');
    else btn.removeAttribute('aria-pressed');
  };
  return btn;
}

export function showCopyFeedback(button) {
  const check = iconEl('check');
  check.style.color = 'var(--success)';
  button.querySelector('.ui-icon').replaceWith(check);
  // 再次点击会替换旧对勾，上一轮动画结束时不会提前恢复新图标。
  const fade = check.animate([{ opacity: 1 }, { opacity: 0 }], {
    delay: 1850, duration: 150, fill: 'forwards',
  });
  fade.onfinish = () => check.replaceWith(iconEl('copy'));
}

export function createCheckbox({ label, onChange }) {
  const input = el('input', 'ui-checkbox');
  input.type = 'checkbox';
  input.title = input.ariaLabel = label;
  input.onchange = () => onChange?.(input.checked);
  return input;
}

export function createSwitch({ checked = false, disabled = false, label = '', onChange, inLabel = false } = {}) {
  const wrap = el(inLabel ? 'span' : 'label', 'ui-switch');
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
    if (opt.icon) btn.append(iconEl(opt.icon));
    btn.append(el('span', '', opt.label));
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
    const selected = buttons.find(item => item.value === current);
    const tabStop = selected || buttons[0];
    for (const item of buttons) {
      item.btn.setAttribute('aria-checked', String(item === selected));
      item.btn.tabIndex = item === tabStop ? 0 : -1;
    }
  }
  group.onkeydown = event => {
    if (event.isComposing || event.altKey || event.ctrlKey || event.metaKey) return;
    const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[event.key];
    if (!step) return;
    const enabled = buttons.filter(item => !item.btn.disabled);
    const index = enabled.findIndex(item => item.btn === event.target);
    if (index < 0) return;
    event.preventDefault();
    const next = enabled[(index + step + enabled.length) % enabled.length].btn;
    next.focus();
    next.click();
  };
  sync();
  return {
    root: group,
    setValue(next) { current = next; sync(); },
  };
}

// 原生 label 将上下留白计入触控区，不改变输入框的可见高度。
export function withInputTarget(control) {
  if (!mobile || !control.matches?.('input.ui-input')) return control;
  const target = el('label', 'ui-input-target');
  target.append(control);
  return target;
}

export function createField(control, { error = '' } = {}) {
  const wrap = el('div', 'ui-field');
  const errEl = el('div', 'ui-field-error');
  errEl.setAttribute('role', 'alert');
  const inputTarget = control.matches?.('input, textarea') ? control : control.querySelector?.('input, textarea');

  function setError(msg) {
    errEl.replaceChildren();
    if (msg) {
      errEl.append(iconEl('alert'), el('span', '', msg));
      errEl.hidden = false;
      inputTarget?.setAttribute('aria-invalid', 'true');
    } else {
      errEl.hidden = true;
      inputTarget?.removeAttribute('aria-invalid');
    }
  }

  wrap.append(withInputTarget(control), errEl);
  setError(error);
  function fail(message) {
    setError(message);
    inputTarget?.focus({ preventScroll: true });
    wrap.scrollIntoView({ block: 'nearest', container: 'nearest' });
  }
  return { root: wrap, setError, fail };
}

export function createReadOnlyText({ label = '', text = '' } = {}) {
  const root = el('div', 'ui-readonly-text t-body', text);
  if (label) {
    root.setAttribute('role', 'region');
    root.ariaLabel = label;
  }
  return root;
}

function attachmentSize(bytes) {
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let unit = 0;
  while (bytes >= 1024 && unit < units.length - 1) {
    bytes /= 1024;
    unit++;
  }
  return `${Number(bytes.toFixed(1))} ${units[unit]}`;
}

function previewAttachment(file) {
  const dialog = el('dialog', 'ui-attachment-preview');
  dialog.ariaLabel = file.name;
  const image = el('img');
  image.alt = file.name;
  image.src = URL.createObjectURL(file);
  const close = createIconButton('close', { label: '关闭图片', onClick: () => dialog.close() });
  dialog.append(image, close);
  dialog.onkeydown = event => event.stopPropagation();
  dialog.onclick = event => {
    if (event.target === dialog) dialog.close();
  };
  dialog.onclose = () => {
    URL.revokeObjectURL(image.src);
    dialog.remove();
  };
  document.body.append(dialog);
  dialog.showModal();
}

export function createAttachmentBar({ files = [], above = false } = {}) {
  const root = el('div', 'ui-attachments');
  root.setAttribute('role', 'group');
  root.ariaLabel = '附件';
  const picker = el('input');
  picker.type = 'file';
  picker.multiple = true;
  picker.onchange = () => {
    addFiles(picker.files);
    picker.value = '';
  };
  const addButton = createIconButton('plus', {
    label: '添加附件',
    onClick: () => openPopoverMenu({
      trigger: addButton,
      above,
      groups: [{ items: [
        { value: 'image', label: '图片', icon: 'image' },
        { value: 'file', label: '文件', icon: 'file' },
      ] }],
      onSelect({ value }) {
        picker.accept = value === 'image' ? 'image/*' : '';
        picker.click();
      },
    }),
  });
  addButton.setAttribute('aria-haspopup', 'listbox');

  function addFiles(items) {
    for (const file of items) {
      const item = el('div', 'ui-attachment');
      const info = el('div', 'ui-attachment-info');
      info.title = file.name;
      const name = el('span', 'ui-attachment-name t-body');
      const dot = file.name.lastIndexOf('.');
      const split = dot > 0 ? dot : file.name.length;
      name.append(el('span', '', file.name.slice(0, split)), file.name.slice(split));
      info.append(name, el('span', 't-caption', attachmentSize(file.size)));
      const icon = iconEl('fileText', 'ui-attachment-icon');
      item.append(icon, info);
      if (file.type?.startsWith('image/')) {
        const thumb = el('button', 'ui-attachment-thumb');
        thumb.type = 'button';
        thumb.title = thumb.ariaLabel = `放大 ${file.name}`;
        thumb.onclick = () => previewAttachment(file);
        const image = el('img');
        image.alt = '';
        image.onload = () => {
          URL.revokeObjectURL(image.src);
          icon.replaceWith(thumb);
        };
        image.onerror = () => URL.revokeObjectURL(image.src);
        thumb.append(image);
        image.src = URL.createObjectURL(file);
      }
      item.append(createIconButton('close', {
        label: `移除 ${file.name}`,
        onClick() {
          const next = item.nextElementSibling || item.previousElementSibling;
          item.remove();
          root.hidden = !root.childElementCount;
          root.dispatchEvent(new Event('input'));
          (next?.lastElementChild || addButton).focus({ preventScroll: true });
        },
      }));
      root.append(item);
    }
    root.hidden = !root.childElementCount;
    root.scrollTop = root.scrollHeight;
    if (mobile) root.scrollLeft = root.scrollWidth;
    if (items.length) root.dispatchEvent(new Event('input'));
  }

  function clear() {
    root.replaceChildren();
    root.hidden = true;
  }

  addFiles(files);
  return { root, addButton, addFiles, clear };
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
      toggle.replaceChildren(iconEl(visible ? 'eyeOff' : 'eye'));
      toggle.title = toggle.ariaLabel = visible ? '隐藏密码' : '显示密码';
    },
  });
  toggle.classList.add('ui-input-action');
  wrap.append(withInputTarget(input), toggle);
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
      input.dispatchEvent(new Event('input'));
      input.focus();
    },
  });
  clear.classList.add('ui-search-clear');
  clear.hidden = true;
  input.oninput = () => {
    clear.hidden = !input.value;
    onChange?.(input.value);
  };
  wrap.append(icon, withInputTarget(input), clear);
  return { root: wrap, input };
}

const mobile = document.documentElement.hasAttribute('data-mobile');
let activeMenu = null;
export function closeMenu({ restoreFocus = false } = {}) {
  if (!activeMenu) return;
  const { menu, trigger } = activeMenu;
  activeMenu = null;
  menu.remove();
  trigger.setAttribute('aria-expanded', 'false');
  if (restoreFocus) trigger.focus({ preventScroll: true });
}

document.addEventListener('pointerdown', event => {
  if (!activeMenu) return;
  const target = /** @type {Node} */ (event.target);
  if (!activeMenu.menu.contains(target) && !activeMenu.trigger.contains(target)) closeMenu();
});
document.addEventListener('keydown', event => {
  if (!activeMenu) return;
  if (event.key === 'Escape' || event.key === 'Tab') {
    // Tab 先收起菜单，再由浏览器从触发按钮继续正向或反向导航。
    closeMenu({ restoreFocus: true });
  } else if (activeMenu.onKeyDown) {
    activeMenu.onKeyDown(event);
  }
});
window.addEventListener('resize', () => {
  if (activeMenu?.reposition) activeMenu.reposition();
  else if (activeMenu) closeMenu();
});
for (const event of ['resize', 'scroll']) {
  window.visualViewport?.addEventListener(event, () => activeMenu?.reposition?.());
}
document.addEventListener('scroll', event => {
  if (!activeMenu) return;
  if (event.target instanceof Node && activeMenu.menu.contains(event.target)) return;
  // 键盘动画或消息区滚动不代表用户要收起菜单。仅滚动触发器所在列表时关闭。
  if (activeMenu.reposition) {
    if (event.target === document) return activeMenu.reposition();
    if (!event.target.contains(activeMenu.trigger)) return;
  }
  closeMenu();
}, true);

const MENU_MAX_WIDTH_RATIO = 1.6;

export function openPopoverMenu({ trigger, groups, value, searchable = false, searchPlaceholder = '搜索…', above = false, onSelect }) {
  if (activeMenu?.trigger === trigger) { closeMenu(); return; }
  closeMenu();
  const menu = el('div', 'ui-menu');
  menu.setAttribute('role', 'listbox');
  if (trigger.classList.contains('ui-thinking-btn')) menu.classList.add('ui-thinking-menu');
  let query = '';
  let optionBtns = [];
  let activeIndex = -1;

  const listEl = el('div', 'ui-menu-list');
  // 浮层挂在 body 下，补回触发器的排版继承。分组、说明、搜索框仍用各自的语义样式。
  const type = getComputedStyle(trigger);
  for (const key of ['fontFamily', 'fontSize', 'fontWeight', 'lineHeight', 'letterSpacing']) {
    listEl.style[key] = type[key];
  }

  function revealOption() {
    const option = optionBtns[activeIndex];
    if (!mobile) return option.scrollIntoView({ block: 'nearest' });
    // 仅移动选项列表，避免 WebView 将外层页面一并滚动。
    const row = option.getBoundingClientRect();
    const list = listEl.getBoundingClientRect();
    if (row.top < list.top) listEl.scrollTop += row.top - list.top;
    else if (row.bottom > list.bottom) listEl.scrollTop += row.bottom - list.bottom;
  }
  function setActive(index) {
    if (!optionBtns.length) { activeIndex = -1; return; }
    activeIndex = ((index % optionBtns.length) + optionBtns.length) % optionBtns.length;
    optionBtns.forEach((b, i) => b.dataset.active = i === activeIndex ? 'true' : 'false');
    revealOption();
  }

  let pending = false;
  function schedulePosition() {
    if (pending) return;
    pending = true;
    requestAnimationFrame(() => {
      pending = false;
      if (activeMenu?.menu === menu) positionMenu();
    });
  }
  function positionMenu() {
    const rect = trigger.getBoundingClientRect();
    // DOMRect 和 visualViewport 均使用 CSS 像素，按根字号换算菜单间距。
    const rem = parseFloat(getComputedStyle(document.documentElement).fontSize);
    const gap = rem * 0.3125;
    const margin = rem * 0.5;
    const viewport = window.visualViewport;
    const start = (viewport?.offsetLeft ?? 0) + margin;
    const available = Math.max(0, (viewport?.width ?? window.innerWidth) - 2 * margin);
    // 优先等宽；内容较长时沿中轴展开，触及边缘后平移而不压缩内边距。
    // 纯图标不代表内容宽度，只受可见区域限制。
    const limit = trigger.classList.contains('ui-icon-btn') ? available : Math.min(available, rect.width * MENU_MAX_WIDTH_RATIO);
    menu.style.width = `${Math.min(limit, Math.max(rect.width, contentWidth))}px`;
    const width = menu.getBoundingClientRect().width;
    const centered = rect.left + (rect.width - width) / 2;
    menu.style.left = `${Math.max(start, Math.min(centered, start + available - width))}px`;

    // 输入法改变可见区域时，浮层跟随触发按钮，优先让列表内部滚动。
    if (mobile) {
      const top = (viewport?.offsetTop || 0) + margin;
      const bottom = top + (viewport?.height || window.innerHeight) - 2 * margin;
      const up = rect.top - gap - top;
      const down = bottom - rect.bottom - gap;
      menu.style.maxHeight = `${Math.min(Math.max(up, down, 0), (viewport?.height ?? window.innerHeight) * 0.55)}px`;
      const height = menu.offsetHeight;
      const placeUp = above ? up >= height : down < height;
      menu.style.top = `${placeUp ? rect.top - gap - height : rect.bottom + gap}px`;
      return;
    }
    const h = menu.offsetHeight;
    const fitsAbove = rect.top - gap - h >= margin;
    const fitsBelow = rect.bottom + gap + h <= window.innerHeight - margin;
    const placeUp = above ? (fitsAbove || !fitsBelow) : (!fitsBelow && fitsAbove);
    const top = placeUp ? Math.max(margin, rect.top - gap - h) : Math.min(window.innerHeight - margin - h, rect.bottom + gap);
    menu.style.top = `${top}px`;
  }

  function renderList() {
    listEl.replaceChildren();
    optionBtns = [];
    activeIndex = -1;
    const q = query.trim().toLowerCase();
    for (const group of groups) {
      const items = !q ? group.items : group.items.filter(item =>
        `${group.label || ''} ${item.label} ${item.meta || ''}`.toLowerCase().includes(q));
      if (!items.length) continue;
      if (group.dividerBefore && optionBtns.length) listEl.append(createDivider());
      if (group.label) listEl.append(el('div', 'ui-menu-group t-menu-group', group.label));
      for (const item of items) {
        const btn = el('button', 'ui-menu-item ui-option');
        btn.type = 'button';
        btn.setAttribute('role', 'option');
        const isSelected = item.value === value;
        btn.setAttribute('aria-selected', String(isSelected));
        if (item.icon) btn.append(iconEl(item.icon, 'ui-menu-icon'));
        const label = el('span', 'ui-menu-label', item.label);
        btn.append(label);
        if (item.meta) btn.append(el('span', 'ui-menu-meta t-caption', item.meta));
        btn.title = item.meta ? `${item.label} · ${item.meta}` : item.label;
        const idx = optionBtns.length;
        btn.onmouseenter = () => setActive(idx);
        btn.onclick = () => {
          // 先归还焦点，选项回调打开的弹窗才能接管焦点并在关闭时返回这里。
          closeMenu({ restoreFocus: true });
          onSelect?.(item);
        };
        optionBtns.push(btn);
        if (isSelected) activeIndex = idx;
        listEl.append(btn);
      }
    }
    if (!optionBtns.length) listEl.append(el('div', 'ui-menu-group t-caption', '无匹配结果'));
  }

  if (searchable) {
    const search = createSearchInput({
      placeholder: searchPlaceholder,
      onChange: next => {
        query = next;
        renderList();
        positionMenu();
      },
    });
    const wrap = el('div', 'ui-menu-search');
    wrap.append(search.root);
    menu.append(wrap);
    if (!mobile) queueMicrotask(() => search.input.focus());
  }
  renderList();
  menu.append(listEl);
  document.body.append(menu);
  // 按完整列表的自然宽度测量一次，搜索过滤时保持宽度和中轴稳定。
  const contentWidth = menu.getBoundingClientRect().width;
  positionMenu();

  if (activeIndex >= 0) {
    revealOption();
  }

  trigger.setAttribute('aria-expanded', 'true');
  activeMenu = {
    menu,
    trigger,
    reposition: mobile ? schedulePosition : null,
    onKeyDown(event) {
      if (!optionBtns.length) return;
      if (event.key === 'ArrowDown') {
        event.preventDefault();
        setActive(activeIndex + 1);
      } else if (event.key === 'ArrowUp') {
        event.preventDefault();
        setActive(activeIndex <= 0 ? optionBtns.length - 1 : activeIndex - 1);
      } else if (event.key === 'Home') {
        event.preventDefault();
        setActive(0);
      } else if (event.key === 'End') {
        event.preventDefault();
        setActive(optionBtns.length - 1);
      } else if (event.key === 'Enter' && activeIndex >= 0) {
        event.preventDefault();
        optionBtns[activeIndex].click();
      }
    },
  };
}

export function createSelect({ options, value, label = '', variant = 'filled', onChange } = {}) {
  let current = value;
  const trigger = el('button', variant === 'ghost' ? 'ui-select-trigger ghost' : 'ui-select-trigger');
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

export function createFormSection(title, { subtitle = '', actions = null } = {}) {
  const sec = el('div', 'ui-section');
  const heading = el('h4', 'ui-section-title t-section', title);
  if (actions) {
    const head = el('div', 'ui-section-head');
    head.append(heading);
    const actWrap = el('div', 'ui-section-actions');
    if (Array.isArray(actions)) actWrap.append(...actions.filter(Boolean));
    else actWrap.append(actions);
    head.append(actWrap);
    sec.append(head);
  } else {
    sec.append(heading);
  }
  if (subtitle) sec.append(el('p', 'ui-section-sub t-caption', subtitle));
  return sec;
}

export function createDivider() {
  return el('div', 'ui-divider');
}

export function createSettingRow(label, control, { description = '', badges = [], badgesBelow = false, fullWidth = false, onClick } = {}) {
  const row = onClick ? el('button', 'ui-row ui-row-link') : el('div', 'ui-row');
  if (fullWidth) row.classList.add('ui-row-full');
  if (onClick) {
    row.type = 'button';
    row.onclick = onClick;
  }
  const textWrap = el('div', 'ui-row-text');
  const labelNode = el('span', 'ui-row-label', label);
  const badgeGroup = badges.length ? el('div', 'ui-row-label-wrap') : null;
  if (badgeGroup && !badgesBelow) {
    badgeGroup.append(labelNode);
    textWrap.append(badgeGroup);
  } else {
    textWrap.append(labelNode);
  }
  if (description) textWrap.append(el('span', 'ui-row-desc t-caption', description));
  if (badgeGroup && badgesBelow) textWrap.append(badgeGroup);
  for (const badge of badges) badgeGroup.append(el('span', 'ui-badge', badge));
  row.append(textWrap);
  const right = el('div', 'ui-row-control');
  if (Array.isArray(control)) right.append(...control);
  else right.append(withInputTarget(control));
  const field = right.querySelector('input, textarea, .ui-select-trigger, .ui-segmented');
  if (field && !field.hasAttribute('aria-label') && !field.hasAttribute('aria-labelledby')) {
    field.setAttribute('aria-label', label);
  }
  row.append(right);
  return row;
}

export function createActionBar({ left = [], right = [] } = {}) {
  const leftItems = Array.isArray(left) ? left.filter(Boolean) : [left].filter(Boolean);
  const rightItems = Array.isArray(right) ? right.filter(Boolean) : [right].filter(Boolean);
  const bar = el('div', leftItems.length ? 'ui-actions split' : 'ui-actions');
  if (leftItems.length) {
    const leftGroup = el('div', 'ui-actions-group');
    leftGroup.append(...leftItems);
    bar.append(leftGroup);
  }
  if (rightItems.length) {
    const rightGroup = el('div', 'ui-actions-group');
    rightGroup.append(...rightItems);
    bar.append(rightGroup);
  }
  return bar;
}

// 两端共用滚动区外的底部操作栏。
export function setFormActions(body, { submit, left, secondary, isDirty, syncSecondary }) {
  const bar = createActionBar(mobile
    ? { right: [left, secondary, submit] }
    : { left, right: [secondary, submit] });
  bar.classList.add('ui-form-actions');
  body.after(bar);
  function sync() {
    syncSecondary?.();
    submit.disabled = !isDirty();
  }
  if (isDirty) {
    body.oninput = body.onchange = body.onclick = sync;
    sync();
  }
  return sync;
}

function renderPane(body, render, preserveScroll = true) {
  const top = preserveScroll ? body.scrollTop : 0;
  body.oninput = body.onchange = body.onclick = null;
  body.parentElement.querySelector(':scope > .ui-form-actions')?.remove();
  body.replaceChildren();
  render();
  body.scrollTop = top;
}

export function createSwitchRow(label, switchOpts = {}) {
  const row = el('label', 'ui-row ui-row-switch');
  const sw = createSwitch({ ...switchOpts, label: switchOpts.label || label, inLabel: true });
  const textWrap = el('div', 'ui-row-text');
  textWrap.append(el('span', 'ui-row-label', label));
  if (switchOpts.description) textWrap.append(el('span', 'ui-row-desc t-caption', switchOpts.description));
  const right = el('div', 'ui-row-control');
  right.append(sw.root);
  row.append(textWrap, right);
  return { root: row, input: sw.input };
}

function buildSplitPane({ categories, active, searchable = false, searchPlaceholder = '搜索', renderContent, onNavigate }) {
  const drillDown = mobile && !!onNavigate;
  let activeId = drillDown ? null : active || categories[0]?.id;
  const body = el('div', 'ui-modal-body');
  const rail = el('div', 'ui-modal-rail');
  const nav = el('nav', 'ui-settings-nav');

  const main = el('div', 'ui-modal-main');
  const content = el('div', 'ui-settings-content');

  const navItems = [];
  function renderNav(filter = '') {
    nav.replaceChildren();
    navItems.length = 0;
    const q = filter.trim().toLowerCase();
    let visibleCount = 0;
    for (const cat of categories) {
      const hit = !q || cat.label.toLowerCase().includes(q) || cat.matches?.(q);
      if (!hit) continue;
      if (cat.dividerBefore && visibleCount > 0 && !q) {
        nav.append(el('div', 'ui-nav-divider'));
      }
      const btn = el('button', 'ui-nav-item ui-option');
      btn.type = 'button';
      if (drillDown && cat.renderProfile) cat.renderProfile(btn);
      else {
        if (cat.icon) btn.append(iconEl(cat.icon));
        btn.append(el('span', '', cat.label));
      }
      if (drillDown) btn.append(iconEl('chevronRight', 'ui-nav-chevron'));
      btn.setAttribute('aria-current', cat.id === activeId ? 'page' : 'false');
      btn.onclick = async () => {
        if (cat.id !== activeId && await (onNavigate || select)(cat.id) === false) return;
        if (q) cat.onSearch?.(q);
      };
      nav.append(btn);
      navItems.push({ cat, btn });
      visibleCount++;
    }
    if (!visibleCount) {
      nav.append(el('div', 'ui-menu-group t-caption', '无匹配设置'));
    }
  }

  let search;
  if (searchable) {
    search = createSearchInput({
      placeholder: searchPlaceholder,
      onChange: q => renderNav(q),
    });
    rail.append(search.root);
  }
  rail.append(nav);

  // Keep the current tab visible in the horizontal rail without scrolling the page.
  function revealSelection() {
    if (nav.scrollWidth <= nav.clientWidth) return;
    const current = navItems.find(item => item.cat.id === activeId);
    if (!current) return;
    const tab = current.btn.getBoundingClientRect();
    const area = nav.getBoundingClientRect();
    if (tab.left < area.left) nav.scrollLeft += tab.left - area.left;
    else if (tab.right > area.right) nav.scrollLeft += tab.right - area.right;
  }
  new ResizeObserver(revealSelection).observe(nav);

  function select(id, { preserveScroll = false, resetSearch = false } = {}) {
    activeId = id;
    if (drillDown) {
      rail.hidden = !!id;
      main.hidden = !id;
      if (!id) {
        if (resetSearch && search) {
          search.input.value = '';
          search.input.dispatchEvent(new Event('input'));
          nav.scrollTop = 0;
        } else renderNav(search?.input.value);
        renderPane(content, () => {}, false);
        return;
      }
    }
    const hit = categories.find(c => c.id === id) || categories[0];
    if (search?.input.value && !preserveScroll && !navItems.some(item => item.cat.id === id)) {
      search.input.value = '';
      search.input.dispatchEvent(new Event('input'));
    }
    for (const item of navItems) {
      item.btn.setAttribute('aria-current', item.cat.id === activeId ? 'page' : 'false');
    }
    revealSelection();
    renderPane(content, () => renderContent?.(content, hit.id), preserveScroll);
  }

  main.append(content);
  body.append(rail, main);
  if (!drillDown) renderNav();
  select(activeId);

  return {
    root: body,
    select,
    refresh: () => select(activeId, { preserveScroll: true }),
    getActive: () => activeId,
  };
}

export function trapModalTab(event, modal) {
  if (event.key !== 'Tab' || event.defaultPrevented || event.isComposing) return;
  // 子页切换、筛选和表单校验都会改变可聚焦的首尾控件。
  const controls = [...modal.querySelectorAll('button, input, textarea, select, a[href], [tabindex]')]
    .filter(node => node.tabIndex >= 0 && !node.matches(':disabled') && !node.closest('[inert]')
      && node.checkVisibility({ visibilityProperty: true }));
  const first = controls[0];
  const last = controls.at(-1);
  const current = document.activeElement;
  if (!controls.includes(current) || current === (event.shiftKey ? first : last)) {
    event.preventDefault();
    ((event.shiftKey ? last : first) || modal).focus();
  }
}

export function createNavigationModal({ title, categories, active, searchable = true, searchPlaceholder = '搜索设置', renderContent, onClose, isDirty, confirmDiscard }) {
  const modal = el('div', 'ui-modal');
  modal.setAttribute('role', 'dialog');
  modal.setAttribute('aria-modal', 'true');
  modal.setAttribute('aria-label', title);

  const head = el('div', 'ui-topbar ui-modal-head');
  const headLeft = el('div', 'ui-modal-head-left');
  const backBtn = createIconButton('arrowLeft', {
    label: '返回',
    onClick: () => { void goBack(); },
  });
  backBtn.hidden = !mobile;
  const titleEl = el('h3', 't-heading', title);
  headLeft.append(backBtn, titleEl);

  const headRight = el('div', 'ui-modal-head-right');
  async function requestClose() {
    if (!await canLeave()) return;
    clearSubpages();
    if (mobile) {
      rootPane.select(null, { resetSearch: true });
      syncHeader();
    } else rootPane.refresh();
    onClose?.();
  }
  const closeBtn = createIconButton('close', { label: `关闭${title}`, onClick: requestClose });
  if (!mobile) headRight.append(closeBtn);
  head.append(headLeft, headRight);

  const rootPane = buildSplitPane({
    categories,
    active,
    searchable,
    searchPlaceholder,
    renderContent,
    onNavigate: select,
  });

  /** @type {Array<{ el: HTMLElement, title: string, onBack?: () => void, isDirty?: () => boolean, refreshParent: boolean }>} */
  const stack = [];

  function syncHeader() {
    const top = stack[stack.length - 1];
    const hasSubpage = Boolean(top);
    head.classList.toggle('has-back', mobile || hasSubpage);
    backBtn.hidden = !mobile && !hasSubpage;
    const category = mobile && categories.find(cat => cat.id === rootPane.getActive());
    const currentTitle = top?.title || category?.label || title;
    titleEl.textContent = currentTitle;
    modal.setAttribute('aria-label', currentTitle);
  }

  function syncBodies() {
    rootPane.root.hidden = stack.length > 0;
    stack.forEach((entry, index) => {
      entry.el.hidden = index !== stack.length - 1;
    });
  }

  function pushSubpage({
    title: subTitle = '',
    layout = 'single',
    categories: subCategories = [],
    active: subActive,
    searchable: subSearchable = false,
    searchPlaceholder: subSearchPlaceholder = '搜索',
    render,
    renderContent: subRenderContent,
    onBack,
    isDirty,
    refreshParent = true,
  }) {
    const wrap = el('div', 'ui-modal-subpage');
    const entry = { el: wrap, title: subTitle, onBack, isDirty, refreshParent };

    const ctx = {
      back: ({ force = true } = {}) => popSubpage({ force }),
      pushSubpage: next => pushSubpage(next),
      rerender: () => {},
    };

    if (layout === 'split') {
      const split = buildSplitPane({
        categories: subCategories,
        active: subActive,
        searchable: subSearchable,
        searchPlaceholder: subSearchPlaceholder,
        renderContent: (container, catId) => subRenderContent?.(container, catId, ctx),
      });
      ctx.rerender = () => split.refresh();
      ctx.select = id => split.select(id);
      wrap.append(split.root);
    } else {
      const scroll = el('div', 'ui-modal-subpage-body');
      wrap.append(scroll);
      ctx.rerender = () => renderPane(scroll, () => render?.(scroll, ctx));
      ctx.rerender();
    }

    stack.push(entry);
    modal.append(wrap);
    syncBodies();
    syncHeader();
    return ctx;
  }

  let leaving = false;
  // 返回只丢弃栈顶。关闭、跨分类和跨工作区离开时，整条编辑路径只确认一次。
  async function canLeave(topOnly = false) {
    if (leaving) return false;
    const top = stack.at(-1);
    const dirty = topOnly ? top?.isDirty?.() : (rootPane.getActive() && isDirty?.()) || stack.some(page => page.isDirty?.());
    if (!dirty) return true;
    leaving = true;
    try {
      return Boolean(await confirmDiscard?.()) && top === stack.at(-1);
    } finally {
      leaving = false;
    }
  }

  async function popSubpage({ force = false } = {}) {
    if (!stack.length || leaving) return false;
    const top = stack[stack.length - 1];
    if (!force && (!await canLeave(true) || stack.at(-1) !== top)) return false;
    const popped = stack.pop();
    popped.el.remove();
    popped.onBack?.();
    syncBodies();
    syncHeader();
    if (!stack.length && popped.refreshParent) rootPane.refresh();
    return true;
  }

  function clearSubpages({ refreshRoot = false } = {}) {
    if (!stack.length) return;
    while (stack.length) {
      const popped = stack.pop();
      popped.el.remove();
      popped.onBack?.();
    }
    syncBodies();
    syncHeader();
    if (refreshRoot) rootPane.refresh();
  }

  async function select(id) {
    if (!stack.length && id === rootPane.getActive()) return true;
    if (!await canLeave()) return false;
    clearSubpages();
    rootPane.select(id);
    syncHeader();
    if (mobile) modal.focus({ preventScroll: true });
    return true;
  }

  function goBack() {
    if (stack.length) return popSubpage();
    if (mobile && rootPane.getActive()) return select(null);
    return requestClose();
  }

  modal.append(head, rootPane.root);
  syncHeader();

  return {
    root: modal,
    requestClose,
    escape: goBack,
    select,
    refresh: () => rootPane.refresh(),
    getActive: () => rootPane.getActive(),
    pushSubpage,
    popSubpage,
    canLeave,
    clearSubpages,
  };
}

export function createStatus(label, tone = 'success') {
  const wrap = el('span', 'ui-status');
  const dotClass = tone === 'success' ? 'ui-dot' : `ui-dot ${tone}`;
  wrap.append(el('span', dotClass), el('span', '', label));
  return wrap;
}

export function openConfirmDialog({ title, description = '', confirmLabel = '确认', cancelLabel = '取消', tone = 'danger', onConfirm, onCancel } = {}) {
  closeMenu({ restoreFocus: true });
  const previousFocus = document.activeElement;
  const backdrop = el('div', 'ui-backdrop');
  const dialog = el('div', 'ui-dialog');
  dialog.setAttribute('role', 'alertdialog');
  dialog.setAttribute('aria-modal', 'true');
  dialog.setAttribute('aria-label', title);

  dialog.append(el('h3', 't-heading', title));
  if (description) dialog.append(el('p', 'ui-dialog-desc t-caption', description));

  let closed = false;
  function dismiss(confirmed = false) {
    if (closed) return;
    closed = true;
    document.removeEventListener('keydown', onKey);
    backdrop.remove();
    if (previousFocus?.isConnected) previousFocus.focus({ preventScroll: true });
    if (confirmed) onConfirm?.();
    else onCancel?.();
  }
  function onKey(event) {
    if (event.key === 'Escape') dismiss(false);
    if (event.key === 'Tab') {
      event.preventDefault();
      (document.activeElement === okBtn ? cancelBtn : okBtn).focus();
    }
  }

  const actions = el('div', 'ui-dialog-actions');
  const cancelBtn = createButton(cancelLabel, { onClick: () => dismiss(false) });
  const okBtn = createButton(confirmLabel, {
    variant: tone === 'danger' ? 'danger' : 'primary',
    onClick: () => dismiss(true),
  });
  actions.append(cancelBtn, okBtn);
  dialog.append(actions);
  backdrop.append(dialog);
  backdrop.addEventListener('pointerdown', event => {
    if (event.target === backdrop) dismiss(false);
  });
  document.addEventListener('keydown', onKey);
  document.body.append(backdrop);
  (tone === 'danger' ? cancelBtn : okBtn).focus();
  return { close: () => dismiss(false) };
}

export function createEmptyState({ icon, title = '', subtitle = '' } = {}) {
  const wrap = el('div', 'ui-empty');
  if (icon) wrap.append(iconEl(icon, 'ui-empty-icon'));
  if (title) wrap.append(el('div', 't-heading', title));
  if (subtitle) wrap.append(el('div', 't-caption', subtitle));
  return wrap;
}

export function createSearchItem({ icon, title, detail, meta }) {
  const btn = el('button', 'ui-search-item ui-option');
  btn.type = 'button';
  if (icon) btn.append(iconEl(icon, 'ui-search-item-icon'));
  const copy = el('span', 'ui-search-item-copy');
  copy.append(el('span', 'ui-search-item-title t-body', title));
  if (detail) copy.append(el('span', 'ui-search-item-detail t-caption', detail));
  btn.append(copy);
  if (meta) btn.append(el('span', 'ui-search-item-meta t-meta', meta));
  return btn;
}

export function createSearchHighlighter(query) {
  const terms = query.split(/\s+/).filter(Boolean).map(word => word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  if (!terms.length) return () => null;
  const match = new RegExp(`(${terms.join('|')})`, 'gi');
  return (line, trimPrefix = false) => {
    const parts = line.textContent.split(match);
    if (parts.length === 1) return null;
    if (trimPrefix && parts[0].length > 8) parts[0] = '…' + parts[0].slice(-8);
    line.replaceChildren(...parts.map((text, i) => i % 2 ? el('mark', '', text) : text));
    return line.querySelector('mark');
  };
}

let searchListId = 0;

export function createGlobalSearchModal({
  title = '全局搜索',
  placeholder = '搜索对话、消息或设置…',
  initialQuery = '',
  search,
  onSelect,
  onClose,
} = {}) {
  const modal = el('div', 'ui-search-modal');
  modal.setAttribute('role', 'dialog');
  modal.setAttribute('aria-modal', 'true');
  modal.setAttribute('aria-label', title);

  const fieldWrap = el('div', 'ui-search-modal-field');
  const footer = el('div', 'ui-search-footer t-caption');
  const count = el('span');
  const hints = el('span', 'ui-search-hints');
  hints.append(el('kbd', '', '↑'), el('kbd', '', '↓'), '选择', el('kbd', '', 'Enter'), '打开');
  footer.append(count, hints);
  footer.hidden = true;
  const resultsWrap = el('div', 'ui-search-results');
  resultsWrap.setAttribute('role', 'listbox');
  resultsWrap.setAttribute('aria-label', title);
  resultsWrap.hidden = true;

  let options = [];
  let activeIndex = -1;

  function setActive(index, { scroll = true } = {}) {
    if (!options.length) {
      activeIndex = -1;
      return;
    }
    activeIndex = ((index % options.length) + options.length) % options.length;
    options.forEach((btn, i) => btn.setAttribute('aria-selected', String(i === activeIndex)));
    searchField.input.setAttribute('aria-activedescendant', options[activeIndex].id);
    if (!scroll) return;
    if (activeIndex === 0) {
      resultsWrap.scrollTop = 0;
      return;
    }
    const item = options[activeIndex];
    const top = item.offsetTop;
    const bottom = top + item.offsetHeight;
    if (top < resultsWrap.scrollTop) resultsWrap.scrollTop = top;
    else if (bottom > resultsWrap.scrollTop + resultsWrap.clientHeight) {
      resultsWrap.scrollTop = bottom - resultsWrap.clientHeight;
    }
  }

  function renderResults(rawQuery) {
    const q = rawQuery.trim();
    resultsWrap.replaceChildren();
    resultsWrap.scrollTop = 0;
    options = [];
    activeIndex = -1;
    footer.hidden = true;
    searchField.input.setAttribute('aria-expanded', String(mobile || !!q));
    searchField.input.removeAttribute('aria-activedescendant');

    if (!q && !mobile) {
      resultsWrap.hidden = true;
      fieldWrap.classList.remove('has-results');
      return;
    }

    const groups = (search?.(q) || []).filter(g => g.items?.length);
    resultsWrap.hidden = false;
    fieldWrap.classList.add('has-results');

    if (!groups.length) {
      resultsWrap.append(createEmptyState({ title: '没有找到匹配结果', subtitle: '试试更短的关键词，或检查拼写。' }));
      return;
    }

    const highlight = createSearchHighlighter(q);
    for (const group of groups) {
      const sec = el('div', 'ui-search-group');
      sec.setAttribute('role', 'group');
      sec.setAttribute('aria-label', group.label);
      sec.append(el('div', 'ui-search-group-title t-group', group.label));

      for (const item of group.items) {
        const btn = createSearchItem({ ...item, icon: item.icon || group.icon });
        if (q) {
          for (const line of btn.querySelectorAll('.ui-search-item-copy > span')) {
            if (!highlight(line, mobile)) continue;
            break;
          }
        }
        btn.id = `${resultsWrap.id}-${options.length}`;
        btn.setAttribute('role', 'option');
        btn.setAttribute('aria-selected', 'false');

        const idx = options.length;
        if (!mobile) btn.onmousemove = () => { if (idx !== activeIndex) setActive(idx, { scroll: false }); };
        btn.onpointerdown = e => e.preventDefault();
        btn.onclick = () => onSelect?.(item);
        options.push(btn);
        sec.append(btn);
      }
      resultsWrap.append(sec);
    }

    count.textContent = `${title} · ${options.length} 条结果`;
    footer.hidden = mobile;
    if (!mobile) setActive(0, { scroll: false });
  }

  const searchField = createSearchInput({
    placeholder,
    onChange: q => renderResults(q),
  });
  resultsWrap.id = `search-results-${++searchListId}`;
  if (mobile) searchField.input.enterKeyHint = 'search';
  searchField.input.ariaLabel = title;
  searchField.input.setAttribute('aria-controls', resultsWrap.id);
  searchField.input.setAttribute('aria-expanded', 'false');
  searchField.input.setAttribute('role', 'combobox');
  searchField.input.setAttribute('aria-autocomplete', 'list');
  searchField.input.addEventListener('keydown', event => {
    if (event.isComposing || event.keyCode === 229) return;
    if (mobile && event.key === 'Enter' && activeIndex < 0) {
      event.preventDefault();
      searchField.input.blur();
    } else if (options.length && event.key === 'ArrowDown') {
      event.preventDefault();
      setActive(activeIndex + 1);
    } else if (options.length && event.key === 'ArrowUp') {
      event.preventDefault();
      setActive(activeIndex - 1);
    } else if (options.length && event.key === 'Home') {
      event.preventDefault();
      setActive(0);
    } else if (options.length && event.key === 'End') {
      event.preventDefault();
      setActive(options.length - 1);
    } else if (options.length && event.key === 'Enter') {
      event.preventDefault();
      (options[activeIndex] || options[0]).click();
    }
  });

  fieldWrap.append(searchField.root);
  if (mobile) {
    const cancel = createButton('取消', { variant: 'ghost', onClick: onClose });
    cancel.ariaLabel = `关闭${title}`;
    fieldWrap.append(cancel);
  }
  modal.append(fieldWrap, resultsWrap, footer);

  function setQuery(next) {
    searchField.input.value = next;
    searchField.input.dispatchEvent(new Event('input'));
  }

  if (initialQuery || mobile) setQuery(initialQuery);

  return {
    root: modal,
    input: searchField.input,
    setQuery,
    focus: () => {
      searchField.input.focus();
      searchField.input.select();
    },
  };
}

export function openGlobalSearchDialog({ title, placeholder, initialQuery = '', search, onSelect, onClose } = {}) {
  closeMenu({ restoreFocus: true });
  const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  const backdrop = el('div', 'ui-backdrop');
  let closed = false;

  function close() {
    if (closed) return;
    closed = true;
    document.removeEventListener('keydown', onKey);
    backdrop.remove();
    if (previousFocus?.isConnected) previousFocus.focus({ preventScroll: true });
    onClose?.();
  }

  function onKey(event) {
    trapModalTab(event, dialog.root);
    if (event.key === 'Escape') {
      event.preventDefault();
      close();
    }
  }

  const dialog = createGlobalSearchModal({
    title,
    placeholder,
    initialQuery,
    search,
    onSelect(item) {
      close();
      onSelect?.(item);
    },
    onClose: close,
  });

  backdrop.append(dialog.root);
  backdrop.addEventListener('pointerdown', event => {
    if (event.target === backdrop) close();
  });
  document.addEventListener('keydown', onKey);
  document.body.append(backdrop);
  dialog.focus();
  return { close };
}

let toastHost = null;
let toastTimer = null;
let toastRemoveTimer = null;
export function showToast(message, tone = 'info') {
  if (!toastHost) {
    toastHost = el('div', 'ui-toast-host');
    document.body.append(toastHost);
  }
  clearTimeout(toastTimer);
  clearTimeout(toastRemoveTimer);
  toastHost.replaceChildren();

  const icon = tone === 'success' ? 'check' : tone === 'error' ? 'alert' : 'info';
  const toast = el('div', 'ui-toast');
  toast.dataset.tone = tone;
  toast.append(iconEl(icon), el('span', '', message));

  function dismiss() {
    clearTimeout(toastTimer);
    toast.dataset.visible = 'false';
    toastRemoveTimer = setTimeout(() => toast.remove(), 200);
  }
  toast.onclick = dismiss;
  toastHost.append(toast);
  requestAnimationFrame(() => { toast.dataset.visible = 'true'; });
  toastTimer = setTimeout(dismiss, 2800);
}
