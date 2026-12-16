import { PiChatRules } from '../../shared/chat-rules.js';
import { PiPromptRules } from '../../shared/prompt-rules.js';
import { t } from '../../shared/i18n.js';
import { apiAcknowledged, expectApiJson } from '../core/api-json.js';
import { avatarFileTypes, cropAvatar } from '../core/avatar-image.js';
import { createSettingsShell } from '../settings/settings-shell.js';
import { createSettingsPageHost } from '../settings/settings-page-host.js';
import { renderPromptPreview } from '../settings/prompt-controls.js';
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
  const controller = new AbortController();
  let baseline, busy = false, reading = false, confirming = false, avatar = '';

  const form = ui.element('form');
  form.id = 'member-editor';
  form.hidden = true;
  const field = (key, control, inline = true) => {
    const row = c.field(t(key), {control, inline});
    if (inline) row.item.classList.add('settings-inline-row');
    return row;
  };
  const name = /** @type {HTMLInputElement} */ (c.input({label:t('session.assistantName'), placeholder:PiChatRules.aiName}));
  name.classList.add('account-name-input');
  name.maxLength = PiChatRules.memberNameLength;
  name.setAttribute('form', form.id);
  const prompt = /** @type {HTMLTextAreaElement} */ (c.input({multiline:true, label:t('session.instructions')}));
  prompt.rows = 6;
  prompt.maxLength = PiPromptRules.maxLength;
  prompt.setAttribute('form', form.id);
  const {input:promptEnabled, control:promptSwitch} = c.switch(t('prompt.enabled'));
  const promptAppend = c.input({multiline:true, label:t('prompt.addition')});
  promptAppend.rows = 4;
  promptAppend.maxLength = PiPromptRules.maxLength;
  promptAppend.setAttribute('form', form.id);
  const preview = c.button(t('prompt.preview'), {onClick:() => void openPreview()});
  preview.setAttribute('aria-haspopup', 'dialog');
  const model = c.select({label:t('session.model')});
  const thinking = c.select({label:t('session.thinking')});
  const toolMode = c.select({label:t('session.tools'), options:PiChatRules.toolModes.map(mode => ({
    value:mode, text:t(`session.tools.${mode}`),
  }))});
  const toolList = ui.element('fieldset', 'set-group session-tool-list');
  toolList.ariaLabel = t('session.toolSelection');
  const picture = c.avatar({name:PiChatRules.aiName});
  picture.root.classList.add('account-avatar-preview');
  const file = ui.element('input');
  file.type = 'file';
  file.accept = avatarFileTypes.join(',');
  file.hidden = true;
  const pick = c.button(t('session.pickAvatar'), {onClick:() => file.click()});
  const clear = c.button(t('session.clearAvatar'), {onClick:() => { avatar = ''; sync(); }});
  const avatarField = c.field(t('session.profileAvatar'), {control:c.toolbar(pick, clear), inline:true});
  avatarField.label.before(picture.root);
  avatarField.head.classList.add('account-avatar-row', 'chat-management-avatar');
  avatarField.item.append(file);
  const nameField = field('session.profileName', name);
  nameField.item.classList.add('account-name-row');
  const profile = c.section(t('session.identity'));
  profile.append(c.group(avatarField.item, nameField.item));

  const configuration = c.section(t('session.modelSection'));
  configuration.append(c.group(field('session.model', model).item, field('session.thinking', thinking).item));

  const toolSection = c.section(t('session.tools'));
  const tools = field('session.declaredTools', toolMode);
  toolSection.append(c.group(tools.item), toolList);

  const instructions = c.section(t('session.promptSection'));
  instructions.querySelector('.set-sec-head').append(c.toolbar(preview));
  instructions.append(c.group(field('prompt.enabled', promptSwitch).item, field('session.rolePrompt', prompt, false).item,
    field('prompt.addition', promptAppend, false).item));

  const view = createSettingsShell({
    ui, title:t('session.settings'), className:'conversation-settings session-settings', footer:true,
    onClose:() => { void close(); },
    canLeaveCategory:() => !busy && !confirming,
    fallback:() => (!matchMedia('(max-width:820px)').matches && trigger?.isConnected ? trigger : document.querySelector('#nav')),
    categories:[
      {id:'identity', name:t('session.identity'), icon:ui.icons.user, sections:[profile]},
      {id:'model', name:t('session.modelSection'), icon:ui.icons.grid, sections:[configuration]},
      {id:'tools', name:t('session.tools'), icon:ui.icons.tool, sections:[toolSection]},
      {id:'prompt', name:t('session.promptSection'), icon:ui.icons.file, sections:[instructions]},
    ],
  });
  const {dialog, foot} = view;
  const host = createSettingsPageHost(dialog, ui);
  const error = ui.element('span', 'foot-note');
  error.setAttribute('role', 'status');
  const save = c.button(t('session.saveConfiguration'), {kind:'primary', type:'submit'});
  save.setAttribute('form', form.id);
  dialog.append(form);
  foot.append(error, save);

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
      const {input, control} = c.switch(tool.name);
      input.value = tool.name;
      input.checked = active.has(tool.name);
      if (tool.unavailable) input.dataset.unavailable = 'true';
      const extra = tool.source && tool.source !== 'builtin' ? tool.source : '';
      const exposure = ['codemode', 'deferred'].includes(tool.exposure) ? t('session.toolIndirect') : '';
      const detail = [tool.description, extra, exposure].filter(Boolean).join(' · ');
      const row = c.field('', {inline:true, control, description:detail});
      row.item.classList.add('agent-setting-row', 'agent-setting-tool');
      row.label.append(ui.element('code', 'agent-setting-name', tool.name));
      const summary = row.item.querySelector('.set-desc');
      if (summary) row.label.append(summary);
      return row.item;
    }));
    if (!listed.length) toolList.append(ui.element('div', 'ui-empty', t('session.noAvailableTools')));
  }

  function sync() {
    const disabled = !baseline || busy || reading || !current();
    for (const input of [name, prompt, promptEnabled, promptAppend, preview, model, toolMode, pick]) input.disabled = disabled;
    for (const input of toolInputs()) input.disabled = disabled || (input.dataset.unavailable === 'true' && !input.checked);
    clear.disabled = disabled || !avatar;
    thinking.disabled = disabled || model.value !== baseline?.values.model || !thinking.options.length;
    const dirty = !!Object.keys(changes()).length;
    save.hidden = !dirty;
    save.disabled = disabled || !dirty;
    foot.hidden = !dirty && !error.textContent;
    picture.set({name:name.value || PiChatRules.aiName, src:avatar});
    ui.syncSelects(dialog);
  }

  async function close() {
    if (busy || confirming) return;
    confirming = true;
    try {
      const labels = {name:'session.profileName', avatar:'session.profileAvatar', model:'session.model', thinking:'session.thinking',
        toolMode:'session.tools', tools:'session.tools', prompt:'session.rolePrompt', promptEnabled:'prompt.enabled', promptAppend:'prompt.addition'};
      const changedLabels = [...new Set(Object.keys(changes()).map(key => t(labels[key])))];
      if (await confirmSettingsDiscard(ui, changedLabels)) {
        host.removeAll();
        view.close();
      }
    } finally { confirming = false; }
  }

  async function submit() {
    if (save.disabled || !current()) return;
    const patch = changes();
    if (streaming() && Object.keys(patch).some(key => !['prompt', 'promptEnabled', 'promptAppend'].includes(key))) {
      error.textContent = t('error.stopReplyFirst');
      foot.hidden = false;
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
      host.removeAll();
      view.close();
      status('notice', t('session.settingsSaved'));
      await refresh();
    } catch (failure) { if (dialog.open) error.textContent = failure.message; }
    finally { busy = false; sync(); }
  }

  async function openPreview() {
    if (!current() || preview.disabled) return;
    const previewController = new AbortController();
    const reader = host.push({title:t('prompt.preview'), closeCurrent:true, instant:true,
      onClose:() => previewController.abort()});
    reader.el.classList.add('system-prompt-reader');
    const loading = ui.element('p', 'ui-loading', t('prompt.previewing'));
    loading.setAttribute('role', 'status');
    reader.body.append(loading);
    const wasDirty = Object.keys(changes()).length > 0;
    try {
      const response = await request(endpoint + '&preview=1', {cache:'no-store', signal:previewController.signal});
      const result = await expectApiJson(response, {fallback:'session.settingsFailed', validate:data => validate(data) && !!data.promptPreview});
      if (!reader.el.isConnected || !current()) return;
      loading.remove();
      const role = [promptEnabled.checked ? prompt.value : '', promptAppend.value].filter(value => value.trim()).join('\n\n');
      const baseText = typeof result.promptPreview.text === 'string' ? result.promptPreview.text : null;
      const previewData = {
        ...result.promptPreview,
        ...(baseText !== null ? {text:role ? `${baseText}\n\n${role}` : baseText} : {}),
        ...(role ? {append:[...result.promptPreview.append, {scope:'role', content:role}]} : {}),
      };
      renderPromptPreview(ui, reader.body, previewData, wasDirty);
    } catch (failure) {
      if (!reader.el.isConnected || previewController.signal.aborted) return;
      const message = ui.element('p', 'ui-error', failure.message);
      message.setAttribute('role', 'alert');
      loading.replaceWith(message);
    }
  }

  dialog.addEventListener('input', sync);
  dialog.addEventListener('change', sync);
  toolMode.addEventListener('change', () => { if (toolMode.value !== 'custom') paintTools(); });
  toolList.addEventListener('change', () => { toolMode.value = 'custom'; sync(); });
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
    controller.abort();
    host.removeAll();
    window.removeEventListener('beforeunload', warnOnUnload);
  }, {once:true});
  ui.enhanceSelects(dialog);
  sync();
  view.open();
  error.textContent = t('chat.loading');
  foot.hidden = false;
  void Promise.all([
    request(endpoint, {cache:'no-store', signal:controller.signal}).then(response => expectApiJson(response, {validate})),
    request('/api/models', {cache:'no-store', signal:controller.signal}).then(response => expectApiJson(response)).catch(() => ({models:[]})),
  ]).then(([settings, {models}]) => {
    if (!dialog.open || !current()) return view.close();
    model.replaceChildren(new Option(t('session.automaticModel'), ''));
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
  }).catch(failure => { if (dialog.open && !controller.signal.aborted) { error.textContent = failure.message; foot.hidden = false; } });
  return Object.assign(dialog, {closeIfStale:() => { if (!current()) { host.removeAll(); view.close(); } }});
}
