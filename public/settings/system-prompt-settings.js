import {apiAcknowledged, expectApiJson} from '../core/api-json.js';
import {restoreFocus} from '../core/overlay.js';
import {t} from '../../shared/i18n.js';
import {focusSettingsTarget, settingsTargets} from './settings-search.js';
import {createPromptActionBar, createPromptEditor} from './prompt-controls.js';
import {settingsNavigationRow} from './provider-row.js';

const route = '/api/settings/system-prompt';
const validSnapshot = value => typeof value?.content === 'string' && typeof value.editPath === 'string' &&
  typeof value.exists === 'boolean' && typeof value.revision === 'string' &&
  typeof value.enabled === 'boolean' && typeof value.append === 'string' && Array.isArray(value.sources);

export function createSystemPromptSettings({ui, request, getHost}) {
  const c = ui.components;
  const title = t('prompt.system');
  let page, snapshot, action = '', confirming = false;
  const dirty = () => !!snapshot && editor.dirty(snapshot);
  const locked = () => !!action || confirming;
  const form = ui.element('form', 'settings-content ui-edit-surface');
  form.id = 'system-prompt-form';
  const sourceInfo = c.group();
  const editor = createPromptEditor(ui, {
    scope:t('prompt.systemScope'), sourceInfo,
    contentSearch:{settingKey:'SYSTEM.md', settingLabel:title, settingAliases:t('prompt.systemTitle'), settingSearchable:''},
    reset:{label:t('prompt.systemReset'), run:() => void restore()},
    onReload:() => void load(true),
    onPreview:() => void write('preview'),
    onChange:() => { editor.setStatus(''); sync(); },
  });
  form.append(editor.root);
  const actions = createPromptActionBar(ui, form, {preview:editor.previewButton, onCancel:() => void page?.close()});
  const row = settingsNavigationRow(ui, {name:title, onClick:() => open()});
  row.dataset.settingKey = 'SYSTEM.md';
  row.dataset.settingAliases = [t('prompt.systemTitle'), t('prompt.editSystem'), 'system prompt'].join(' ');

  function sync() {
    const unsaved = dirty();
    editor.sync({ready:!!snapshot, disabled:locked(), reading:action === 'read', previewing:action === 'preview', canReset:!!snapshot?.exists});
    actions.save.disabled = locked() || !unsaved || !editor.valid();
    actions.save.setAttribute('aria-busy', String(action === 'save'));
    actions.cancel.disabled = locked();
    actions.setState(action === 'preview' ? t('prompt.previewing') : ['save','reset'].includes(action) ? t('prompt.saving')
      : unsaved ? t('prompt.unsavedChanges') : '');
  }

  function show(value) {
    snapshot = value;
    sourceInfo.replaceChildren();
    const info = (key, text) => c.field(t(key), {control:ui.element('span', 'settings-info-value', text), inline:true, kind:'information'}).item;
    if (typeof value.workspaceDirectory === 'string') sourceInfo.append(info('prompt.workspace', value.workspaceDirectory));
    sourceInfo.append(info('prompt.editPath', value.editPath));
    editor.set(value);
    editor.reload.textContent = t('prompt.systemReload');
    editor.reload.hidden = false;
  }

  async function confirm(text, title, okText) {
    confirming = true;
    try { return await ui.confirmText(text, {title, okText, cancelText:t('common.keepEditing'), danger:true}); }
    finally { confirming = false; sync(); }
  }

  async function load(reload = false) {
    if (!page || locked() || (snapshot && !reload)) return;
    if (dirty() && !await confirm(t('prompt.reloadDiscard'), t('prompt.discardTitle'), t('prompt.discard'))) return;
    if (!page || locked()) return;
    const previousFocus = reload ? document.activeElement : null;
    action = 'read';
    editor.setError('');
    editor.setStatus(t('prompt.reading'));
    sync();
    try {
      show(await expectApiJson(await request(route), {validate:validSnapshot}));
      editor.setStatus(snapshot.exists ? '' : t('prompt.systemDefault'));
    } catch (error) {
      editor.setError(error.message, previousFocus);
      editor.setStatus('');
      editor.reload.textContent = t(snapshot ? 'prompt.systemReload' : 'common.retry');
      editor.reload.hidden = false;
    } finally {
      action = '';
      sync();
      if (previousFocus && document.activeElement === document.body) restoreFocus(editor.reload);
    }
  }

  async function write(operation) {
    if (!page || locked() || !snapshot) return;
    const wasDirty = dirty();
    const previousFocus = document.activeElement;
    action = operation;
    editor.setStatus('');
    editor.setError('');
    sync();
    let saved = false;
    try {
      const body = {action, revision:snapshot.revision, ...(operation === 'reset' ? {} : editor.data())};
      const response = await request(route, {
        method:'POST', headers:{'content-type':'application/json'}, body:JSON.stringify(body),
      });
      const value = await expectApiJson(response, {validate:result => apiAcknowledged(result) && validSnapshot(result) &&
        (operation !== 'preview' || (result.preview && Array.isArray(result.preview.append) && Array.isArray(result.preview.contextFiles)))});
      if (operation === 'preview') editor.showPreview(value.preview, wasDirty, previousFocus);
      else {
        show(value);
        saved = operation === 'save';
        editor.setStatus(t(saved ? 'prompt.systemSaved' : 'prompt.systemResetDone'));
      }
    } catch (error) {
      editor.setError(error.message, previousFocus);
    } finally {
      action = '';
      sync();
    }
    if (saved && await page?.close()) ui.showNotice(t('prompt.systemSaved'), {level:'success'});
    else if (document.activeElement === document.body && !restoreFocus(previousFocus)) restoreFocus(editor.content);
  }

  async function restore() {
    if (!page || locked() || !snapshot?.exists) return;
    if (await confirm(t('prompt.systemResetConfirm'), t('prompt.systemReset'), t('prompt.systemReset'))) await write('reset');
  }

  form.onsubmit = event => {
    event.preventDefault();
    if (!actions.save.disabled) void write('save');
  };
  function open(target = undefined) {
    if (!page) {
      const host = getHost();
      if (!host) return;
      page = host.push({title, invoker:row, footer:true,
        getExitState:() => ({busy:locked(), labels:dirty() ? [title] : []}),
        onClose() {
          page = snapshot = null;
          editor.reload.hidden = true;
          editor.setError('');
          editor.setStatus('');
          editor.set({content:'', append:'', enabled:true});
          sourceInfo.replaceChildren();
          sync();
        },
      });
      page.body.append(form);
      page.foot.classList.add('settings-page-footer');
      page.foot.append(actions.root);
      void load();
    }
    if (target) focusSettingsTarget(form, target, page.heading);
  }
  sync();
  return {row, searchEntries:() => [
    {title, detail:t('settings.title'), key:'SYSTEM.md', aliases:row.dataset.settingAliases, open:() => open('SYSTEM.md')},
    ...settingsTargets(form).filter(entry => entry.key !== 'SYSTEM.md').map(({id, title:label, aliases, key, section}) => ({
      title:label, detail:title, aliases, key, section, open:() => open(id),
    })),
  ]};
}
