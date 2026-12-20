import {
  closeMenu, createActionBar, createButton, createCheckbox, createEmptyState, createIconButton,
  createSearchInput, el,
} from './ui/components.js';

export function openHistory({ workspace, createRow, onOpen, onRestore, onDelete, onExport }) {
  const trigger = document.activeElement;
  const backdrop = el('div', 'ui-backdrop');
  const dialog = el('div', 'ui-modal pv-history');
  const title = '已归档对话';
  dialog.setAttribute('role', 'dialog');
  dialog.setAttribute('aria-modal', 'true');
  dialog.tabIndex = -1;
  dialog.ariaLabel = title;

  const head = el('div', 'ui-modal-head');
  const left = el('div', 'ui-modal-head-left');
  const right = el('div', 'ui-modal-head-right');
  const closeButton = createIconButton('close', { label: '关闭' + title, onClick: close });
  left.append(el('h3', 't-heading', title));
  right.append(closeButton);
  head.append(left, right);

  const body = el('div', 'ui-modal-subpage-body');
  const list = el('div', 'pv-side-list pv-history-list');
  let rows = [];
  let visibleRows = [];
  let empty;
  const search = createSearchInput({
    placeholder: '搜索对话标题',
    onChange() {
      filterRows();
      list.scrollTop = 0;
    },
  });
  search.input.ariaLabel = '搜索已归档对话标题';

  const summary = el('div', 'ui-row-control pv-history-selection');
  const selectAll = el('label', 'ui-row-control');
  const all = createCheckbox({
    label: '全选当前列表',
    onChange(checked) {
      for (const row of visibleRows) row.check.checked = checked;
      syncSelection();
    },
  });
  selectAll.append(all, el('span', '', '全选'));
  const countLabel = el('span', 't-caption');
  countLabel.setAttribute('aria-live', 'polite');
  summary.append(selectAll, countLabel);

  const exportButton = createButton('导出', { onClick: () => onExport(exportButton, selected()) });
  exportButton.setAttribute('aria-haspopup', 'listbox');
  exportButton.setAttribute('aria-expanded', 'false');
  const restoreButton = createButton('取消归档', {
    onClick() {
      onRestore(selected());
      render();
    },
  });
  const deleteButton = createButton('删除', { variant: 'danger', onClick: () => onDelete(selected(), render) });
  const actions = createActionBar({ left: summary, right: [exportButton, restoreButton, deleteButton] });
  body.append(search.root, list, actions);
  dialog.append(head, body);
  backdrop.append(dialog);

  function selected() {
    return rows.filter(row => row.check.checked).map(row => row.item);
  }

  function syncSelection() {
    let count = 0;
    let hiddenCount = 0;
    for (const { root, check } of rows) {
      root.classList.toggle('active', check.checked);
      if (!check.checked) continue;
      count++;
      if (root.hidden) hiddenCount++;
    }
    const visibleCount = count - hiddenCount;
    all.disabled = !visibleRows.length;
    all.checked = visibleCount > 0 && visibleCount === visibleRows.length;
    all.indeterminate = visibleCount > 0 && visibleCount < visibleRows.length;
    const hiddenText = hiddenCount ? '（其中 ' + hiddenCount + ' 项未显示）' : '';
    countLabel.textContent = count ? '已选 ' + count + ' 项' + hiddenText : '';
    exportButton.disabled = restoreButton.disabled = deleteButton.disabled = !count;
  }

  function filterRows() {
    const query = search.input.value.trim().toLowerCase();
    visibleRows = rows.filter(row => {
      row.root.hidden = !row.item.title.toLowerCase().includes(query);
      return !row.root.hidden;
    });
    empty.hidden = !!visibleRows.length;
    syncSelection();
  }

  function render() {
    const fromAction = actions.contains(document.activeElement);
    const scroll = list.scrollTop;
    const archived = workspace.sessions.filter(item => item.archived);
    list.replaceChildren();
    rows = archived.map(item => {
      const row = createRow(item);
      const { root } = row;
      row.sync();
      root.setAttribute('role', 'group');
      root.ariaLabel = item.title;
      const check = createCheckbox({ label: '选择 ' + item.title, onChange: syncSelection });
      row.title.onclick = () => {
        close();
        onOpen(item);
      };
      root.onclick = event => {
        if (event.target === check || row.title.contains(event.target)) return;
        check.focus({ preventScroll: true });
        check.click();
      };
      root.prepend(check);
      list.append(root);
      return { root, item, check };
    });
    empty = createEmptyState({ title: rows.length ? '没有找到匹配结果' : '暂无已归档对话' });
    list.append(empty);
    actions.hidden = !rows.length;
    filterRows();
    list.scrollTop = scroll;
    if (fromAction) search.input.focus({ preventScroll: true });
  }

  function close() {
    closeMenu();
    backdrop.remove();
    trigger?.focus({ preventScroll: true });
  }
  backdrop.onpointerdown = event => {
    if (event.target === backdrop) close();
  };
  backdrop.onkeydown = event => {
    if (event.key === 'Escape' && !event.isComposing && !dialog.querySelector('[aria-expanded="true"]')) {
      event.preventDefault();
      if (!selected().length) return close();
      if (actions.contains(document.activeElement)) search.input.focus({ preventScroll: true });
      for (const row of rows) row.check.checked = false;
      syncSelection();
    }
    if (event.key !== 'Tab') return;
    closeMenu();
    const controls = [...dialog.querySelectorAll('input:enabled, button:enabled')]
      .filter(n => n.tabIndex >= 0 && n.getClientRects().length);
    const first = controls[0], last = controls.at(-1);
    if (event.target === dialog || event.target === (event.shiftKey ? first : last)) {
      event.preventDefault();
      (event.shiftKey ? last : first).focus();
    }
  };
  document.body.append(backdrop);
  render();
  search.input.focus({ preventScroll: true });
}
