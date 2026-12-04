(() => {
  let active = null;
  const {maxLength, rows} = PiPromptRules;
  async function open({request, scope} = {}) {
    if (active) { active.focus(); return; }
    const ui = PiUI, c = ui.components, system = scope === 'system';
    const title = system ? t('prompt.system') : t('prompt.project');
    const previousFocus = document.activeElement;
    const view = c.modal({title, footer:true, onClose:close, sheet:false, className:'ui-dialog settings-detail-sheet prompt-editor'});
    const {dialog} = view;
    active = dialog;
    let saved = null, busy = false, closing = false, resetDraft = false, baseline = '';
    const text = c.input({label:title, multiline:true}); text.rows = rows; text.maxLength = maxLength;
    text.spellcheck = false; text.disabled = true;
    const description = ui.element('p', 'set-note', t(system ? 'prompt.systemHelp' : 'prompt.projectHelp'));
    description.id = 'prompt-editor-help';
    text.setAttribute('aria-describedby', description.id);
    const path = ui.element('code', 'prompt-file-path');
    const target = ui.element('div', 'prompt-file-target');
    target.append(ui.element('span', 'prompt-file-label', t('prompt.targetFile')), path);
    const state = ui.element('p', 'set-note prompt-status', t('prompt.reading'));
    state.setAttribute('role', 'status');
    const sourceGroup = c.group();
    const sourceRow = (label, value) => c.field(label, {inline:true, control:ui.element('span', 'set-note', value)}).item;
    const dirty = () => saved && (resetDraft || text.value !== baseline);
    async function close() {
      if (busy || closing) return;
      closing = true;
      try {
        if (dirty() && !await ui.confirmText(t('prompt.discardClose'), {title:t('manage.discardOk')})) return;
        dialog.close();
      } finally { closing = false; }
    }
    const form = ui.element('form', 'prompt-form ui-stack');
    form.id = 'prompt-settings-form';
    const refresh = c.button(t('prompt.reload'), {onClick:async () => {
      if (dirty() && !await ui.confirmText(t('prompt.reloadConfirm'))) return;
      await load();
    }});
    const reset = c.button(t('prompt.resetDefault'), {kind:'danger', onClick:async () => {
      if (!await ui.confirmText(t('prompt.resetConfirm'), {title:t('settings.resetDefault'), okText:t('settings.resetDefault'), danger:true})) return;
      resetDraft = true; text.value = ''; changed(); state.textContent = t('prompt.resetHint');
    }});
    reset.hidden = !system;
    const cancel = c.button(t('common.cancel'), {onClick:close});
    const save = c.button(t('common.save'), {kind:'primary', disabled:true}); save.type = 'submit';
    save.setAttribute('form', form.id);
    const fileRow = ui.element('div', 'prompt-file-row');
    fileRow.append(target, c.toolbar(refresh, reset));
    const sources = ui.element('details', 'prompt-sources');
    sources.hidden = true;
    const summary = ui.element('summary', 'ui-nav-row', t('prompt.currentSource'));
    sources.append(summary, sourceGroup);
    const editor = ui.element('div', 'prompt-input-group');
    editor.append(text, state);
    form.append(description, fileRow, editor, sources);
    view.body.append(form);
    view.foot.append(cancel, save);
    function changed() { save.disabled = busy || !dirty(); }
    text.oninput = () => { resetDraft = false; changed(); state.textContent = dirty() ? t('prompt.unsaved') : ''; };
    function lock(value) {
      busy = value; dialog.setAttribute('aria-busy', String(value));
      for (const button of [view.close, cancel, refresh, reset]) button.disabled = value;
      text.disabled = value || !saved;
      reset.disabled = value || !saved?.exists;
      changed();
    }
    function render(data) {
      saved = data; resetDraft = false; text.value = data.content; baseline = text.value;
      path.textContent = data.targetPath;
      text.placeholder = !system && !data.exists ? t('prompt.projectPlaceholder') : '';
      sources.hidden = false;
      sourceGroup.replaceChildren(
        sourceRow(t('prompt.workspace'), data.dir),
        sourceRow(t('settings.readParentAgents.label'), t(data.readParentAgents ? 'common.on' : 'common.off')),
      );
      for (const source of data.sources) {
        const label = source.kind === 'system' ? t('prompt.system') : t('prompt.project');
        sourceGroup.append(sourceRow(label, source.path || t('prompt.piDefault')));
      }
      state.textContent = data.exists ? '' : t(system ? 'prompt.usingDefault' : 'prompt.projectMissing');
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
      finally { lock(false); }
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
    dialog.addEventListener('close', () => {
      active = null; dialog.remove(); window.removeEventListener('beforeunload', beforeUnload);
      const nav = document.getElementById('nav');
      const focus = previousFocus?.isConnected && previousFocus.getClientRects().length ? previousFocus : system ? document.getElementById('settings') : nav?.getClientRects().length ? nav : document.getElementById('sideToggle');
      focus?.focus({preventScroll:true});
    }, {once:true});
    const beforeUnload = event => { if (dirty()) { event.preventDefault(); event.returnValue = ''; } };
    window.addEventListener('beforeunload', beforeUnload);
    view.open();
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
