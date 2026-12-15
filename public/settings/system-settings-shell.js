import { closeSelect } from '../core/select.js';
import { t } from '../../shared/i18n.js';
import { focusSettingsTarget, settingsTargets } from './settings-search.js';
import { settingsGroups, settingsPages } from './settings-presentation.js';

export function createSystemSettingsShell({ui, sections, onClose, onCategoryChange, fallback}) {
  const {element, icons} = ui;
  const {button, searchField, sheet} = ui.components;
  const compact = matchMedia('(max-width:760px)');
  const title = t('settings.title');
  const view = sheet({title, className:'settings-sheet system-settings', onClose});
  const {sheet:dialog, body} = view;
  view.foot.remove();
  const head = dialog.querySelector('.sheet-head');
  const heading = head.querySelector('.sheet-title');
  const windowTitle = element('span', 'settings-window-title', title);
  const detailTitle = element('span', 'settings-detail-title');
  windowTitle.tabIndex = detailTitle.tabIndex = -1;
  heading.replaceChildren(windowTitle, detailTitle);
  const back = button('', {title:t('common.back')});
  back.className = 'ui-icon settings-back';
  back.innerHTML = icons.chevronLeft;
  head.prepend(back);
  const layout = element('div', 'settings-layout');
  const sidebar = element('div', 'settings-sidebar');
  const nav = element('nav', 'settings-nav');
  nav.setAttribute('aria-label', t('settings.categories'));
  const searchBar = element('div', 'sheet-search');
  const search = searchField({label:t('ui.search'), onChange:() => {
    if (!querying) {
      refresh();
      body.scrollTop = 0;
    }
  }});
  searchBar.append(search.root);
  sidebar.append(searchBar, nav);
  layout.append(sidebar, body);
  head.after(layout);
  const content = element('div', 'ui-preferences settings-content');
  const pending = element('p', 'set-note settings-pending-note');
  pending.setAttribute('role', 'status');
  pending.hidden = true;
  const searchHeading = element('h2', 'settings-heading', t('settings.searchResults'));
  searchHeading.hidden = true;
  const empty = element('div', 'ui-empty', t('settings.noMatch'));
  empty.hidden = true;
  content.append(pending, searchHeading);
  body.append(content);
  let dismiss, detail = false, querying = false, reported;
  const entries = settingsPages.map(({id, title:key, icon, startsGroup}) => {
    if (startsGroup) {
      const divider = element('div', 'settings-nav-divider');
      divider.setAttribute('aria-hidden', 'true');
      nav.append(divider);
    }
    const name = t(key);
    const page = element('div', 'settings-page');
    page.id = 'system-settings-page-' + id;
    page.dataset.category = id;
    const groups = settingsGroups.filter(group => group.page === id).map(group => ({...group, ...sections.get(group.id)}));
    page.append(...groups.map(group => group.section));
    const item = button('');
    item.className = 'settings-nav-item ui-nav-row';
    item.dataset.category = id;
    item.setAttribute('aria-controls', page.id);
    const glyph = element('span', 'settings-nav-icon');
    glyph.innerHTML = icons[icon];
    const arrow = element('span', 'settings-nav-arrow');
    arrow.innerHTML = icons.chevronRight;
    item.append(glyph, element('span', 'settings-nav-label', name), arrow);
    item.onclick = () => select(id, compact.matches);
    nav.append(item);
    content.append(page);
    return {id, name, page, item, groups};
  });
  content.append(empty);
  let selected = entries[0];

  function refresh() {
    const term = search.input.value.trim().toLocaleLowerCase();
    const showDetail = compact.matches && detail && !term;
    layout.classList.toggle('settings-detail', detail);
    layout.classList.toggle('settings-searching', !!term);
    back.hidden = !showDetail;
    searchHeading.hidden = !term;
    detailTitle.textContent = selected.name;
    const current = !compact.matches || showDetail ? selected : null;
    let count = 0;
    for (const entry of entries) {
      const {name, item, page, groups} = entry;
      if (entry === current) item.setAttribute('aria-current', 'page');
      else item.removeAttribute('aria-current');
      page.hidden = !term && selected !== entry;
      for (const {section, rows, title:key} of groups) {
        const label = key ? t(key) : '';
        const groupHit = term && [label, name].some(value => value.toLocaleLowerCase().includes(term));
        const records = term && !groupHit ? settingsTargets(section, {includeHidden:true}) : [];
        const exact = records.some(({key}) => key?.toLocaleLowerCase() === term);
        let shown = 0;
        for (const row of rows.children) {
          const own = records.filter(({node}) => node === row || row.contains(node));
          const hit = !term || groupHit || own.some(({key, title, aliases}) => exact
            ? key?.toLocaleLowerCase() === term : [key, title, aliases].join(' ').toLocaleLowerCase().includes(term));
          row.toggleAttribute('data-search-hidden', !hit);
          if (hit && !row.hidden) shown++;
        }
        const secHead = section.querySelector('.set-sec-head');
        const secTitle = secHead.querySelector('.st');
        secHead.hidden = !term && !label;
        secTitle.hidden = !term && !label;
        secTitle.textContent = term && label ? t('settings.searchPath', {category:name, group:label}) : term ? name : label;
        section.hidden = !shown;
        if (shown) count++;
      }
    }
    empty.hidden = !term || !!count;
    const active = dismiss && (!compact.matches || showDetail || term) ? selected.id : null;
    if (active !== reported) {
      reported = active;
      onCategoryChange(active);
    }
  }

  function select(id, focus, target) {
    const next = entries.find(entry => entry.id === id);
    if (!next) return;
    selected = next;
    detail = true;
    if (search.input.value) {
      querying = true;
      search.clearValue();
      querying = false;
    }
    refresh();
    body.scrollTop = 0;
    if (focus) (compact.matches ? detailTitle : selected.item).focus({preventScroll:true});
    if (target) focusSettingsTarget(selected.page, target, compact.matches ? detailTitle : selected.item);
  }

  back.onclick = () => {
    detail = false;
    refresh();
    selected.item.focus({preventScroll:true});
  };
  dialog.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || event.defaultPrevented) return;
    if (search.input.value) {
      search.clearValue();
      (compact.matches && detail ? detailTitle : search.input).focus({preventScroll:true});
    } else if (compact.matches && detail) back.click();
    else return;
    event.preventDefault();
    event.stopPropagation();
  });

  function syncViewport() {
    const active = document.activeElement;
    const picker = body.querySelector('.custom-sel[aria-expanded="true"]');
    if (compact.matches && (body.contains(active) || picker || dialog.querySelector('.sheet-page:not([inert])'))) detail = true;
    if (picker) closeSelect();
    refresh();
    if (picker) picker.focus({preventScroll:true});
    else if (!compact.matches && active === back) selected.item.focus({preventScroll:true});
    else if (compact.matches && detail && sidebar.contains(active) && !search.input.value) detailTitle.focus({preventScroll:true});
  }

  function open(category = undefined, target = undefined) {
    if (dismiss) { select(category, true, target); return; }
    if (category) select(category, false);
    refresh();
    const focus = compact.matches ? detail ? detailTitle : windowTitle : selected.item;
    dismiss = view.open({focus, fallback});
    compact.addEventListener('change', syncViewport);
    refresh();
    if (target) focusSettingsTarget(selected.page, target, focus);
  }

  function close() {
    compact.removeEventListener('change', syncViewport);
    if (dismiss) dismiss(true);
    else if (view.back.isConnected) view.back.remove();
    else return;
    dismiss = null;
    dialog.dispatchEvent(new Event('close'));
  }

  function searchEntries(openTarget) {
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
    refresh();
  }

  function showPending(state) {
    const previous = pending.dataset.pending === 'true';
    const active = !!state?.keys?.length;
    pending.dataset.pending = String(active);
    pending.textContent = active ? t(state.failed ? 'settings.pendingFailed' : 'settings.piPending') : previous ? t('settings.piApplied') : '';
    pending.hidden = !pending.textContent;
  }

  Object.defineProperty(dialog, 'open', {get:() => !!dismiss});
  function appendCategoryActions(id, actions) {
    entries.find(entry => entry.id === id)?.page.prepend(actions);
  }
  return {dialog, open, close, prepare, searchEntries, refresh, showPending, appendCategoryActions};
}
