import {
  closeMenu, createButton, createCheckbox, createEmptyState, createIconButton,
  createSearchInput, createSearchItem, el,
} from './ui/components.js';

export function openHistory({ workspace, onOpen, onRestore, onDelete, onExport }) {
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
  const browse = el('div', 'ui-section-head');
  const search = createSearchInput({
    placeholder: '搜索对话标题',
    onChange: () => render({ resetScroll: true }),
  });
  search.input.ariaLabel = '搜索已归档对话标题';
  const multi = createButton('多选', { onClick: () => setSelecting(true) });
  browse.append(search.root, multi);

  const list = el('div', 'pv-history-list');
  let rows = [];
  let selecting = false;
  const selection = el('div', 'ui-section-head');
  const summary = el('div', 'ui-row-control');
  const selectAll = el('label', 'ui-row-control');
  const all = createCheckbox({
    label: '全选已归档对话',
    onChange(checked) {
      for (const row of rows) row.check.checked = checked;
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
  bulk.append(
    createButton('退出多选', { onClick: () => setSelecting(false) }),
    restoreButton, deleteButton,
  );
  selection.append(summary, bulk);
  selection.hidden = true;
  body.append(browse, selection, list);
  dialog.append(head, body);
  backdrop.append(dialog);

  function setSelecting(next) {
    selecting = next;
    browse.hidden = next;
    selection.hidden = !next;
    for (const row of rows) {
      row.check.checked = false;
      row.check.hidden = !next;
      row.actions.hidden = next;
      row.view.tabIndex = next ? -1 : 0;
    }
    syncSelection();
    const target = next ? all : multi.disabled ? search.input : multi;
    target.focus({ preventScroll: true });
  }

  function selected() {
    return rows.filter(row => row.check.checked).map(row => row.item);
  }

  function syncSelection() {
    const count = selected().length;
    all.checked = count > 0 && count === rows.length;
    all.indeterminate = count > 0 && count < rows.length;
    countLabel.textContent = '已选 ' + count + ' 项';
    restoreButton.disabled = deleteButton.disabled = !count;
  }

  function restore(items) {
    onRestore(items);
    render();
  }

  function render({ resetScroll = false } = {}) {
    const index = rows.findIndex(row => row.root.contains(document.activeElement));
    const scroll = resetScroll ? 0 : list.scrollTop;
    const query = search.input.value.trim().toLowerCase();
    const archived = workspace.sessions.filter(item => item.archived);
    const matches = archived.filter(item => item.title.toLowerCase().includes(query));
    multi.disabled = !matches.length;
    list.replaceChildren();
    rows = matches.map(item => {
      const root = el('div', 'ui-row');
      root.setAttribute('role', 'group');
      root.ariaLabel = item.title;
      const check = createCheckbox({ label: '选择 ' + item.title, onChange: syncSelection });
      check.hidden = true;
      const view = createSearchItem({ title: item.title, detail: item.time });
      view.title = item.title;
      view.onclick = () => {
        if (selecting) {
          check.focus({ preventScroll: true });
          check.click();
          return;
        }
        close();
        onOpen(item);
      };
      const actions = el('div', 'ui-row-control');
      const download = createIconButton('download', { label: '导出', onClick: () => onExport(download) });
      download.setAttribute('aria-haspopup', 'listbox');
      download.setAttribute('aria-expanded', 'false');
      actions.append(
        download,
        createIconButton('undo', { label: '取消归档', onClick: () => restore([item]) }),
        createIconButton('trash', { label: '删除对话', onClick: () => onDelete([item], render) }),
      );
      root.append(check, view, actions);
      list.append(root);
      return { root, item, check, view, actions };
    });
    if (!rows.length) {
      list.append(createEmptyState({ title: archived.length ? '没有找到匹配结果' : '暂无已归档对话' }));
    }
    if (selecting) setSelecting(false);
    list.scrollTop = scroll;
    if (index >= 0) {
      const next = rows[Math.min(index, rows.length - 1)];
      (next?.view ?? search.input).focus({ preventScroll: true });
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
