import assert from 'node:assert/strict';
import test from 'node:test';
import {createProjectPromptSettings} from '../public/settings/prompt-settings.js';
import {t} from '../shared/i18n.js';

class MockElement {
  constructor(tag, className = '', textContent = '') {
    Object.assign(this, {tag, className, textContent, dataset:{}, children:[], hidden:false});
    this.classList = {add:name => { this.className += ' ' + name; }};
  }
  append(...children) {
    for (const child of children) {
      if (child instanceof MockElement) child.parent = this;
      this.children.push(child);
    }
  }
  after(child) {
    child.parent.children = child.parent.children.filter(node => node !== child);
    const siblings = this.parent.children;
    siblings.splice(siblings.indexOf(this) + 1, 0, child);
    child.parent = this.parent;
  }
  replaceChildren(...children) { this.children = []; this.append(...children); }
  querySelector(selector) { return this.find(node => node.className.split(' ').includes(selector.slice(1))); }
  find(predicate) {
    if (predicate(this)) return this;
    for (const child of this.children) {
      const match = child instanceof MockElement && child.find(predicate);
      if (match) return match;
    }
  }
  setAttribute(name, value) { this[name] = value; }
  focus() { this.focused = true; }
}

const element = (...args) => new MockElement(...args);
function group(...children) {
  const wrapper = element('div');
  wrapper.append(...children);
  return wrapper;
}

test('project prompt preview, immediate inheritance and reset keep their save scopes', async () => {
  const notices = [], confirmations = [], writes = [];
  let accepted = false;
  const ui = {element, enhanceSelect() {}, syncSelects() {}, showNotice:message => notices.push(message),
    confirmText:async message => { confirmations.push(message); return accepted; }, components:{
      input:({label}) => Object.assign(element('textarea'), {label, value:''}),
      button:(label, {title, onClick, disabled} = {}) => Object.assign(element('button', '', label), {title, onClick, disabled}),
      select:({label, options, onChange}) => Object.assign(element('select'), {label, options, onChange}),
      segmented:({label, options, value, onChange, disabled = false}) => Object.assign(element('div', 'ui-segmented'), {
        label, options, value, onChange, disabled,
        setValue(next) { this.value = next; },
        setDisabled(next) { this.disabled = next; },
        setOptionText(optionValue, text) {
          const entry = this.options.find(item => item.value === optionValue);
          if (entry) entry.text = text;
        },
      }),
      switch:label => { const input = Object.assign(element('input'), {label}); return {input, control:group(input)}; },
      group, toolbar:group,
      field:(label, {control, description}) => ({item:group(element('span', '', label), control,
        element('p', 'set-desc', description))}),
    }};
  const original = {content:'existing', enabled:true, append:'', sources:[], editPath:'/config/prompts.json', exists:true, revision:'original'};
  let snapshot = original;
  let readParentAgents = true;
  const request = async (url, options) => {
    const preferences = url.startsWith('/api/workspace/settings?');
    const payload = options.body && JSON.parse(options.body);
    if (payload) writes.push(payload);
    if (preferences) {
      if (payload) readParentAgents = payload.readParentAgents;
      return Response.json({ok:true, readParentAgents, readParentAgentsDefault:true,
        readParentAgentsOverride:payload ? readParentAgents : null});
    }
    if (payload?.action === 'preview') return Response.json({ok:true, ...snapshot,
      preview:{base:null, append:[{scope:'project', content:payload.append}], contextFiles:[]}});
    if (payload?.action === 'save') snapshot = {...snapshot, ...payload, revision:'saved'};
    if (payload?.action === 'reset') snapshot = {...original, content:'', exists:false, revision:'reset'};
    return Response.json({ok:true, ...snapshot});
  };
  const editor = createProjectPromptSettings({ui, request, workspaceId:'example', workspaceDirectory:'/project',
    isActive:() => true, signal:new AbortController().signal});
  const [form] = editor.sections;
  const save = form.find(node => node.title === t('prompt.save'));
  const preview = form.find(node => node.title === t('prompt.preview'));
  const reset = form.find(node => node.textContent === t('workspace.resetPrompt'));
  const body = form.find(node => node.tag === 'textarea' && node.label === t('prompt.projectContent'));
  const enabled = form.find(node => node.tag === 'input' && node.label === t('prompt.projectEnabled'));
  const append = form.find(node => node.label === t('prompt.addition'));
  const override = form.find(node => node.label === t('settings.readParentAgents.label'));
  const panel = form.querySelector('.prompt-preview');
  const settled = () => new Promise(resolve => setImmediate(resolve));

  editor.show();
  await settled();
  assert.equal(save.disabled, true);
  assert.equal(body.value, 'existing');

  body.value = 'draft';
  body.oninput();
  enabled.checked = false;
  enabled.onchange();
  append.value = 'keep this addition';
  append.oninput();
  assert.equal(save.disabled, false);
  preview.onClick();
  await settled();
  const draft = {revision:'original', content:'draft', enabled:false, append:'keep this addition', selections:[]};
  assert.deepEqual(writes, [{action:'preview', ...draft}]);
  assert.equal(snapshot, original);
  assert.equal(panel.hidden, false);
  assert.equal(panel.focused, true);
  assert.ok(panel.find(node => node.textContent === t('prompt.unsavedPreview')));
  assert.equal(editor.dirty(), true);

  await override.onChange('off');
  await settled();
  assert.deepEqual(writes.at(-1), {readParentAgents:false});
  assert.equal(panel.hidden, true);
  editor.hide();
  editor.show();
  assert.equal(body.value, 'draft');
  assert.equal(append.value, 'keep this addition');
  assert.equal(enabled.checked, false);

  reset.onClick();
  await settled();
  assert.deepEqual(confirmations, [t('workspace.resetPromptConfirm')]);
  assert.equal(writes.length, 2);
  assert.equal(editor.dirty(), true);
  await form.onsubmit({preventDefault() {}});
  assert.deepEqual(writes.at(-1), {action:'save', ...draft});
  assert.equal(save.disabled, true);
  assert.deepEqual(notices, [t('prompt.saved')]);

  accepted = true;
  reset.onClick();
  await settled();
  assert.deepEqual(writes.at(-1), {action:'reset', revision:'saved'});
  assert.equal(readParentAgents, false);
  assert.equal(form.querySelector('.workspace-prompt-reset').hidden, true);
});
