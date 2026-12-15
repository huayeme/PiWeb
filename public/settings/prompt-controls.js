import {t} from '../../shared/i18n.js';
import {PiPromptRules} from '../../shared/prompt-rules.js';
import {restoreFocus} from '../core/overlay.js';

const sourceLabels = {agent:'prompt.sourceAgent', parent:'prompt.sourceParent', project:'prompt.sourceProject',
  system:'prompt.system', role:'session.rolePrompt'};
const sourceName = source => t(source.type === 'system' ? 'prompt.system'
  : source.type === 'append' ? 'resources.appendSource' : sourceLabels[source.scope]);

function setMessage(node, text) {
  if (node.textContent !== text) node.textContent = text;
  node.hidden = !text;
}

export function createPromptActionBar(ui, form, {onCancel, preview = null, saveLabel = t('common.save')}) {
  const c = ui.components;
  const root = ui.element('div', 'ui-edit-footer');
  const state = c.notice();
  const cancel = c.button(t('ui.cancel'), {touch:true, onClick:onCancel});
  const save = c.button(saveLabel, {kind:'primary', type:'submit', touch:true, disabled:true});
  save.setAttribute('form', form.id);
  root.append(state, c.toolbar(...(preview ? [preview] : []), cancel, save));
  return {root, save, cancel, setState:text => setMessage(state, text)};
}

