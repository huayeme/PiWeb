import { t } from '../../shared/i18n.js';

export const isEmpty = v => v === undefined || v === null || v === '';
export const norm = v => (isEmpty(v) ? undefined : v);
export const sameV = (a, b) => JSON.stringify(norm(a) ?? null) === JSON.stringify(norm(b) ?? null);

function listText(value) {
  const lines = Array.isArray(value) ? value : [value];
  return lines.map(line => typeof line === 'string' ? line : JSON.stringify(line)).join('\n');
}

export function createSettingsControls({ ui, getSet, getDraft, getModels, invalidFields, onValidationChange }) {
  const pretty = model => model.name || model.id;
  const eff = s => {
    const v = norm(getDraft()[s.key]);
    return v === undefined ? s.default : v;
  };
  const isSet = s => norm(getDraft()[s.key]) !== undefined;
  const optLabel = (s, o) => s.labels?.[String(o)] ?? String(o);
  const mkSelect = ui.createSelectManager();

  function guidedField(s, input) {
    return ui.components.guidedField(input, { id: `setting-${s.key}-hint`, hint: s.desc, example: s.example });
  }

  function control(s, rebuild) {
    const draft = getDraft();
    const setObj = getSet();
    const v = eff(s);
    const set = val => { draft[s.key] = norm(val); rebuild(); };

    switch (s.type) {
      case 'switch':
        return ui.components.toggle({ label: s.label, checked: !!v, onChange: set });

      case 'select': {
        const base = s.options || [];
        const opts = base.slice();
        if (isSet(s) && !opts.some(o => String(o) === String(v))) opts.push(v);
        const custom = o => !base.some(x => String(x) === String(o));
        const text = o => optLabel(s, o) + (custom(o) ? t('settings.customSuffix') : '');
        if (ui.components.canSegment(opts.map(o => ({ text: text(o) })))) {
          return ui.components.segmented({
            label: s.label,
            options: opts.map(o => ({ value: o, text: text(o) })),
            value: v,
            onChange: set,
          });
        }
        return mkSelect({
          label: s.label,
          options: [{ value: undefined, text: t('ui.notSet') }, ...opts.map(o => ({ value: o, text: text(o) }))],
          value: isSet(s) ? opts.find(o => String(o) === String(v)) : undefined,
          onChange: val => set(val),
        });
      }

      case 'number':
        return ui.components.stepper({
          label: s.label,
          value: v,
          min: s.min,
          max: s.max,
          step: s.step || 1,
          fallback: s.default || s.min || 0,
          onChange: set,
        });

      case 'list':
      case 'tools': {
        if (s.type === 'tools') {
          const configured = draft[s.key];
          const defaults = setObj.defaultToolNames ?? [];
          const options = setObj.toolChoices ?? [];
          const custom = configured !== undefined && (!Array.isArray(configured) || configured.some(name => !options.includes(name)));
          const reset = ui.components.button(t('settings.inheritTools'), {
            disabled:configured === undefined, onClick:() => set(undefined),
          });
          let tools;
          if (custom) {
            tools = ui.components.input({label:s.label, multiline:true});
            tools.value = listText(norm(configured));
            tools.onchange = () => set(tools.value.split('\n').map(name => name.trim()).filter(Boolean));
          } else {
            tools = ui.components.chips({
              label:s.label, options, values:configured ?? defaults,
              onChange:names => set(names),
            });
          }
          const control = ui.element('div', 'stack');
          if (s.desc) {
            const hint = ui.element('div', 'set-note', s.desc);
            hint.id = `setting-${s.key}-hint`;
            tools.setAttribute('aria-describedby', hint.id);
            control.append(hint);
          }
          control.append(tools, reset);
          return control;
        }
        const ta = document.createElement('textarea');
        ta.className = 'ta mono';
        ta.rows = 3;
        ta.spellcheck = false;
        ta.setAttribute('aria-label', s.label);
        ta.value = listText(norm(draft[s.key]));
        ta.onchange = () => set(ta.value.split('\n').map(x => x.trim()).filter(Boolean));
        return guidedField(s, ta);
      }

      case 'json': {
        const shape = s.valueType || 'text';
        const ta = document.createElement('textarea');
        ta.className = 'ta mono';
        ta.rows = 4;
        ta.spellcheck = false;
        ta.setAttribute('aria-label', s.label);
        const raw = norm(draft[s.key]);
        const asText = val => (typeof val === 'string' ? val : JSON.stringify(val));
        if (shape === 'array') ta.value = raw === undefined ? '' : JSON.stringify(raw, null, 2);
        else ta.value = raw === undefined ? '' : Object.entries(raw).map(([k, val]) => `${k}=${asText(val)}`).join('\n');
        const err = document.createElement('div');
        err.className = 'set-err';
        err.id = `setting-${s.key}-error`;
        err.setAttribute('role', 'alert');
        err.hidden = true;
        ta.setAttribute('aria-describedby', err.id);
        const previousError = invalidFields.get(s.key);
        if (previousError) {
          ta.value = previousError.text;
          ta.setAttribute('aria-invalid', 'true');
          err.hidden = false;
          err.textContent = previousError.message;
        }
        const parseValue = (text, line) => {
          if (shape === 'number') {
            if (!/^-?\d+(\.\d+)?$/.test(text)) throw new Error(t('settings.error.lineNumber', { line }));
            return Number(text);
          }
          if (shape === 'object') {
            if (!text.startsWith('{') && !text.startsWith('[')) throw new Error(t('settings.error.lineObject', { line }));
            try { return JSON.parse(text); }
            catch { throw new Error(t('settings.error.lineIncomplete', { line })); }
          }
          return text;
        };
        const parse = text => {
          if (shape === 'array') {
            let value;
            try { value = JSON.parse(text); }
            catch { throw new Error(t('settings.error.jsonArray')); }
            if (!Array.isArray(value)) throw new Error(t('settings.error.jsonArray'));
            return value.length ? value : undefined;
          }
          const out = {};
          for (const [index, line] of text.split('\n').entries()) {
            const value = line.trim();
            if (!value) continue;
            const at = value.indexOf('=');
            if (at <= 0) throw new Error(t('settings.error.missingEquals', { line: index + 1 }));
            const name = value.slice(0, at).trim();
            const rawValue = value.slice(at + 1).trim();
            if (!name || !rawValue) throw new Error(t('settings.error.partialKeyValue', { line: index + 1 }));
            out[name] = parseValue(rawValue, index + 1);
          }
          return Object.keys(out).length ? out : undefined;
        };
        ta.onchange = () => {
          ta.removeAttribute('aria-invalid');
          invalidFields.delete(s.key);
          const text = ta.value.trim();
          if (!text) { err.hidden = true; return set(undefined); }
          try {
            const value = parse(text);
            err.hidden = true;
            set(value);
          } catch (e) {
            invalidFields.set(s.key, {text:ta.value, message:e.message});
            ta.setAttribute('aria-invalid', 'true');
            err.hidden = false;
            err.textContent = e.message;
            onValidationChange();
          }
        };
        const box = document.createElement('div');
        box.className = 'stack';
        box.append(guidedField(s, ta), err);
        return box;
      }

      default: {
        const inp = document.createElement('input');
        inp.type = 'text';
        inp.className = 'txt' + (s.type === 'path' ? ' mono' : '');
        inp.spellcheck = false;
        inp.autocomplete = 'off';
        if (!s.desc && !s.example) inp.placeholder = t('ui.notSet');
        inp.setAttribute('aria-label', s.label);
        inp.value = v === undefined ? '' : String(v);
        if (s.key === 'defaultModel') {
          const encode = (provider, id) => JSON.stringify([provider || '', id || '']);
          const cur = draft.defaultProvider || draft.defaultModel ? encode(draft.defaultProvider, draft.defaultModel) : '';
          const items = getModels().map(m => ({ value:encode(m.provider,m.id), text:`${m.providerName || m.provider} / ${pretty(m)}` }));
          if (cur && !items.some(option => option.value === cur)) {
            items.unshift({ value:cur, text:[draft.defaultProvider, draft.defaultModel].filter(Boolean).join(' / ') + t('settings.unavailableSuffix') });
          }
          return mkSelect({
            label: s.label,
            options: [{ value:'', text:t('settings.autoModel') }, ...items],
            value:cur,
            onChange: val => {
              const [provider, model] = val ? JSON.parse(val) : [];
              draft.defaultProvider = norm(provider);
              set(model);
            },
          });
        }
        inp.onchange = () => set(inp.value.trim());
        if (s.key === 'shellPath') { inp.placeholder = s.example; return inp; }
        return guidedField(s, inp);
      }
    }
  }

  function buildRow(s, rebuildAll) {
    const inline = ['switch', 'number', 'model', 'provider', 'select'].includes(s.type);
    const description = ['list', 'json', 'text', 'path', 'tools'].includes(s.type) ? undefined : s.desc;
    const { item, head, label, control: ctl } = ui.components.field(s.label, { inline, description });
    const owner = t(s.owner === 'pi' ? (s.globalOnly ? 'settings.scope.piGlobal' : 'settings.scope.pi') : 'settings.scope.piweb');
    const scopeNote = s.workspaceOverride ? t('settings.scope.workspaceOverride', {owner}) : owner;
    const timing = t(s.view ? 'settings.apply.immediate' : s.workspaceOverride ? 'settings.apply.nextTurn' : 'settings.apply.pi');
    const copy = ui.element('div', 'settings-row-copy');
    copy.append(label, ui.element('div', 'set-note', scopeNote + ' · ' + timing));
    if (inline) {
      const desc = item.querySelector('.set-desc');
      if (desc) copy.append(desc);
      item.classList.add('settings-inline-row');
    }
    head.prepend(copy);
    item.dataset.key = s.key;

    const rebuild = () => {
      const draft = getDraft();
      draft[s.key] = norm(draft[s.key]);
      const restoreFocus = ctl.contains(document.activeElement);
      ctl.innerHTML = '';
      ctl.appendChild(control(s, rebuild));
      if (restoreFocus) {
        (ctl.querySelector('[role="radio"][tabindex="0"]') || ctl.querySelector('button,input,textarea'))?.focus({ preventScroll: true });
      }
      rebuildAll();
    };

    ctl.appendChild(control(s, rebuild));
    return item;
  }

  return Object.freeze({ buildRow, isSet });
}
