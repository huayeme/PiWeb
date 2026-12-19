import {
  closeMenu, createButton, createCheckbox, createEmptyState, createIconButton,
  createSearchItem, el,
} from './ui/components.js';

export function openHistory({ workspace, onOpen, onRestore, onDelete, onExport }) {
  const trigger = document.activeElement;
  const backdrop = el('div', 'ui-backdrop');
  const dialog = el('div', 'ui-search-modal pv-history');
  const title = '已归档对话';
  dialog.setAttribute('role', 'dialog');
  dialog.setAttribute('aria-modal', 'true');
  dialog.tabIndex = -1;
  dialog.ariaLabel = title;

  const head = el('div', 'ui-modal-head');
  const left = el('div', 'ui-modal-head-left');
  const right = el('div', 'ui-modal-head-right');
  const heading = el('h3', 't-heading', title);
  heading.setAttribute('aria-live', 'polite');
  const list = el('div', 'ui-settings-content');
  let rows = [];
  const all = createCheckbox({
    label: '全选已归档对话',
    onChange(checked) {
      for (const row of rows) row.check.checked = checked;
      syncSelection();
    },
  });
  const bulk = el('div', 'ui-row-control');
  bulk.append(
    createButton('取消归档', { onClick: () => restore(selected()) }),
    createButton('删除', { variant: 'danger', onClick: () => onDelete(selected(), render) }),
  );
  const closeButton = createIconButton('close', { label: '关闭' + title, onClick: close });
  left.append(all, heading);
  right.append(bulk, closeButton);
  head.append(left, right);
  dialog.append(head, list);
  backdrop.append(dialog);

  function selected() {
    return rows.filter(row => row.check.checked).map(row => row.item);
  }

  function syncSelection() {
    const count = selected().length;
    all.hidden = !rows.length;
    all.checked = count > 0 && count === rows.length;
    all.indeterminate = count > 0 && count < rows.length;
    heading.textContent = count ? '已选 ' + count + ' 项' : title;
    bulk.hidden = !count;
    for (const row of rows) row.actions.hidden = count > 0;
  }

  function restore(items) {
    onRestore(items);
    render();
  }

  function render() {
    const index = rows.findIndex(row => row.root.contains(document.activeElement));
    const scroll = list.scrollTop;
    list.replaceChildren();
    rows = workspace.sessions.filter(item => item.archived).map(item => {
      const root = el('div', 'ui-row');
      root.setAttribute('role', 'group');
      root.ariaLabel = item.title;
      const check = createCheckbox({ label: '选择 ' + item.title, onChange: syncSelection });
      const view = createSearchItem({ title: item.title, detail: item.time });
      view.title = item.title;
      view.onclick = () => {
        if (!bulk.hidden) return check.click();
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
    if (!rows.length) list.append(createEmptyState({ title: '暂无已归档对话' }));
    syncSelection();
    list.scrollTop = scroll;
    const next = rows[Math.min(index, rows.length - 1)];
    (next?.view ?? closeButton).focus({ preventScroll: true });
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
    if (event.key === 'Escape' && !dialog.querySelector('[aria-expanded="true"]')) {
      event.preventDefault();
      close();
    }
    if (event.key !== 'Tab') return;
    closeMenu();
    const controls = [...dialog.querySelectorAll('input, button')].filter(n => n.getClientRects().length);
    const first = controls[0], last = controls.at(-1);
    if (event.target === dialog || event.target === (event.shiftKey ? first : last)) {
      event.preventDefault();
      (event.shiftKey ? last : first).focus();
    }
  };
  document.body.append(backdrop);
  render();
}
