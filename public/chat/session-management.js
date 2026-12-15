import { PiChatRules } from '../../shared/chat-rules.js';
import { PiPromptRules } from '../../shared/prompt-rules.js';
import { t } from '../../shared/i18n.js';
import { apiAcknowledged, expectApiJson } from '../core/api-json.js';
import { avatarFileTypes, cropAvatar } from '../core/avatar-image.js';
import { restoreFocus } from '../core/overlay.js';
import { showPromptPreview } from '../settings/prompt-controls.js';
import { confirmSettingsDiscard } from '../settings/settings-drafts.js';

const paramsFor = (sessionId, workspace, more = {}) => new URLSearchParams({sessionId, workspace, ...more});
const post = body => ({method:'POST', headers:{'content-type':'application/json'}, body:JSON.stringify(body)});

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
    settings = openSessionSettings({ui, request, params, trigger, current, streaming:session.streaming, status, refresh});
    settings.addEventListener('close', () => { settings = null; }, {once:true});
  }

  return {download, action, selectionChanged() { settings?.closeIfStale(); }};
}

function openSessionSettings({ui, request, params, trigger, current, streaming, status, refresh}) {
  const c = ui.components;
  const endpoint = '/api/session-settings?' + params;
  const validate = data => data.sessionId === params.get('sessionId') && typeof data.revision === 'string' &&
    !!data.values && Array.isArray(data.thinkingLevels) && Array.isArray(data.availableTools) && Array.isArray(data.activeTools);
  let baseline, busy = false, reading = false, confirming = false, avatar = '';
  const {dialog, back, body, foot, open} = c.modal({title:t('session.settings'), footer:true,
    className:'settings-detail-sheet conversation-settings session-settings', onClose:close, dismissOnBackdrop:true});
  const form = ui.element('form', 'ui-preferences ui-preferences-flat settings-content settings-form-content');
  form.id = 'member-editor';
  const field = (key, control, inline = true) => c.field(t(key), {control, inline}).item;
  const name = /** @type {HTMLInputElement} */ (c.input({label:t('session.assistantName'), placeholder:PiChatRules.aiName}));
  name.maxLength = PiChatRules.memberNameLength;
  const prompt = /** @type {HTMLTextAreaElement} */ (c.input({multiline:true, label:t('session.instructions')}));
  prompt.rows = 4;
  prompt.maxLength = PiPromptRules.maxLength;
  const {input:promptEnabled, control:promptSwitch} = c.switch(t('prompt.enabled'));
  const promptAppend = c.input({multiline:true, label:t('prompt.addition')});
  promptAppend.rows = 3;
  promptAppend.maxLength = PiPromptRules.maxLength;
  const previewPanel = ui.element('section', 'prompt-preview');
  previewPanel.hidden = true;
  const preview = c.button(t('prompt.preview'), {onClick:() => void loadPreview()});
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
  const avatarField = c.field(t('session.profileAvatar'), {control:c.toolbar(pick, clear), inline:true});
  avatarField.label.before(picture.root);
  avatarField.head.classList.add('chat-management-avatar');
  avatarField.item.append(file);
  const profile = c.section(t('session.identity'));
  profile.append(c.group(avatarField.item, field('session.profileName', name)));
  const configuration = c.section(t('session.modelSection'));
  const toolSection = c.section(t('session.tools'));
  const instructions = c.section(t('session.promptSection'));
  const tools = c.field(t('session.declaredTools'), {control:toolMode, inline:true});
  tools.item.title = t('session.toolsHint');
  tools.item.append(toolList);
  const previewRow = ui.element('div', 'set-item');
  previewRow.append(c.toolbar(preview), previewPanel);
  configuration.append(c.group(field('session.model', model), field('session.thinking', thinking)));
  toolSection.append(c.group(tools.item));
  instructions.append(c.group(field('prompt.enabled', promptSwitch), field('session.rolePrompt', prompt, false),
    field('prompt.addition', promptAppend, false), previewRow));
  form.append(profile, configuration, toolSection, instructions);
  const error = ui.element('span', 'foot-note');
  error.setAttribute('role', 'status');
  body.append(form);
  const save = c.button(t('session.saveConfiguration'), {kind:'primary', type:'submit'});
  save.setAttribute('form', form.id);
  const cancel = c.button(t('ui.cancel'), {onClick:close});
  foot.append(error, cancel, save);
  const fields = {name, prompt, model, thinking, toolMode};
  const toolInputs = () => [...toolList.querySelectorAll('input')];
  const selectedTools = () => toolInputs().filter(input => input.checked).map(input => input.value).sort();
  const values = () => ({name:name.value, avatar, prompt:prompt.value, model:model.value, thinking:thinking.value,
    promptEnabled:promptEnabled.checked, promptAppend:promptAppend.value, toolMode:toolMode.value,
    tools:toolMode.value === 'custom' ? selectedTools() : []});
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

  function sync() {
    const disabled = !baseline || busy || reading || !current();
    for (const input of [name, prompt, promptEnabled, promptAppend, preview, model, toolMode, pick]) input.disabled = disabled;
    for (const input of toolInputs()) input.disabled = disabled || (input.dataset.unavailable === 'true' && !input.checked);
    clear.disabled = disabled || !avatar;
    thinking.disabled = disabled || model.value !== baseline?.values.model || !thinking.options.length;
    cancel.disabled = busy;
    const dirty = !!Object.keys(changes()).length;
    save.hidden = !dirty;
    save.disabled = disabled || !dirty;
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
    if (streaming() && Object.keys(patch).some(key => !['prompt', 'promptEnabled', 'promptAppend'].includes(key))) {
      error.textContent = t('error.stopReplyFirst');
      return;
    }
    busy = true;
    error.textContent = t('site.saving');
    sync();
    try {
      const response = await request(endpoint, post({revision:baseline.revision, changes:patch}));
      const latest = await expectApiJson(response, {fallback:'session.settingsFailed', validate});
      if (!dialog.open || !current()) return;
      baseline = latest;
      dialog.close();
      status('notice', t('session.settingsSaved'));
      await refresh();
    } catch (failure) { if (dialog.open) error.textContent = failure.message; }
    finally { busy = false; sync(); }
  }

  async function loadPreview() {
    if (!current() || preview.disabled) return;
    reading = true;
    sync();
    try {
      const response = await request(endpoint + '&preview=1', {cache:'no-store'});
      const result = await expectApiJson(response, {fallback:'session.settingsFailed', validate:data => validate(data) && !!data.promptPreview});
      if (!dialog.open || !current()) return;
      const role = [promptEnabled.checked ? prompt.value : '', promptAppend.value].filter(value => value.trim()).join('\n\n');
      const append = role ? [...result.promptPreview.append, {scope:'role', content:role}] : result.promptPreview.append;
      showPromptPreview(ui, previewPanel, {...result.promptPreview, append}, Object.keys(changes()).length > 0);
    } catch (failure) { if (dialog.open) error.textContent = failure.message; }
    finally { reading = false; sync(); }
  }

  form.addEventListener('input', () => { previewPanel.hidden = true; sync(); });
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
      error.textContent = '';
    } catch (failure) { error.textContent = failure.message; }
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
  error.textContent = t('chat.loading');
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
    thinking.replaceChildren(...settings.thinkingLevels.map(level => {
      const key = `session.thinking.${level}`;
      const label = t(key);
      return new Option(label === key ? level : label, level);
    }));
    for (const [key, control] of Object.entries(fields)) control.value = settings.values[key];
    promptEnabled.checked = settings.values.promptEnabled !== false;
    promptAppend.value = settings.values.promptAppend ?? '';
    baseline = {...settings, values:{promptEnabled:true, promptAppend:'', ...settings.values}};
    avatar = settings.values.avatar;
    paintTools();
    error.textContent = '';
    sync();
  }).catch(failure => { if (dialog.open) error.textContent = failure.message; });
  return Object.assign(dialog, {closeIfStale:() => { if (!current()) dialog.close(); }});
}
