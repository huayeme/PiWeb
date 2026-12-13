import { t } from '../../shared/i18n.js';
import { expectApiJson } from '../core/api-json.js';
import { restoreFocus } from '../core/overlay.js';

const normalize = value => value.replace(/\s+/gu, ' ').trim().toLocaleLowerCase();

export function mountGlobalSearch({ui, request, currentWorkspaceId, openSession, settingsCatalog}) {
  const trigger = /** @type {HTMLButtonElement} */ (document.getElementById('globalSearch'));
  const label = t('search.label');
  const c = ui.components;
  const view = c.modal({title:label, className:'global-search-dialog', sheet:false, dismissOnBackdrop:true});
  const {dialog, body} = view;
  const {root, input, clearValue} = c.searchField({label, placeholder:t('ui.search')});
  input.autofocus = true;
  input.maxLength = 160;
  input.autocomplete = 'off';
  input.setAttribute('role', 'combobox');
  input.setAttribute('aria-autocomplete', 'list');
  input.setAttribute('aria-expanded', 'false');
  input.setAttribute('aria-controls', 'globalSearchResults');
  const field = ui.element('div', 'sheet-search');
  field.append(root);
  body.before(field);
  body.classList.add('global-search-panel');
  const list = ui.element('div', 'global-search-list');
  list.id = 'globalSearchResults';
  list.setAttribute('role', 'listbox');
  list.setAttribute('aria-label', label);
  const status = ui.element('p', 'global-search-status');
  status.setAttribute('role', 'status');
  body.append(list, status);
  body.hidden = true;

  let timer, controller, catalog, version = 0, selected = -1;
  let options = [];

  function show() {
    view.open();
    restoreFocus(input);
    input.select();
  }

  function cancel() {
    version++;
    clearTimeout(timer);
    controller?.abort();
    controller = null;
  }

  function clearResults() {
    body.hidden = true;
    list.replaceChildren();
    list.removeAttribute('aria-busy');
    options = [];
    activate(-1);
    input.setAttribute('aria-expanded', 'false');
  }

  function activate(index) {
    selected = index;
    options.forEach((option, i) => option.setAttribute('aria-selected', String(index === i)));
    if (index < 0) input.removeAttribute('aria-activedescendant');
    else {
      input.setAttribute('aria-activedescendant', options[index].id);
      options[index].scrollIntoView({block:'nearest'});
    }
  }

  function appendGroup(key, icon, entries) {
    if (!entries.length) return;
    const heading = t(key);
    const section = ui.element('div', 'global-search-group');
    section.setAttribute('role', 'group');
    section.setAttribute('aria-label', heading);
    const title = ui.element('div', 'global-search-heading', heading);
    title.setAttribute('aria-hidden', 'true');
    section.append(title);
    for (const entry of entries) {
      const button = ui.element('button', 'global-search-option ui-nav-row');
      const symbol = ui.element('span', 'global-search-symbol');
      symbol.innerHTML = ui.icons[icon];
      symbol.setAttribute('aria-hidden', 'true');
      const copy = ui.element('span', 'global-search-copy');
      copy.append(ui.element('strong', '', entry.title));
      if (entry.detail) copy.append(ui.element('span', '', entry.detail));
      button.append(symbol, copy);
      button.type = 'button';
      button.id = 'globalSearchOption' + options.length;
      button.tabIndex = -1;
      button.setAttribute('role', 'option');
      button.setAttribute('aria-selected', 'false');
      button.onpointerdown = event => event.preventDefault();
      button.onclick = () => {
        dialog.close();
        void entry.open();
      };
      options.push(button);
      section.append(button);
    }
    list.append(section);
  }

  function rankSettings(entries, query) {
    const words = query.split(' ');
    return entries.map(entry => {
      const label = normalize(entry.title), key = normalize(entry.key || '');
      const all = normalize([entry.title, entry.key, entry.detail, entry.aliases].join(' '));
      const score = label === query || key === query ? 4 : label.includes(query) || key.includes(query) ? 3 :
        all.includes(query) ? 2 : words.every(word => all.includes(word)) ? 1 : 0;
      return {entry, score};
    }).filter(result => result.score)
      .sort((a, b) => b.score - a.score || Number(a.entry.section) - Number(b.entry.section))
      .map(result => result.entry)
      .slice(0, 6);
  }

  async function lookup(query, workspace, generation) {
    controller = new AbortController();
    const params = new URLSearchParams({workspace, q:query});
    const signal = controller.signal;
    if (!catalog || catalog.workspace !== workspace) catalog = {workspace, pending:settingsCatalog(workspace)};
    const [sessions, settings] = await Promise.allSettled([
      workspace ? request('/api/sessions?' + params, {signal}).then(response => expectApiJson(response, {
          validate:value => Array.isArray(value.titles) && Array.isArray(value.messages),
        })) : undefined,
      catalog.pending,
    ]);
    if (generation !== version || !dialog.open) return;
    list.removeAttribute('aria-busy');
    const link = session => ({
      title:session.title, detail:session.snippet,
      open:() => {
        if (currentWorkspaceId() === workspace) return openSession(session);
      },
    });
    if (sessions.status === 'fulfilled' && sessions.value && workspace === currentWorkspaceId()) {
      appendGroup('search.titles', 'bubble', sessions.value.titles.map(link));
      appendGroup('search.messages', 'file', sessions.value.messages.map(link));
    }
    if (settings.status === 'fulfilled') appendGroup('settings.title', 'settings', rankSettings(settings.value, query));
    const failed = sessions.status === 'rejected' || settings.status === 'rejected';
    status.hidden = !!options.length && !failed;
    status.textContent = t(failed ? 'search.unavailable' : 'search.empty');
  }

  function update() {
    cancel();
    const query = normalize(input.value);
    clearResults();
    if (!query || !dialog.open) return;
    body.hidden = status.hidden = false;
    status.textContent = t('search.loading');
    list.setAttribute('aria-busy', 'true');
    input.setAttribute('aria-expanded', 'true');
    const generation = version;
    const workspace = currentWorkspaceId();
    timer = setTimeout(() => lookup(query, workspace, generation), 200);
  }

  dialog.addEventListener('close', () => {
    cancel();
    catalog = null;
    clearValue();
    clearResults();
    view.back.remove();
    if (document.activeElement === document.body) restoreFocus(trigger);
  });
  input.addEventListener('input', event => { if (!event.isComposing) update(); });
  input.addEventListener('compositionstart', () => { cancel(); clearResults(); });
  input.addEventListener('compositionend', update);
  input.addEventListener('keydown', event => {
    if (event.isComposing || event.keyCode === 229) {
      if (event.key === 'Escape') event.stopPropagation();
      return;
    }
    if (options.length && ['ArrowDown', 'ArrowUp'].includes(event.key)) {
      event.preventDefault();
      const down = event.key === 'ArrowDown';
      const next = selected < 0 ? (down ? 0 : options.length - 1) : selected + (down ? 1 : -1);
      activate((next + options.length) % options.length);
    } else if (event.key === 'Enter' && options.length) {
      event.preventDefault();
      (options[selected] || options[0]).click();
    }
  });
  trigger.disabled = false;
  trigger.onclick = () => { restoreFocus(trigger); show(); };
  document.addEventListener('keydown', event => {
    if (event.defaultPrevented || event.isComposing || !(event.metaKey || event.ctrlKey) ||
        event.altKey || event.shiftKey || event.key.toLowerCase() !== 'k' ||
        (!dialog.open && document.body.classList.contains('sheet-open')) || !trigger.getClientRects().length) return;
    event.preventDefault();
    show();
  });
}
