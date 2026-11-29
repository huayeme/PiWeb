(() => {
  let active = null;
  const {maxLength, rows} = PiPromptRules;
  async function open({request, scope} = {}) {
    if (active) { active.focus(); return; }
    const ui = PiUI, c = ui.components, system = scope === 'system';
    const title = system ? t('prompt.system') : t('prompt.project');
    const previousFocus = document.activeElement;
    const dialog = document.createElement('dialog');
    dialog.className = 'sheet ui-dialog ui-scope'; dialog.setAttribute('aria-label', title);
    active = dialog;
    let saved = null, busy = false, closing = false, resetDraft = false, baseline = '';
    const text = c.input({label:title, multiline:true}); text.rows = rows; text.maxLength = maxLength;
    text.spellcheck = false; text.disabled = true;
    const state = ui.element('span', 'foot-note', t('prompt.reading')); state.setAttribute('role', 'status');
    const sourceList = c.stack();
    const sourceSection = c.section(t('prompt.currentSource'));
    sourceSection.append(c.group(c.field(t('prompt.source'), {control:sourceList}).item));
    const contentSection = c.section(system ? t('prompt.globalRules') : t('prompt.workspaceRules'));
    const contentGroup = c.group(c.field(title, {control:text,
      description:system ? t('prompt.systemDesc') : ''}).item);
    contentSection.append(contentGroup);
    const dirty = () => saved && (resetDraft || text.value !== baseline);
    const close = async () => {
      if (busy || closing) return;
      closing = true;
      try {
        if (dirty() && !await ui.confirmText(t('prompt.discardClose'), {title:t('manage.discardOk')})) return;
        dialog.close();
      } finally { closing = false; }
    };
    const view = c.sheet({title, onClose:close});
    const form = document.createElement('form'); form.className = 'ui-form-shell';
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
    const tools = c.toolbar(refresh, reset);
    contentGroup.append(c.field(t('prompt.actions'), {control:tools}).item);
    view.body.append(contentSection, sourceSection);
    view.foot.append(state, cancel, save);
    form.append(...view.sheet.children); dialog.append(form);
    function changed() { save.disabled = busy || !dirty(); }
    text.oninput = () => { resetDraft = false; changed(); state.textContent = ''; };
    function lock(value) {
      busy = value; dialog.setAttribute('aria-busy', String(value));
      for (const button of dialog.querySelectorAll('button')) button.disabled = value;
      text.disabled = value || !saved;
      reset.disabled = value || !saved?.exists;
      changed();
    }
    function render(data) {
      saved = data; resetDraft = false; text.value = data.content; baseline = text.value;
      sourceList.replaceChildren();
      sourceList.append(ui.element('div', 'set-note', t('prompt.workspaceNote', { dir: data.dir })));
      sourceList.append(ui.element('div', 'set-note', t('prompt.readParentNote', { state: data.readParentAgents ? t('common.on') : t('common.off') })));
      for (const source of data.sources) {
        const label = source.kind === 'system' ? t('prompt.system') : t('prompt.project');
        sourceList.append(ui.element('div', 'set-note', label + ' · ' + (source.path || t('prompt.piDefault'))));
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
        ui.showNotice(t('prompt.saved'));
      } catch (error) { state.textContent = error.message; }
      finally { save.textContent = t('common.save'); lock(false); }
    };
    dialog.addEventListener('keydown', event => { if (event.key === 'Escape') event.stopPropagation(); });
    dialog.addEventListener('cancel', event => { event.preventDefault(); void close(); });
    dialog.addEventListener('close', () => {
      active = null; dialog.remove(); window.removeEventListener('beforeunload', beforeUnload);
      const focus = previousFocus?.isConnected ? previousFocus : document.getElementById(system ? 'settings' : 'nav');
      focus?.focus({preventScroll:true});
    }, {once:true});
    const beforeUnload = event => { if (dirty()) { event.preventDefault(); event.returnValue = ''; } };
    window.addEventListener('beforeunload', beforeUnload);
    document.body.append(dialog); dialog.showModal();
    await load();
  }
  function append(body, {request}) {
    const c = PiUI.components, section = c.section(t('prompt.section'));
    section.dataset.text = [t('prompt.section'), t('prompt.system'), 'system prompt'].join(' ');
    const button = c.button(t('prompt.editSystem'), {onClick:() => open({request, scope:'system'})});
    const row = c.field(t('prompt.system'), {control:c.toolbar(button)}).item;
    row.dataset.text = section.dataset.text;
    section.append(c.group(row)); body.append(section); return section;
  }
  window.PiPromptSettings = {open, append};
})();
