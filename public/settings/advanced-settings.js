import { apiAcknowledged, expectApiJson } from '../core/api-json.js';
import { t } from '../../shared/i18n.js';

const route = '/api/settings/advanced';
const scopes = ['all', 'model', 'conversation', 'network', 'resources', 'view'];
const groupLabel = group => t('settings.advanced.group.' + group);
const optionLabel = value => t('settings.advanced.option.' + String(value));
const validSnapshot = value => Array.isArray(value.fields) && !!value.values && !!value.resetValues && !!value.resetGroups;

function display(value, type) {
  if (value === null || value === undefined) return '';
  if (type === 'json') return JSON.stringify(value, null, 2);
  if (type === 'list') return Array.isArray(value) && value.every(entry => typeof entry === 'string') ? value.join('\n') : '';
  return String(value);
}

function parse(spec, value) {
  if (value === '') return null;
  switch (spec.type) {
    case 'switch': return value === 'true';
    case 'number':
    case 'timeout': {
      if (spec.type === 'timeout' && value.trim() === 'disabled') return 'disabled';
      const count = value.trim() ? Number(value) : NaN;
      if (!Number.isSafeInteger(count) || count < 0 || count > spec.max) throw new Error();
      return count;
    }
    case 'json': return JSON.parse(value);
    case 'list': return value.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
    default: return value;
  }
}