// The view owns field layout and draft controls, not the scope's requests or revision.
export function createPromptEditor(ui, {scope, rows = Number(PiPromptRules.rows), sourceInfo = null,
  contentSearch = /** @type {DOMStringMap} */ ({}),
  reset = null, onReload = null, onChange, onPreview, inlinePreview = false}) {
  const c = ui.components;
  const root = ui.element('div', 'prompt-edit-pane');
  const range = ui.element('p', 'set-note prompt-edit-scope', scope);
  const status = c.notice();
  const error = c.notice('', {tone:'error'});
  error.tabIndex = -1;
  const reload = onReload ? c.button(t('common.retry'), {onClick:onReload}) : null;
  if (reload) reload.hidden = true;
  const skeleton = ui.element('div', 'ui-skeleton prompt-editor-skeleton');
  skeleton.setAttribute('aria-hidden', 'true');
  for (let row = 0; row < 4; row++) skeleton.append(ui.element('span', 'ui-skeleton-bar'));
  skeleton.hidden = true;

  const fields = ui.element('div', 'prompt-edit-fields');
  fields.hidden = true;
  const {input:enabled, control:toggle} = c.switch(t('prompt.enabled'));
  const enabledField = c.field(t('prompt.enabled'), {control:toggle, inline:true, associate:true, kind:'preference'}).item;
  function textField(label, rows) {
    const input = c.input({multiline:true});
    input.rows = rows;
    input.maxLength = PiPromptRules.maxLength;
    input.spellcheck = false;
    const field = c.field(label, {control:input, associate:true, kind:'editor'}).item;
    return {input, field};
  }
  const {input:content, field:contentField} = textField(t('prompt.content'), rows);
  const {input:append, field:appendField} = textField(t('prompt.addition'), 3);
  Object.assign(content.dataset, contentSearch);
  content.classList.add('prompt-main-input');
  // Settings search can index these fields before the first read without focusing a hidden control.
  if (contentSearch.settingKey) {
    enabledField.dataset.settingSearchable = appendField.dataset.settingSearchable = '';
  }
  const sources = ui.element('div', 'prompt-source-list');
  const preview = ui.element('section', 'prompt-preview');
  preview.tabIndex = -1;
  preview.hidden = true;
  const previewButton = c.button(t('prompt.previewShort'), {title:t('prompt.preview'), onClick:onPreview, touch:true, disabled:true});
  const closePreview = c.iconButton(t('prompt.closePreview'), {icon:ui.icons.close, touch:true, onClick:() => {
    hidePreview();
    restoreFocus(previewButton);
  }});
  const previewHead = ui.element('div', 'prompt-preview-head');
  previewHead.append(ui.element('h4', 'prompt-sources-title', t('prompt.preview')), closePreview);
  preview.setAttribute('aria-label', t('prompt.preview'));
  const options = reset && c.button(reset.label, {kind:'danger', onClick:reset.run});
  if (options) {
    options.hidden = true;
    options.dataset.settingSearchable = '';
    options.dataset.settingLabel = reset.label;
  }

  fields.append(enabledField, contentField, appendField);
  if (sourceInfo) {
    const pane = ui.element('section', 'prompt-sources');
    pane.append(ui.element('h4', 'prompt-sources-title', t('prompt.currentSource')), sourceInfo, sources);
    fields.append(pane);
  }
  if (options) fields.append(options);
  if (inlinePreview) fields.append(previewButton);
  fields.append(preview);
  root.append(range, status, error);
  if (reload) root.append(reload);
  root.append(skeleton, fields);
  let sourceFields = [], locked = true;

  function hidePreview() { preview.hidden = true; }
  function change() { hidePreview(); onChange(); }
  enabled.onchange = change;
  append.oninput = content.oninput = change;
  const preference = value => value === 'inherit' ? null : value === 'on';
  const choices = () => sourceFields.flatMap(({source, input}) => {
    const value = preference(input.value);
    return value === source.preference ? [] : [{path:source.path, enabled:value}];
  });

  function setSources(entries, preserve = false) {
    if (!sourceInfo) return;
    const pending = new Map(preserve ? choices().map(choice => [choice.path, choice.enabled]) : []);
    sourceFields = entries.map(source => {
      const value = pending.has(source.path) ? pending.get(source.path) : source.preference;
      const input = c.select({label:source.path, options:[
        {value:'inherit', text:t(source.defaultEnabled ? 'prompt.inheritOn' : 'prompt.inheritOff')},
        {value:'on', text:t('common.on')}, {value:'off', text:t('common.off')},
      ], onChange:change});
      input.value = value == null ? 'inherit' : value ? 'on' : 'off';
      input.disabled = locked;
      const details = ui.element('details', 'prompt-source');
      details.append(ui.element('summary', '', sourceName(source) + ' · ' + source.path),
        ui.element('pre', 'prompt-source-content', source.content));
      const row = ui.element('div', 'prompt-source-row');
      row.append(input, details);
      return {source, input, row};
    });
    sources.replaceChildren(...sourceFields.map(field => field.row));
    if (!sourceFields.length) sources.append(ui.element('p', 'set-note', t('prompt.noSources')));
    hidePreview();
  }

  function showPreview(value, dirty, previousFocus) {
    const sections = [value.base || {scope:'agent', content:t('prompt.nativeDefault')}, ...value.append, ...value.contextFiles];
    preview.replaceChildren(previewHead);
    if (dirty) preview.append(ui.element('p', 'set-note', t('prompt.unsavedPreview')));
    const list = ui.element('ol', 'prompt-preview-list');
    for (const section of sections) {
      const details = ui.element('details', 'prompt-source');
      details.open = true;
      details.append(ui.element('summary', '', section.path || sourceName(section)),
        ui.element('pre', 'prompt-source-content', section.content));
      const item = ui.element('li');
      item.append(details);
      list.append(item);
    }
    preview.append(list);
    preview.hidden = false;
    if (document.activeElement === document.body || document.activeElement === previousFocus) preview.focus();
  }

  return {
    root, content, previewButton, reload, hidePreview, setSources, showPreview,
    setScope(text) { range.textContent = text; },
    setStatus:text => setMessage(status, text),
    setError(text, previousFocus = null) {
      setMessage(error, text);
      if (text && previousFocus && (document.activeElement === document.body || document.activeElement === previousFocus)) error.focus();
    },
    set(value, updateSources = true) {
      content.value = value.content;
      enabled.checked = value.enabled;
      append.value = value.append;
      if (updateSources) setSources(value.sources ?? []);
      hidePreview();
    },
    sync({ready, disabled, reading = false, previewing = false, canReset = false}) {
      locked = !ready || disabled;
      fields.hidden = !ready;
      skeleton.hidden = ready || !reading;
      content.disabled = enabled.disabled = append.disabled = previewButton.disabled = locked;
      previewButton.setAttribute('aria-busy', String(previewing));
      if (reload) reload.disabled = disabled;
      if (options) { options.hidden = !canReset; options.disabled = locked; }
      for (const {input} of sourceFields) input.disabled = locked;
    },
    valid:() => Math.max(content.value.length, append.value.length) <= PiPromptRules.maxLength,
    // Textarea values use LF even if the saved strings use CRLF.
    dirty:value => content.value !== value.content.replace(/\r\n?/g, '\n') || enabled.checked !== value.enabled ||
      append.value !== value.append.replace(/\r\n?/g, '\n') || choices().length > 0,
    data:() => ({content:content.value, enabled:enabled.checked, append:append.value, selections:choices()}),
  };
}
