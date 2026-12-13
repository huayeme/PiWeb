import { apiAcknowledged, expectApiJson } from '../core/api-json.js';
import { t } from '../../shared/i18n.js';
import { PiUI } from '../core/ui-common.js';
import { PiPromptRules } from '../../shared/prompt-rules.js';
import { piResourcesPage } from './pi-resources.js';

export const PiPromptSettings = (() => {
  let active = null;
  const {maxLength, rows} = PiPromptRules;
  async function open({request, scope, general, extraDirty = () => false, extraBusy = () => false, restoreFocus} = {}) {
    if (active) { active.focus(); return; }
    const ui = PiUI, c = ui.components, system = scope === 'system';
    const title = system ? t('prompt.system') : t('prompt.project');
    const previousFocus = document.activeElement;
    const view = c.modal({title:general ? t('workspace.settings') : title, onClose:close, className:general ? 'workspace-settings prompt-editor settings-sheet' : 'prompt-editor'});
    const {dialog} = view;
    active = dialog;
    let saved = null, busy = false, closing = false, baseline = '';
    const resources = general ? piResourcesPage({ request }) : null;
    const text = c.input({label:title, multiline:true}); text.rows = rows; text.maxLength = maxLength;
    text.spellcheck = false; text.disabled = true;
    const state = ui.element('span', 'foot-note', t('prompt.reading')); state.setAttribute('role', 'status');
    const sourceGroup = c.group();
    const sourceRow = (label, value) => c.field(label, {inline:true, control:ui.element('span', 'set-note', value)}).item;
    const inheritance = system ? null : c.select({
      label: t('settings.readParentAgents.label'),
      options: [
        { value: 'inherit', text: t('workspace.useGlobalDefault') },
        { value: 'on', text: t('common.on') },
        { value: 'off', text: t('common.off') },
      ],
      onChange: saveInheritance,
    });
    const editorPane = ui.element('section', 'set-sec prompt-edit-pane');
    const sourcesPane = ui.element('section','prompt-sources');
    sourcesPane.append(ui.element('h3','prompt-sources-title',t('prompt.currentSource')));
    const editorLoading = ui.element('div', 'ui-skeleton prompt-editor-skeleton');
    editorLoading.setAttribute('aria-hidden', 'true');
    editorLoading.innerHTML = '<span class="ui-skeleton-bar"></span>'.repeat(4);
    const dirty = () => saved && text.value !== baseline;
    async function close() {
      if (busy || closing || extraBusy() || resources?.busy()) return;
      closing = true;
      try {
        if (general) {
          const items = [extraDirty() && t('workspace.name'), dirty() && title].filter(Boolean);
          if (items.length && !await ui.confirmText(t('workspace.discardChanges', {items:items.join('、')}), {
            title:t('manage.discardOk'), okText:t('manage.discardOk'), cancelText:t('common.keepEditing'), danger:true,
          })) return;
        } else if (dirty() && !await ui.confirmText(t('prompt.discardClose'), {title:t('manage.discardTitle'), okText:t('manage.discardOk'), cancelText:t('common.keepEditing'), danger:true})) return;
        dialog.close();
      } finally { closing = false; }
    }
    const form = ui.element('form', 'ui-preferences settings-content');
    form.id = 'prompt-settings-form';
    const reset = c.button(t(system ? 'prompt.resetDefault' : 'workspace.resetPrompt'), {kind:'danger', onClick:async () => {
      if (busy || !saved) return;
      if (!await ui.confirmText(t(system ? 'prompt.resetConfirm' : 'workspace.resetPromptConfirm'), {title:t(system ? 'settings.resetDefault' : 'workspace.resetPrompt'), okText:t(system ? 'settings.resetDefault' : 'workspace.resetPrompt'), danger:true})) return;
      lock(true);
      try {
        const result = await call({method:'POST', headers:{'content-type':'application/json'}, body:JSON.stringify({
          scope, revision:saved.revision, action:system ? 'reset' : 'save', content:'',
        })});
        render(result);
        ui.showNotice(t(system ? 'prompt.resetDone' : 'workspace.resetPromptDone'), { level: 'success' });
      } catch (error) { ui.showNotice(error.message, { level: 'error' }); }
      finally { lock(false); }
    }});
    const saveLabel = () => t('workspace.savePrompt');
    const save = c.button(saveLabel(), {kind:'primary', type:'submit', disabled:true});
    const editorHead = ui.element('div', 'prompt-editor-head');
    const heading = ui.element('h2','settings-heading',general ? title : t('prompt.content'));
    editorHead.append(heading, c.toolbar(reset, save));
    const retry = c.button(t('common.retry'), {onClick:load}); retry.hidden = true;
    text.hidden = true;
    editorPane.append(editorHead, ui.element('p', 'set-note settings-scope-note', t(system ? 'prompt.systemScope' : 'prompt.projectScope')), state, retry, editorLoading, text, sourcesPane);
    sourcesPane.append(sourceGroup);
    sourcesPane.hidden = true;
    form.append(editorPane);
    if (general) {
      const generalPage = ui.element('div', 'ui-preferences settings-content');
      generalPage.append(ui.element('p', 'set-note settings-scope-note', t('settings.scope.workspace')), general);
      view.body.append(generalPage, form, resources.page);
      c.settingsNavigator({...view, pages:[
        {title:'workspace.general', icon:'settings', content:generalPage},
        {title:'workspace.projectPrompt', icon:'file', content:form},
        {title:'resources.title', icon:'settings', content:resources.page},
      ]});
    } else {
      view.body.append(form);
    }
    function changed() { save.disabled = busy || !dirty(); }
    text.oninput = () => { changed(); state.textContent = ''; };
    function lock(value) {
      busy = value; dialog.setAttribute('aria-busy', String(value));
      for (const button of [view.close, retry, reset]) button.disabled = value;
      text.disabled = value || !saved;
      reset.disabled = value || !saved?.exists;
      if (inheritance) inheritance.disabled = value || !saved;
      changed();
    }
    function inheritanceSelection(data) {
      return data.readParentAgentsOverride == null ? 'inherit' : data.readParentAgentsOverride ? 'on' : 'off';
    }
    function renderSources(data) {
      sourceGroup.replaceChildren(sourceRow(t('prompt.workspace'), data.dir));
      sourceGroup.append(sourceRow(t('prompt.editPath'), data.editPath));
      const effective = t(data.readParentAgents ? 'common.on' : 'common.off');
      if (inheritance) {
        inheritance.value = inheritanceSelection(data);
        sourceGroup.append(c.field(t('settings.readParentAgents.label'), {
          inline: true,
          control: inheritance,
          description: t('workspace.promptInheritanceEffective', { value: effective }),
        }).item);
        sourceGroup.append(ui.element('p', 'set-note', t('workspace.promptSaveModes')));
      } else {
        sourceGroup.append(sourceRow(t('settings.readParentAgents.label'), effective));
      }
      for (const source of data.sources) {
        const label = t(source.kind === 'system' ? 'prompt.system' : source.kind === 'append' ? 'prompt.append' : 'prompt.project');
        sourceGroup.append(sourceRow(label, source.path || t('prompt.piDefault')));
      }
    }
    function render(data) {
      saved = data; text.value = data.content; baseline = text.value;
      renderSources(data);
      state.textContent = system && !data.exists ? t('prompt.usingDefault') : '';
      if (data.content.length > maxLength) state.textContent = t('prompt.tooLongNow', { max: maxLength });
    }
    async function call(options) {
      const response = await request('/api/prompt-settings' + (options ? '' : '?' + new URLSearchParams({scope})), options);
      return expectApiJson(response, {fallback:'prompt.opFailed', validate:data => typeof data.content === 'string' && Array.isArray(data.sources)});
    }
    async function saveInheritance(choice) {
      if (busy || !saved || !inheritance) return;
      lock(true);
      try {
        const readParentAgents = choice === 'inherit' ? null : choice === 'on';
        const response = await request('/api/workspace/settings', {
          method: 'POST',
          headers: {'content-type':'application/json'},
          body: JSON.stringify({readParentAgents}),
        });
        const result = await expectApiJson(response, {fallback:'prompt.opFailed', validate:apiAcknowledged});
        saved.readParentAgentsOverride = result.readParentAgentsOverride;
        // Refresh the source list without replacing an unsaved prompt draft or its revision.
        const latest = await call();
        saved.readParentAgentsOverride = latest.readParentAgentsOverride;
        renderSources(latest);
        ui.showNotice(t('workspace.promptInheritanceSaved'), {level:'success'});
      } catch (error) {
        inheritance.value = inheritanceSelection(saved);
        ui.showNotice(error.message, {level:'error'});
      } finally {
        lock(false);
      }
    }
    async function load() {
      if (busy) return;
      retry.hidden = true;
      lock(true); state.textContent = t('prompt.reading');
      try { render(await call()); }
      catch (error) { state.textContent = error.message; }
      finally {
        retry.hidden = !!saved;
        sourcesPane.hidden = !saved;
        editorLoading.hidden = true;
        text.hidden = false;
        lock(false);
      }
    }
    form.onsubmit = async event => {
      event.preventDefault(); if (busy || !saved || !dirty()) return;
      if (text.value.length > maxLength) { ui.showNotice(t('prompt.tooLong', { max: maxLength }), { level: 'error' }); return; }
      lock(true);
      save.textContent = t('prompt.saving');
      let savedMessage = '';
      try {
        const result = await call({method:'POST', headers:{'content-type':'application/json'}, body:JSON.stringify({
          scope, revision:saved.revision, action:'save', content:text.value,
        })});
        render(result);
        savedMessage = t('prompt.saved');
      } catch (error) { ui.showNotice(error.message, { level: 'error' }); }
      finally {
        save.textContent = saveLabel();
        lock(false);
        if (savedMessage) {
          if (system && !extraDirty()) dialog.close();
          ui.showNotice(savedMessage, { level: 'success' });
        }
      }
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
    if (resources) void resources.load();
    await load();
  }
  function systemRow({request}) {
    const c = PiUI.components;
    const button = c.button(t('prompt.editSystem'), {onClick:() => open({request, scope:'system'})});
    const {item} = c.field(t('prompt.system'), {inline:true, control:button});
    item.append(PiUI.element('div', 'set-note', t('settings.scope.piGlobal')));
    item.dataset.text = [t('prompt.section'), t('prompt.system'), button.textContent, 'system prompt'].join(' ');
    return item;
  }
  return {open, systemRow};
})();
