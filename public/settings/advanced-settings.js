import { apiAcknowledged, expectApiJson } from '../core/api-json.js';
import { t } from '../../shared/i18n.js';
import { confirmSettingsDiscard } from './settings-drafts.js';
import { advancedGroups } from './settings-presentation.js';
import { restoreFocus } from '../core/overlay.js';

const route = '/api/settings/advanced';
const scopes = ['all', 'model', 'conversation', 'network', 'resources', 'view'];
const groupLabel = group => t('settings.advanced.group.' + group);
const optionLabel = value => t('settings.advanced.option.' + String(value));
const validSnapshot = value => Array.isArray(value.fields) && !!value.values && !!value.resetValues && !!value.resetGroups;

const lineFields = new Map([
  ['modelThinkingLevels', value => value],
  ['thinkingBudgets', value => {
    const number = Number(value);
    if (!Number.isSafeInteger(number) || number < 0) throw new Error();
    return number;
  }],
  ['compaction.modelOverrides', value => JSON.parse(value)],
]);

function display(value, {key, type}) {
  if (value === null || value === undefined) return '';
  if (type === 'json') {
    if (lineFields.has(key) && typeof value === 'object' && !Array.isArray(value)) {
      return Object.entries(value).map(([name, setting]) => name + '=' +
        (typeof setting === 'string' ? setting : JSON.stringify(setting))).join('\n');
    }
    return JSON.stringify(value, null, 2);
  }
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
    case 'json': {
      const parseLine = lineFields.get(spec.key);
      if (!parseLine || value.trimStart().startsWith('{')) return JSON.parse(value);
      const pairs = value.split(/\r?\n/).map(line => line.trim()).filter(Boolean).map(line => {
        const separator = line.indexOf('=');
        const name = line.slice(0, separator).trim();
        const setting = line.slice(separator + 1).trim();
        if (separator < 1 || !name || !setting) throw new Error();
        return [name, parseLine(setting)];
      });
      return Object.fromEntries(pairs);
    }
    case 'list': return value.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
    default: return value;
  }
}

