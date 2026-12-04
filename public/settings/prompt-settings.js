(() => {
  let active = null;
  const {maxLength, rows} = PiPromptRules;
  function mountEditor({request, scope, view, inline = false, onClose}) {
    const ui = PiUI, c = ui.components, system = scope === 'system';
    const title = system ? t('prompt.system') : t('prompt.project');
    const {dialog} = view;
    let saved = null, busy = false, resetDraft = false, baseline = '';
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
    const form = ui.element('form', inline ? 'workspace-prompt-form' : 'ui-preferences settings-content');
    form.id = `prompt-settings-${scope}-form`;
    const refresh = c.button(t('prompt.reload'), {onClick:async () => {
      if (dirty() && !await ui.confirmText(t('prompt.reloadConfirm'))) return;
      await load();
    }});
    const reset = c.button(t('prompt.resetDefault'), {kind:'danger', onClick:async () => {
      if (!await ui.confirmText(t('prompt.resetConfirm'), {title:t('settings.resetDefault'), okText:t('settings.resetDefault'), danger:true})) return;
      resetDraft = true; text.value = ''; changed(); state.textContent = t('prompt.resetHint');
    }});
    reset.hidden = !system;
    const cancel = inline ? null : c.button(t('common.cancel'), {onClick:onClose});
    const save = c.button(t('common.save'), {kind:'primary', disabled:true}); save.type = 'submit';
    save.setAttribute('form', form.id);
    const editorHead = ui.element('div', 'prompt-editor-head');
    editorHead.append(ui.element('h2', 'settings-heading', t(inline ? 'prompt.project' : 'prompt.content')), c.toolbar(refresh, reset));
    text.hidden = true;
    editorPane.append(editorHead, editorLoading, text);
    sourcesPane.append(sourceLoading, sourceGroup);
    form.append(editorPane);
    let navigator;
    if (inline) {
      const sources = ui.element('details', 'workspace-prompt-sources');
      sources.append(ui.element('summary', '', t('prompt.currentSource')), sourcesPane);
      const actions = c.toolbar(state, save);
      actions.classList.add('workspace-prompt-actions');
      form.append(sources, actions);
      view.body.append(form);
    } else {
      form.append(sourcesPane);
      view.body.append(form);
      view.foot.append(state, cancel, save);
      navigator = c.settingsNavigator({...view, pages:[
        {title:'prompt.editor', icon:'rename', content:editorPane},
        {title:'prompt.currentSource', icon:'file', content:sourcesPane},
      ]});
    }
    function changed() { save.disabled = busy || !dirty(); }
    text.oninput = () => { resetDraft = false; changed(); state.textContent = ''; };
    function lock(value) {
      busy = value; (inline ? form : dialog).setAttribute('aria-busy', String(value));
      for (const button of [inline ? null : view.close, cancel, refresh, reset].filter(Boolean)) button.disabled = value;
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
      finally { save.textContent = t('common.save'); lock(false); }
    };
    return {load, dirty, get busy() { return busy; }, navigator};
  }
  function mountProject({request, body}) {
    const editor = mountEditor({request, scope:'project', view:{body}, inline:true});
    void editor.load();
    return editor;
  }
  async function open({request, scope} = {}) {
    if (active) { active.focus(); return; }
    const ui = PiUI, system = scope === 'system';
    const title = t(system ? 'prompt.system' : 'prompt.project');
    const previousFocus = document.activeElement;
    const view = ui.components.modal({title, footer:true, onClose:close, className:'settings-sheet prompt-editor'});
    const {dialog} = view;
    active = dialog;
    const editor = mountEditor({request, scope, view, onClose:close});
    let closing = false;
    async function close() {
      if (editor.busy || closing) return;
      closing = true;
      try {
        if (editor.dirty() && !await ui.confirmText(t('prompt.discardClose'), {title:t('manage.discardOk')})) return;
        dialog.close();
      } finally { closing = false; }
    }
    dialog.addEventListener('close', () => {
      active = null; dialog.remove(); window.removeEventListener('beforeunload', beforeUnload);
      const nav = document.getElementById('nav');
      const focus = previousFocus?.isConnected && previousFocus.getClientRects().length ? previousFocus : system ? document.getElementById('settings') : nav?.getClientRects().length ? nav : document.getElementById('sideToggle');
      focus?.focus({preventScroll:true});
    }, {once:true});
    const beforeUnload = event => { if (editor.dirty()) { event.preventDefault(); event.returnValue = ''; } };
    window.addEventListener('beforeunload', beforeUnload);
    view.open();
    editor.navigator.reset({showDetail:true});
    await editor.load();
  }
  function systemRow({request}) {
    const c = PiUI.components;
    const button = c.button(t('prompt.editSystem'), {onClick:() => open({request, scope:'system'})});
    const {item} = c.field(t('prompt.system'), {inline:true, control:button});
    item.dataset.text = [t('prompt.section'), t('prompt.system'), button.textContent, 'system prompt'].join(' ');
    return item;
  }
  window.PiPromptSettings = {open, systemRow, mountProject};
})();