export function createAdvancedSettings({ui, request, queuePreference, onReset}) {
  const c = ui.components;
  const section = c.section(t('settings.advanced.title'));
  section.classList.add('advanced-settings');
  const search = c.searchField({
    label:t('settings.advanced.search'), placeholder:t('settings.advanced.search'), onChange:filter,
  });
  const form = ui.element('form', 'advanced-settings-form');
  const groups = ui.element('div', 'advanced-settings-groups');
  const empty = ui.element('p', 'set-note', t('settings.advanced.noMatch'));
  empty.hidden = true;
  const feedback = ui.element('p', 'set-desc');
  feedback.setAttribute('role', 'status');
  const pending = ui.element('p', 'set-note');
  pending.setAttribute('role', 'status');
  const discard = c.button(t('settings.discardConflicts'), { onClick:() => void discardConflicts() });
  discard.hidden = true;
  const failure = ui.element('p', 'set-err');
  failure.setAttribute('role', 'alert');
  const reload = c.button(t('settings.advanced.reload'), {onClick:() => void load(true)});
  reload.hidden = true;
  const save = c.button(t('settings.advanced.save'), {kind:'primary', disabled:true, type:'submit'});
  const note = ui.element('p', 'set-note', t('settings.advanced.applies'));
  const resetSection = c.section(t('settings.advanced.reset'));
  const scope = c.select({label:t('settings.advanced.resetScope'),
    options:scopes.map(value => ({value, text:groupLabel(value)}))});
  const reset = c.button(t('settings.advanced.reset'), {kind:'danger', onClick:() => void restore()});
  reset.dataset.settingLabel = t('settings.advanced.reset');
  resetSection.append(ui.element('p', 'set-note', t('settings.advanced.resetNote')), c.toolbar(scope, reset));
  ui.enhanceSelect(scope);
  resetSection.hidden = true;
  const actions = c.toolbar(reload, save);
  actions.classList.add('ui-actions-end');
  form.append(search.root, groups, empty, failure, feedback, actions);
  section.append(note, pending, discard, form, resetSection);

  let snapshot, loading = false, saving = false, confirming = false;
  let conflicts = [];
  const entries = new Map();
  const dirty = () => [...entries.values()].some(entry => entry.input.value !== entry.start || entry.clear);

  function filter() {
    const query = search.input.value.trim().toLocaleLowerCase();
    for (const entry of entries.values()) entry.item.hidden = !entry.match.includes(query);
    for (const group of groups.children) group.toggleAttribute('hidden', !group.querySelector('.set-item:not([hidden])'));
    empty.hidden = !snapshot || ![...entries.values()].every(entry => entry.item.hidden);
  }

  function sync() {
    const busy = loading || saving || confirming;
    save.disabled = busy || !dirty();
    reload.disabled = busy;
    discard.disabled = busy;
    reset.disabled = scope.disabled = busy || !snapshot;
    for (const entry of entries.values()) {
      entry.input.disabled = busy;
      if (entry.clearButton) entry.clearButton.disabled = busy || entry.clear;
    }
    ui.syncSelects(section);
  }

  function render(value) {
    snapshot = value;
    showPending(value.pending);
    entries.clear();
    groups.replaceChildren();
    for (const group of scopes.slice(1, -1)) {
      const block = c.section(groupLabel(group));
      const rows = c.group();
      for (const spec of value.fields.filter(field => field.group === group)) {
        const key = spec.key, label = t('settings.' + key + '.label');
        const hintKey = 'settings.' + key + '.hint';
        const hint = t(hintKey);
        const choices = spec.type === 'select' ? spec.options : spec.type === 'switch' ? [true, false] : null;
        const raw = value.values[key];
        const multiline = ['json', 'list'].includes(spec.type);
        const defaultLabel = spec.default === undefined ? t('resources.inherit') :
          t('settings.advanced.inherited', {value:choices ? optionLabel(spec.default) : spec.default});
        const input = choices ? c.select({label, options:[
          {value:'', text:defaultLabel},
          ...choices.map(option => ({value:String(option), text:optionLabel(option)})),
        ]}) : c.input({label, multiline,
          placeholder:spec.type === 'timeout' ? t('settings.advanced.timeoutInput') : defaultLabel});
        if (input instanceof HTMLTextAreaElement) {
          input.rows = spec.type === 'json' ? 4 : 3;
          input.spellcheck = false;
        }
        if (input instanceof HTMLInputElement && spec.type === 'number') {
          input.inputMode = 'numeric';
        }
        input.value = raw?.invalidParent ? '' : display(raw, spec.type);
        const malformed = raw?.invalidParent || (raw !== null && (choices ? !choices.includes(raw) :
          spec.type === 'list' ? !Array.isArray(raw) || raw.some(entry => typeof entry !== 'string') :
          spec.type === 'number' ? typeof raw !== 'number' :
          spec.type === 'timeout' ? typeof raw !== 'number' && raw !== 'disabled' : false));
        const description = hint === hintKey ? '' : hint;
        const {item} = c.field(label, {control:input, inline:!!choices, description});
        const exampleKey = 'settings.' + key + '.example';
        const example = t(exampleKey);
        if (example !== exampleKey) item.dataset.settingExample = example;
        item.dataset.settingKey = key;
        item.dataset.settingSearchable = '';
        const entry = {spec, input, item, start:input.value, clear:false, clearButton:null,
          match:`${label} ${key} ${description} ${item.dataset.settingExample || ''} ${groupLabel(group)}`.toLocaleLowerCase()};
        entries.set(key, entry);
        if (choices) ui.enhanceSelect(input);
        if (malformed) item.append(ui.element('p', 'set-err', t('settings.advanced.malformed')));
        if (Object.hasOwn(value.projectValues ?? {}, key)) {
          const effective = value.projectValues[key];
          const shown = choices?.includes(effective) ? optionLabel(effective)
            : typeof effective === 'object' ? JSON.stringify(effective) : String(effective);
          item.append(ui.element('p', 'set-desc', t('settings.advanced.projectValue', {value:shown})));
        }
        if (raw !== null && (!choices || malformed)) {
          entry.clearButton = c.button(t('resources.inherit'), {onClick:() => {
            input.value = '';
            entry.clear = true;
            sync();
          }});
          item.append(c.toolbar(entry.clearButton));
        }
        input.oninput = input.onchange = () => {
          entry.clear = false;
          input.removeAttribute('aria-invalid');
          sync();
        };
        rows.append(item);
      }
      block.append(rows);
      groups.append(block);
    }
    resetSection.hidden = false;
    filter();
  }

  function showPending(state) {
    conflicts = state?.conflicts ?? [];
    discard.hidden = !conflicts.length;
    pending.textContent = !state?.keys?.length ? '' : state.conflicts.length
      ? t('settings.pendingConflict', {keys:state.conflicts.join(', ')})
      : t(state.failed ? 'settings.pendingFailed' : 'settings.pending');
  }

  async function discardConflicts() {
    if (!snapshot || !conflicts.length || !await confirmDiscard()) return;
    const keys = [...conflicts];
    const base = Object.fromEntries(keys.map(key => [key, snapshot.resetValues[key]]));
    await write({discard:keys, base});
  }

  async function confirmDiscard() {
    return !dirty() || await ui.confirmText(t('settings.advanced.discard'), {
      title:t('custom.discardTitle'), okText:t('prompt.discard'), danger:true,
    });
  }

  async function load(force = false) {
    if (loading || saving || confirming || (snapshot && !force)) return;
    if (force) {
      confirming = true;
      sync();
      try { if (!await confirmDiscard()) return; }
      finally { confirming = false; sync(); }
    }
    loading = true;
    failure.textContent = '';
    reload.hidden = true;
    feedback.textContent = t('common.loading');
    sync();
    try {
      render(await expectApiJson(await request(route), {validate:validSnapshot}));
      feedback.textContent = '';
    } catch (error) {
      failure.textContent = error.message;
      reload.hidden = false;
      feedback.textContent = '';
    } finally { loading = false; sync(); }
  }

  async function write(payload) {
    saving = true;
    feedback.textContent = '';
    failure.textContent = '';
    reload.hidden = true;
    sync();
    try {
      const value = await queuePreference(async () => expectApiJson(await request(route, {
        method:'POST', headers:{'content-type':'application/json'}, body:JSON.stringify(payload),
      }), {validate:result => apiAcknowledged(result) && validSnapshot(result)}));
      render(value);
      feedback.textContent = value.pending?.keys?.length ? '' : t(payload.reset ? 'settings.advanced.resetDone' : 'settings.advanced.saved');
      if (payload.reset) void onReset();
    } catch (error) {
      failure.textContent = error.message;
      reload.hidden = error.status !== 409;
    } finally { saving = false; sync(); }
  }

  form.noValidate = true;
  form.onsubmit = event => {
    event.preventDefault();
    if (save.disabled) return;
    const patch = {};
    for (const [key, {spec, input, start, clear}] of entries) {
      if (input.value === start && !clear) continue;
      try { patch[key] = clear ? null : parse(spec, input.value); }
      catch {
        failure.textContent = t('settings.error.invalidField', {key:t('settings.' + key + '.label')});
        input.setAttribute('aria-invalid', 'true');
        if (!input.closest('[hidden]')) input.focus();
        return;
      }
    }
    const base = Object.fromEntries(Object.keys(patch).map(key => [key, snapshot.values[key]]));
    void write({patch, base});
  };

  async function restore() {
    if (reset.disabled) return;
    const target = scope.value;
    confirming = true;
    sync();
    try {
      if (!await ui.confirmText(t('settings.advanced.resetConfirm', {scope:groupLabel(target)}), {
        title:t('settings.advanced.reset'), okText:t('settings.advanced.reset'), danger:true,
      })) return;
      if (await confirmDiscard()) {
        const base = Object.fromEntries(snapshot.resetGroups[target].map(key => [key, snapshot.resetValues[key]]));
        await write({reset:target, base});
      }
    } finally { confirming = false; sync(); }
  }

  return {section, load, dirty, showPending, setSearch(term) {
    search.input.value = term;
    search.input.dispatchEvent(new Event('input', {bubbles:true}));
  }, async canClose() {
    if (loading || saving || confirming) return false;
    confirming = true;
    try { return await confirmDiscard(); }
    finally { confirming = false; }
  }};
}
