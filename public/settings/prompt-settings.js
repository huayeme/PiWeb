(() => {
  let active = null;
  const {maxLength, rows} = PiPromptRules;
  async function open({request, scope, general, extraDirty = () => false, extraBusy = () => false, restoreFocus} = {}) {
    if (active) { active.focus(); return; }
    const ui = PiUI, c = ui.components, system = scope === 'system';
    const title = system ? t('prompt.system') : t('prompt.project');
    const previousFocus = document.activeElement;
    const view = c.modal({title:general ? t('workspace.settings') : title, footer:!general, onClose:close, className:general ? 'workspace-settings prompt-editor' : 'settings-sheet prompt-editor'});
    const {dialog} = view;
    active = dialog;
    let saved = null, busy = false, closing = false, resetDraft = false, baseline = '';
    const text = c.input({label:title, multiline:true}); text.rows = rows; text.maxLength = maxLength;
    text.spellcheck = false; text.disabled = true;
    const state = ui.element('span', 'foot-note', t('prompt.reading')); state.setAttribute('role', 'status');
    const sourceGroup = c.group();
    const sourceRow = (label, value) => c.field(label, {inline:true, control:ui.element('span', 'set-note', value)}).item;
    const editorPane = ui.element('section', 'set-sec prompt-edit-pane');
    const sourcesPane = ui.element('section', 'set-sec');
    const editorLoading = ui.element('div', 'ui-skeleton prompt-editor-skeleton');
    editorLoading.setAttribute('aria-hidden', 'true');
    editorLoading.innerHTML = '<span class="ui-skeleton-bar"></span>'.repeat(4);
    const sourceLoading = ui.element('div', 'ui-skeleton');
    sourceLoading.setAttribute('aria-hidden', 'true');
    sourceLoading.innerHTML = '<div class="settings-skeleton-row"><div><span class="ui-skeleton-bar"></span></div><span class="ui-skeleton-bar settings-skeleton-control"></span></div>'.repeat(3);
    const dirty = () => saved && (resetDraft || text.value !== baseline);
    async function close() {
      if (busy || closing || extraBusy()) return;
      closing = true;
      try {
        if (general) {
          const items = [extraDirty() && t('workspace.name'), dirty() && title].filter(Boolean);
          if (items.length && !await ui.confirmText(t('workspace.discardChanges', {items:items.join('、')}), {
            title:t('manage.discardOk'), okText:t('manage.discardOk'), cancelText:t('workspace.keepEditing'), danger:true,
          })) return;
        } else if (dirty() && !await ui.confirmText(t('prompt.discardClose'), {title:t('manage.discardOk')})) return;
        dialog.close();
      } finally { closing = false; }
    }
    const form = ui.element('form', 'ui-preferences settings-content');
    form.id = 'prompt-settings-form';
    const refresh = c.button(t('prompt.reload'), {onClick:async () => {
      if (dirty() && !await ui.confirmText(t('prompt.reloadConfirm'))) return;
      await load();
    }});
    const reset = c.button(t(general ? 'workspace.resetPrompt' : 'prompt.resetDefault'), {kind:'danger', onClick:async () => {
      if (!await ui.confirmText(t(general ? 'workspace.resetPromptConfirm' : 'prompt.resetConfirm'), {title:t(general ? 'workspace.resetPrompt' : 'settings.resetDefault'), okText:t(general ? 'workspace.resetPrompt' : 'settings.resetDefault'), danger:true})) return;
      resetDraft = system; text.value = ''; changed(); state.textContent = t(general ? 'workspace.resetPromptHint' : 'prompt.resetHint');
    }});
    reset.hidden = !system && !general;
    refresh.hidden = !!general;
    const cancel = c.button(t('common.cancel'), {onClick:close});
    const saveLabel = () => t(general ? 'workspace.savePrompt' : 'common.save');
    const save = c.button(saveLabel(), {kind:'primary', disabled:true}); save.type = 'submit';
    save.setAttribute('form', form.id);
    const editorHead = ui.element('div', 'prompt-editor-head');
    const actions = c.toolbar(refresh, reset);
    if (general) actions.append(save);
    editorHead.append(ui.element('h2', 'settings-heading', general ? title : t('prompt.content')), actions);
    text.hidden = true;
    editorPane.append(editorHead);
    if (general) editorPane.append(ui.element('p','workspace-prompt-hint',t('workspace.promptScope')),state);
    editorPane.append(editorLoading, text);
    sourcesPane.append(sourceLoading, sourceGroup);
    form.append(editorPane);
    if (!general) form.append(sourcesPane);
    if (general) view.body.append(general);
    view.body.append(form);
    if (!general) view.foot.append(state, cancel, save);
    const navigator = !general && c.settingsNavigator({...view, pages:[
      {title:'prompt.editor', icon:'rename', content:editorPane},
      {title:'prompt.currentSource', icon:'file', content:sourcesPane},
    ]});
    function changed() { save.disabled = busy || !dirty(); }
    text.oninput = () => { resetDraft = false; changed(); state.textContent = ''; };
    function lock(value) {
      busy = value; dialog.setAttribute('aria-busy', String(value));
      for (const button of [view.close, cancel, refresh, reset]) button.disabled = value;
      text.disabled = value || !saved;
      reset.disabled = value || !saved?.exists;
      changed();
    }
    function render(data) {
      saved = data; resetDraft = false; text.value = data.content; baseline = text.value;
      sourceGroup.replaceChildren(
        sourceRow(t('prompt.workspace'), data.dir),
        sourceRow(t('settings.readParentAgents.label'), t(data.readParentAgents ? 'common.on' : 'common.off')),
      );
      for (const source of data.sources) {
        const label = source.kind === 'system' ? t('prompt.system') : t('prompt.project');
        sourceGroup.append(sourceRow(label, source.path || t('prompt.piDefault')));
      }
      state.textContent = system && !data.exists ? t('prompt.usingDefault') : '';
      if (data.content.length > maxLength) state.textContent = t('prompt.tooLongNow', { max: maxLength });
    }
    async function call(options) {
      const response = await request('/api/prompt-settings' + (options ? '' : '?' + new URLSearchParams({scope})), options);
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || t('prompt.opFailed'));
      return data;
    }
    async function load() {
      if (busy) return;
      lock(true); state.textContent = t('prompt.reading');
      try { render(await call()); }
      catch (error) { state.textContent = error.message; }
      finally {
        if (general) refresh.hidden = !!saved;
        editorLoading.hidden = sourceLoading.hidden = true;
        text.hidden = false;
        lock(false);
      }
    }
    form.onsubmit = async event => {
      event.preventDefault(); if (busy || !saved || !dirty()) return;
      if (text.value.length > maxLength) { state.textContent = t('prompt.tooLong', { max: maxLength }); return; }
      lock(true);
      state.textContent = '';
      save.textContent = t('prompt.saving');
      try {
        const result = await call({method:'POST', headers:{'content-type':'application/json'}, body:JSON.stringify({
          scope, revision:saved.revision, action:resetDraft ? 'reset' : 'save', content:text.value,
        })});
        render(result);
        state.textContent = t('prompt.saved');
        ui.showNotice(state.textContent);
      } catch (error) { state.textContent = error.message; }
      finally { save.textContent = saveLabel(); lock(false); }
    };
    dialog.addEventListener('close', () => {
      active = null; view.back.remove(); window.removeEventListener('beforeunload', beforeUnload);
      const nav = document.getElementById('nav');
      const focus = restoreFocus?.() || (previousFocus?.isConnected && previousFocus.getClientRects().length ? previousFocus : system ? document.getElementById('settings') : nav?.getClientRects().length ? nav : document.getElementById('sideToggle'));
      focus?.focus({preventScroll:true});
    }, {once:true});
    const beforeUnload = event => { if (dirty() || extraDirty()) { event.preventDefault(); event.returnValue = ''; } };
    window.addEventListener('beforeunload', beforeUnload);
    view.open();
    if (navigator) navigator.reset({showDetail:true});
    await load();
  }
  function systemRow({request}) {
    const c = PiUI.components;
    const button = c.button(t('prompt.editSystem'), {onClick:() => open({request, scope:'system'})});
    const {item} = c.field(t('prompt.system'), {inline:true, control:button});
    item.dataset.text = [t('prompt.section'), t('prompt.system'), button.textContent, 'system prompt'].join(' ');
    return item;
  }
  window.PiPromptSettings = {open, systemRow};
})();
