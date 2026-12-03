(() => {
  const normalize = text => text.replace(/\s+/gu, ' ').trim().toLowerCase();
  const settingLinks = {
    appearance: ['appearance.theme', 'appearance.chatStyle'],
    model: ['custom.title'],
    security: ['site.password', 'site.logout'],
    updates: ['update.title'],
  };

  function mount({request, readSettings, openSession, openSetting}) {
    const host = document.getElementById('globalSearch');
    const {element, icons, components} = PiUI;
    const label = t('search.label');
    const {root, input, clearValue} = components.searchField({label, placeholder:t('search.placeholder')});
    const trigger = element('button', 'ghost global-search-trigger');
    trigger.type = 'button';
    trigger.title = label;
    trigger.setAttribute('aria-label', label);
    trigger.setAttribute('aria-expanded', 'false');
    trigger.setAttribute('aria-controls', 'globalSearchFlyout');
    trigger.innerHTML = icons.search;
    const flyout = element('div', 'global-search-flyout');
    flyout.id = 'globalSearchFlyout';
    flyout.hidden = true;
    const glyph = element('span', 'global-search-icon');
    glyph.innerHTML = icons.search;
    glyph.setAttribute('aria-hidden', 'true');
    root.prepend(glyph);
    input.maxLength = 160;
    input.autocomplete = 'off';
    input.setAttribute('role', 'combobox');
    input.setAttribute('aria-autocomplete', 'list');
    input.setAttribute('aria-expanded', 'false');
    input.setAttribute('aria-controls', 'globalSearchResults');
    const panel = element('div', 'global-search-panel');
    const list = element('div', 'global-search-list');
    list.id = 'globalSearchResults';
    list.setAttribute('role', 'listbox');
    list.setAttribute('aria-label', label);
    const status = element('p', 'global-search-status');
    status.setAttribute('role', 'status');
    panel.append(list, status);
    panel.hidden = true;
    flyout.append(root, panel);
    host.append(trigger, flyout);

    let timer, controller, version = 0, selected = -1, options = [];
    function cancel() {
      version++;
      clearTimeout(timer);
      controller?.abort();
    }
    function close() {
      cancel();
      panel.hidden = true;
      input.setAttribute('aria-expanded', 'false');
      input.removeAttribute('aria-activedescendant');
    }
    function expand() {
      flyout.hidden = false;
      trigger.setAttribute('aria-expanded', 'true');
      input.focus({preventScroll:true});
    }
    function collapse(restoreFocus = false) {
      close();
      flyout.hidden = true;
      trigger.setAttribute('aria-expanded', 'false');
      if (restoreFocus) trigger.focus({preventScroll:true});
    }
    trigger.onclick = () => flyout.hidden ? expand() : collapse(true);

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
          clearValue();
          collapse(true);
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
          entries.push(link(spec.label, page, spec.key, names.get(page), [spec.key, spec.desc, groupKey && t(groupKey)].filter(Boolean).join(' ')));
        }
      } catch { error = true; }
      const ranked = entries.filter(entry => normalize([entry.title, entry.detail, entry.aliases].join(' ')).includes(query))
        .sort((a, b) => Number(normalize(b.title).includes(query)) - Number(normalize(a.title).includes(query)));
      return {entries:ranked.slice(0, 6), error};
    }

    function update() {
      cancel();
      if (!input.value.trim()) { close(); return; }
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
          request('/api/sessions?' + new URLSearchParams({q:query}), {signal:controller.signal}).then(response => {
            if (!response.ok) throw new Error(response.status);
            return response.json();
          }),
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
    input.addEventListener('focus', () => { if (panel.hidden && input.value.trim()) update(); });
    host.addEventListener('keydown', event => {
      if (event.isComposing || flyout.hidden) return;
      if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); collapse(true); }
    });
    input.addEventListener('keydown', event => {
      if (event.isComposing || panel.hidden) return;
      if (options.length && ['ArrowDown', 'ArrowUp'].includes(event.key)) {
        event.preventDefault();
        activate(selected < 0 ? (event.key === 'ArrowDown' ? 0 : options.length - 1)
          : (selected + (event.key === 'ArrowDown' ? 1 : -1) + options.length) % options.length);
      } else if (event.key === 'Enter' && options.length) {
        event.preventDefault();
        (options[selected] || options[0]).click();
      }
    });
    document.addEventListener('pointerdown', event => { if (!flyout.hidden && !host.contains(event.target)) collapse(); });
    document.addEventListener('focusin', event => { if (!flyout.hidden && !host.contains(event.target)) collapse(); });
    document.addEventListener('keydown', event => {
      if (!(event.metaKey || event.ctrlKey) || event.altKey || event.key.toLowerCase() !== 'k' ||
          document.body.classList.contains('sheet-open') || document.querySelector('dialog:modal') || !host.getClientRects().length) return;
      event.preventDefault();
      expand();
      input.select();
    });
  }
  window.PiGlobalSearch = {mount};
})();
