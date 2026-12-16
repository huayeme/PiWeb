import { apiAcknowledged, expectApiJson } from '../core/api-json.js';
import { t } from '../../shared/i18n.js';
import { focusSettingsTarget, settingsTargets } from './settings-search.js';
import { mountSettingsSections } from './settings-page-host.js';

const kinds = ['tools', 'extensions', 'skills'];
const toolDescriptions = new Map([
  ['read', 'agentSettings.read'], ['bash', 'agentSettings.bash'], ['edit', 'agentSettings.edit'],
  ['write', 'agentSettings.write'], ['powershell', 'agentSettings.powershell'],
  ['grep', 'agentSettings.grep'], ['find', 'agentSettings.find'], ['ls', 'agentSettings.ls'],
  ['codemode', 'agentSettings.codemode'],
]);
const validSettings = data => kinds.every(kind => Array.isArray(data[kind]) && data[kind].every(item =>
  typeof item?.name === 'string' && typeof item.enabled === 'boolean' &&
  (kind === 'tools' || (typeof item.path === 'string' && ['project', 'user'].includes(item.scope) &&
    (item.loaded === null || typeof item.loaded === 'boolean')))));

export function createAgentSettings({ ui, request, currentWorkspaceId, status, openPackageSources = () => {},
  openPage = undefined, owner = 'global', leading = [] }) {
  const { button, field, group, section, toolbar, input:makeInput } = ui.components;
  const { element } = ui;
  const project = owner === 'project';
  const toolRows = group();
  const resourceRows = group();
  resourceRows.classList.add('agent-resource-rows');
  const inventory = section(t('resources.inventory'));
  const feedback = element('div', 'agent-settings-feedback');
  const message = element('p');
  const retry = button(t('common.retry'), { onClick: () => void refresh() });
  feedback.append(message, retry);
  const toolFeedback = element('div', 'agent-settings-feedback');
  const toolMessage = element('p');
  const toolRetry = button(t('common.retry'), {onClick:() => void refresh()});
  toolFeedback.append(toolMessage, toolRetry);
  const scan = button(t('resources.scanAction'), {title:t('resources.scan'), onClick:async () => {
    if (await canClose()) void refresh();
  }});
  const reload = button(t('resources.reloadAction'), {
    kind:'primary', title:t(project ? 'resources.reloadProject' : 'resources.reloadGlobal'),
    disabled:true, onClick:() => void reloadResources(),
  });
  const loaded = element('p', 'set-note');
  const pending = element('p', 'set-note');
  const toolPending = element('p', 'set-note');
  pending.setAttribute('role', 'status');
  toolPending.setAttribute('role', 'status');
  const controls = toolbar(scan, reload);
  controls.classList.add('resource-actions');
  const backupInfo = element('p', 'set-note');
  backupInfo.setAttribute('role', 'status');
  backupInfo.hidden = true;
  inventory.querySelector('.set-sec-head').append(controls);
  inventory.append(loaded, pending, feedback, resourceRows, ...(project ? [] : [backupInfo]));
  const details = section(t('resources.effective'));
  const detailRows = group();
  details.append(detailRows);
  const diagnostics = section(t('resources.diagnostics'));
  const diagnosticRows = group();
  diagnostics.append(diagnosticRows);
  const packages = section(t('resources.packages'));
  const packageRows = group();
  if (!project) {
    packages.querySelector('.set-sec-head').append(toolbar(button(t('resources.packageSources'), {onClick:() => {
      if (writing) return;
      view?.close();
      openPackageSources();
    }})));
    packages.append(packageRows);
  } else packages.append(packageRows, backupInfo);

  const nativeTools = section(t('resources.nativeTools'));
  const rawTools = makeInput({label:t('resources.nativeTools'), multiline:true});
  rawTools.rows = 5;
  rawTools.spellcheck = false;
  rawTools.placeholder = t('resources.inherit');
  const applyTools = button(t('settings.saveToolList'), {onClick:() => void writeToolEntries(false)});
  applyTools.hidden = true;
  const resetTools = button(t('resources.restoreInheritance'), {onClick:() => void writeToolEntries(true)});
  resetTools.hidden = true;
  nativeTools.querySelector('.set-sec-head').append(toolbar(resetTools, applyTools));
  nativeTools.append(element('p', 'set-note', t('resources.nativeToolsNote')), rawTools);
  const toolsBody = element('div', 'agent-tools-body');
  toolsBody.append(toolFeedback, toolRows, toolPending, nativeTools);
  const toolsRow = field(t('settings.defaultTools.label'), {control:toolsBody}).item;
  toolsRow.dataset.settingKey = 'defaultTools';
  toolsRow.classList.add('agent-tools-row');
  const title = t('resources.category');
  const sections = [...leading, inventory, packages, details, diagnostics];
  const resourcePanes = [
    {id:'resources-inventory', name:t('resources.inventory'), page:inventory, icon:ui.icons.grid},
    {id:'resources-packages', name:t('resources.packages'), page:packages, icon:ui.icons.package},
    {id:'resources-effective', name:t('resources.effective'), page:details, icon:ui.icons.settings},
    {id:'resources-diagnostics', name:t('resources.diagnostics'), page:diagnostics, icon:ui.icons.alert},
  ];
  const resourcePage = element('div', 'ui-preferences ui-preferences-flat settings-content settings-detail-content resource-content');
  if (!project) resourcePage.append(...sections);
  let view = null, navigation = null;
  const isOpen = () => !!view?.el.isConnected;
  let toolBase = null, toolText = '';
  const dirty = () => !project && rawTools.value !== toolText;
  async function canClose() {
    if (writing) return false;
    if (!dirty()) return true;
    if (!await ui.confirmText(t('settings.advanced.discard'), {
      title:t('custom.discardTitle'), okText:t('prompt.discard'), danger:true,
    })) return false;
    rawTools.value = toolText;
    syncTools();
    return true;
  }
  function syncTools() {
    rawTools.disabled = writing;
    applyTools.hidden = !dirty();
    applyTools.disabled = writing || !dirty();
    resetTools.hidden = toolBase === null;
    resetTools.disabled = writing || toolBase === null;
  }
  rawTools.oninput = syncTools;

  let visible = false, scope = null, reader = null, writing = false, refreshAfterWrite = false, indexed;
  let reloadAllowed = false, reloading = false;
  const switches = new Map();
  const removals = new Set();
  const isCurrent = target => target === scope && target.workspaceId === currentWorkspaceId();

  function showFeedback(text = '', error = false) {
    message.setAttribute('role', error ? 'alert' : 'status');
    toolMessage.setAttribute('role', error ? 'alert' : 'status');
    toolMessage.className = message.className = error ? 'ui-error' : 'ui-loading';
    toolMessage.textContent = message.textContent = text;
    toolRetry.hidden = retry.hidden = !error;
    toolFeedback.hidden = feedback.hidden = !text;
  }

  function clear() {
    reader?.abort();
    reader = null;
    switches.clear();
    removals.clear();
    backupInfo.hidden = nativeTools.hidden = true;
    if (project) packages.hidden = details.hidden = diagnostics.hidden = true;
    loaded.textContent = pending.textContent = toolPending.textContent = '';
    toolBase = null;
    toolText = rawTools.value = '';
    reloadAllowed = false;
    reload.disabled = true;
    backupInfo.replaceChildren();
    packageRows.replaceChildren();
    toolRows.replaceChildren();
    resourceRows.replaceChildren();
  }

  function setVisible(value) {
    if (value === visible) return;
    visible = value;
    if (visible) {
      if (indexed?.workspaceId !== currentWorkspaceId()) void refresh();
    } else if (!isOpen()) stopReading();
  }

  function stopReading() {
    indexed = undefined;
    reader?.abort();
    reader = null;
  }

  function route(target) {
    const params = new URLSearchParams({workspace:target.workspaceId});
    if (!project) params.set('owner', 'global');
    return (project ? '/api/workspace/resources?' : '/api/settings/agent?') + params;
  }

  async function refresh(indexOnly = false) {
    if (!visible && !isOpen() && !indexOnly) { indexed = undefined; return; }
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
    const retrying = [retry, toolRetry].includes(/** @type {HTMLButtonElement} */ (document.activeElement));
    showFeedback(t('common.loading'));
    try {
      const response = await request(route(target), { cache: 'no-store', signal: controller.signal });
      const data = await expectApiJson(response, { fallback: 'agentSettings.loadFailed', validate: validSettings });
      if (reader !== controller || !isCurrent(target)) return;
      const focusKey = [...switches].find(([, input]) => input === document.activeElement)?.[0];
      render(data);
      indexed = target;
      const focus = switches.get(focusKey) ??
        (retrying && document.activeElement === document.body ? switches.values().next().value : null);
      focus?.focus({ preventScroll: true });
    } catch (error) {
      if (reader !== controller || !isCurrent(target)) return;
      showFeedback(t('agentSettings.loadError', { message: error.message }), true);
      if (retrying && document.activeElement === document.body) (isOpen() ? retry : toolRetry).focus({ preventScroll: true });
    } finally {
      if (reader === controller) reader = null;
    }
  }

  let indexing;
  function index() {
    if (indexed?.workspaceId === currentWorkspaceId()) return Promise.resolve();
    indexing ??= refresh(true).finally(() => { indexing = undefined; });
    return indexing;
  }

  function render(data) {
    switches.clear();
    removals.clear();
    if (!project) {
      toolRows.replaceChildren(...data.tools.map(item => renderTool(item)));
      if (!data.tools.length) toolRows.append(element('div', 'ui-empty', t('agentSettings.noTools')));
    }
    const resources = kinds.slice(1).flatMap(kind => data[kind].map(item => renderResource(kind, item)));
    resourceRows.replaceChildren(...resources);
    packageRows.replaceChildren();
    for (const entry of data.packages ?? []) {
      const remove = button(t(entry.uninstall ? 'resources.uninstallPackage' : 'resources.removeSource'), {disabled:entry.removable === false});
      const owner = t(entry.scope === 'project' ? 'agentSettings.project' : 'agentSettings.user');
      remove.onclick = () => void removeItem(remove, {
        action:'remove-package', scope:entry.scope, source:entry.source, uninstall:entry.uninstall,
      }, t(entry.uninstall ? 'resources.uninstallPackageConfirm' : 'resources.removeSourceConfirm', {source:entry.source, owner}));
      if (!remove.disabled) removals.add(remove);
      const pkgRow = field(entry.source, {inline:true, control:remove, description:owner});
      pkgRow.item.classList.add('agent-package-row');
      packageRows.append(pkgRow.item);
    }
    if (!project && !packageRows.childElementCount) packageRows.append(element('div', 'ui-empty', t('resources.packagesEmpty')));
    diagnosticRows.replaceChildren();
    for (const issue of data.issues ?? []) {
      diagnosticRows.append(field(issue.path ?? issue.source ?? t('resources.diagnostics'), {
        description:t(issue.type === 'error' ? 'resources.diagnosticError' : 'resources.diagnosticWarning', {message:issue.message}),
      }).item);
    }
    if (project) diagnostics.hidden = !diagnosticRows.children.length;
    else if (!diagnosticRows.childElementCount) diagnosticRows.append(element('div', 'ui-empty', t('resources.diagnosticsEmpty')));
    detailRows.replaceChildren();
    if (data.prompts) {
      detailRows.append(
        renderDetail(t('resources.systemSource'), data.prompts.system),
        renderDetail(t('resources.appendSource'), data.prompts.append),
      );
    }
    for (const item of data.effective ?? []) {
      const labelKey = 'settings.' + item.key + '.label';
      const label = t(labelKey);
      const row = renderDetail(label === labelKey ? item.key : label, item.value);
      row.title = item.key;
      detailRows.append(row);
    }
    if (project) details.hidden = !detailRows.children.length;
    else if (!detailRows.childElementCount) detailRows.append(element('div', 'ui-empty', t('resources.effectiveEmpty')));
    const loadedText = data.lastLoadedAt ? t(project ? 'resources.lastLoaded' : 'resources.lastLoadedWorkspace',
      {time:new Date(data.lastLoadedAt).toLocaleString()}) : t('resources.notLoaded');
    loaded.textContent = resources.length ? loadedText : `${loadedText.replace(/。$/, '')} · ${t('resources.empty')}`;
    reloadAllowed = !project || data.trusted;
    reload.disabled = reloading || !reloadAllowed;
    showPending(data.pending);
    if (!project && rawTools.value === toolText) {
      toolBase = data.toolEntries ?? null;
      const value = Array.isArray(toolBase) ? toolBase.join('\n') : toolBase === null ? '' : JSON.stringify(toolBase);
      toolText = rawTools.value = value;
    }
    nativeTools.hidden = project;
    syncTools();
    if (project) packages.hidden = !packageRows.childElementCount && backupInfo.hidden;
    showFeedback();
  }

  function renderDetail(label, value, description = '') {
    const text = value == null ? t('resources.unset') : typeof value === 'string' ? value : JSON.stringify(value);
    const row = field(label, {inline:true, description, control:element('code', 'resource-value', text)}).item;
    row.classList.add('resource-effective-row');
    row.dataset.settingReadonly = '';
    return row;
  }

  function showPending(state) {
    const affected = state?.keys?.includes('defaultTools');
    toolPending.textContent = pending.textContent = !affected ? '' : state.conflicts.includes('defaultTools') ? t('settings.pendingConflict', {keys:'defaultTools'})
      : t(state.failed ? 'settings.pendingFailed' : 'settings.pending');
  }

  async function reloadResources() {
    if (writing || !scope || !isCurrent(scope) || reload.disabled) return;
    const target = scope;
    reloading = scan.disabled = reload.disabled = true;
    try {
      const response = await request(route(target), {method:'POST', headers:{'content-type':'application/json'},
        body:JSON.stringify({action:'reload'})});
      const data = await expectApiJson(response, {validate:validSettings});
      if (isCurrent(target)) {
        render(data);
        showFeedback(t('resources.reloadQueued'));
      }
    } catch (error) { if (isCurrent(target)) showFeedback(error.message, true); }
    finally {
      reloading = scan.disabled = false;
      reload.disabled = !reloadAllowed;
    }
  }

  async function writeToolEntries(reset) {
    if (writing || !scope || !isCurrent(scope)) return;
    const target = scope;
    writing = true;
    syncTools();
    try {
      const value = reset ? null : rawTools.value.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
      const response = await request(route(target), {method:'POST', headers:{'content-type':'application/json'},
        body:JSON.stringify({action:'tool-entries', value, base:toolBase})});
      const data = await expectApiJson(response, {validate:validSettings});
      if (isCurrent(target)) {
        rawTools.value = toolText;
        render(data);
      }
    } catch (error) { if (isCurrent(target)) showFeedback(error.message, true); }
    finally {
      writing = false;
      if (isCurrent(target)) syncTools();
      if (refreshAfterWrite) { refreshAfterWrite = false; void refresh(); }
    }
  }

  function renderTool(entry) {
    const id = JSON.stringify(['tools', entry.name]);
    const { input, control } = ui.components.switch(entry.name);
    const description = toolDescriptions.has(entry.name) ? t(toolDescriptions.get(entry.name)) : '';
    const row = field('', { inline: true, control, description });
    row.item.dataset.settingKey = id;
    row.item.classList.add('agent-setting-row', 'agent-setting-tool');
    const name = element('code', 'agent-setting-name', entry.name);
    row.label.append(name);
    const summary = row.item.querySelector('.set-desc');
    if (summary) {
      summary.id = 'agent-setting-description-' + switches.size;
      input.setAttribute('aria-describedby', summary.id);
      row.label.append(summary);
    }
    input.checked = entry.enabled;
    input.onchange = () => {
      void save(id, input, {kind:'tools', name:entry.name, enabled:input.checked}, () => { input.checked = entry.enabled; });
    };
    switches.set(id, input);
    return row.item;
  }

  function renderResource(kind, entry) {
    const {name, path, scope} = entry;
    const id = JSON.stringify([kind, scope, path]);
    const source = entry.overrideScope === 'project' ? t('agentSettings.overridden')
      : t(scope === 'project' ? 'agentSettings.project' : 'agentSettings.user');
    const description = [t(kind === 'skills' ? 'resources.skill' : 'resources.extension'), source,
      t(entry.blocked ? 'resources.blocked' : entry.loaded === true ? 'agentSettings.loaded'
        : entry.loaded === false ? 'agentSettings.unloaded' : 'agentSettings.unconfirmed')].join(' · ');
    const action = t(entry.enabled ? 'resources.disable' : 'resources.enable');
    const toggle = button(action, {title:action + ' ' + name, disabled:!!entry.blocked});
    toggle.onclick = () => void save(id, toggle, {kind, path, scope, enabled:!entry.enabled});
    if (!toggle.disabled) switches.set(id, toggle);
    const actions = [toggle];
    if (entry.canInherit) {
      const inherit = button(t('resources.restoreInheritance'), {
        onClick:() => void save(id, inherit, {kind, path, scope, enabled:null}),
      });
      removals.add(inherit);
      actions.push(inherit);
    }
    if (entry.removeId) {
      const removeLabel = t('resources.backupResource');
      const remove = button(removeLabel, {title:removeLabel + ' ' + entry.name});
      remove.onclick = () => void removeItem(remove, {action:'backup-resource', id:entry.removeId},
        t('resources.backupConfirm', {file:entry.path}));
      removals.add(remove);
      actions.push(remove);
    }
    const row = field(path, {inline:true, description, control:toolbar(...actions)});
    const copy = element('div', 'settings-row-copy');
    const summary = row.item.querySelector('.set-desc');
    copy.append(row.label, ...(summary ? [summary] : []));
    row.head.prepend(copy);
    row.item.dataset.settingKey = id;
    row.item.dataset.settingLabel = name;
    row.item.dataset.settingAliases = path;
    row.item.classList.add('agent-setting-row', 'agent-resource-row');
    return row.item;
  }

  async function removeItem(control, body, confirmation) {
    if (writing || !scope || !isCurrent(scope)) return;
    const target = scope;
    const label = control.textContent;
    if (!await ui.confirmText(confirmation, {title:label, okText:label, danger:true}) || !isCurrent(target) || writing) return;
    writing = true;
    reader?.abort();
    reader = null;
    showFeedback();
    for (const input of [...switches.values(), ...removals]) input.disabled = true;
    try {
      const result = await expectApiJson(await request(route(target), {
        method:'POST', headers:{'content-type':'application/json'}, body:JSON.stringify(body),
      }), {validate:apiAcknowledged});
      if (!isCurrent(target)) return;
      if (result.backup) {
        backupInfo.replaceChildren(t('resources.backupSaved') + ' ', element('code', 'workspace-prompt-path', result.backup));
        backupInfo.hidden = false;
      }
      status('notice', t('resources.removed'));
    } catch (error) {
      if (isCurrent(target)) status('error', error.message);
    } finally {
      writing = false;
      const refreshRequested = refreshAfterWrite;
      refreshAfterWrite = false;
      if (isCurrent(target)) {
        await refresh();
        if (document.activeElement === document.body) (removals.values().next().value ?? switches.values().next().value)?.focus();
      } else if (refreshRequested) void refresh();
    }
  }

  async function save(id, input, change, rollback = () => {}) {
    if (writing || !scope || !isCurrent(scope)) {
      rollback();
      return;
    }
    reader?.abort();
    reader = null;
    showFeedback();
    const target = scope;
    const returnFocus = document.activeElement === input;
    writing = true;
    for (const control of [...switches.values(), ...removals]) control.disabled = true;
    try {
      const response = await request(route(target), {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(change),
      });
      const data = await expectApiJson(response, { fallback: 'agentSettings.saveFailed', validate: validSettings });
      if (isCurrent(target)) render(data);
    } catch (error) {
      if (!isCurrent(target)) return;
      rollback();
      status('error', t('agentSettings.saveError', { message: error.message }));
    } finally {
      writing = false;
      if (isCurrent(target)) {
        for (const control of [...switches.values(), ...removals]) control.disabled = false;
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

  function open(target = undefined) {
    if (project || !openPage) return;
    if (!view) {
      view = openPage({title, instant:true, canClose:() => !writing, onClose:() => {
        navigation?.dispose();
        view = navigation = null;
        if (!visible) stopReading();
      }});
      navigation = mountSettingsSections(ui, view, resourcePanes, {content:resourcePage, openFirst:true});
      void refresh();
    }
    if (target) {
      const entry = settingsTargets(resourcePage, {includeHidden:true}).find(item => item.id === target);
      const pane = entry && resourcePanes.find(item => item.page.contains(entry.node));
      if (pane) navigation.select(pane, false);
      focusSettingsTarget(resourcePage, target, view.heading);
    }
  }
  function searchEntries() {
    if (project) return [];
    return [{title, detail:t('settings.title'), section:true, open:() => open()},
      ...settingsTargets(resourcePage, {includeHidden:true}).map(({id, title:label, aliases, key, section}) => ({
        title:label, detail:title, aliases, key, section, open:() => open(id),
      })),
    ];
  }
  showFeedback();
  return {sections, toolsRow, open, searchEntries, setVisible, refresh, index, showPending,
    dirtyLabels:() => dirty() ? [t('resources.nativeTools')] : [], isBusy:() => writing};
}
