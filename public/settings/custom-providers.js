import { expectApiJson, readApiJson } from '../core/api-json.js';
import { formatUserError } from '../../shared/error-format.js';
import { t } from '../../shared/i18n.js';
import { mountSettingsSections } from './settings-page-host.js';

export const PiCustomProviders = (() => {
  const endpoint = '/api/custom-providers';
  const apiTypes = [
    ['openai-completions', 'OpenAI Chat Completions'], ['openai-responses', 'OpenAI Responses'],
    ['anthropic-messages', 'Anthropic Messages'], ['google-generative-ai', 'Google Gemini'],
  ];
  const apiLabel = value => apiTypes.find(([id]) => id === value)?.[1] ?? value;

  function create({ui, request, reloadModels, onListChange, openPage}) {
    const c = ui.components;
    const el = ui.element;
    const newProvider = c.button(t('custom.addProvider'), {onClick:() => editor(null)});
    const {item:block} = c.field(t('custom.title'), {inline:true, control:newProvider});
    block.classList.add('settings-block-head', 'custom-provider-block');
    const listWrap = el('div', 'custom-provider-list');
    listWrap.hidden = true;
    const summary = el('p', 'set-note custom-provider-empty', t('common.loading'));
    summary.setAttribute('role', 'status');
    block.append(summary, listWrap);
    let version = 0, active;

    async function call(data, method = 'POST') {
      const response = await request(endpoint, data ? {
        method, headers:{'content-type':'application/json'}, body:JSON.stringify(data),
      } : {cache:'no-store'});
      const options = {fallback:'custom.failed'};
      if (response.ok) return expectApiJson(response, {...options, validate:value => Array.isArray(value.providers)});
      const value = await readApiJson(response, options);
      const message = typeof value.error === 'string' && value.error.trim()
        ? formatUserError(value.error, 'custom.failed')
        : t('custom.failed');
      throw Object.assign(new Error(message), {field:value.field});
    }

    function renderList(providers) {
      version++;
      listWrap.replaceChildren();
      summary.hidden = !!providers.length;
      listWrap.hidden = !providers.length;
      summary.textContent = providers.length ? '' : t('custom.empty');
      summary.classList.remove('ui-error');
      const labels = [];
      for (const provider of providers) {
        const row = el('button', 'dlg-provider');
        row.type = 'button';
        row.dataset.providerId = provider.id;
        const copy = el('span', 'dlg-provider-copy');
        const detail = [apiLabel(provider.api), t('custom.count', {count:provider.models.length})].join(' · ');
        copy.append(el('span', 'dlg-provider-name', provider.name), el('span', 'dlg-provider-meta', detail));
        const arrow = el('span', 'dlg-provider-arrow');
        arrow.innerHTML = ui.icons.chevronRight;
        arrow.setAttribute('aria-hidden', 'true');
        row.append(copy, arrow);
        row.onclick = () => editor(provider);
        listWrap.append(row);
        labels.push(provider.name, detail, ...provider.models.flatMap(model => [model.id, model.name]).filter(Boolean));
      }
      block.dataset.settingAliases = labels.join(' ');
      onListChange?.();
    }
    async function load() {
      const reading = ++version;
      try {
        const result = await call();
        if (reading === version && block.isConnected) renderList(result.providers);
      } catch (error) {
        if (reading !== version || !block.isConnected) return;
        summary.classList.add('ui-error');
        summary.textContent = error.message;
      }
    }

    function editor(provider) {
      if (active) return;
      let current = provider, busy = false, closing = false, discardConfirmed = false;
      let baseline, fields = new Map(), modelInputs = [];
      const title = t(provider ? 'custom.editProvider' : 'custom.addProvider');
      const view = openPage({title, canClose, instant:true, onClose:() => {
        navigation.dispose();
        active = null;
        const row = current && [...listWrap.children].find(node => node.dataset.providerId === current.id);
        (row || newProvider).focus({preventScroll:true});
      }});
      const form = el('form', 'ui-preferences ui-preferences-flat settings-content custom-provider-form');
      form.id = 'custom-provider-form';
      form.noValidate = true;
      const note = el('span', 'foot-note');
      note.setAttribute('role', 'status');
      const deleteBtn = provider ? c.button(t('custom.deleteProvider'), {kind:'danger', onClick:async () => {
        if (busy || !current) return;
        const confirmed = await ui.confirmText(t('custom.deleteConfirm', {name:current.name, count:current.models.length}), {
          title:t('custom.deleteProvider'), okText:t('custom.deleteProvider'), danger:true,
        });
        if (!confirmed || !view.el.isConnected) return;
        lock(true);
        let deleted = false;
        try {
          const result = await call({id:current.id, revision:current.revision}, 'DELETE');
          current = null;
          renderList(result.providers);
          void reloadModels();
          deleted = true;
        } catch (error) {
          ui.showNotice(error.message, { level: 'error' });
        } finally {
          lock(false);
          if (deleted) {
            finish();
            ui.showNotice(t('custom.deleted'), { level: 'success' });
          }
        }
      }}) : null;
      const cancel = c.button(t('ui.cancel'), {onClick:() => view.close()});
      const save = c.button(t('common.save'), {kind:'primary', type:'submit'});
      save.setAttribute('form', form.id);
      const footer = el('div', 'sheet-foot custom-provider-actions');
      if (deleteBtn) footer.append(deleteBtn);
      footer.append(note, cancel, save);
      view.el.append(footer);

      function field(key, label, control, {hint = '', required = false, secret = false} = {}) {
        control.id = `custom-provider-${key}`;
        control.required = required;
        const f = c.field(label, {control});
        const target = control === api ? ui.enhanceSelect(control) : control;
        if (target !== control) target.id = `${control.id}-trigger`;
        const visibleLabel = el('label', 'set-label', label);
        visibleLabel.htmlFor = target.id;
        f.label.replaceWith(visibleLabel);
        const error = el('p', 'set-err');
        error.id = `${control.id}-error`;
        error.hidden = true;
        f.item.append(error);
        target.setAttribute('aria-describedby', error.id);
        fields.set(key, {error, control:target});
        const input = secret ? c.passwordToggle(control) : control;
        if (hint) f.control.append(c.guidedField(control, {id:`${control.id}-hint`, hint, control:input}));
        return {item:f.item, label:visibleLabel, error, target};
      }
      function input(value, max, {mono = false} = {}) {
        const node = c.input({value});
        if (mono) node.classList.add('mono');
        node.maxLength = max;
        node.autocomplete = 'off';
        node.spellcheck = false;
        return node;
      }
      function section(label, ...items) {
        const part = c.section(label);
        part.append(c.group(...items));
        form.append(part);
        return part;
      }
      function grid(...items) {
        const row = el('div', 'custom-provider-grid');
        row.append(...items);
        return row;
      }
      let name, api, baseUrl, apiKey, addModel;
      function syncModelFields() {
        for (const key of [...fields.keys()]) if (/^model(?:Id|Name|ContextWindow|MaxTokens|Input|Reasoning)-\d+$/.test(key)) fields.delete(key);
        modelInputs.forEach((entry, index) => {
          const pairs = [
            [`modelId-${index}`, entry.id, entry.idField],
            [`modelName-${index}`, entry.name, entry.nameField],
            [`modelContextWindow-${index}`, entry.contextWindow, entry.contextField],
            [`modelMaxTokens-${index}`, entry.maxTokens, entry.maxTokensField],
          ];
          for (const [key, control, meta] of pairs) {
            control.id = `custom-provider-${key}`;
            meta.label.htmlFor = control.id;
            meta.error.id = `${control.id}-error`;
            control.setAttribute('aria-describedby', meta.error.id);
            fields.set(key, {error:meta.error, control});
          }
          entry.capError.id = `custom-provider-model-caps-${index}-error`;
          for (const [key, control] of [[`modelInput-${index}`, entry.image], [`modelReasoning-${index}`, entry.reasoning]]) {
            control.setAttribute('aria-describedby', entry.capError.id);
            fields.set(key, {error:entry.capError, control});
          }
          if (entry.badge) entry.badge.textContent = `#${index + 1}`;
          if (entry.remove) entry.remove.hidden = modelInputs.length <= 1;
        });
        addModel.disabled = busy || modelInputs.length >= 100;
      }
      function render() {
        fields = new Map(); modelInputs = [];
        form.replaceChildren();
        name = input(current?.name ?? '', 100);
        api = c.select({label:t('custom.api'), value:current?.api, options:apiTypes.map(([value,text]) => ({value,text}))});
        baseUrl = input(current?.baseUrl ?? '', 2048);
        baseUrl.type = 'url';
        baseUrl.placeholder = 'https://example.com/v1';
        apiKey = input('', 4096);
        apiKey.autocomplete = 'new-password';
        const identityRow = el('div', 'set-item');
        identityRow.append(grid(
          field('name', t('custom.name'), name, {required:true}).item,
          field('api', t('custom.api'), api, {required:true}).item));
        const connection = section(t('custom.connection'),
          identityRow,
          field('baseUrl', t('custom.baseUrl'), baseUrl, {required:true}).item,
          field('apiKey', t(current?.hasKey ? 'site.apiKey' : 'custom.optionalApiKey'), apiKey, {secret:true, hint:current?.hasKey ? t('custom.keepKey') : undefined}).item);
        const models = section(t('custom.models'));
        const rows = models.lastElementChild;
        rows.classList.add('custom-provider-model-list');
        const modelNote = el('p', 'set-err'); modelNote.hidden = true;
        addModel = c.button(t('custom.addModel'), {onClick:() => {
          appendModel().focus(); changed();
        }});
        models.firstElementChild.append(c.toolbar(addModel));
        models.insertBefore(modelNote, rows);
        fields.set('models', {error:modelNote, control:addModel});
        function appendModel(model) {
          const index = modelInputs.length;
          const row = el('div', 'custom-provider-model-card');
          const cardHead = el('div', 'custom-provider-model-head');
          const badge = el('span', 'custom-provider-model-index', `#${index + 1}`);
          cardHead.append(badge);
          const remove = el('button', 'ui-icon custom-provider-model-remove');
          remove.type = 'button';
          remove.title = t('custom.removeModel');
          remove.setAttribute('aria-label', remove.title);
          remove.innerHTML = ui.icons.close;
          remove.onclick = () => {
            const at = modelInputs.findIndex(item => item.row === row);
            if (at < 0 || modelInputs.length <= 1) return;
            modelInputs.splice(at, 1);
            row.remove();
            syncModelFields();
            onEdit();
            (modelInputs[Math.min(at, modelInputs.length - 1)]?.id || addModel).focus();
          };
          cardHead.append(remove);

          const id = input(model?.id ?? '', 256, {mono:true});
          id.readOnly = Boolean(model);
          const displayName = input(model?.name ?? '', 100);
          const idField = field(`modelId-${index}`, t('custom.modelId'), id, {required:true});
          const nameField = field(`modelName-${index}`, t('custom.modelName'), displayName);
          const details = grid(idField.item, nameField.item);

          const caps = el('div', 'custom-provider-caps');
          caps.setAttribute('role', 'group');
          caps.setAttribute('aria-label', t('custom.capabilities'));
          const makeCap = (label, iconHtml, checked) => {
            const btn = el('button', 'custom-provider-cap');
            btn.type = 'button';
            btn.innerHTML = `<span class="custom-provider-cap-icon" aria-hidden="true">${iconHtml}</span><span>${ui.escape(label)}</span>`;
            const set = value => {
              btn.classList.toggle('on', value);
              btn.setAttribute('aria-pressed', String(value));
            };
            set(checked);
            btn.onclick = () => {
              if (busy) return;
              set(btn.getAttribute('aria-pressed') !== 'true');
              onEdit();
            };
            return btn;
          };
          const imageCap = makeCap(t('custom.capImage'), ui.icons.image, Array.isArray(model?.input) && model.input.includes('image'));
          const reasoningCap = makeCap(t('custom.capReasoning'), ui.icons.ai, model?.reasoning === true);
          caps.append(imageCap, reasoningCap);
          const capField = c.field(t('custom.capabilities'), {control:caps});
          capField.item.classList.add('custom-provider-cap-field');
          capField.label.append(el('span', 'custom-provider-cap-hint', t('custom.capDefaultHint')));
          const capError = el('p', 'set-err');
          capError.hidden = true;
          capField.item.append(capError);

          const contextWindow = input(model?.contextWindow ? String(model.contextWindow) : '', 9, {mono:true});
          contextWindow.inputMode = 'numeric';
          contextWindow.placeholder = t('custom.defaultContext');
          const maxTokens = input(model?.maxTokens ? String(model.maxTokens) : '', 9, {mono:true});
          maxTokens.inputMode = 'numeric';
          maxTokens.placeholder = t('custom.defaultMaxTokens');
          const contextField = field(`modelContextWindow-${index}`, t('custom.contextWindow'), contextWindow);
          const maxTokensField = field(`modelMaxTokens-${index}`, t('custom.maxTokens'), maxTokens);
          const limitsGrid = grid(contextField.item, maxTokensField.item);

          row.append(cardHead, details, capField.item, limitsGrid);
          rows.append(row);
          modelInputs.push({
            id, name:displayName, image:imageCap, reasoning:reasoningCap, contextWindow, maxTokens,
            idField, nameField, contextField, maxTokensField, capError, row, badge, remove,
          });
          syncModelFields();
          return id;
        }
        for (const model of current?.models ?? [null]) appendModel(model);
        baseline = JSON.stringify(draft());
        changed();
        return [
          {id:'custom-provider-connection', name:t('custom.connection'), page:connection, icon:ui.icons.connection},
          {id:'custom-provider-models', name:t('custom.models'), page:models, icon:ui.icons.grid},
        ];
      }
      function parseIntInput(raw) {
        const trimmed = raw.trim();
        if (!trimmed) return null;
        return /^\d+$/.test(trimmed) ? Number(trimmed) : trimmed;
      }
      function draft() {
        return {id:current?.id, revision:current?.revision, name:name.value, api:api.value,
          baseUrl:baseUrl.value, apiKey:apiKey.value, models:modelInputs.map(m => ({
            id:m.id.value, name:m.name.value,
            input:m.image.getAttribute('aria-pressed') === 'true' ? ['text', 'image'] : ['text'],
            reasoning:m.reasoning.getAttribute('aria-pressed') === 'true',
            contextWindow:parseIntInput(m.contextWindow.value),
            maxTokens:parseIntInput(m.maxTokens.value),
          }))};
      }
      const dirty = () => JSON.stringify(draft()) !== baseline;
      function changed() { save.disabled = busy || !dirty(); }
      function clearErrors() {
        for (const {control,error} of fields.values()) {
          error.hidden = true; error.textContent = ''; control.removeAttribute('aria-invalid');
        }
      }
      function onEdit() { clearErrors(); note.textContent = ''; changed(); }
      form.oninput = form.onchange = onEdit;
      function lock(value) {
        busy = value;
        view.el.setAttribute('aria-busy', String(busy));
        for (const control of form.querySelectorAll('input, select, button')) control.disabled = busy;
        addModel.disabled = busy || modelInputs.length >= 100;
        if (deleteBtn) deleteBtn.disabled = busy;
        cancel.disabled = busy;
        view.closeButton.disabled = busy;
        changed();
      }
      function finish() {
        discardConfirmed = true;
        view.close();
        discardConfirmed = false;
      }
      function canClose() {
        if (discardConfirmed) return true;
        if (busy || closing) return false;
        if (!dirty()) return true;
        closing = true;
        void ui.confirmText(t('custom.discardClose'), {title:t('custom.discardTitle'), okText:t('custom.discardOk'),
          cancelText:t('custom.keepEditing'), danger:true}).then(allowed => { if (allowed) finish(); })
          .finally(() => { closing = false; });
        return false;
      }
      form.onsubmit = async event => {
        event.preventDefault();
        if (busy || !dirty()) return;
        clearErrors();
        const data = draft();
        const isEmptyDraftModel = m => !m.id && !m.name && !m.input.includes('image') && !m.reasoning && m.contextWindow === null && m.maxTokens === null;
        while (data.models.length > 1 && isEmptyDraftModel(data.models.at(-1))) data.models.pop();
        lock(true); note.textContent = t('custom.savingChanges');
        let invalidControl, savedMessage = '', savedLevel = 'success';
        try {
          const result = await call(data);
          current = result.providers.find(p => p.id === result.id);
          renderList(result.providers);
          baseline = JSON.stringify(draft());
          savedMessage = t(result.pending ? 'custom.refreshPending' : 'custom.saved');
          savedLevel = result.pending ? 'notice' : 'success';
          void reloadModels();
        } catch (error) {
          const field = fields.get(error.field);
          if (field) {
            field.control.setAttribute('aria-invalid', 'true');
            field.error.hidden = false;
            field.error.textContent = error.message;
            invalidControl = field.control;
          }
          if (field) note.textContent = t('custom.checkFields');
          else { note.textContent = ''; ui.showNotice(error.message, { level: 'error' }); }
        } finally {
          lock(false);
          if (savedMessage) {
            finish();
            ui.showNotice(savedMessage, { level: savedLevel });
          } else if (invalidControl) {
            const pane = panes.find(entry => entry.page.contains(invalidControl));
            if (pane) navigation.select(pane, false);
            invalidControl.focus();
          } else view.heading.focus({preventScroll:true});
        }
      };
      const panes = render();
      const navigation = mountSettingsSections(ui, view, panes, {content:form, openFirst:true});
      active = {dirtyLabels:() => dirty() ? [title] : [], isBusy:() => busy || closing};
    }
    return {row:block, load, dirtyLabels:() => active?.dirtyLabels() ?? [], isBusy:() => !!active?.isBusy()};
  }
  return Object.freeze({create});
})();
