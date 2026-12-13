import { apiAcknowledged, expectApiJson } from '../core/api-json.js';
import { t } from '../../shared/i18n.js';
import { PiUI } from '../core/ui-common.js';
import { PiChatRules } from '../../shared/chat-rules.js';

function create({ request, session, changed }) {
  const $ = id => document.getElementById(id);
  const esc = PiUI.attribute;
  const avatarRules = PiChatRules.avatar;
  const avatarTypes = avatarRules.formats.map(format => format.mime);
  const thinkingLabels = {
    off: t('manage.thinking.off'),
    minimal: t('manage.thinking.minimal'),
    low: t('manage.thinking.low'),
    medium: t('manage.thinking.medium'),
    high: t('manage.thinking.high'),
    xhigh: t('manage.thinking.xhigh'),
    max: t('manage.thinking.max'),
  };
  const avatarFormats = avatarRules.formats
    .map(format => format.label)
    .reduce((list, label, index, formats) =>
      list + (index ? (index === formats.length - 1 ? t('common.or') : t('common.listSep')) : '') + label, '');
  const invalidAvatar = () => t('manage.invalidAvatar', { maxMiB: avatarRules.maxMiB, formats: avatarFormats });

  const c = PiUI.components;
  const view = c.modal({
    title: t('manage.title'),
    footer: true,
    onClose: close,
    dismissOnBackdrop: true,
    className: 'settings-detail-sheet conversation-settings',
  });
  const panel = view.dialog;
  panel.id = 'member-panel';
  view.close.id = 'close-panel';
  document.body.append(view.back);

  const form = PiUI.element('form', 'ui-preferences ui-preferences-flat settings-content settings-form-content');
  form.id = 'member-editor';
  form.append(PiUI.element('p', 'set-note settings-scope-note', t('settings.scope.session')));
  const section = (title, group) => {
    const block = c.section(t(title));
    block.append(group);
    form.append(block);
    return block;
  };
  const action = (label, id) => {
    const btn = c.button(t(label));
    btn.id = id;
    return btn;
  };

  const profile = c.group();
  const avatarWidget = c.avatar({});
  const avatarPreview = avatarWidget.root;
  avatarPreview.id = 'member-avatar-preview';
  const avatarInput = PiUI.element('input');
  avatarInput.id = 'member-avatar-file';
  avatarInput.type = 'file';
  avatarInput.accept = avatarTypes.join(',');
  avatarInput.hidden = true;
  const avatarControls = c.toolbar(
    action('manage.pickAvatar', 'pick-member-avatar'),
    action('manage.clearAvatar', 'clear-member-avatar'),
  );
  const avatarRow = c.field(t('manage.memberAvatar'), { inline: true, control: avatarControls });
  avatarRow.label.before(avatarPreview);
  avatarRow.head.classList.add('chat-management-avatar');
  avatarRow.item.append(avatarInput);
  profile.append(avatarRow.item);

  const agent = c.group();
  const makeControl = (tag, className, id, label) => {
    const node = PiUI.element(tag, className);
    node.id = id;
    node.setAttribute('aria-label', label);
    return node;
  };
  const nameControl = makeControl('input', 'txt', 'member-name', t('manage.name'));
  nameControl.maxLength = PiChatRules.memberNameLength;
  const promptControl = makeControl('textarea', 'ta', 'member-prompt', t('manage.prompt'));
  promptControl.rows = 4;
  promptControl.maxLength = PiChatRules.promptLength;
  const modelControl = makeControl('select', 'sel', 'member-model', t('manage.model'));
  const thinkingControl = makeControl('select', 'sel', 'member-thinking', t('manage.thinking'));
  const toolsControl = makeControl('fieldset', 'stack member-tool-list', 'member-tools', t('manage.tools'));

  profile.append(c.field(t('manage.name'), { inline: true, control: nameControl }).item);
  for (const [label, control] of [
    [t('manage.model'), modelControl],
    [t('manage.thinking'), thinkingControl],
    [t('manage.tools'), toolsControl],
  ]) {
    agent.append(c.field(label, { inline: true, control }).item);
  }
  agent.append(c.field(t('manage.prompt'), { control: promptControl }).item);

  section('manage.identity', profile);
  section('manage.agentSettings', agent);
  view.body.append(form);
  PiUI.enhanceSelects(form);
  PiUI.syncSelects(form);

  const note = PiUI.element('span', 'foot-note');
  note.id = 'saved';
  note.setAttribute('role', 'status');
  const cancel = c.button(t('common.cancel'), { onClick: close });
  const save = c.button(t('manage.saveConfiguration'), { kind: 'primary', type: 'submit' });
  save.id = 'save-chat-management';
  save.setAttribute('form', form.id);
  view.foot.append(note, cancel, save);

  const button = document.createElement('button');
  button.type = 'button';
  button.id = 'open-chat-management';
  button.className = 'ghost';
  button.innerHTML = PiUI.icons.groupManage;
  button.title = button.ariaLabel = t('manage.title');
  button.setAttribute('aria-controls', 'member-panel');
  button.setAttribute('aria-expanded', 'false');

  const tree = $('treePreviewToggle');
  const actions = document.createElement('div');
  actions.className = 'conversation-actions';
  tree.before(actions);
  if (document.body.classList.contains('chat-only')) actions.append(button);
  actions.append(tree);

  const keys = ['name', 'prompt', 'model', 'thinking'];
  let avatar = '', baseline = null, bound = '';
  let busy = false, loading = false, actionBusy = false, closing = false;
  let invoker = button;

  const draft = () => ({
    ...Object.fromEntries(keys.map(k => [k, $('member-' + k).value])),
    avatar,
    tools: [...toolsControl.querySelectorAll('input:checked')].map(input => input.value),
  });
  const patch = () => baseline ? Object.fromEntries(Object.entries(draft()).filter(([key, value]) =>
    JSON.stringify(value) !== JSON.stringify(baseline[key]) &&
    !(key === 'thinking' && modelControl.value !== baseline.model))) : {};
  const dirty = () => Object.keys(patch()).length > 0;

  const call = async data => {
    const response = await request(
      '/api/chat-management',
      data ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(data) } : {},
    );
    const validate = data?.action === 'compact'
      ? apiAcknowledged
      : data?.action === 'export' ? out => typeof out.text === 'string' : undefined;
    return expectApiJson(response, { validate });
  };

  const lock = () => {
    const disabled = busy || loading || session.archived();
    for (const el of form.elements) el.disabled = disabled;
    thinkingControl.disabled = disabled || !baseline || modelControl.value !== baseline.model || !thinkingControl.options.length;
    cancel.disabled = busy;
    save.disabled = disabled || !dirty();
    $('close-panel').disabled = busy;
  };

  const confirmDiscard = () => PiUI.confirm(
    t('manage.discardTitle'),
    t('manage.discardBody'),
    t('manage.discardOk'),
    { danger: true, cancelText: t('common.keepEditing') },
  );

  async function close() {
    if (busy || closing) return false;
    if (dirty()) {
      closing = true;
      const abandon = await confirmDiscard();
      closing = false;
      if (!abandon) return false;
    }
    $('member-panel').close();
    button.setAttribute('aria-expanded', 'false');
    baseline = null;
    const focusTarget = document.body.classList.contains('chat-only')
      ? button
      : matchMedia('(max-width:820px)').matches ? $('nav')
      : invoker.isConnected && invoker.getClientRects().length ? invoker
      : ($('nav').getClientRects().length ? $('nav') : $('sideToggle'));
    focusTarget.focus();
    return true;
  }

  function paintAvatar() {
    avatarWidget.set({ name: $('member-name').value || 'AI', src: avatar });
  }

  async function open(trigger = button) {
    if ($('member-panel').open) return;
    bound = session.id();
    if (!bound) return;
    invoker = trigger;
    baseline = null;
    view.open();
    button.setAttribute('aria-expanded', 'true');
    loading = true;
    lock();
    note.textContent = t('manage.loading');
    try {
      const [data, models] = await Promise.all([
        call(),
        request('/api/models').then(r => expectApiJson(r, {
          fallback: 'manage.modelsFailed',
          validate: out => Array.isArray(out) || Array.isArray(out.models),
        })).catch(() => []),
      ]);
      if (bound !== session.id()) throw new Error(t('error.sessionChangedShort'));
      const items = Array.isArray(models) ? models : models.models || [];
      const manualModel = data.explicitModel ? `${data.explicitModel.provider}/${data.explicitModel.id}` : '';
      const automaticLabel = !manualModel && data.model ? `${t('manage.autoModel')} · ${data.model}` : t('manage.autoModel');
      modelControl.replaceChildren(new Option(automaticLabel, ''));
      modelControl.insertAdjacentHTML('beforeend', items.map(m =>
        `<option value="${esc(m.provider + '/' + m.id)}">${esc(`${m.providerName || m.provider} / ${m.name || m.id}`)}</option>`).join(''));
      if (manualModel && ![...modelControl.options].some(option => option.value === manualModel)) {
        modelControl.append(new Option(t('model.unavailableShort', {model:manualModel}), manualModel));
      }
      thinkingControl.replaceChildren(...(data.thinkingLevels || []).map(level => new Option(thinkingLabels[level] || level, level)));
      toolsControl.replaceChildren(...(data.availableTools || []).map(tool => {
        const label = PiUI.element('label', 'set-note');
        const input = document.createElement('input');
        input.type = 'checkbox';
        input.value = tool.name;
        input.checked = (data.activeTools || []).includes(tool.name);
        label.title = tool.description || '';
        const source = tool.source === 'builtin' ? t('manage.toolBuiltin') : tool.source;
        const indirect = ['codemode','deferred'].includes(tool.exposure) ? t('manage.toolIndirect') : '';
        label.append(input, ' ' + [tool.name, source, indirect].filter(Boolean).join(' · '));
        return label;
      }));
      for (const key of keys) $('member-' + key).value = data[key] || '';
      modelControl.value = manualModel;
      avatar = data.avatar || '';
      paintAvatar();
      PiUI.syncSelects(form);
      baseline = draft();
      note.textContent = '';
    } catch (e) {
      note.textContent = e.message;
    } finally {
      loading = false;
      lock();
    }
  }

  async function run(task) {
    if (busy || loading) return;
    if (bound !== session.id()) {
      note.textContent = t('manage.sessionChangedReopen');
      return;
    }
    busy = true;
    lock();
    note.textContent = '';
    try {
      await task();
    } catch (e) {
      PiUI.showNotice(e.message, { level: 'error' });
    } finally {
      busy = false;
      lock();
    }
  }

  async function compact() {
    if (actionBusy || session.archived()) return;
    actionBusy = true;
    PiUI.showNotice(t('manage.compacting'));
    try {
      await call({ action: 'compact' });
      PiUI.showNotice(t('manage.compacted'), { level: 'success' });
      await changed();
    } catch (e) {
      PiUI.showNotice(e.message, { level: 'error' });
    } finally {
      actionBusy = false;
    }
  }

  async function exportChat(format, title = '') {
    if (actionBusy) return;
    actionBusy = true;
    try {
      const data = await call({ action: 'export', format });
      const url = URL.createObjectURL(new Blob([data.text], { type: data.mime }));
      const a = document.createElement('a');
      a.href = url;
      a.download = (title || t('manage.sessionFile')).replace(/[\/\\:*?"<>|]/g, '_') + '.' + data.extension;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (e) {
      PiUI.showNotice(e.message, { level: 'error' });
    } finally {
      actionBusy = false;
    }
  }

  button.onclick = () => open();
  form.oninput = form.onchange = () => { note.textContent = ''; lock(); };
  form.onsubmit = event => {
    event.preventDefault();
    if (!dirty()) return;
    let saved;
    void run(async () => {
      const changes = patch();
      const base = Object.fromEntries(Object.keys(changes).map(key => [key, baseline[key]]));
      saved = await call({...changes, base});
      baseline = draft();
      await changed();
    }).then(async () => {
      if (!saved) return;
      await close();
      const message = !saved.savedToFile ? 'manage.savedDraft' : saved.pendingTools ? 'manage.savedPendingTools' : 'manage.saved';
      PiUI.showNotice(t(message), {level:'success'});
    });
  };

  $('pick-member-avatar').onclick = () => $('member-avatar-file').click();
  $('clear-member-avatar').onclick = () => {
    avatar = '';
    paintAvatar();
    note.textContent = '';
    lock();
  };
  $('member-name').oninput = paintAvatar;

  $('member-avatar-file').onchange = async () => {
    const file = $('member-avatar-file').files[0];
    $('member-avatar-file').value = '';
    if (!file) return;
    try {
      if (!avatarTypes.includes(file.type) || file.size > avatarRules.maxMiB * 1024 * 1024) {
        throw new Error(invalidAvatar());
      }
      const bitmap = await createImageBitmap(file);
      const canvas = document.createElement('canvas');
      const side = Math.min(bitmap.width, bitmap.height);
      canvas.width = canvas.height = avatarRules.outputSide;
      canvas.getContext('2d').drawImage(
        bitmap,
        (bitmap.width - side) / 2,
        (bitmap.height - side) / 2,
        side,
        side,
        0,
        0,
        avatarRules.outputSide,
        avatarRules.outputSide,
      );
      bitmap.close();
      avatar = canvas.toDataURL(avatarRules.outputMime);
      paintAvatar();
      note.textContent = '';
      lock();
    } catch (e) {
      PiUI.showNotice(e.message, { level: 'error' });
    }
  };

  window.addEventListener('beforeunload', event => {
    if (dirty()) {
      event.preventDefault();
      event.returnValue = '';
    }
  });

  return { open, compact, exportChat, canClose: async () => !dirty() || await confirmDiscard() };
}

export const PiChatManagement = { create };
