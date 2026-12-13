import { expectApiJson } from '../core/api-json.js';
import { t } from '../../shared/i18n.js';

const kinds = ['tools', 'extensions', 'skills'];
const toolDescriptions = new Map([
  ['read', 'agentSettings.read'], ['bash', 'agentSettings.bash'], ['edit', 'agentSettings.edit'],
  ['write', 'agentSettings.write'], ['powershell', 'agentSettings.powershell'],
  ['grep', 'agentSettings.grep'], ['find', 'agentSettings.find'], ['ls', 'agentSettings.ls'],
]);
const validSettings = data => kinds.every(kind => Array.isArray(data[kind]) && data[kind].every(item =>
  typeof item?.name === 'string' && typeof item.enabled === 'boolean' &&
  (kind === 'tools' || (typeof item.path === 'string' && ['project', 'user'].includes(item.scope) &&
    (item.loaded === null || typeof item.loaded === 'boolean')))));

export function createAgentSettings({ ui, request, currentWorkspaceId, status }) {
  const { button, field, group, section } = ui.components;
  const { element } = ui;
  const lists = kinds.map(kind => {
    const block = section(t('agentSettings.' + kind));
    const rows = group();
    if (kind !== 'skills') block.append(element('p', 'set-note agent-settings-note',
      t(kind === 'tools' ? 'agentSettings.toolsNote' : 'agentSettings.resourcesNote')));
    block.append(rows);
    return { kind, block, rows };
  });
  const feedback = element('div', 'agent-settings-feedback');
  const message = element('p');
  const retry = button(t('common.retry'), { onClick: () => void refresh() });
  feedback.append(message, retry);

  let visible = false, scope = null, reader = null, writing = false, refreshAfterWrite = false;
  const switches = new Map();
  const isCurrent = target => target === scope && target.workspaceId === currentWorkspaceId();

  function showFeedback(text = '', error = false) {
    message.setAttribute('role', error ? 'alert' : 'status');
    message.className = error ? 'ui-error' : 'ui-loading';
    message.textContent = text;
    retry.hidden = !error;
    feedback.hidden = !text;
  }

  function clear() {
    reader?.abort();
    reader = null;
    switches.clear();
    for (const { block, rows } of lists) {
      block.hidden = true;
      rows.replaceChildren();
    }
  }

  function setVisible(value) {
    if (value === visible) return;
    visible = value;
    if (visible) void refresh();
    else {
      scope = null;
      clear();
    }
  }

  function route(target) {
    return '/api/settings/agent?' + new URLSearchParams({ workspace: target.workspaceId });
  }

  async function refresh() {
    if (!visible) return;
    const workspaceId = currentWorkspaceId();
    if (workspaceId !== scope?.workspaceId) {
      clear();
      scope = { workspaceId };
    }
    if (!workspaceId) {
      showFeedback(t('agentSettings.noWorkspace'));
      return;
    }
    if (writing) {
      refreshAfterWrite = true;
      if (!switches.size) showFeedback(t('common.loading'));
      return;
    }
    reader?.abort();
    const target = scope;
    const controller = new AbortController();
    reader = controller;
    const retrying = document.activeElement === retry;
    showFeedback(t('common.loading'));
    try {
      const response = await request(route(target), { cache: 'no-store', signal: controller.signal });
      const data = await expectApiJson(response, { fallback: 'agentSettings.loadFailed', validate: validSettings });
      if (reader !== controller || !isCurrent(target)) return;
      const focusKey = [...switches].find(([, input]) => input === document.activeElement)?.[0];
      render(data);
      const focus = switches.get(focusKey) ??
        (retrying && document.activeElement === document.body ? switches.values().next().value : null);
      focus?.focus({ preventScroll: true });
    } catch (error) {
      if (reader !== controller || !isCurrent(target)) return;
      showFeedback(t('agentSettings.loadError', { message: error.message }), true);
      if (retrying && document.activeElement === document.body) retry.focus({ preventScroll: true });
    } finally {
      if (reader === controller) reader = null;
    }
  }

  function render(data) {
    switches.clear();
    for (const { kind, block, rows } of lists) {
      rows.replaceChildren(...data[kind].map(item => renderRow(kind, item)));
      if (!data[kind].length) rows.append(element('div', 'ui-empty',
        t(kind === 'tools' ? 'agentSettings.noTools' : kind === 'extensions' ? 'agentSettings.noExtensions' : 'agentSettings.noSkills')));
      block.hidden = false;
    }
    showFeedback();
  }

  function renderRow(kind, entry) {
    const tool = kind === 'tools';
    const key = tool ? [kind, entry.name] : [kind, entry.scope, entry.path];
    const id = JSON.stringify(key);
    const source = entry.overrideScope === 'project' ? t('agentSettings.overridden')
      : t(entry.scope === 'project' ? 'agentSettings.project' : 'agentSettings.user');
    const { input, control } = ui.components.switch(tool ? entry.name : `${entry.name} · ${source}`);
    const description = tool ? (toolDescriptions.has(entry.name) ? t(toolDescriptions.get(entry.name)) : '')
      : [source, t(entry.loaded === true ? 'agentSettings.loaded'
        : entry.loaded === false ? 'agentSettings.unloaded' : 'agentSettings.unconfirmed')].join(' · ');
    const row = field('', { inline: true, control, description });
    row.item.classList.add('agent-setting-row');
    if (tool) row.item.classList.add('agent-setting-tool');
    const name = element(tool ? 'code' : 'span', 'agent-setting-name', entry.name);
    name.title = entry.path || entry.name;
    row.label.append(name);
    const summary = row.item.querySelector('.set-desc');
    if (summary) {
      summary.id = 'agent-setting-description-' + switches.size;
      input.setAttribute('aria-describedby', summary.id);
      if (tool) row.label.append(summary);
    }
    input.checked = entry.enabled;
    input.onchange = () => {
      const change = tool ? { kind, name: entry.name, enabled: input.checked }
        : { kind, path: entry.path, scope: entry.scope, enabled: input.checked };
      void save(id, entry.enabled, input, change);
    };
    switches.set(id, input);
    return row.item;
  }

  async function save(id, previous, input, change) {
    if (writing || !scope || !isCurrent(scope)) {
      input.checked = previous;
      return;
    }
    reader?.abort();
    reader = null;
    showFeedback();
    const target = scope;
    const returnFocus = document.activeElement === input;
    writing = true;
    for (const control of switches.values()) control.disabled = true;
    try {
      const response = await request(route(target), {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(change),
      });
      const data = await expectApiJson(response, { fallback: 'agentSettings.saveFailed', validate: validSettings });
      if (isCurrent(target)) render(data);
    } catch (error) {
      if (!isCurrent(target)) return;
      input.checked = previous;
      status('error', t('agentSettings.saveError', { message: error.message }));
    } finally {
      writing = false;
      if (isCurrent(target)) {
        for (const control of switches.values()) control.disabled = false;
        if (returnFocus && [input, document.body].includes(document.activeElement)) {
          switches.get(id)?.focus({ preventScroll: true });
        }
      }
      if (refreshAfterWrite) {
        refreshAfterWrite = false;
        void refresh();
      }
    }
  }

  return { sections: [feedback, ...lists.map(({ block }) => block)], setVisible, refresh };
}
