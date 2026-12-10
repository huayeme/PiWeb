import { expectApiJson } from '../core/api-json.js';
import { t } from '../../shared/i18n.js';
import { PiUI } from '../core/ui-common.js';
import { PiSettingsPresentation } from '../settings/settings-presentation.js';

export const PiGlobalSearch = (() => {
  const normalize = text => text.replace(/\s+/gu, ' ').trim().toLowerCase();
  const settingLinks = {
    appearance: ['appearance.theme', 'appearance.chatStyle'],
    model: ['custom.title'],
    agent: ['prompt.system'],
    security: ['site.password', 'update.title'],
    advanced: ['memoryLimit.title', 'settings.resetDefault'],
  };

  function mount({request, readSettings, openSession, openSetting}) {
    const trigger = document.getElementById('globalSearch');
    const {element, icons, components} = PiUI;
    const label = t('search.label');
    const {root, input, clearValue} = components.searchField({label});
    input.maxLength = 160;
    input.autocomplete = 'off';
    input.autofocus = true;
    input.setAttribute('role', 'combobox');
    input.setAttribute('aria-autocomplete', 'list');
    input.setAttribute('aria-expanded', 'false');
    input.setAttribute('aria-controls', 'globalSearchResults');
    const view = components.modal({title:label, sheet:false, className:'ui-dialog global-search-dialog', onClose:dismiss, dismissOnBackdrop:true});
    const {dialog, body:panel} = view;
    const field = element('div', 'sheet-search');
    field.append(root);
    panel.before(field);
    panel.classList.add('global-search-panel');
    const list = element('div', 'global-search-list');
    list.id = 'globalSearchResults';
    list.setAttribute('role', 'listbox');
    list.setAttribute('aria-label', label);
    const status = element('p', 'global-search-status');
    status.setAttribute('role', 'status');
    panel.append(list, status);
    panel.hidden = true;
    trigger.onclick = show;

    let timer, controller, version = 0, selected = -1, options = [];
    function cancel() {
      version++;
      clearTimeout(timer);
      controller?.abort();
    }
    function clearResults() {
      panel.hidden = true;
      list.replaceChildren();
      list.removeAttribute('aria-busy');
      options = [];
      activate(-1);
      input.setAttribute('aria-expanded', 'false');
    }
    function dismiss() {
      dialog.close();
      clearValue();
      trigger.focus({preventScroll:true});
    }
    function show() {
      view.open();
      input.focus({preventScroll:true});
      input.select();
    }
    function activate(index) {
      selected = index;
      options.forEach((option, i) => option.setAttribute('aria-selected', String(i === index)));
      if (index < 0) input.removeAttribute('aria-activedescendant');
      else {
        input.setAttribute('aria-activedescendant', options[index].id);
        options[index].scrollIntoView({block:'nearest'});
      }
    }
    function group(key, icon, entries) {
      if (!entries.length) return;
      const section = element('div', 'global-search-group');
      section.setAttribute('role', 'group');
      section.setAttribute('aria-label', t(key));
      const header = element('div', 'global-search-heading', t(key));
      header.setAttribute('aria-hidden', 'true');
      section.append(header);
      for (const {title, detail, open} of entries) {
        const option = element('button', 'global-search-option');
        const symbol = element('span', 'global-search-symbol');
        symbol.innerHTML = icons[icon];
        symbol.setAttribute('aria-hidden', 'true');
        const copy = element('span', 'global-search-copy');
        copy.append(element('strong', '', title));
        if (detail) copy.append(element('span', '', detail));
        option.append(symbol, copy);
        option.type = 'button';
        option.id = `globalSearchOption${options.length}`;
        option.tabIndex = -1;
        option.setAttribute('role', 'option');
        option.setAttribute('aria-selected', 'false');
        option.onpointerdown = event => event.preventDefault();
        option.onclick = () => {
          dismiss();
          open();
        };
        options.push(option);
        section.append(option);
      }
      list.append(section);
    }

    async function settings(query) {
      const {pages, groups, decorate} = PiSettingsPresentation;
      const names = new Map(pages.map(page => [page.id, t(page.title)]));
      const link = (title, page, key, detail = names.get(page), aliases = '') => ({title, detail, aliases, open:() => openSetting({page, key})});
      const entries = pages.flatMap(({id}) => [link(names.get(id), id, null, t('settings.title')),
        ...(settingLinks[id] || []).map(key => link(t(key), id, null))]);
      let error = false;
      try {
        const data = decorate(await readSettings());
        if (data.error) throw new Error(data.error);
        for (const spec of data.settings) {
          const [groupKey, page] = groups[spec.group];
          entries.push(link(spec.label, page, spec.key, names.get(page), [spec.key, spec.desc, spec.example, groupKey && t(groupKey)].filter(Boolean).join(' ')));
        }
      } catch { error = true; }
      const ranked = entries.filter(entry => normalize([entry.title, entry.detail, entry.aliases].join(' ')).includes(query))
        .sort((a, b) => Number(normalize(b.title).includes(query)) - Number(normalize(a.title).includes(query)));
      return {entries:ranked.slice(0, 6), error};
    }

    function update() {
      cancel();
      if (!dialog.open || !input.value.trim()) { clearResults(); return; }
      const query = normalize(input.value), generation = version;
      list.replaceChildren();
      options = [];
      activate(-1);
      status.hidden = false;
      status.textContent = t('search.loading');
      list.setAttribute('aria-busy', 'true');
      panel.hidden = false;
      input.setAttribute('aria-expanded', 'true');
      timer = setTimeout(async () => {
        controller = new AbortController();
        const [sessions, preferences] = await Promise.allSettled([
          request('/api/sessions?' + new URLSearchParams({q:query}), {signal:controller.signal}).then(response => expectApiJson(response, {validate:data => Array.isArray(data.titles) && Array.isArray(data.messages)})),
          settings(query),
        ]);
        if (generation !== version) return;
        list.removeAttribute('aria-busy');
        const sessionLink = session => ({title:session.title, detail:session.snippet || (session.archived ? t('history.title') : ''), open:() => openSession(session)});
        if (sessions.status === 'fulfilled') {
          group('search.titles', 'bubble', sessions.value.titles.map(sessionLink));
          group('search.messages', 'file', sessions.value.messages.map(sessionLink));
        }
        if (preferences.status === 'fulfilled') group('settings.title', 'settings', preferences.value.entries);
        const failed = sessions.status === 'rejected' || preferences.status === 'rejected' || preferences.value?.error;
        status.hidden = !!options.length && !failed;
        status.textContent = t(failed ? 'search.unavailable' : 'search.empty');
      }, 200);
    }

    input.addEventListener('input', event => { if (!event.isComposing) update(); });
    input.addEventListener('compositionend', update);
    input.addEventListener('keydown', event => {
      if (event.isComposing) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        dismiss();
      } else if (options.length && ['ArrowDown', 'ArrowUp'].includes(event.key)) {
        event.preventDefault();
        activate(selected < 0 ? (event.key === 'ArrowDown' ? 0 : options.length - 1)
          : (selected + (event.key === 'ArrowDown' ? 1 : -1) + options.length) % options.length);
      } else if (event.key === 'Enter' && options.length) {
        event.preventDefault();
        (options[selected] || options[0]).click();
      }
    });
    document.addEventListener('keydown', event => {
      if (!(event.metaKey || event.ctrlKey) || event.altKey || event.key.toLowerCase() !== 'k' ||
          document.body.classList.contains('sheet-open') || (!dialog.open && document.querySelector('.sheet-back:not([hidden]),.modal-back,.chat-image-viewer')) || !trigger.getClientRects().length) return;
      event.preventDefault();
      show();
    });
  }
  return {mount};
})();
