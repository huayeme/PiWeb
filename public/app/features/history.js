import {
  closeMenu, createActionBar, createButton, createCheckbox, createEmptyState,
  createSearchInput, el,
} from '../../components/index.js';

export function openHistory(modal, { title, workspace, createRow, onOpen, onRestore, onDelete, onExport, onLeave }) {
  const trigger = document.activeElement;
  const list = el('div', 'pv-side-list pv-history-list');
  let selecting = false;
  const modeButton = createButton('选择', { onClick: () => setSelecting(!selecting) });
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

  const selection = el('div', 'ui-row-control');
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
  selection.append(modeButton, selectAll, countLabel);

  const exportButton = createButton('导出', { onClick: () => onExport(exportButton, selected()) });
  exportButton.setAttribute('aria-haspopup', 'listbox');
  exportButton.setAttribute('aria-expanded', 'false');
  const restoreButton = createButton('取消归档', {
    onClick() {
      onRestore(selected());
      setSelecting(false);
    },
  });
  const deleteButton = createButton('删除', {
    variant: 'destructive',
    onClick: () => onDelete(selected(), () => setSelecting(false)),
  });
  const commands = [exportButton, restoreButton, deleteButton];
  const actions = createActionBar({ left: selection, right: commands });

  function setSelecting(next) {
    selecting = next;
    renderList();
    const focus = modeButton.disabled ? search.input : modeButton;
    focus.focus({ preventScroll: true });
  }

  function selected() {
    return rows.filter(row => row.check?.checked).map(row => row.item);
  }

  function syncSelection() {
    modeButton.disabled = !selecting && !visibleRows.length;
    if (!selecting) return;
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
    countLabel.textContent = hiddenCount ? `已选 ${count}（隐藏 ${hiddenCount}）` : `已选 ${count} 项`;
    for (const button of commands) button.disabled = !count;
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

  function renderList() {
    const scroll = list.scrollTop;
    const checked = new Set(selected());
    const archived = workspace.sessions.filter(item => item.archived);
    if (!archived.length) selecting = false;
    actions.hidden = !archived.length;
    modeButton.querySelector('.ui-btn-label').textContent = selecting ? '取消选择' : '选择';
    selectAll.hidden = countLabel.hidden = !selecting;
    for (const button of commands) button.hidden = !selecting;
    list.replaceChildren();
    rows = archived.map(item => {
      const { root, sync } = createRow(item, selecting ? 'label' : 'button');
      sync();
      list.append(root);
      if (!selecting) {
        root.ariaLabel = item.title;
        root.onclick = () => {
          page.back();
          onOpen(item);
        };
        return { root, item, sync };
      }
      const check = createCheckbox({ label: '选择 ' + item.title, onChange: syncSelection });
      check.checked = checked.has(item);
      root.prepend(check);
      return { root, item, check };
    });
    empty = createEmptyState({ title: rows.length ? '没有找到匹配结果' : '暂无已归档对话' });
    list.append(empty);
    filterRows();
    list.scrollTop = scroll;
  }

  function onKeyDown(event) {
    if (event.key !== 'Escape' || event.isComposing || exportButton.ariaExpanded === 'true') return;
    event.preventDefault();
    if (selecting) setSelecting(false);
    else page.back();
  }

  const page = modal.pushSubpage({
    title,
    refreshParent: false,
    render(body) {
      body.classList.add('pv-history');
      body.append(search.root, list, actions);
      renderList();
    },
    onBack() {
      closeMenu();
      modal.root.removeEventListener('keydown', onKeyDown);
      onLeave();
      if (modal.root.contains(trigger)) queueMicrotask(() => trigger.focus({ preventScroll: true }));
    },
  });
  modal.root.addEventListener('keydown', onKeyDown);
  search.input.focus({ preventScroll: true });
  return {
    renderList,
    syncCurrent() {
      // 可以从侧栏或全局搜索切换对话。选择模式的高亮只跟随勾选。
      if (selecting) return;
      for (const row of rows) row.sync();
    },
  };
}
