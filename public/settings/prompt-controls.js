import {t} from '../../shared/i18n.js';
import {PiPromptRules} from '../../shared/prompt-rules.js';

const sourceLabels = {agent:'prompt.sourceAgent', parent:'prompt.sourceParent', project:'prompt.sourceProject',
  system:'prompt.system', role:'session.rolePrompt'};

function previewTextOf(preview) {
  if (typeof preview?.text === 'string') return preview.text;
  const sections = [preview?.base || {scope:'agent', content:t('prompt.nativeDefault')}, ...(preview?.append || []),
    ...(preview?.contextFiles || []).map(file => ({...file, scope:'project'}))];
  return sections.map(section => section.content).filter(Boolean).join('\n\n');
}

export function renderPromptPreview(ui, container, preview, dirty) {
  const nodes = [];
  if (dirty) nodes.push(ui.element('p', 'set-note', t('prompt.unsavedPreview')));
  nodes.push(ui.element('p', 'set-note', t('prompt.previewRuntimeNote')),
    ui.element('pre', 'system-prompt-preview-text', previewTextOf(preview)));
  container.replaceChildren(...nodes);
}

export function showPromptPreview(ui, panel, preview, dirty) {
  renderPromptPreview(ui, panel, preview, dirty);
  panel.hidden = false;
}

export function createPromptControls(ui, onChange, {enabledLabel = t('prompt.enabled'), enabledDescription = '', preserveExpanded = false} = {}) {
  const c = ui.components;
  const {input:enabled, control:enabledSwitch} = c.switch(enabledLabel);
  const enabledField = c.field(enabledLabel, {control:enabledSwitch, description:enabledDescription, inline:true}).item;
  if (enabledDescription) {
    const description = enabledField.querySelector('.set-desc');
    description.id = 'project-prompt-body-help';
    enabled.setAttribute('aria-describedby', description.id);
  }
  const append = c.input({label:t('prompt.addition'), multiline:true});
  append.maxLength = PiPromptRules.maxLength;
  append.rows = 3;
  const additionalField = c.field(t('prompt.addition'), {control:append}).item;
  const sources = ui.element('div', 'workspace-prompt-sources');
  const preview = ui.element('section', 'prompt-preview');
  preview.setAttribute('aria-label', t('prompt.preview'));
  preview.tabIndex = -1;
  preview.hidden = true;
  let fields = [];

  function change() { preview.hidden = true; onChange(); }
  enabled.onchange = change;
  append.oninput = change;
  const preference = value => value === 'inherit' ? null : value === 'on';
  const choices = () => fields.flatMap(({source, input}) => {
    const value = preference(input.value);
    return value === source.preference ? [] : [{path:source.path, enabled:value}];
  });

  function setSources(entries, preserve = false) {
    const pending = new Map(preserve ? choices().map(choice => [choice.path, choice.enabled]) : []);
    const expanded = new Set(preserveExpanded ? fields.filter(({details}) => details.open).map(({source}) => source.path) : []);
    fields = entries.map(source => {
      const value = pending.has(source.path) ? pending.get(source.path) : source.preference;
      const input = c.select({label:source.path, options:[
        {value:'inherit', text:t(source.defaultEnabled ? 'prompt.inheritOn' : 'prompt.inheritOff')},
        {value:'on', text:t('common.on')}, {value:'off', text:t('common.off')},
      ], onChange:change});
      input.value = value == null ? 'inherit' : value ? 'on' : 'off';
      const details = ui.element('details', 'prompt-source');
      details.open = expanded.has(source.path);
      const label = t(source.type === 'system' ? 'prompt.system' : source.type === 'append' ? 'resources.appendSource' : sourceLabels[source.scope]);
      const summary = ui.element('summary', '', label);
      summary.append(' ', ui.element('span', 'workspace-prompt-path', source.path));
      details.append(summary,
        ui.element('pre', 'prompt-source-content', source.content));
      const row = ui.element('div', 'set-item prompt-source-row');
      row.append(details, input);
      ui.enhanceSelect(input);
      return {source, input, row, details};
    });
    sources.replaceChildren(...fields.map(field => field.row));
    sources.hidden = !fields.length;
  }

  return {
    enabledField, additionalField, sources, preview, setSources,
    set(value, updateSources = true) {
      enabled.checked = value.enabled;
      append.value = value.append;
      preview.hidden = true;
      if (updateSources) setSources(value.sources);
    },
    sync(disabled) {
      enabled.disabled = append.disabled = disabled;
      for (const {input} of fields) input.disabled = disabled;
      ui.syncSelects(sources);
    },
    dirty:value => enabled.checked !== value.enabled || append.value !== value.append || choices().length > 0,
    data:() => ({enabled:enabled.checked, append:append.value, selections:choices()}),
    showPreview:(value, dirty) => showPromptPreview(ui, preview, value, dirty),
  };
}
