import {
  closeMenu, createButton, createCheckbox, createEmptyState, createIconButton,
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
  const toolbar = el('div', 'ui-section-head');
  const list = el('div', 'pv-side-list pv-history-list');
  let rows = [];
  let visibleRows = [];
  let empty;
  let selecting = false;
  const search = createSearchInput({
    placeholder: '搜索对话标题',
    onChange() {
      filterRows();
      list.scrollTop = 0;
    },
  });
  search.input.ariaLabel = '搜索已归档对话标题';
  const multi = createIconButton('checkCircle', {
    label: '多选',
    onClick: () => setSelecting(!selecting),
  });
  multi.setAttribute('aria-pressed', 'false');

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

  const bulk = el('div', 'ui-row-control');
  const restoreButton = createButton('取消归档', { onClick: () => restore(selected()) });
  const deleteButton = createButton('删除', { variant: 'danger', onClick: () => onDelete(selected(), render) });
  bulk.append(restoreButton, deleteButton);
  summary.hidden = bulk.hidden = true;
  toolbar.append(multi, search.root, bulk);
  body.append(toolbar, summary, list);
  dialog.append(head, body);
  backdrop.append(dialog);

  function setSelecting(next) {
    selecting = next;
    summary.hidden = bulk.hidden = !next;
    multi.setAttribute('aria-pressed', String(next));
    multi.title = next ? '退出多选' : '多选';
    for (const row of rows) {
      row.check.checked = false;
      row.check.hidden = !next;
      row.actions.hidden = next;
      row.title.tabIndex = next ? -1 : 0;
      if (!next) row.sync();
    }
    syncSelection();
    const target = multi.disabled ? search.input : multi;
    target.focus({ preventScroll: true });
  }

  function selected() {
    return rows.filter(row => row.check.checked).map(row => row.item);
  }

  function syncSelection() {
    multi.disabled = !selecting && !visibleRows.length;
    if (selecting) {
      for (const row of rows) row.root.classList.toggle('active', row.check.checked);
    }
    const count = selected().length;
    const visibleCount = visibleRows.filter(row => row.check.checked).length;
    all.disabled = !visibleRows.length;
    all.checked = visibleCount > 0 && visibleCount === visibleRows.length;
    all.indeterminate = visibleCount > 0 && visibleCount < visibleRows.length;
    countLabel.textContent = '已选 ' + count + ' 项' +
      (count > visibleCount ? '（含未显示的 ' + (count - visibleCount) + ' 项）' : '');
    restoreButton.disabled = deleteButton.disabled = !count;
  }

  function restore(items) {
    onRestore(items);
    render();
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
    const index = visibleRows.findIndex(row => row.root.contains(document.activeElement));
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
      check.hidden = true;
      const actions = el('div', 'ui-row-control');
      root.onclick = event => {
        if (event.target === check || actions.contains(event.target)) return;
        if (selecting) {
          check.focus({ preventScroll: true });
          check.click();
          return;
        }
        close();
        onOpen(item);
      };
      const download = createIconButton('download', { label: '导出', onClick: () => onExport(download) });
      download.setAttribute('aria-haspopup', 'listbox');
      download.setAttribute('aria-expanded', 'false');
      actions.append(
        download,
        createIconButton('undo', { label: '取消归档', onClick: () => restore([item]) }),
        createIconButton('trash', { label: '删除对话', onClick: () => onDelete([item], render) }),
      );
      root.prepend(check);
      root.append(actions);
      list.append(root);
      return { ...row, item, check, actions };
    });
    empty = createEmptyState({ title: rows.length ? '没有找到匹配结果' : '暂无已归档对话' });
    list.append(empty);
    filterRows();
    if (selecting) setSelecting(false);
    list.scrollTop = scroll;
    if (index >= 0) {
      const next = visibleRows[Math.min(index, visibleRows.length - 1)];
      (next?.title ?? search.input).focus({ preventScroll: true });
    }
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
      if (selecting) setSelecting(false);
      else close();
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
