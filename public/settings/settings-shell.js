import { closeSelect } from '../core/select.js';
import { restoreFocus } from '../core/overlay.js';
import { t } from '../../shared/i18n.js';
import { confirmSettingsDiscard } from './settings-drafts.js';
import { createSettingsPageHost } from './settings-page-host.js';
import { focusSettingsTarget, settingsTargets } from './settings-search.js';

export function createSettingsShell({ui, title, className, pagePrefix = className, categories,
  search = null, onCategoryChange = (_id) => {}, canLeaveCategory = (_id) => true,
  getExitState = () => ({busy:false, labels:[]}), fallback}) {
  const {element, icons, components:c} = ui;
  const compact = matchMedia('(max-width:760px)');
  const view = c.sheet({title, className:'settings-sheet ' + className,
    onClose:() => void requestExit(), onEscape:handleEscape});
  const {sheet:dialog, body, head, heading, close:closeButton} = view;
  view.foot.remove();
  const windowTitle = element('span', 'settings-window-title', title);
  const detailTitle = element('span', 'settings-detail-title');
  heading.replaceChildren(windowTitle, detailTitle);
  const back = c.iconButton(t('common.back'), {icon:icons.chevronLeft, touch:true});
  back.classList.add('settings-back');
  head.prepend(back);
  const layout = element('div', 'settings-layout');
  const sidebar = element('div', 'settings-sidebar');
  const nav = element('nav', 'settings-nav');
  nav.setAttribute('aria-label', t('settings.categories'));
  const searchField = search ? c.searchField({label:t('ui.search'), onChange:() => {
    if (!clearingSearch) { refresh(); body.scrollTop = 0; }
  }}) : null;
  if (searchField) {
    const bar = element('div', 'sheet-search');
    bar.append(searchField.root);
    sidebar.append(bar);
  }
  sidebar.append(nav);
  head.after(layout);
  layout.append(sidebar, body);
  const content = element('div', 'ui-preferences settings-content');
  if (search) content.append(...search.before);
  body.append(content);

  let dismiss, detail = false, transitioning = false, clearingSearch = false, reported;
  let navHidden = false, navScroll = 0;
  const entries = categories.map(({id, name, icon, sections, footer = null, startsGroup = false, grouped = false}) => {
    if (startsGroup) {
      const divider = element('div', 'settings-nav-divider');
      divider.setAttribute('aria-hidden', 'true');
      nav.append(divider);
    }
    const page = element('div', grouped ? 'settings-page ui-settings-groups' : 'settings-page');
    page.id = pagePrefix + '-page-' + id;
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
    item.onclick = () => void navigate(id);
    nav.append(item);
    content.append(page);
    if (footer) {
      footer.classList.add('sheet-foot', 'settings-task-footer');
      footer.hidden = true;
      layout.append(footer);
    }
    return {id, name, item, page, footer};
  });
  if (search) content.append(...search.after);
  let selected = entries[0];
  const focusAnchor = () => compact.matches ? heading : selected.item;
  const host = createSettingsPageHost(dialog, ui, {base:[head, layout], requestExit, transition,
    fallback:() => searchField?.input.value && !sidebar.hidden ? searchField.input : focusAnchor()});

  function refresh() {
    const term = searchField?.input.value.trim().toLocaleLowerCase() || '';
    const showDetail = compact.matches && detail && !term;
    const hideNav = compact.matches && (showDetail || !!term);
    if (!navHidden && hideNav) navScroll = nav.scrollTop;
    layout.classList.toggle('settings-detail', showDetail);
    layout.classList.toggle('settings-searching', !!term);
    sidebar.hidden = showDetail;
    body.hidden = compact.matches && !showDetail && !term;
    if (navHidden && !hideNav) nav.scrollTop = navScroll;
    navHidden = hideNav;
    back.hidden = !showDetail;
    detailTitle.textContent = selected.name;
    windowTitle.hidden = showDetail;
    detailTitle.hidden = !showDetail;
    for (const entry of entries) {
      entry.page.hidden = !term && entry !== selected;
      if (entry.footer) entry.footer.hidden = body.hidden || !!term || entry !== selected;
      if (entry === selected && (!compact.matches || showDetail)) entry.item.setAttribute('aria-current', 'page');
      else entry.item.removeAttribute('aria-current');
    }
    search?.filter(term, entries);
    reportCategory();
  }

  function reportCategory() {
    const active = dismiss && !body.hidden ? selected.id : null;
    if (active === reported) return;
    reported = active;
    onCategoryChange(active);
  }

  // Read exit state before doing anything that would remove a page or discard a draft.
  async function transition(read, move, {closing = false} = {}) {
    if (transitioning || view.back.inert) return false;
    const state = read();
    if (state.busy) return false;
    transitioning = true;
    try {
      if (state.labels.length && !await confirmSettingsDiscard(ui, [...new Set(state.labels)], {closing})) return false;
      const latest = read();
      if (view.back.inert || latest.busy || latest.labels.some(label => !state.labels.includes(label))) return false;
      return await move() !== false;
    } finally { transitioning = false; }
  }

  function clearSearch() {
    if (!searchField?.input.value) return false;
    clearingSearch = true;
    searchField.clearValue();
    clearingSearch = false;
    return true;
  }

  function select(next) {
    selected = next;
    detail = true;
    clearSearch();
    refresh();
    body.scrollTop = 0;
  }

  function navigate(id, target = undefined, after = undefined) {
    const next = entries.find(entry => entry.id === id);
    if (!next) return Promise.resolve(false);
    const read = () => {
      const state = host.exitState();
      return {...state, busy:state.busy || (selected !== next && !body.hidden && !canLeaveCategory(selected.id))};
    };
    return transition(read, () => {
      if (host.depth) host.removeAll();
      closeSelect();
      select(next);
      const focus = focusAnchor();
      restoreFocus(focus);
      if (target) focusSettingsTarget(next.page, target, focus);
      return after?.();
    });
  }

  function returnToDirectory() {
    return transition(() => ({busy:!canLeaveCategory(selected.id), labels:[]}), () => {
      closeSelect();
      detail = false;
      refresh();
      restoreFocus(selected.item);
    });
  }
  back.onclick = () => void returnToDirectory();

  function handleEscape() {
    if (transitioning || host.handleEscape()) return true;
    if (clearSearch()) {
      refresh();
      body.scrollTop = 0;
      restoreFocus(body.hidden || !compact.matches ? searchField.input : heading);
      return true;
    }
    if (back.hidden) return false;
    void returnToDirectory();
    return true;
  }

  function syncViewport() {
    const active = document.activeElement;
    const picker = body.querySelector('.custom-sel[aria-expanded="true"]');
    if (compact.matches && (body.contains(active) || selected.footer?.contains(active) || view.back.inert || picker || host.depth)) detail = true;
    if (picker) closeSelect();
    refresh();
    if (host.depth || view.back.inert) return;
    if (picker) restoreFocus(picker);
    else if (!compact.matches && active === back) restoreFocus(selected.item);
    else if (sidebar.hidden && sidebar.contains(active)) restoreFocus(heading);
  }

  function open(category = undefined, target = undefined, after = undefined) {
    if (dismiss) return category ? navigate(category, target, after) : Promise.resolve(true);
    const next = entries.find(entry => entry.id === category);
    if (next) select(next);
    else refresh();
    const focus = focusAnchor();
    dismiss = view.open({focus, fallback});
    compact.addEventListener('change', syncViewport);
    reportCategory();
    if (target) focusSettingsTarget(selected.page, target, focus);
    after?.();
    return Promise.resolve(true);
  }

  function requestExit(beforeClose = undefined, {closing = true} = {}) {
    return transition(() => {
      const parent = getExitState();
      const pages = host.exitState();
      return {busy:parent.busy || pages.busy, labels:[...pages.labels, ...parent.labels]};
    }, async () => {
      if (beforeClose && !await beforeClose()) return false;
      return dispose();
    }, {closing});
  }

  // Only for an authorized exit, or disposal of an unopened search index.
  function dispose() {
    if (!dismiss && !view.back.isConnected) return false;
    host.removeAll();
    compact.removeEventListener('change', syncViewport);
    if (dismiss) dismiss(true);
    else view.back.remove();
    dismiss = null;
    reportCategory();
    dialog.dispatchEvent(new Event('close'));
    return true;
  }

  Object.defineProperty(dialog, 'open', {get:() => !!dismiss});
  dialog.close = () => { void requestExit(); };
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
    refresh();
  }
  return {dialog, host, closeButton, open, requestExit, dispose, prepare, refresh, searchEntries};
}
