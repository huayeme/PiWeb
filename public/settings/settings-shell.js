import { closeSelect } from '../core/select.js';
import { t } from '../../shared/i18n.js';
import { focusSettingsTarget, settingsTargets } from './settings-search.js';

export function createSettingsShell({ ui, title, className, categories, onClose, onCategoryChange = (_id) => {}, canLeaveCategory = undefined, fallback }) {
  const { button, sheet } = ui.components;
  const { element, icons } = ui;
  const compact = matchMedia('(max-width:760px)');
  const view = sheet({ title, className: 'settings-sheet ' + className, onClose });
  const { sheet: dialog, body } = view;
  view.foot.remove();

  const head = dialog.querySelector('.sheet-head');
  const heading = head.querySelector('.sheet-title');
  heading.tabIndex = -1;
  const windowTitle = element('span', 'settings-window-title', title);
  const detailTitle = element('span', 'settings-detail-title');
  detailTitle.tabIndex = -1;
  heading.replaceChildren(windowTitle, detailTitle);
  const back = button('', { title: t('common.back') });
  back.className = 'ui-icon settings-back';
  back.innerHTML = icons.chevronLeft;
  head.prepend(back);
  const layout = element('div', 'settings-layout');
  const sidebar = element('div', 'settings-sidebar');
  const nav = element('nav', 'settings-nav');
  nav.setAttribute('aria-label', t('settings.categories'));
  sidebar.append(nav);
  head.after(layout);
  layout.append(sidebar, body);

  let dismiss, detailOpen = false, leaving = false;
  const entries = categories.map(({ id, name, icon, sections }) => {
    const page = element('div', 'settings-page ui-preferences settings-content');
    page.id = className + '-page-' + id;
    page.dataset.category = id;
    page.append(...sections);
    const item = element('button', 'settings-nav-item ui-nav-row');
    item.type = 'button';
    item.dataset.category = id;
    item.setAttribute('aria-controls', page.id);
    const glyph = element('span', 'settings-nav-icon');
    glyph.innerHTML = icon;
    const arrow = element('span', 'settings-nav-arrow');
    arrow.innerHTML = icons.chevronRight;
    item.append(glyph, element('span', 'settings-nav-label', name), arrow);
    item.onclick = () => select(id, compact.matches);
    nav.append(item);
    body.append(page);
    return { id, name, item, page };
  });
  let selected = entries[0];

  function syncLayout() {
    const showDetail = compact.matches && detailOpen;
    layout.classList.toggle('settings-detail', showDetail);
    sidebar.hidden = showDetail;
    body.hidden = compact.matches && !showDetail;
    back.hidden = !showDetail;
    detailTitle.textContent = selected.name;
    windowTitle.hidden = showDetail;
    detailTitle.hidden = !showDetail;
    for (const entry of entries) {
      entry.page.hidden = entry !== selected;
      if (entry === selected && (!compact.matches || showDetail)) entry.item.setAttribute('aria-current', 'page');
      else entry.item.removeAttribute('aria-current');
    }
    if (dismiss) onCategoryChange(body.hidden ? null : selected.id);
  }

  function navigate(move) {
    if (!dismiss || body.hidden || !canLeaveCategory) { move(); return; }
    if (leaving) return;
    leaving = true;
    void Promise.resolve(canLeaveCategory(selected.id)).then(allowed => {
      if (dismiss && allowed) move();
    }).finally(() => { leaving = false; });
  }

  function select(id, focus, target) {
    const next = entries.find(entry => entry.id === id);
    if (!next) return;
    const move = () => {
      selected = next;
      detailOpen = true;
      syncLayout();
      body.scrollTop = 0;
      if (focus) (compact.matches ? detailTitle : heading).focus({ preventScroll: true });
      if (target) focusSettingsTarget(next.page, target, heading);
    };
    if (next === selected) move();
    else navigate(move);
  }

  back.onclick = () => navigate(() => {
    detailOpen = false;
    syncLayout();
    selected.item.focus({ preventScroll: true });
  });
  dialog.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || back.hidden || event.defaultPrevented) return;
    event.preventDefault();
    event.stopPropagation();
    back.click();
  });

  function syncViewport() {
    const active = document.activeElement;
    const openPicker = body.querySelector('.custom-sel[aria-expanded="true"]');
    if (compact.matches && (body.contains(active) || view.back.inert || openPicker)) detailOpen = true;
    if (openPicker) closeSelect();
    syncLayout();
    if (openPicker) openPicker.focus({ preventScroll: true });
    else if (!compact.matches && active === back) selected.item.focus({ preventScroll: true });
    else if (sidebar.hidden && sidebar.contains(active)) heading.focus({ preventScroll: true });
  }

  function open(category = undefined, target = undefined) {
    if (dismiss) {
      select(category, true, target);
      return;
    }
    if (category) select(category, false);
    syncLayout();
    dismiss = view.open({ focus: compact.matches && detailOpen ? detailTitle : heading, fallback });
    compact.addEventListener('change', syncViewport);
    onCategoryChange(body.hidden ? null : selected.id);
    if (target) focusSettingsTarget(selected.page, target, heading);
  }

  function close() {
    if (dismiss) {
      compact.removeEventListener('change', syncViewport);
      dismiss(true);
      dismiss = null;
      onCategoryChange(null);
    } else if (view.back.isConnected) view.back.remove();
    else return false;
    dialog.dispatchEvent(new Event('close'));
    return true;
  }

  Object.defineProperty(dialog, 'open', { get: () => !!dismiss });
  dialog.close = close;
  function searchEntries(openTarget = open) {
    return entries.flatMap(({id, name, page}) => [
      {title:name, detail:title, aliases:'', section:true, open:() => openTarget(id)},
      ...settingsTargets(page).map(({id:target, title:label, group, aliases, key, section}) => ({
        title:label, detail:[title, name, group].filter((value, index, all) => value && all.indexOf(value) === index).join(' · '),
        aliases, key, section, open:() => openTarget(id, target),
      })),
    ]);
  }
  function prepare() {
    view.back.hidden = true;
    document.body.append(view.back);
  }
  return { dialog, closeButton: head.querySelector('.x'), open, close, prepare, searchEntries };
}
