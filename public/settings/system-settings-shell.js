import { t } from '../../shared/i18n.js';
import { createSettingsShell } from './settings-shell.js';
import { settingsTargets } from './settings-search.js';
import { settingsGroups, settingsPages } from './settings-presentation.js';

export function createSystemSettingsShell({ui, sections, advanced, onCategoryChange, getExitState, fallback}) {
  const title = t('settings.title');
  const pending = ui.element('p', 'set-note settings-pending-note');
  pending.setAttribute('role', 'status');
  pending.hidden = true;
  const searchHeading = ui.element('h2', 'settings-heading', t('settings.searchResults'));
  const empty = ui.element('div', 'ui-empty', t('settings.noMatch'));
  const groupsByPage = new Map();
  const searchActions = ui.element('div', 'settings-advanced-search-actions');
  searchActions.hidden = true;
  const groupedPages = new Set(['appearance', 'account', 'security', 'maintenance']);
  const categories = settingsPages.map(({id, title:key, icon, startsGroup}) => {
    const groups = settingsGroups.filter(group => group.page === id).map(group => ({...group, ...sections.get(group.id)}));
    groupsByPage.set(id, groups);
    return {id, name:t(key), icon:ui.icons[icon], startsGroup, grouped:groupedPages.has(id),
      sections:groups.map(group => group.section), footer:id === 'advanced' ? advanced.footer : null};
  });

  function placeAdvancedActions(page, inSearch) {
    if (searchActions.parentElement !== page) page.append(searchActions);
    const actionParent = inSearch ? searchActions : advanced.footer;
    const feedbackParent = inSearch ? searchActions : page;
    if (advanced.feedback.parentElement !== feedbackParent) feedbackParent.prepend(advanced.feedback);
    if (advanced.actions.parentElement !== actionParent) actionParent.append(advanced.actions);
    searchActions.hidden = !inSearch;
    advanced.inSearch(inSearch);
  }

  function filter(term, entries) {
    searchHeading.hidden = !term;
    let count = 0;
    for (const {id, name, page} of entries) {
      let groupCount = 0;
      for (const {section, rows, title:key} of groupsByPage.get(id)) {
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
        secHead.hidden = secTitle.hidden = !term && !label;
        secTitle.textContent = term && label ? t('settings.searchPath', {category:name, group:label}) : term ? name : label;
        section.hidden = !shown;
        if (shown) groupCount++;
      }
      if (term) page.hidden = !groupCount;
      if (id === 'advanced') placeAdvancedActions(page, !!term && groupCount > 0);
      count += groupCount;
    }
    empty.hidden = !term || !!count;
  }

  function showPending(state) {
    const previous = pending.dataset.pending === 'true';
    const active = !!state?.keys?.length;
    pending.dataset.pending = String(active);
    pending.textContent = active ? t(state.failed ? 'settings.pendingFailed' : 'settings.piPending') : previous ? t('settings.piApplied') : '';
    pending.hidden = !pending.textContent;
  }

  const shell = createSettingsShell({ui, title, className:'system-settings', pagePrefix:'system-settings', categories,
    onCategoryChange, getExitState, fallback, search:{before:[pending, searchHeading], after:[empty], filter}});
  return {...shell, showPending};
}
