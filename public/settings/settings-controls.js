import { t } from '../../shared/i18n.js';

export const isEmpty = v => v === undefined || v === null || v === '' || (Array.isArray(v) && v.length === 0);
export const norm = v => (isEmpty(v) ? undefined : v);
export const sameV = (a, b) => JSON.stringify(norm(a) ?? null) === JSON.stringify(norm(b) ?? null);

export function createSettingsControls({ ui, getSet, getDraft, getModels, onProviderChange }) {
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
          return ui.components.chips({
            label: s.label,
            options: setObj.toolChoices || [],
            values: norm(draft[s.key]) || [],
            onChange: set,
          });
        }
        const ta = document.createElement('textarea');
        ta.className = 'ta mono';
        ta.rows = 3;
        ta.spellcheck = false;
        ta.setAttribute('aria-label', s.label);
        ta.value = (norm(draft[s.key]) || []).join('\n');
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
          const text = ta.value.trim();
          if (!text) { err.hidden = true; return set(undefined); }
          try {
            const value = parse(text);
            err.hidden = true;
            set(value);
          } catch (e) {
            ta.setAttribute('aria-invalid', 'true');
            err.hidden = false;
            err.textContent = e.message;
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
        if (s.type === 'model' || s.type === 'provider') {
          const cur = v === undefined ? '' : String(v);
          const items = [];
          if (s.type === 'provider') {
            const providers = new Map(getModels().filter(m => m.provider).map(m => [m.provider, m.providerName || m.provider]));
            if (cur && !providers.has(cur)) items.push({ value: cur, text: cur });
            for (const [value, text] of providers) items.push({ value, text });
          } else {
            const want = norm(draft.defaultProvider);
            let ms = getModels().filter(m => m.id);
            if (want) ms = ms.filter(m => m.provider === want);
            if (!ms.length) ms = getModels().filter(m => m.id);
            for (const m of ms) if (!items.some(o => o.value === m.id)) items.push({ value: m.id, text: pretty(m) });
            if (cur && !items.some(o => o.value === cur)) items.unshift({ value: cur, text: cur + t('settings.unavailableSuffix') });
          }
          return mkSelect({
            label: s.label,
            options: [{ value: undefined, text: s.key === 'defaultProvider' ? t('settings.autoProvider') : t('settings.autoModel') }, ...items],
            value: v === undefined ? undefined : cur,
            onChange: val => {
              set(typeof val === 'string' ? val.trim() : val);
              if (s.type === 'provider') onProviderChange?.();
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
    const description = ['list', 'json', 'text', 'path'].includes(s.type) ? undefined : s.desc;
    const { item, head, label, control: ctl } = ui.components.field(s.label, { inline, description });
    const owner = t(s.owner === 'pi' ? 'settings.scope.pi' : 'settings.scope.piweb');
    const scopeNote = s.workspaceOverride ? t('settings.scope.workspaceOverride', {owner}) : owner;
    const copy = ui.element('div', 'settings-row-copy');
    copy.append(label, ui.element('div', 'set-note', scopeNote));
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
