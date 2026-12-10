import { expectApiJson } from '../core/api-json.js';
import { t } from '../../shared/i18n.js';
import { PiUI } from '../core/ui-common.js';
import { PiPromptRules } from './prompt-rules.js';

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
    let saved = null, busy = false, closing = false, resetDraft = false, baseline = '';
    const text = c.input({label:title, multiline:true}); text.rows = rows; text.maxLength = maxLength;
    text.spellcheck = false; text.disabled = true;
    const state = ui.element('span', 'foot-note', t('prompt.reading')); state.setAttribute('role', 'status');
    const sourceGroup = c.group();
    const sourceRow = (label, value) => c.field(label, {inline:true, control:ui.element('span', 'set-note', value)}).item;
    const editorPane = ui.element('section', 'set-sec prompt-edit-pane');
    const sourcesPane = ui.element('section','prompt-sources');
    sourcesPane.append(ui.element('h3','prompt-sources-title',t('prompt.currentSource')));
    const editorLoading = ui.element('div', 'ui-skeleton prompt-editor-skeleton');
    editorLoading.setAttribute('aria-hidden', 'true');
    editorLoading.innerHTML = '<span class="ui-skeleton-bar"></span>'.repeat(4);
    const dirty = () => saved && (resetDraft || text.value !== baseline);
    async function close() {
      if (busy || closing || extraBusy()) return;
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
      if (!await ui.confirmText(t(system ? 'prompt.resetConfirm' : 'workspace.resetPromptConfirm'), {title:t(system ? 'settings.resetDefault' : 'workspace.resetPrompt'), okText:t(system ? 'settings.resetDefault' : 'workspace.resetPrompt'), danger:true})) return;
      resetDraft = system; text.value = ''; changed(); state.textContent = t('prompt.resetPending');
    }});
    const saveLabel = () => t('workspace.savePrompt');
    const save = c.button(saveLabel(), {kind:'primary', type:'submit', disabled:true});
    const editorHead = ui.element('div', 'prompt-editor-head');
    const heading = ui.element('h2','settings-heading',general ? title : t('prompt.content'));
    const statusBadge = system ? null : ui.element('span', 'prompt-status-badge');
    if (statusBadge) {
      statusBadge.hidden = true;
      const headingWrap = ui.element('div', 'prompt-heading-row');
      headingWrap.append(heading, statusBadge);
      editorHead.append(headingWrap, c.toolbar(reset, save));
    } else {
      editorHead.append(heading, c.toolbar(reset, save));
    }
    const retry = c.button(t('common.retry'), {onClick:load}); retry.hidden = true;
    text.hidden = true;
    editorPane.append(editorHead);
    if (system) editorPane.append(ui.element('p', 'set-note prompt-scope', t('prompt.systemScope')));
    editorPane.append(state, retry, editorLoading, text, sourcesPane);
    sourcesPane.append(sourceGroup);
    sourcesPane.hidden = true;
    form.append(editorPane);
    if (general) {
      const generalPage = ui.element('div', 'ui-preferences settings-content');
      generalPage.append(general);
      view.body.append(generalPage, form);
      c.settingsNavigator({...view, pages:[
        {title:'workspace.general', icon:'settings', content:generalPage},
        {title:'workspace.projectPrompt', icon:'file', content:form},
      ]});
    } else {
      view.body.append(form);
    }
    function changed() { save.disabled = busy || !dirty(); }
    text.oninput = () => { resetDraft = false; changed(); state.textContent = ''; };
    function lock(value) {
      busy = value; dialog.setAttribute('aria-busy', String(value));
      for (const button of [view.close, retry, reset]) button.disabled = value;
      text.disabled = value || !saved;
      reset.disabled = value || !saved?.exists;
      changed();
    }
    function render(data) {
      saved = data; resetDraft = false; text.value = data.content; baseline = text.value;
      if (statusBadge) {
        const overridden = Boolean(data.exists && data.content.trim());
        statusBadge.hidden = false;
        statusBadge.dataset.state = overridden ? 'overridden' : 'inherited';
        statusBadge.textContent = t(overridden ? 'prompt.statusOverridden' : 'prompt.statusInherited');
      }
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
      return expectApiJson(response, {fallback:'prompt.opFailed', validate:data => typeof data.content === 'string' && Array.isArray(data.sources)});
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
    await load();
  }
  function systemRow({request}) {
    const c = PiUI.components;
    const button = c.button(t('prompt.editSystem'), {onClick:() => open({request, scope:'system'})});
    const {item} = c.field(t('prompt.system'), {inline:true, control:button});
    item.dataset.text = [t('prompt.section'), t('prompt.system'), button.textContent, 'system prompt'].join(' ');
    return item;
  }
  return {open, systemRow};
})();
