import { apiAcknowledged, expectApiJson } from '../core/api-json.js';
import { closeSelect } from '../core/select.js';
import { t } from '../../shared/i18n.js';
import { PiChatRules } from '../../shared/chat-rules.js';

export function createChatPreferences({ ui, request, status, appearance, onPreferences, currentWorkspaceId, queuePreference }) {
  const { button, field, select } = ui.components;
  const { element, enhanceSelect, syncSelects } = ui;
  const endpoint = '/api/settings/default-model';
  function defaultChoice(key) {
    const label = t('settings.' + key + '.label');
    const picker = select({label, options:[{value:'', text:t('common.loading')}]});
    picker.disabled = true;
    const row = field(label, {inline:true, control:picker});
    row.item.classList.add('settings-model-row', 'settings-inline-row');
    row.item.dataset.settingKey = key;
    row.label.tabIndex = -1;
    return {...row, picker, trigger:enhanceSelect(picker)};
  }

  const provider = defaultChoice('defaultProvider');
  const model = defaultChoice('defaultModel');
  model.item.dataset.settingAliases = t('settings.defaultModel');
  const feedback = element('div', 'settings-model-feedback');
  const modelPending = element('p', 'set-note');
  modelPending.setAttribute('role', 'status');
  const failure = element('p', 'set-err');
  failure.setAttribute('role', 'alert');
  const retry = button(t('common.retry'), { onClick: () => void refreshModels() });
  feedback.append(failure, retry);
  feedback.hidden = true;
  model.item.append(feedback, modelPending);
  const modelRows = [provider.item, model.item];

  let siteRead;
  const siteControls = new Set();
  const appearanceControls = new Set();
  const site = {
    ready() {
      siteRead ??= queuePreference(() => request('/api/settings', {cache:'no-store'})
        .then(response => expectApiJson(response, {validate:data => !!data.values}))
        .then(data => { showPending(data.pending); return data.values; }, error => {
          if (model.item.isConnected) status('error', error.message);
          return null;
        }));
      return siteRead;
    },
    save(patch) {
      return queuePreference(async () => {
        const workspaceId = currentWorkspaceId();
        const response = await request('/api/settings', {
          method:'POST', headers:{'content-type':'application/json'}, body:JSON.stringify(patch),
        });
        const result = await expectApiJson(response, {validate:data => !!data.values});
        showPending(result.pending);
        siteRead = Promise.resolve(result.values);
        onPreferences(result, workspaceId);
        return result.values;
      });
    },
  };

  function refreshSite() {
    return queuePreference(async () => {
      const workspaceId = currentWorkspaceId();
      try {
        const result = await expectApiJson(await request('/api/settings', {cache:'no-store'}), {validate:data => !!data.values});
        showPending(result.pending);
        siteRead = Promise.resolve(result.values);
        for (const refresh of siteControls) refresh(result.values);
        onPreferences(result, workspaceId);
      } catch (error) {
        if (model.item.isConnected) status('error', error.message);
      }
    });
  }

  const imagePending = element('p', 'set-note');
  imagePending.setAttribute('role', 'status');
  function showPending(state) {
    const label = names => {
      const keys = names.filter(name => state?.keys?.includes(name));
      if (!keys.length) return '';
      const conflicts = keys.filter(name => state.conflicts.includes(name));
      return conflicts.length ? t('settings.pendingConflict', {keys:conflicts.join(', ')})
        : t(state.failed ? 'settings.pendingFailed' : 'settings.pending');
    };
    modelPending.textContent = label(['defaultProvider', 'defaultModel', 'defaultThinkingLevel']);
    imagePending.textContent = label(['images.autoResize']);
  }

  let version = 0, savingModel = false, availableModels = [], currentModel = null, browsingProvider = '';
  const openChoice = () => [provider, model].find(choice => choice.trigger.getAttribute('aria-expanded') === 'true');

  function paintModelPicker() {
    const providerId = provider.picker.value;
    const models = availableModels.filter(entry => entry.provider === providerId);
    const currentId = currentModel?.provider === providerId ? currentModel.id : '';
    const options = models.map(({id, name}) => new Option(name || id, id));
    if (!models.some(entry => entry.id === currentId)) {
      const text = currentId ? t('settings.defaultUnavailable', {model:currentId})
        : t(providerId ? 'settings.chooseDefaultModel' : 'ui.notSet');
      const placeholder = new Option(text, currentId);
      placeholder.disabled = true;
      options.unshift(placeholder);
    }
    model.picker.replaceChildren(...options);
    model.picker.value = currentId;
    model.picker.disabled = !models.length;
    syncSelects(model.item);
  }

  function focusChoice(preferred = provider) {
    const enabled = [preferred, provider].find(choice => !choice.picker.disabled);
    const target = model.picker.hidden ? retry : enabled?.trigger ?? provider.label;
    target.focus({preventScroll:true});
  }

  async function refreshModels() {
    if (savingModel || !model.item.isConnected) return;
    const pending = ++version;
    const retrying = document.activeElement === retry;
    retry.disabled = true;
    try {
      const response = await request(endpoint, { cache: 'no-store' });
      const { current, models, pending:queued } = await expectApiJson(response, { validate: data => Array.isArray(data.models) });
      if (pending !== version || !model.item.isConnected) return;
      const active = openChoice();
      if (active) closeSelect();
      availableModels = models;
      currentModel = current ?? null;
      const names = new Map(models.map(entry => [entry.provider, entry.providerName || entry.provider]));
      if (!names.has(browsingProvider)) browsingProvider = '';
      const options = [new Option(t('settings.autoModel'), ''), ...Array.from(names, ([id, name]) => new Option(name, id))];
      if (current && !names.has(current.provider)) {
        const placeholder = new Option(current.providerName || t('settings.defaultProviderUnavailable'), current.provider);
        placeholder.disabled = true;
        options.push(placeholder);
      }
      provider.picker.replaceChildren(...options);
      provider.picker.value = browsingProvider || current?.provider || '';
      provider.picker.disabled = !models.length && !current;
      provider.item.hidden = false;
      model.picker.hidden = false;
      syncSelects(provider.item);
      paintModelPicker();
      showPending(queued);
      feedback.hidden = true;
      if (active || (retrying && [retry, document.body].includes(document.activeElement))) {
        focusChoice(active);
      }
    } catch (error) {
      if (pending !== version || !model.item.isConnected) return;
      const active = openChoice();
      const restoreFocus = active || [provider.trigger, model.trigger].includes(document.activeElement);
      if (active) closeSelect();
      provider.item.hidden = true;
      model.picker.hidden = true;
      failure.textContent = error.message;
      feedback.hidden = false;
      if (restoreFocus || (retrying && [retry, document.body].includes(document.activeElement))) {
        retry.disabled = false;
        retry.focus({ preventScroll: true });
      }
    } finally {
      if (pending === version) retry.disabled = false;
    }
  }

  async function saveModel(choice, source) {
    const returnFocus = source.trigger.getAttribute('aria-expanded') === 'true';
    ++version;
    savingModel = provider.picker.disabled = model.picker.disabled = true;
    syncSelects(provider.item);
    syncSelects(model.item);
    try {
      const result = await request(endpoint, {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ provider: choice.provider, id: choice.id }),
      });
      const saved = await expectApiJson(result, { validate: apiAcknowledged });
      browsingProvider = '';
      showPending(saved.pending);
      status('notice', t(saved.pending?.keys?.includes('defaultModel') ? 'settings.pending' : 'settings.modelSaved'));
    } catch (error) {
      status('error', error.message);
    } finally {
      savingModel = false;
      await refreshModels();
      if (returnFocus && model.item.isConnected && document.activeElement === document.body) focusChoice(source);
    }
  }

  provider.picker.onchange = () => {
    if (provider.picker.disabled) return;
    const providerId = provider.picker.value;
    if (!providerId) {
      browsingProvider = '';
      void saveModel({provider:null, id:null}, provider);
      return;
    }
    browsingProvider = providerId === currentModel?.provider ? '' : providerId;
    paintModelPicker();
  };

  model.picker.onchange = () => {
    if (model.picker.disabled) return;
    const choice = availableModels.find(entry => entry.provider === provider.picker.value && entry.id === model.picker.value);
    if (choice) void saveModel(choice, model);
  };

  function preference(label, key, options = null, store = appearance, useSegment = false) {
    const toggle = !options;
    const entry = toggle ? ui.components.switch(label) : null;
    const input = entry?.input ?? select({
      label, options: options.map(([value, text]) => ({ value, text })),
    });
    const segment = useSegment ? ui.components.segmented({label,
      options:options.map(([value,text]) => ({value,text})), disabled:true,
      onChange:value => { input.value = value; input.dispatchEvent(new Event('change')); },
    }) : null;
    const switchButton = toggle && store === site ? ui.components.toggle({label, onChange:checked => {
      entry.input.checked = checked;
      entry.input.dispatchEvent(new Event('change'));
    }}) : null;
    const control = switchButton ?? entry?.control ?? segment ?? input;
    input.disabled = true;
    if (switchButton) switchButton.disabled = true;
    if (segment) segment.setValue(options[0][0]);
    const { item } = field(label, { inline: true, control });
    item.dataset.settingKey = key;
    const focusControl = toggle ? switchButton ?? input : segment ?? enhanceSelect(input);
    if (store === site) item.classList.add('settings-inline-row');

    void store.ready().then(values => {
      if (!values || !item.isConnected) return;
      function show(value) {
        if (toggle) {
          entry.input.checked = value;
          switchButton?.setChecked(value);
        }
        else input.value = value ?? '';
        segment?.setValue(input.value);
        syncSelects(item);
      }
      let saved = values[key];
      input.disabled = false;
      if (switchButton) switchButton.disabled = false;
      segment?.setDisabled(false);
      show(saved);
      (store === site ? siteControls : appearanceControls).add(next => {
        saved = next[key];
        if (!input.disabled) show(saved);
      });
      input.onchange = async () => {
        if (input.disabled) return;
        const selectedRadio = segment?.contains(document.activeElement);
        const returnFocus = toggle ? document.activeElement === focusControl : selectedRadio || focusControl.getAttribute('aria-expanded') === 'true';
        input.disabled = true;
        if (switchButton) switchButton.disabled = true;
        segment?.setDisabled(true);
        try {
          const next = await store.save({ [key]: toggle ? entry.input.checked : input.value || null });
          saved = next[key];
        } catch (error) {
          status('error', error.message);
        } finally {
          input.disabled = false;
          if (switchButton) switchButton.disabled = false;
          segment?.setDisabled(false);
          show(saved);
          if (returnFocus && document.activeElement === document.body) {
            (segment?.querySelector('button[tabindex="0"]') ?? focusControl)?.focus({preventScroll:true});
          }
        }
      };
    });
    return item;
  }

  const thinking = preference(t('settings.defaultThinkingLevel.label'), 'defaultThinkingLevel', [
    ['', t('ui.notSet')],
    ...PiChatRules.thinkingLevels.map(level =>
      [level, t('settings.defaultThinkingLevel.labels.' + level)]),
  ], site);
  modelRows.push(thinking);
  const theme = preference(t('appearance.theme'), 'theme', [
    ['light', t('appearance.light')], ['dark', t('appearance.dark')], ['system', t('appearance.system')],
  ], appearance, true);
  const style = preference(t('appearance.chatStyle'), 'style', [
    ['bare', t('appearance.bare')], ['bubble', t('appearance.bubble')],
  ], appearance, true);
  style.querySelector('.ui-segmented').id = 'styleSeg';
  const display = [theme, style,
    preference(t('settings.showThinking.label'), 'showThinking', null, site),
    preference(t('chat.expandThinking'), 'expandThinking', null, site),
    preference(t('chat.showMessageTiming'), 'showMessageTiming', null, site),
    preference(t('settings.toolPanelDefault.label'), 'toolPanelDefault', [
      ['collapsed', t('settings.toolPanelDefault.labels.collapsed')],
      ['expanded', t('settings.toolPanelDefault.labels.expanded')],
    ], site, true),
  ];
  const textSize = preference(t('settings.textSize'), 'textSize', [
    ['standard', t('settings.standard')], ['large', t('settings.large')],
  ]);
  const input = [
    preference(t('settings.detectInputDevice.label'), 'detectInputDevice', null, site),
    preference(t('chat.runningSendMode'), 'runningSendMode', [
      ['queue', t('chat.queueSend')], ['steer', t('chat.steer')],
    ], site),
    preference(t('settings.showVoice'), 'showVoice'),
    preference(t('chat.completionSound'), 'completionSound', null, site),
  ];
  const image = preference(t('settings.images.autoResize.label'), 'imageAutoResize', null, site);
  image.append(imagePending);
  const projectContext = preference(t('settings.readParentAgents.label'), 'readParentAgents', null, site);
  return {modelRows, projectContext, display, input, textSize, image, refreshModels, refreshSite,
    showPending, applyAppearance:values => { for (const refresh of appearanceControls) refresh(values); } };
}