export function createAdvancedSettings({ui, request, queuePreference, onReset, sections, onLayoutChange, onLocate}) {
  const c = ui.components;
  const form = ui.element('form');
  form.id = 'system-advanced-settings';
  form.hidden = true;
  const footer = ui.element('div');
  const actions = ui.element('div', 'ui-edit-footer settings-advanced-actions');
  const state = c.notice();
  state.tabIndex = -1;
  const searchScope = ui.element('p', 'ui-notice settings-advanced-scope', t('settings.advanced.searchSaveScope'));
  searchScope.hidden = true;
  footer.append(actions);
  const pending = ui.element('p', 'set-note settings-advanced-pending');
  pending.setAttribute('role', 'status');
  const discard = c.button(t('settings.discardConflicts'), { onClick:() => void discardConflicts() });
  discard.hidden = true;
  const failure = c.notice('', {tone:'error'});
  failure.classList.add('settings-advanced-feedback');
  failure.tabIndex = -1;
  const locate = c.button(t('settings.advanced.showInvalid'), {onClick:() => {
    if (invalidKey) void onLocate(invalidKey);
  }});
  locate.hidden = true;
  const reload = c.button(t('settings.advanced.reload'), {onClick:() => void load(true)});
  reload.hidden = true;
  const save = c.button(t('settings.saveAdvancedCount', {n:0}), {kind:'primary', disabled:true, type:'submit', touch:true});
  save.setAttribute('form', form.id);
  const scope = c.select({label:t('settings.advanced.resetScope'),
    options:scopes.map(value => ({value, text:groupLabel(value)}))});
  const reset = c.button(t('settings.advanced.reset'), {kind:'danger', onClick:() => void restore()});
  const {item:resetRow} = c.field(t('settings.advanced.resetScope'), {inline:true, control:c.toolbar(scope, reset)});
  resetRow.classList.add('settings-inline-row');
  const resetStatus = ui.element('p', 'set-desc settings-reset-status');
  resetStatus.setAttribute('role', 'status');
  const resetList = ui.element('ul', 'settings-reset-list');
  resetRow.append(resetStatus, resetList, pending, discard);
  sections.get('reset').rows.append(resetRow);
  ui.enhanceSelect(scope);
  scope.addEventListener('change', sync);
  actions.append(form, searchScope, state, c.toolbar(locate, reload, save));

  let snapshot, reading, saving = false, confirming = false, invalidKey = null, completion = '';
  let conflicts = [];
  const entries = new Map();
  const changed = entry => entry.input.value !== entry.start || entry.clear;
  const dirtyLabels = () => [...entries].filter(([, entry]) => changed(entry))
    .map(([key]) => t('settings.' + key + '.label'));
  const isBusy = () => saving || confirming;

  function resetTargets() {
    const keys = snapshot?.resetGroups[scope.value] ?? [];
    return keys.filter(key => {
      const entry = entries.get(key);
      return snapshot.resetValues[key] != null || (entry && changed(entry));
    });
  }

  function updateResetList(affected) {
    resetStatus.textContent = t(affected.length ? 'settings.resetAffected' : 'settings.resetNone', {n:affected.length});
    resetList.replaceChildren(...affected.map(key => {
      const label = 'settings.' + key + '.label';
      const value = t(label);
      return ui.element('li', '', value === label ? key : value);
    }));
    resetList.hidden = !affected.length;
  }

  function sync() {
    const busy = !!reading || saving || confirming;
    const changes = [...entries.values()].filter(changed).length;
    save.disabled = busy || !changes;
    save.setAttribute('aria-busy', String(saving));
    save.textContent = t('settings.saveAdvancedCount', {n:changes});
    const text = reading ? t('common.loading') : saving ? t('settings.saving') : changes ? t('settings.unsavedDraft') : completion;
    if (state.textContent !== text) state.textContent = text;
    state.hidden = !text;
    locate.hidden = !invalidKey;
    locate.disabled = busy;
    reload.disabled = busy;
    discard.disabled = busy;
    const targets = resetTargets();
    scope.disabled = busy || !snapshot;
    reset.disabled = scope.disabled || !targets.length;
    updateResetList(targets);
    for (const entry of entries.values()) {
      entry.input.disabled = busy;
      if (entry.stepped) for (const control of entry.stepped.querySelectorAll('button,input')) control.toggleAttribute('disabled', busy);
      entry.segment?.setDisabled(busy);
      if (entry.toggle) entry.toggle.disabled = busy;
      if (entry.clearButton) {
        entry.clearButton.hidden = !entry.explicit && !entry.input.value;
        entry.clearButton.disabled = busy || entry.clear;
      }
    }
    for (const {rows} of sections.values()) ui.syncSelects(rows);
  }

  function render(value, drafts = new Map()) {
    snapshot = value;
    showPending(value.pending);
    for (const {item} of entries.values()) item.remove();
    entries.clear();
    const fields = new Map(value.fields.map(spec => [spec.key, spec]));
    for (const [group, keys] of Object.entries(advancedGroups)) {
      const {rows} = sections.get(group);
      for (const key of keys) {
        const spec = fields.get(key);
        if (!spec) continue;
        const label = t('settings.' + key + '.label');
        const hintKey = 'settings.' + key + '.hint';
        const hint = t(hintKey);
        const choices = spec.type === 'select' ? spec.options : spec.type === 'switch' ? [true, false] : null;
        const labelOption = option => {
          const keyForOption = `settings.${key}.labels.${option}`;
          const localized = t(keyForOption);
          return localized === keyForOption ? optionLabel(option) : localized;
        };
        const raw = value.values[key];
        const multiline = ['json', 'list'].includes(spec.type);
        const defaultLabel = spec.default === undefined ? t('resources.inherit') :
          t('settings.advanced.inherited', {value:choices ? labelOption(spec.default) : spec.default});
        const input = choices ? c.select({label, options:[
          {value:'', text:defaultLabel},
          ...choices.map(option => ({value:String(option), text:labelOption(option)})),
        ]}) : c.input({label, multiline,
          placeholder:spec.type === 'timeout' ? t('settings.advanced.timeoutInput') : defaultLabel});
        input.setAttribute('form', form.id);
        if (input instanceof HTMLTextAreaElement) {
          input.classList.add('mono');
          input.rows = spec.type === 'json' ? 4 : 3;
          input.spellcheck = false;
        }
        if (input instanceof HTMLInputElement && spec.type === 'number') {
          input.inputMode = 'numeric';
        }
        input.value = raw?.invalidParent ? '' : display(raw, spec);
        const malformed = raw?.invalidParent || (raw !== null && (choices ? !choices.includes(raw) :
          spec.type === 'list' ? !Array.isArray(raw) || raw.some(entry => typeof entry !== 'string') :
          spec.type === 'number' ? typeof raw !== 'number' :
          spec.type === 'timeout' ? typeof raw !== 'number' && raw !== 'disabled' : false));
        const descKey = 'settings.' + key + '.desc';
        const oldDescription = t(descKey);
        const description = oldDescription !== descKey ? oldDescription : hint === hintKey ? '' : hint;
        const exampleKey = 'settings.' + key + '.example';
        const example = t(exampleKey) === exampleKey ? '' : t(exampleKey);
        const useSegment = spec.type === 'select' && choices.length <= 3 && choices.every(choice => labelOption(choice).length <= 12);
        const segment = useSegment ? c.segmented({label,
          options:choices.map(choice => ({value:String(choice), text:labelOption(choice)})),
          value:input.value || String(spec.default), onChange:next => {
            input.value = next;
            input.dispatchEvent(new Event('input'));
          },
        }) : null;
        const toggle = spec.type === 'switch' ? c.toggle({label, checked:(raw ?? spec.default) === true,
          onChange:checked => {
            input.value = String(checked);
            input.dispatchEvent(new Event('input'));
          },
        }) : null;
        const stepped = spec.type === 'number' ? c.stepper({label, value:raw ?? spec.default, min:0, max:spec.max,
          step:key.endsWith('Tokens') ? 1024 : 1, fallback:spec.default,
        }) : null;
        const numberInput = stepped?.querySelector('input');
        if (numberInput) {
          numberInput.setAttribute('form', form.id);
          numberInput.placeholder = t('ui.notSet');
          stepped.addEventListener('input', () => {
            input.value = numberInput.value;
            input.dispatchEvent(new Event('input'));
          });
        }
        const editable = input instanceof HTMLTextAreaElement || input instanceof HTMLInputElement;
        const multilineGuide = editable && !stepped && spec.type !== 'timeout' && (description || example);
        if (multilineGuide) input.placeholder = '';
        const control = segment || toggle || stepped || (multilineGuide
          ? c.guidedField(input, {id:'setting-' + key + '-hint', hint:description, example, control:input}) : input);
        const inline = !!choices || !!stepped || spec.type === 'timeout';
        const {item, head, label:labelNode, control:controls} = c.field(label, {control, inline});
        if (inline) item.classList.add('settings-inline-row');
        if (!multilineGuide && description) {
          const copy = ui.element('div', 'settings-row-copy');
          copy.append(labelNode, ui.element('div', 'set-desc', description));
          head.prepend(copy);
        }
        item.dataset.settingDescription = description;
        if (key === 'extensions') item.dataset.settingAliases = t('settings.extensions.pathAlias');
        if (example) item.dataset.settingExample = example;
        item.dataset.settingKey = key;
        item.dataset.settingSearchable = '';
        const draft = drafts.get(key);
        const entry = {spec, input, item, start:input.value, base:draft ? draft.base : raw,
          explicit:raw !== null && raw !== undefined, clear:!!draft?.clear, clearButton:null, segment, toggle, stepped, numberInput};
        if (draft) {
          input.value = draft.value;
          segment?.setValue(input.value || String(spec.default));
          toggle?.setChecked((input.value || String(spec.default)) === 'true');
          if (numberInput) numberInput.value = input.value || String(spec.default ?? '');
        }
        entries.set(key, entry);
        if (choices && !segment && !toggle && input instanceof HTMLSelectElement) ui.enhanceSelect(input);
        if (malformed) item.append(ui.element('p', 'set-err', t('settings.advanced.malformed')));
        if (Object.hasOwn(value.projectValues ?? {}, key)) {
          const effective = value.projectValues[key];
          const shown = choices?.includes(effective) ? labelOption(effective)
            : typeof effective === 'object' ? JSON.stringify(effective) : String(effective);
          item.append(ui.element('p', 'set-desc', t('settings.advanced.projectValue', {value:shown})));
        }
        if ((raw !== null || segment || toggle) && (!choices || malformed || segment || toggle)) {
          entry.clearButton = c.button(t('resources.inherit'), {onClick:() => {
            input.value = '';
            segment?.setValue(String(spec.default));
            toggle?.setChecked(spec.default === true);
            if (numberInput) numberInput.value = String(spec.default ?? '');
            entry.clear = true;
            completion = '';
            if (invalidKey === key) reportError();
            sync();
          }});
          entry.clearButton.classList.add('settings-inherit');
          if (inline) controls.append(entry.clearButton);
          else item.append(entry.clearButton);
        }
        input.oninput = input.onchange = () => {
          entry.clear = false;
          input.removeAttribute('aria-invalid');
          numberInput?.removeAttribute('aria-invalid');
          completion = '';
          if (invalidKey === key) reportError();
          sync();
        };
        rows.append(item);
      }
    }
    onLayoutChange();
  }

  function showPending(state) {
    conflicts = state?.conflicts ?? [];
    discard.hidden = !conflicts.length;
    pending.textContent = !state?.keys?.length ? '' : conflicts.length
      ? t('settings.pendingConflict', {keys:conflicts.join(', ')})
      : t(state.failed ? 'settings.pendingFailed' : 'settings.pending');
  }

  async function discardConflicts() {
    if (!snapshot || !conflicts.length || isBusy()) return;
    const keys = [...conflicts];
    confirming = true;
    sync();
    try {
      if (!await confirmSettingsDiscard(ui, draftLabelsFor(keys), {closing:false})) return;
      const base = Object.fromEntries(keys.map(key => [key, snapshot.resetValues[key]]));
      await write({discard:keys, base}, draftsOutside(keys));
    } finally { confirming = false; sync(); }
  }

  function draftLabelsFor(keys) {
    return keys.filter(key => entries.has(key) && changed(entries.get(key)))
      .map(key => t('settings.' + key + '.label'));
  }

  function draftsOutside(keys) {
    return new Map([...entries].filter(([key, entry]) => !keys.includes(key) && changed(entry))
      .map(([key, {input, clear, base}]) => [key, {value:input.value, clear, base}]));
  }

  function reportError(message = '', key = null) {
    failure.textContent = message;
    failure.hidden = !message;
    invalidKey = key;
  }

  async function load(force = false) {
    if (reading) return reading;
    if (saving || confirming || (snapshot && !force)) return;
    if (force) {
      confirming = true;
      sync();
      try { if (!await confirmSettingsDiscard(ui, dirtyLabels(), {closing:false})) return; }
      finally { confirming = false; sync(); }
    }
    const hadFocus = document.activeElement === reload;
    completion = '';
    reportError();
    reload.hidden = true;
    reading = request(route).then(response => expectApiJson(response, {validate:validSnapshot})).then(value => {
      render(value);
      if (force) completion = t('settings.advanced.reloaded');
    }).catch(error => {
      reportError(error.message);
      reload.hidden = false;
    }).finally(() => {
      reading = null;
      sync();
      if (hadFocus && document.activeElement === document.body) restoreFocus(reload.hidden ? state : reload);
    });
    sync();
    return reading;
  }

  async function write(payload, drafts = new Map()) {
    const hadFocus = actions.contains(document.activeElement);
    saving = true;
    completion = '';
    reportError();
    reload.hidden = true;
    sync();
    try {
      const value = await queuePreference(async () => expectApiJson(await request(route, {
        method:'POST', headers:{'content-type':'application/json'}, body:JSON.stringify(payload),
      }), {validate:result => apiAcknowledged(result) && validSnapshot(result)}));
      render(value, drafts);
      const pending = value.pending;
      const hasPending = !!pending?.keys?.length;
      const pendingIssue = !!pending?.conflicts?.length || !!pending?.failed;
      completion = pending?.conflicts?.length ? t('settings.pendingConflict', {keys:pending.conflicts.join(', ')})
        : t(pending?.failed ? 'settings.pendingFailed' : hasPending ? 'settings.piPending'
          : payload.reset ? 'settings.advanced.resetDone' : 'settings.advanced.saved');
      ui.showNotice(completion, {level:pendingIssue ? 'error' : hasPending ? 'notice' : 'success'});
      if (payload.reset) void onReset();
    } catch (error) {
      reportError(error.message);
      reload.hidden = error.status !== 409;
    } finally {
      saving = false;
      sync();
      if (hadFocus && document.activeElement === document.body) restoreFocus(failure.hidden ? state : failure);
    }
  }

  form.noValidate = true;
  form.onsubmit = event => {
    event.preventDefault();
    if (save.disabled) return;
    const patch = {};
    for (const [key, {spec, input, start, clear, numberInput}] of entries) {
      if (input.value === start && !clear) continue;
      try { patch[key] = clear ? null : parse(spec, input.value); }
      catch {
        reportError(t('settings.error.invalidField', {key:t('settings.' + key + '.label')}), key);
        const control = numberInput || input;
        control.setAttribute('aria-invalid', 'true');
        sync();
        if (!restoreFocus(control)) restoreFocus(failure);
        else control.scrollIntoView({block:'nearest'});
        return;
      }
    }
    const base = Object.fromEntries(Object.keys(patch).map(key => [key, entries.get(key).base]));
    void write({patch, base});
  };

  async function restore() {
    if (reset.disabled || !snapshot) return;
    const target = scope.value;
    confirming = true;
    sync();
    try {
      if (!await ui.confirmText(t('settings.advanced.resetConfirm', {scope:groupLabel(target)}), {
        title:t('settings.advanced.reset'), okText:t('settings.advanced.reset'), danger:true,
      })) return;
      const keys = snapshot.resetGroups[target] ?? [];
      if (await confirmSettingsDiscard(ui, draftLabelsFor(keys), {closing:false})) {
        const base = Object.fromEntries(keys.map(key => [key, snapshot.resetValues[key]]));
        await write({reset:target, base}, draftsOutside(keys));
      }
    } finally { confirming = false; sync(); }
  }

  return {load, footer, actions, feedback:failure, inSearch:visible => { searchScope.hidden = !visible; }, dirtyLabels, isBusy, showPending};
}
