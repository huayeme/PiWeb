import { expectApiJson, readApiJson } from '../core/api-json.js';
import { t } from '../../shared/i18n.js';

export const PiCustomProviders = (() => {
  const endpoint = '/api/custom-providers';
  const apiTypes = [
    ['openai-completions', 'OpenAI Chat Completions'], ['openai-responses', 'OpenAI Responses'],
    ['anthropic-messages', 'Anthropic Messages'], ['google-generative-ai', 'Google Gemini'],
  ];
  const apiLabel = value => apiTypes.find(([id]) => id === value)?.[1] ?? value;

  function append(group, {ui, request, onListChange, reloadModels}) {
    const c = ui.components;
    const el = ui.element;
    const newProvider = c.button(t('custom.addProvider'), {onClick:() => editor(null)});
    const header = c.field(t('custom.title'), {inline:true, control:newProvider}).item;
    header.classList.add('settings-block-head');
    header.dataset.text = [t('custom.title'), newProvider.textContent].join(' ');
    const summary = el('p', 'set-desc', t('common.loading'));
    summary.setAttribute('role', 'status');
    header.append(summary);
    group.append(header);

    async function call(data) {
      const response = await request(endpoint, data ? {
        method:'POST', headers:{'content-type':'application/json'}, body:JSON.stringify(data),
      } : undefined);
      const options = {fallback:'custom.failed'};
      if (response.ok) return expectApiJson(response, {...options, validate:value => Array.isArray(value.providers)});
      const value = await readApiJson(response, options);
      throw Object.assign(new Error(value.error || t('custom.failed')), {field:value.field});
    }

    function renderList(providers) {
      for (const row of [...group.children]) if (row !== header) row.remove();
      summary.hidden = !!providers.length;
      summary.textContent = providers.length ? '' : t('custom.empty');
      for (const provider of providers) {
        const row = el('button', 'set-item dlg-provider');
        row.type = 'button';
        row.dataset.providerId = provider.id;
        const copy = el('span', 'dlg-provider-copy');
        const detail = [apiLabel(provider.api), t('custom.count', {count:provider.models.length})].join(' · ');
        copy.append(el('span', 'set-label', provider.name), el('span', 'set-note', detail));
        const arrow = el('span', 'dlg-provider-arrow');
        arrow.innerHTML = ui.icons.chevronRight;
        arrow.setAttribute('aria-hidden', 'true');
        row.append(copy, arrow);
        row.dataset.text = [t('custom.title'), provider.name, detail, ...provider.models.flatMap(m => [m.id, m.name])].join(' ');
        row.onclick = () => editor(provider);
        group.append(row);
      }
      onListChange();
    }
    call().then(result => renderList(result.providers)).catch(error => { summary.textContent = error.message; });

    function editor(provider) {
      let current = provider, busy = false, closing = false, baseline, fields = new Map(), modelInputs = [];
      const title = t(provider ? 'custom.editProvider' : 'custom.addProvider');
      const view = c.modal({title, className:'settings-detail-sheet custom-provider-dialog', footer:true, onClose:close, dismissOnBackdrop:true});
      const form = el('form', 'ui-preferences ui-preferences-flat settings-content custom-provider-form');
      form.id = 'custom-provider-form';
      form.noValidate = true;
      const note = el('span', 'foot-note');
      note.setAttribute('role', 'status');
      const cancel = c.button(t('common.cancel'), {onClick:close});
      const save = c.button(t('common.save'), {kind:'primary', type:'submit'});
      save.setAttribute('form', form.id);
      view.body.append(form);
      view.foot.append(note, cancel, save);

      function field(key, label, control, {hint, required = false, secret = false} = {}) {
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
      let name, api, baseUrl, apiKey, addModel;
      function syncModelFields() {
        for (const key of [...fields.keys()]) if (/^model(?:Id|Name)-\d+$/.test(key)) fields.delete(key);
        modelInputs.forEach((entry, index) => {
          const pairs = [
            [`modelId-${index}`, entry.id, entry.idField],
            [`modelName-${index}`, entry.name, entry.nameField],
          ];
          for (const [key, control, meta] of pairs) {
            control.id = `custom-provider-${key}`;
            meta.label.htmlFor = control.id;
            meta.error.id = `${control.id}-error`;
            control.setAttribute('aria-describedby', meta.error.id);
            fields.set(key, {error:meta.error, control});
          }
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
        identityRow.append(c.formGrid(
          field('name', t('custom.name'), name, {required:true}).item,
          field('api', t('custom.api'), api, {required:true}).item));
        section(t('custom.connection'),
          identityRow,
          field('baseUrl', t('custom.baseUrl'), baseUrl, {required:true}).item,
          field('apiKey', t(current?.hasKey ? 'site.apiKey' : 'custom.optionalApiKey'), apiKey, {secret:true, hint:current?.hasKey ? t('custom.keepKey') : undefined}).item);
        const models = section(t('custom.models'));
        const rows = models.lastElementChild;
        const modelNote = el('p', 'set-err'); modelNote.hidden = true;
        addModel = c.button(t('custom.addModel'), {onClick:() => {
          appendModel().focus(); changed();
        }});
        models.firstElementChild.append(c.toolbar(addModel));
        models.insertBefore(modelNote, rows);
        fields.set('models', {error:modelNote, control:addModel});
        function appendModel(model) {
          const index = modelInputs.length;
          const row = el('div', 'set-item custom-provider-model-row');
          const id = input(model?.id ?? '', 256, {mono:true});
          id.readOnly = Boolean(model);
          const displayName = input(model?.name ?? '', 100);
          const idField = field(`modelId-${index}`, t('custom.modelId'), id, {required:true});
          const nameField = field(`modelName-${index}`, t('custom.modelName'), displayName);
          const grid = c.formGrid(idField.item, nameField.item);
          row.append(grid);
          let remove = null;
          if (!model) {
            remove = el('button', 'ui-icon custom-provider-model-remove');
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
            row.append(remove);
          }
          rows.append(row);
          modelInputs.push({id, name:displayName, idField, nameField, row, remove});
          syncModelFields();
          return id;
        }
        for (const model of current?.models ?? [null]) appendModel(model);
        baseline = JSON.stringify(draft());
        changed();
      }
      function draft() {
        return {id:current?.id, revision:current?.revision, name:name.value, api:api.value,
          baseUrl:baseUrl.value, apiKey:apiKey.value, models:modelInputs.map(m => ({id:m.id.value, name:m.name.value}))};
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
        view.dialog.setAttribute('aria-busy', String(busy));
        for (const control of form.elements) control.disabled = busy;
        addModel.disabled = busy || modelInputs.length >= 100;
        cancel.disabled = busy;
        view.close.disabled = busy;
        changed();
      }
      async function close() {
        if (busy || closing) return;
        closing = true;
        try { if (!dirty() || await ui.confirmText(t('custom.discardClose'), {title:t('manage.discardTitle'), okText:t('manage.discardOk'), cancelText:t('common.keepEditing'), danger:true})) view.dialog.close(); }
        finally { closing = false; }
      }
      form.onsubmit = async event => {
        event.preventDefault();
        if (busy || !dirty()) return;
        clearErrors();
        const data = draft();
        // Empty new rows are placeholders and are not written.
        while (data.models.length > 1 && !data.models.at(-1).id && !data.models.at(-1).name) data.models.pop();
        lock(true); note.textContent = t('prompt.saving');
        let invalidControl;
        try {
          const result = await call(data);
          current = result.providers.find(p => p.id === result.id);
          view.heading.textContent = t('custom.editProvider');
          view.dialog.setAttribute('aria-label', view.heading.textContent);
          renderList(result.providers);
          render();
          note.textContent = t(result.pending ? 'custom.refreshPending' : 'custom.saved');
          void reloadModels();
        } catch (error) {
          const field = fields.get(error.field);
          if (field) {
            field.control.setAttribute('aria-invalid', 'true');
            field.error.hidden = false;
            field.error.textContent = error.message;
            invalidControl = field.control;
          }
          note.textContent = field ? t('custom.checkFields') : error.message;
        } finally {
          lock(false);
          (invalidControl || view.heading).focus({preventScroll:!invalidControl});
        }
      };
      const beforeUnload = event => { if (dirty()) event.preventDefault(); };
      window.addEventListener('beforeunload', beforeUnload);
      view.dialog.addEventListener('close', () => {
        window.removeEventListener('beforeunload', beforeUnload);
        view.back.remove();
        const row = current && [...group.children].find(node => node.dataset.providerId === current.id);
        (row && !row.hasAttribute('data-search-hidden') ? row : newProvider).focus({preventScroll:true});
      }, {once:true});
      render(); view.open();
    }
  }
  return Object.freeze({append});
})();
