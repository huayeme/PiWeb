import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { readJsonFile, writeJsonFileAtomic } from '../../core/json-store.mjs';
import { t } from '../../core/i18n.mjs';
import { moveResourceToBackup, removableResource } from './resource-backup.mjs';
import { advancedFields } from '../settings/settings-schema.mjs';

const kinds = ['extensions', 'skills'];
const failure = (key, status = 400) => Object.assign(new Error(t(key)), { status });
const settingAt = (settings, key) => key.split('.').reduce((value, part) => value?.[part], settings);
const detailKeys = ['defaultProvider', 'defaultModel', 'defaultThinkingLevel', 'defaultTools', 'images.autoResize',
  ...advancedFields.map(spec => spec.key)];

function isLoaded(resource, report) {
  if (!Array.isArray(report?.resources)) return null;
  return report.resources.some(loaded => {
    if (loaded.kind !== resource.kind) return false;
    if (path.relative(resource.path, loaded.path) === '') return true;
    if (resource.kind !== 'skills' || !loaded.filePath) return false;
    // Pi may inventory a skill directory but report the SKILL.md file that it loaded.
    const relative = path.relative(resource.path, loaded.filePath);
    return relative === '' || (!path.isAbsolute(relative) && relative !== '..' && !relative.startsWith('..' + path.sep));
  });
}

