import { apiAcknowledged, expectApiJson } from '../core/api-json.js';
import { closeSelect } from '../core/select.js';
import { t } from '../../shared/i18n.js';
import { PiChatRules } from '../../shared/chat-rules.js';

export function createChatPreferences({ ui, request, status, appearance, onPreferences, currentWorkspaceId, queuePreference }) {
  const { button, field, group, section, select } = ui.components;
  const { element, enhanceSelect, syncSelects } = ui;
  const endpoint = '/api/settings/default-model';
  const modelLabel = t('settings.defaultModel');
  const picker = select({ label: modelLabel, options: [{ value: '', text: t('common.loading') }] });
  picker.disabled = true;
  const model = field(t('site.model'), { inline: true, control: picker, description: t('settings.defaultHint') });
  model.item.classList.add('settings-model-row');
  model.item.dataset.settingKey = 'defaultModel';
  model.label.tabIndex = -1;
  const hint = model.item.querySelector('.set-desc');
  hint.id = 'settings-default-model-hint';
  const modelButton = enhanceSelect(picker);
  modelButton.setAttribute('aria-describedby', hint.id);
  const feedback = element('div', 'settings-model-feedback');
  const modelPending = element('p', 'set-note');
  modelPending.setAttribute('role', 'status');
  const failure = element('p', 'set-err');
  failure.setAttribute('role', 'alert');
  const retry = button(t('common.retry'), { onClick: () => void refreshModels() });
  feedback.append(failure, retry);
  feedback.hidden = true;
  model.item.append(feedback, modelPending);
  const defaultModel = section(t('settings.newChatDefaults'));
  const modelRows = group(model.item);
  defaultModel.append(modelRows);

  let siteRead;
  const siteControls = new Set();
  const appearanceControls = new Set();
  const site = {
    ready() {
      siteRead ??= queuePreference(() => request('/api/settings', {cache:'no-store'})
        .then(response => expectApiJson(response, {validate:data => !!data.values}))
        .then(data => { showPending(data.pending); return data.values; }, error => {
          if (defaultModel.isConnected) status('error', error.message);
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
        if (defaultModel.isConnected) status('error', error.message);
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

  let version = 0, savingModel = false, availableModels = [];
  async function refreshModels() {
    if (savingModel || !model.item.isConnected) return;
    const pending = ++version;
    const retrying = document.activeElement === retry;
    retry.disabled = true;
    try {
      const response = await request(endpoint, { cache: 'no-store' });
      const { current, models, pending:queued } = await expectApiJson(response, { validate: data => Array.isArray(data.models) });
      if (pending !== version || !model.item.isConnected) return;
      const menuOpen = modelButton.getAttribute('aria-expanded') === 'true';
      if (menuOpen) closeSelect();
      availableModels = models;
      const currentIndex = models.findIndex(m => m.provider === current?.provider && m.id === current?.id);
      const options = [new Option(t('settings.autoModel'), 'auto'), ...models.map(({ provider, providerName, id, name }, index) =>
        new Option((providerName || provider) + ' / ' + (name || id), String(index)))];
      if (current && currentIndex < 0) {
        const text = t('settings.defaultUnavailable', {model:[current.providerName, current.id].filter(Boolean).join(' / ')});
        const placeholder = new Option(text, 'unavailable');
        placeholder.disabled = true;
        options.unshift(placeholder);
      }
      picker.replaceChildren(...options);
      picker.value = currentIndex >= 0 ? String(currentIndex) : current ? 'unavailable' : 'auto';
      picker.hidden = false;
      picker.disabled = !models.length && !current;
      showPending(queued);
      feedback.hidden = true;
      syncSelects(model.item);
      if (menuOpen || (retrying && [retry, document.body].includes(document.activeElement))) {
        (picker.disabled ? model.label : modelButton).focus({ preventScroll: true });
      }
    } catch (error) {
      if (pending !== version || !model.item.isConnected) return;
      const menuOpen = modelButton.getAttribute('aria-expanded') === 'true';
      if (menuOpen) closeSelect();
      picker.hidden = true;
      failure.textContent = error.message;
      feedback.hidden = false;
      if (menuOpen || document.activeElement === modelButton || (retrying && [retry, document.body].includes(document.activeElement))) {
        retry.disabled = false;
        retry.focus({ preventScroll: true });
      }
    } finally {
      if (pending === version) retry.disabled = false;
    }
  }

  picker.onchange = async () => {
    const choice = picker.value === 'auto' ? {provider:null, id:null} : availableModels[Number(picker.value)];
    if (!choice || picker.disabled) return;
    const returnFocus = modelButton.getAttribute('aria-expanded') === 'true';
    ++version;
    savingModel = picker.disabled = true;
    try {
      const result = await request(endpoint, {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ provider: choice.provider, id: choice.id }),
      });
      const saved = await expectApiJson(result, { validate: apiAcknowledged });
      showPending(saved.pending);
      status('notice', t(saved.pending?.keys?.includes('defaultModel') ? 'settings.pending' : 'settings.modelSaved'));
    } catch (error) {
      status('error', error.message);
    } finally {
      savingModel = false;
      await refreshModels();
      if (returnFocus && document.activeElement === document.body) {
        (picker.hidden ? retry : picker.disabled ? model.label : modelButton).focus({ preventScroll: true });
      }
    }
  };

  function preference(label, key, options = null, store = appearance) {
    const toggle = !options;
    const entry = toggle ? ui.components.switch(label) : null;
    const input = entry?.input ?? select({
      label, options: options.map(([value, text]) => ({ value, text })),
    });
    const control = entry?.control ?? input;
    input.disabled = true;
    const { item } = field(label, { inline: true, control });
    item.dataset.settingKey = key;
    const focusControl = toggle ? input : enhanceSelect(input);

    void store.ready().then(values => {
      if (!values || !item.isConnected) return;
      function show(value) {
        if (toggle) input.checked = value;
        else input.value = value ?? '';
        syncSelects(item);
      }
      let saved = values[key];
      input.disabled = false;
      show(saved);
      (store === site ? siteControls : appearanceControls).add(next => {
        saved = next[key];
        if (!input.disabled) show(saved);
      });
      input.onchange = async () => {
        if (input.disabled) return;
        const returnFocus = toggle ? document.activeElement === input : focusControl.getAttribute('aria-expanded') === 'true';
        input.disabled = true;
        try {
          const next = await store.save({ [key]: toggle ? input.checked : input.value || null });
          saved = next[key];
        } catch (error) {
          status('error', error.message);
        } finally {
          input.disabled = false;
          show(saved);
          if (returnFocus && document.activeElement === document.body) focusControl.focus({ preventScroll: true });
        }
      };
    });
    return item;
  }

  const thinking = preference(t('settings.defaultThinkingLevel.label'), 'defaultThinkingLevel', [
    ['', t('resources.inherit')],
    ...PiChatRules.thinkingLevels.map(level =>
      [level, t('settings.defaultThinkingLevel.labels.' + level)]),
  ], site);
  modelRows.append(thinking);

  function chatStylePreference() {
    const label = t('appearance.chatStyle');
    const control = element('div', 'appearance-style');
    control.setAttribute('role', 'radiogroup');
    control.setAttribute('aria-label', label);
    const inputs = ['bare', 'bubble'].map(style => {
      const option = element('label');
      const input = element('input');
      input.type = 'radio';
      input.name = 'appearance-chat-style';
      input.value = style;
      input.disabled = true;
      option.append(input, element('span', '', t('appearance.' + style)));
      control.append(option);
      return input;
    });
    const { item } = field(label, { inline: true, control });
    const show = (style, disabled) => {
      for (const input of inputs) {
        input.checked = input.value === style;
        input.disabled = disabled;
      }
    };
    show('bubble', true);
    void appearance.ready().then(values => {
      if (!item.isConnected) return;
      let saved = values.style === 'bare' ? 'bare' : 'bubble';
      show(saved, false);
      appearanceControls.add(next => {
        saved = next.style;
        if (!inputs[0].disabled) show(saved, false);
      });
      control.onchange = async () => {
        const selected = inputs.find(input => input.checked);
        if (!selected || selected.disabled || selected.value === saved) return;
        const returnFocus = document.activeElement === selected;
        show(selected.value, true);
        try {
          saved = (await appearance.save({ style: selected.value })).style;
        } catch (error) {
          status('error', error.message);
        } finally {
          show(saved, false);
          if (returnFocus && document.activeElement === document.body) {
            inputs.find(input => input.checked)?.focus({ preventScroll: true });
          }
        }
      };
    });
    return item;
  }

  const display = section(t('settings.display'));
  display.append(group(
    preference(t('settings.theme'), 'theme', [
      ['system', t('settings.autoTheme')], ['light', t('settings.light')], ['dark', t('settings.dark')],
    ]),
    chatStylePreference(),
    preference(t('settings.textSize'), 'textSize', [
      ['standard', t('settings.standard')], ['large', t('settings.large')],
    ]),
    preference(t('settings.showThinking.label'), 'showThinking', null, site),
    preference(t('settings.toolPanelDefault.label'), 'toolPanelDefault', [
      ['collapsed', t('settings.toolPanelDefault.labels.collapsed')],
      ['expanded', t('settings.toolPanelDefault.labels.expanded')],
    ], site),
  ));
  const input = section(t('settings.input'));
  input.append(group(
    preference(t('settings.showVoice'), 'showVoice'),
    preference(t('settings.detectInputDevice.label'), 'detectInputDevice', null, site),
  ));
  const images = section(t('settings.images'));
  images.append(group(preference(t('settings.images.autoResize.label'), 'imageAutoResize', null, site)));
  images.append(element('p', 'set-note settings-appearance-note', t('settings.images.autoResize.hint')), imagePending);
  const projectContext = section(t('settings.projectContext'));
  projectContext.append(group(preference(t('settings.readParentAgents.label'), 'readParentAgents', null, site)));
  projectContext.append(element('p', 'set-note settings-appearance-note', t('settings.readParentAgents.hint')));
  const scope = element('p', 'set-note settings-appearance-note', t('settings.allDevices'));
  return { defaultModel, projectContext, appearanceSections: [display, input, images, scope], refreshModels, refreshSite,
    showPending, applyAppearance:values => { for (const refresh of appearanceControls) refresh(values); } };
}
