import { PiChatRules } from '../../shared/chat-rules.js';
import { t, thinkingLevelLabel } from '../../shared/i18n.js';
import { apiAcknowledged, expectApiJson } from '../core/api-json.js';
import { avatarFileTypes, cropAvatar } from '../core/avatar-image.js';
import { restoreFocus } from '../core/overlay.js';
import { createPromptActionBar, createPromptEditor } from '../settings/prompt-controls.js';
import { confirmSettingsDiscard } from '../settings/settings-drafts.js';

const paramsFor = (sessionId, workspace, more = {}) => new URLSearchParams({sessionId, workspace, ...more});
const post = body => ({method:'POST', headers:{'content-type':'application/json'}, body:JSON.stringify(body)});
const roleKeys = new Set(['prompt', 'promptEnabled', 'promptAppend']);
const roleValues = values => ({content:values.prompt ?? '', enabled:values.promptEnabled !== false, append:values.promptAppend ?? ''});

export function createSessionManagement({ui, request, session, dataScope, selectSession, createSession, status, refresh}) {
  let settings = null;

  async function download({sessionId, format}, workspaceId) {
    try {
      const params = paramsFor(sessionId, workspaceId, {format});
      const response = await request('/api/session-export?' + params, {cache:'no-store'});
      if (!response.ok) await expectApiJson(response, {fallback:'session.exportFailed'});
      const disposition = response.headers.get('content-disposition') || '';
      const encodedName = /; filename\*=UTF-8''([^;]+)$/i.exec(disposition)?.[1];
      const filename = encodedName ? decodeURIComponent(encodedName) : /^attachment; filename="([A-Za-z0-9.-]+)"$/.exec(disposition)?.[1];
      if (!filename) throw new Error(t('session.exportFailed'));
      const url = URL.createObjectURL(await response.blob());
      const link = ui.element('a');
      link.href = url;
      link.download = filename;
      document.body.append(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch (error) { status('error', error.message); }
  }

  async function action(name, row, trigger) {
    if (PiChatRules.exportFormats.includes(name)) return download({sessionId:row.id, format:name}, row.workspaceId);
    if (row.archived || session.switching() || row.workspaceId !== session.workspaceId()) return;
    if (row.id !== session.id() && !await selectSession(row)) return;
    const scope = dataScope();
    const current = () => scope === dataScope() && row.id === session.id() && !session.switching() && !session.archived();
    if (!current()) return;
    const params = paramsFor(row.id, row.workspaceId);
    if (name === 'copy-settings') {
      try { await createSession(row.workspaceId, row.id); }
      catch (error) { if (current()) status('error', error.message); }
      return;
    }
    if (name === 'compact') {
      if (session.streaming()) return;
      try {
        status('notice', t('session.compacting'), {id:'session-compaction'});
        const response = await request('/api/session-compact?' + params, post({}));
        await expectApiJson(response, {fallback:'session.compactFailed', validate:apiAcknowledged});
        if (current()) status('notice', t('session.compacted'), {id:'session-compaction'});
      } catch (error) {
        if (current()) status('error', error.message, {id:'session-compaction'});
      }
      return;
    }
    if (settings?.open) return;
    settings = openSessionSettings({ui, request, params, trigger, current, title:row.title || t('session.untitled'),
      streaming:session.streaming, status, refresh});
    settings.addEventListener('close', () => { settings = null; }, {once:true});
  }

  return {download, action, selectionChanged() { settings?.closeIfStale(); }, syncStreaming() { settings?.sync(); }};
}

function openSessionSettings({ui, request, params, trigger, current, title, streaming, status, refresh}) {
  const c = ui.components;
  const endpoint = '/api/session-settings?' + params;
  const validate = data => data.sessionId === params.get('sessionId') && typeof data.revision === 'string' &&
    !!data.values && Array.isArray(data.thinkingLevels) && Array.isArray(data.availableTools) && Array.isArray(data.activeTools);
  let baseline, busy = false, reading = false, confirming = false, avatar = '';
  const {dialog, back, body, foot, open} = c.modal({title:t('session.settings'), footer:true,
    className:'settings-detail-sheet conversation-settings session-settings', onClose:close, dismissOnBackdrop:true});
  const form = ui.element('form', 'ui-preferences ui-preferences-flat settings-content settings-form-content');
  form.id = 'member-editor';
  const field = (key, control) => c.field(t(key), {control, inline:true, associate:true, kind:'preference'}).item;
  const name = c.input({placeholder:PiChatRules.aiName});
  name.maxLength = PiChatRules.memberNameLength;
  const role = createPromptEditor(ui, {
    scope:t('prompt.sessionScope', {name:title}), rows:4, inlinePreview:true,
    onChange:sync, onPreview:() => void loadPreview(),
  });
  const model = ui.element('select', 'sel');
  model.ariaLabel = t('session.model');
  const thinking = ui.element('select', 'sel');
  thinking.ariaLabel = t('session.thinking');
  const toolMode = ui.element('select', 'sel');
  toolMode.ariaLabel = t('session.tools');
  toolMode.replaceChildren(...PiChatRules.toolModes.map(mode => new Option(t(`session.tools.${mode}`), mode)));
  const toolList = ui.element('fieldset', 'session-tool-list');
  toolList.ariaLabel = t('session.toolSelection');
  const picture = c.avatar({name:PiChatRules.aiName});
  const file = ui.element('input');
  file.type = 'file';
  file.accept = avatarFileTypes.join(',');
  file.hidden = true;
  const pick = c.button(t('session.pickAvatar'), {onClick:() => file.click()});
  const clear = c.button(t('session.clearAvatar'), {onClick:() => { avatar = ''; sync(); }});
  const avatarField = c.field(t('session.profileAvatar'), {control:c.toolbar(pick, clear), inline:true, associate:'group', kind:'operation'});
  avatarField.label.before(picture.root);
  avatarField.head.classList.add('chat-management-avatar');
  avatarField.item.append(file);
  const profile = c.section(t('session.identity'));
  profile.append(c.group(avatarField.item, field('session.profileName', name)));
  const configuration = c.section(t('session.modelSection'));
  const toolSection = c.section(t('session.tools'));
  const instructions = c.section(t('session.rolePrompt'));
  const tools = c.field(t('session.declaredTools'), {control:toolMode, inline:true, associate:true,
    kind:'preference', description:t('session.toolsHint')});
  tools.item.append(toolList);
  configuration.append(c.group(field('session.model', model), field('session.thinking', thinking)));
  toolSection.append(c.group(tools.item));
  instructions.append(role.root);
  form.append(profile, configuration, toolSection, instructions);
  const error = c.notice('', {tone:'error'});
  error.classList.add('session-settings-error');
  error.tabIndex = -1;
  const setError = (text = '') => { error.textContent = text; error.hidden = !text; };
  form.prepend(error);
  body.append(form);
  const actions = createPromptActionBar(ui, form, {onCancel:close, saveLabel:t('session.saveConfiguration')});
  const {save, cancel} = actions;
  foot.classList.add('settings-page-footer');
  foot.append(actions.root);
  const fields = {name, model, thinking, toolMode};
  const toolInputs = () => [...toolList.querySelectorAll('input')];
  const selectedTools = () => toolInputs().filter(input => input.checked).map(input => input.value).sort();
  const values = () => {
    const {content, enabled, append} = role.data();
    return {name:name.value, avatar, prompt:content, model:model.value, thinking:thinking.value,
      promptEnabled:enabled, promptAppend:append, toolMode:toolMode.value, tools:toolMode.value === 'custom' ? selectedTools() : []};
  };
  const hasOtherChanges = patch => Object.keys(patch).some(key => !roleKeys.has(key));
  const changes = () => !baseline ? {} : Object.fromEntries(Object.entries(values()).filter(([key, value]) =>
    JSON.stringify(value) !== JSON.stringify(baseline.values[key]) && (key !== 'thinking' || model.value === baseline.values.model)));

  function paintTools() {
    const available = baseline.availableTools;
    const names = new Set(available.map(tool => tool.name));
    const listed = [...available, ...baseline.values.tools.filter(name => !names.has(name)).map(name =>
      ({name, description:t('session.settingsToolUnavailable'), unavailable:true}))];
    const mode = toolMode.value;
    const checked = mode === 'custom' ? baseline.values.tools : mode === 'inherit' ? baseline.activeTools :
      available.filter(tool => (mode === 'readonly' && tool.readOnly) || (mode === 'writable' && tool.builtin)).map(tool => tool.name);
    const active = new Set(checked);
    toolList.replaceChildren(...listed.map(tool => {
      const label = ui.element('label', 'set-note session-tool-option');
      label.title = tool.description || '';
      const input = ui.element('input');
      input.type = 'checkbox';
      input.value = tool.name;
      input.setAttribute('aria-label', tool.name);
      input.checked = active.has(tool.name);
      if (tool.unavailable) input.dataset.unavailable = 'true';
      const source = tool.source === 'builtin' ? t('session.toolBuiltin') : tool.source;
      const exposure = ['codemode','deferred'].includes(tool.exposure) ? t('session.toolIndirect') : '';
      label.append(input, ' ', ui.element('span', '', [tool.name, source, exposure].filter(Boolean).join(' · ')));
      return label;
    }));
    if (!listed.length) toolList.append(ui.element('span', 'set-note', t('session.noAvailableTools')));
  }

  let loading = true, previewing = false;
  function sync() {
    const disabled = !baseline || busy || reading || !current();
    for (const input of [name, model, toolMode, pick]) input.disabled = disabled;
    role.sync({ready:!!baseline, disabled, reading:loading, previewing});
    for (const input of toolInputs()) input.disabled = disabled || (input.dataset.unavailable === 'true' && !input.checked);
    clear.disabled = disabled || !avatar;
    thinking.disabled = disabled || model.value !== baseline?.values.model || !thinking.options.length;
    cancel.disabled = busy;
    const patch = changes();
    const dirty = !!Object.keys(patch).length;
    const blocked = streaming() && hasOtherChanges(patch);
    save.disabled = disabled || !dirty || blocked;
    save.setAttribute('aria-busy', String(busy));
    actions.setState(busy ? t('site.saving') : loading ? t('chat.loading') : blocked ? t('session.settingsRunning')
      : dirty ? t('session.settingsUnsaved') : '');
    picture.set({name:name.value || PiChatRules.aiName, src:avatar});
    ui.syncSelects(form);
  }

  async function close() {
    if (busy || confirming) return;
    confirming = true;
    try {
      const labels = {name:'session.profileName', avatar:'session.profileAvatar', model:'session.model', thinking:'session.thinking',
        toolMode:'session.tools', tools:'session.tools', prompt:'session.rolePrompt', promptEnabled:'prompt.enabled', promptAppend:'prompt.addition'};
      const changedLabels = [...new Set(Object.keys(changes()).map(key => t(labels[key])))];
      if (await confirmSettingsDiscard(ui, changedLabels)) dialog.close();
    } finally { confirming = false; }
  }

  async function submit() {
    if (save.disabled || !current()) return;
    const patch = changes();
    if (streaming() && hasOtherChanges(patch)) return;
    const previousFocus = document.activeElement;
    busy = true;
    setError();
    sync();
    try {
      const response = await request(endpoint, post({revision:baseline.revision, changes:patch}));
      const latest = await expectApiJson(response, {fallback:'session.settingsFailed', validate});
      if (!dialog.open || !current()) return;
      baseline = latest;
      dialog.close();
      status('notice', t('session.settingsSaved'));
      await refresh();
    } catch (failure) {
      if (dialog.open) {
        setError(failure.message);
        if ([previousFocus, document.body].includes(document.activeElement)) error.focus();
      }
    } finally { busy = false; sync(); }
  }

  async function loadPreview() {
    if (!current() || role.previewButton.disabled) return;
    const previousFocus = document.activeElement;
    reading = previewing = true;
    role.setError('');
    role.setStatus(t('prompt.previewing'));
    sync();
    try {
      const response = await request(endpoint + '&preview=1', {cache:'no-store'});
      const {promptPreview} = await expectApiJson(response, {fallback:'session.settingsFailed', validate:data => validate(data) &&
        Array.isArray(data.promptPreview?.append) && Array.isArray(data.promptPreview?.contextFiles)});
      if (!dialog.open || !current()) return;
      const {content, enabled, append} = role.data();
      const prompt = [enabled ? content : '', append].filter(value => value.trim()).join('\n\n');
      const sections = prompt ? [...promptPreview.append, {scope:'role', content:prompt}] : promptPreview.append;
      role.showPreview({...promptPreview, append:sections}, role.dirty(roleValues(baseline.values)), previousFocus);
    } catch (failure) { if (dialog.open) role.setError(failure.message, previousFocus); }
    finally {
      reading = previewing = false;
      role.setStatus('');
      sync();
      if (dialog.open && document.activeElement === document.body) restoreFocus(role.previewButton);
    }
  }

  form.addEventListener('input', () => { role.hidePreview(); sync(); });
  form.addEventListener('change', sync);
  toolMode.addEventListener('change', () => { if (toolMode.value !== 'custom') paintTools(); });
  toolList.addEventListener('change', () => { toolMode.value = 'custom'; });
  form.addEventListener('submit', event => { event.preventDefault(); void submit(); });
  file.onchange = async () => {
    const image = file.files[0];
    file.value = '';
    if (!image) return;
    reading = true;
    sync();
    try {
      const {maxMiB, formats} = PiChatRules.avatar;
      avatar = await cropAvatar(image, () => t('account.invalidAvatar', {maxMiB, formats:formats.map(format => format.label).join(', ')}));
      setError();
    } catch (failure) { setError(failure.message); }
    finally { reading = false; sync(); }
  };
  function warnOnUnload(event) {
    if (!Object.keys(changes()).length) return;
    event.preventDefault();
    event.returnValue = '';
  }
  window.addEventListener('beforeunload', warnOnUnload);
  dialog.addEventListener('close', () => {
    window.removeEventListener('beforeunload', warnOnUnload);
    back.remove();
    if (!matchMedia('(max-width:820px)').matches && restoreFocus(trigger)) return;
    restoreFocus(document.querySelector('#nav'));
  }, {once:true});
  document.body.append(back);
  ui.enhanceSelects(form);
  sync();
  open();
  void Promise.all([
    request(endpoint, {cache:'no-store'}).then(response => expectApiJson(response, {validate})),
    request('/api/models', {cache:'no-store'}).then(response => expectApiJson(response)).catch(() => ({models:[]})),
  ]).then(([settings, {models}]) => {
    if (!dialog.open || !current()) return dialog.close();
    const automatic = t('session.automaticModel');
    model.replaceChildren(new Option(settings.currentModel ? `${automatic} · ${settings.currentModel}` : automatic, ''));
    for (const entry of Array.isArray(models) ? models : []) {
      model.add(new Option(`${entry.providerName || entry.provider} / ${entry.name || entry.id}`, `${entry.provider}/${entry.id}`));
    }
    const pinned = settings.values.model;
    if (pinned && ![...model.options].some(option => option.value === pinned)) model.add(new Option(pinned, pinned));
    thinking.replaceChildren(...settings.thinkingLevels.map(level => new Option(thinkingLevelLabel(level), level)));
    for (const [key, control] of Object.entries(fields)) control.value = settings.values[key];
    const roleBaseline = roleValues(settings.values);
    role.set(roleBaseline);
    baseline = {...settings, values:{...settings.values, prompt:role.content.value,
      promptEnabled:roleBaseline.enabled, promptAppend:role.data().append}};
    avatar = settings.values.avatar;
    paintTools();
  }).catch(failure => { if (dialog.open) setError(failure.message); }).finally(() => { loading = false; sync(); });
  return Object.assign(dialog, {sync, closeIfStale:() => { if (!current()) dialog.close(); }});
}