export function createPiResources({file, agentDir, backupDir = undefined, pi, settings, workspaceId, changed, busy, quiesce = async (_cwd) => {}}) {
  const maintenance = new Set();
  function assertAvailable(cwd) {
    if (maintenance.has(undefined) || (cwd === undefined ? maintenance.size > 0 : maintenance.has(cwd))) {
      throw failure('resources.maintenance', 409);
    }
  }
  const read = () => readJsonFile(file, () => ({}));
  const workspaceEntry = (state, cwd) => state.workspaces?.[workspaceId(cwd)] ?? {};
  const policy = cwd => {
    const state = read();
    const workspace = workspaceEntry(state, cwd);
    return {
      trust: workspace.trust,
      ...Object.fromEntries(kinds.map(kind => [kind, {...state.global?.[kind]}])),
      project: Object.fromEntries(kinds.map(kind => [kind, {...workspace[kind]}])),
    };
  };

  function trust(cwd) {
    const current = policy(cwd);
    const trustOverride = current.trust ?? null;
    const report = pi.resourceReport(cwd);
    return {
      trusted: trustOverride ?? report?.trusted ?? pi.projectTrust(cwd, agentDir),
      trustOverride,
      inheritedOverrides:kinds.some(kind => Object.keys(workspaceEntry(read(), cwd)[kind] ?? {}).length > 0),
      trustSource: trustOverride !== null ? 'web' : report ? 'runtime' : 'pi',
    };
  }

  const trustedForInventory = (state, cwd) => workspaceEntry(state, cwd).trust ?? pi.projectTrust(cwd, agentDir);

  async function inventory(cwd, validate, owner) {
    validate();
    assertAvailable(cwd);
    if (!workspaceId(cwd)) throw failure('workspace.unavailable', 404);
    const trusted = trustedForInventory(read(), cwd);
    const result = await pi.listResourceInventory({cwd, agentDir, trusted, global:owner === 'global'});
    if (owner === 'project') {
      const checked = trusted ? result : await pi.listResourceInventory({cwd, agentDir, trusted, inspectBlocked:true});
      result.blocked = trusted ? [] : checked.resources.filter(item => item.scope === 'project');
      if (!trusted) result.packages = [...result.packages ?? [], ...(checked.packages ?? [])
        .filter(item => item.scope === 'project').map(item => ({...item, blocked:true, removable:false}))];
    }
    return {...result, trusted};
  }

  function promptSources(cwd) {
    return pi.promptSources?.(cwd, agentDir, trust(cwd).trusted);
  }

  function snapshot(cwd, scanned, validate) {
    validate();
    const state = read();
    return {...scanned, state, trusted:scanned.trusted && trustedForInventory(state, cwd)};
  }

  function settingsDetails(cwd, trusted) {
    if (!pi.settingsLayers) return [];
    const {user, project, effective} = pi.settingsLayers(cwd, agentDir, trusted);
    const defaults = pi.settingsDefaults();
    return detailKeys.map(key => {
      const local = key === 'cacheWarming' ? undefined : settingAt(project, key);
      const global = settingAt(user, key);
      const value = (key === 'cacheWarming' ? global : settingAt(effective, key)) ?? settingAt(defaults, key) ?? null;
      const source = local === undefined ? (global === undefined ? 'default' : 'user')
        : global !== undefined && !isDeepStrictEqual(local, value) ? 'merged' : 'project';
      return {key, value, source};
    });
  }

  function describe(cwd, {resources, packages = [], state, trusted, issues = [], blocked = []}, owner) {
    const own = workspaceEntry(state, cwd);
    const report = pi.resourceReport(cwd);
    const loaded = report?.trusted === trusted ? report : null;
    const project = owner === 'project';
    const global = owner === 'global';
    const result = {tools:project ? [] : settings.viewTools(), extensions:[], skills:[],
      toolEntries:project ? null : settings.toolEntries?.(),
      pending:settings.pendingState?.(),
      trusted,
      lastLoadedAt:pi.resourceLoadedAt?.(cwd) ?? report?.loadedAt ?? null,
      packages:packages.filter(item => owner ? item.scope === (project ? 'project' : 'user') : item.scope === 'user' || trusted),
      issues:[...issues, ...(loaded?.issues ?? [])]
        .filter(issue => (global || !trusted) ? issue.scope === 'user' ||
          resources.some(item => item.scope === 'user' && item.path === issue.path) : true)
        .filter((issue, index, all) => all.findIndex(other => (other.path ?? other.source) === (issue.path ?? issue.source) &&
          other.message === issue.message) === index),
      ...(project ? {effective:settingsDetails(cwd, trusted), prompts:promptSources(cwd)} : {}),
    };
    for (const resource of [...resources, ...blocked]) {
      const {kind, path, name, scope} = resource;
      if (!kinds.includes(kind) || (scope !== 'user' && (scope !== 'project' || global || (!project && !trusted)))) continue;
      const preference = global || !trusted ? undefined : own[kind]?.[path];
      const inherited = state.global?.[kind]?.[path];
      const blocked = project && !trusted;
      const removable = backupDir && !blocked && (!project || scope === 'project') && removableResource(resource, cwd, agentDir);
      result[kind].push({
        path, name, scope,
        enabled:preference ?? inherited ?? resource.enabled,
        loaded:isLoaded(resource, loaded),
        ...(blocked ? {blocked:true} : {}),
        ...(owner ? {preference:global ? inherited ?? null : preference ?? null} : {}),
        ...(removable ? {removeId:removable.id} : {}),
        ...(!blocked && typeof (project ? preference : preference ?? (scope === 'user' ? inherited : undefined)) === 'boolean'
          ? {canInherit:true} : {}),
        ...(scope === 'user' && typeof preference === 'boolean' ? {overrideScope:'project'} : {}),
      });
    }
    return result;
  }

  async function listAgent(cwd, validate = () => {}, owner = undefined) {
    return describe(cwd, snapshot(cwd, await inventory(cwd, validate, owner), validate), owner);
  }

  async function saveAgent(cwd, body, validate = () => {}, owner = undefined) {
    const {kind, enabled} = body ?? {};
    if (body?.action === 'reload') {
      validate();
      const target = owner === 'project' ? cwd : undefined;
      assertAvailable(target);
      if (!owner || (owner === 'project' && !trustedForInventory(read(), cwd))) throw failure('resources.blocked', 409);
      changed(target);
      return listAgent(cwd, validate, owner);
    }
    if (body?.action === 'tool-entries' && owner === 'global') {
      validate();
      settings.saveToolEntries(body);
      return listAgent(cwd, validate, owner);
    }
    if ((typeof enabled !== 'boolean' && !(enabled === null && kinds.includes(kind))) ||
        (kind === 'tools' ? owner === 'project' : !kinds.includes(kind))) {
      throw failure('resources.invalid');
    }
    if (kind !== 'tools' && (typeof body.path !== 'string' || !path.isAbsolute(body.path) ||
        !['user', 'project'].includes(body.scope))) {
      throw failure('resources.invalid');
    }
    const current = snapshot(cwd, await inventory(cwd, validate, owner), validate);
    if (kind === 'tools') {
      settings.saveTool(body.name, enabled);
    } else {
      const item = describe(cwd, current, owner)[kind].find(row => row.path === body.path && row.scope === body.scope);
      if (!item) throw failure('resources.missing', 404);
      if (item.blocked) throw failure('resources.blocked', 409);
      const project = owner ? owner === 'project' : item.scope === 'project' || item.overrideScope === 'project';
      const target = project ? cwd : undefined;
      assertAvailable(target);
      if (!owner && busy(target)) throw failure('settings.error.busy', 409);
      if (enabled === null ? item.canInherit : owner ? item.preference !== enabled : item.enabled !== enabled) {
        const {state} = current;
        let own;
        if (project) {
          state.workspaces ??= {};
          own = state.workspaces[workspaceId(cwd)] ??= {};
        } else own = state.global ??= {};
        const selections = own[kind] ??= {};
        if (enabled === null) delete selections[item.path];
        else selections[item.path] = enabled;
        writeJsonFileAtomic(file, state, {indent:2});
        changed(target);
      }
    }
    return describe(cwd, current, owner);
  }

  function saveTrust(cwd, body) {
    if (body?.action !== 'trust' || (body.value !== null && typeof body.value !== 'boolean')) {
      throw failure('resources.invalid');
    }
    const id = workspaceId(cwd);
    if (!id) throw failure('workspace.unavailable', 404);
    assertAvailable(cwd);
    if (busy(cwd)) throw failure('settings.error.busy', 409);
    const state = read();
    state.workspaces ??= {};
    const own = state.workspaces[id] ??= {};
    if (body.value === null) delete own.trust;
    else own.trust = body.value;
    writeJsonFileAtomic(file, state, { indent: 2 });
    changed(cwd);
    return { ok: true };
  }

  async function maintain(cwd, operation) {
    assertAvailable(cwd);
    if (busy(cwd)) throw failure('settings.error.busy', 409);
    maintenance.add(cwd);
    try {
      await quiesce(cwd);
      return await operation();
    } finally {
      maintenance.delete(cwd);
      changed(cwd);
    }
  }

  async function removeAgentItem(cwd, body, validate = () => {}, owner = undefined) {
    const current = snapshot(cwd, await inventory(cwd, validate, owner), validate);
    if (body.action === 'remove-package') {
      const {scope, source, uninstall} = body;
      if (!['user', 'project'].includes(scope) || typeof source !== 'string' || typeof uninstall !== 'boolean' ||
          Object.keys(body).length !== 4) throw failure('resources.invalid');
      const match = describe(cwd, current, owner).packages.find(item => item.scope === scope && item.source === source);
      if (!match) throw failure('resources.missing', 404);
      if (match.removable === false) throw failure('resources.cannotRemove', 409);
      if (match.uninstall !== uninstall) throw failure('settings.error.conflict', 409);
      await maintain(scope === 'user' ? undefined : cwd, () => {
        validate();
        const trusted = trustedForInventory(read(), cwd);
        if (scope === 'project' && !trusted) throw failure('resources.blocked', 409);
        return pi.removeConfiguredPackage({cwd, agentDir, scope, source, uninstall, trusted});
      });
      return {ok:true};
    }
    if (!backupDir || typeof body.id !== 'string' || !/^[a-f0-9]{64}$/.test(body.id) ||
        Object.keys(body).length !== 2) throw failure('resources.invalid');
    const item = current.resources.find(resource =>
      (resource.scope === 'user' || current.trusted) &&
      (!owner || resource.scope === (owner === 'project' ? 'project' : 'user')) &&
      removableResource(resource, cwd, agentDir)?.id === body.id);
    if (!item) throw failure('resources.cannotRemove', 409);
    return maintain(item.scope === 'user' ? undefined : cwd, () => {
      validate();
      const file = removableResource(item, cwd, agentDir);
      if (file?.id !== body.id || (item.scope === 'project' && !trustedForInventory(read(), cwd))) {
        throw failure('resources.cannotRemove', 409);
      }
      return {ok:true, backup:moveResourceToBackup(file, backupDir)};
    });
  }

  return {trust, saveTrust, listAgent, saveAgent, removeAgentItem, promptSources, policy, assertAvailable};
}
