import fs from 'node:fs';
import path from 'node:path';
import { readJsonFile, writeJsonFileAtomic } from '../../core/json-store.mjs';
import { t } from '../../core/i18n.mjs';

const kinds = ['extensions', 'skills'];
const failure = (key, status = 400) => Object.assign(new Error(t(key)), { status });
const contained = (root, file) => {
  const relative = path.relative(root, file);
  return !!relative && !path.isAbsolute(relative) && relative !== '..' && !relative.startsWith('..' + path.sep);
};

const settingAt = (settings, key) => key.split('.').reduce((value, part) => value?.[part], settings);

export function createPiResources({ file, agentDir, pi, workspaceId, changed, busy, beforeGlobalMaintenance = () => {}, quiesce = async () => {}, settings = [] }) {
  const maintenance = new Set();
  const read = () => readJsonFile(file, () => ({}));
  const workspaceEntry = (state, cwd) => state.workspaces?.[workspaceId(cwd)] ?? {};
  const blocks = cwd => maintenance.has(undefined) || (cwd === undefined ? maintenance.size > 0 : maintenance.has(cwd));
  const policy = cwd => {
    const state = read();
    const workspace = workspaceEntry(state, cwd);
    return {
      trust: workspace.trust,
      ...Object.fromEntries(kinds.map(kind => [kind, { ...state.global?.[kind], ...workspace[kind] }])),
    };
  };

  function canDelete(resource, cwd, global) {
    if (resource.origin !== 'top-level' || resource.scope !== (global ? 'user' : 'project')) return false;
    if (!path.isAbsolute(resource.path)) return false;
    const roots = global ? [path.join(agentDir, resource.kind)] : [
      path.join(cwd, '.pi', resource.kind),
      ...(resource.kind === 'skills' ? [path.join(cwd, '.agents', 'skills')] : []),
    ];
    if (!roots.some(root => contained(root, resource.path))) return false;
    try {
      return fs.lstatSync(resource.path).isFile() && path.relative(fs.realpathSync.native(resource.path), resource.path) === '';
    } catch { return false; }
  }

  async function list(cwd, global) {
    const state = read(), own = global ? state.global : workspaceEntry(state, cwd);
    const report = global ? null : pi.resourceReport(cwd);
    const trusted = global || (own?.trust ?? report?.trusted ?? pi.projectTrust(cwd, agentDir));
    const inventory = await pi.listResourceInventory({ cwd, agentDir, global });
    const resources = inventory.resources
      .filter(resource => !global || resource.scope === 'user')
      .map(resource => {
        const inherited = !global && resource.scope === 'user';
        const preference = own?.[resource.kind]?.[resource.path] ?? null;
        const enabled = preference ?? (inherited ? state.global?.[resource.kind]?.[resource.path] : undefined) ?? resource.enabled;
        return {
          ...resource, inherited, preference, enabled,
          loaded:report?.loaded.some(file => file === resource.path ||
            (resource.kind === 'skills' && path.isAbsolute(file) && contained(resource.path, file))) ?? null,
          blocked: !trusted && resource.scope === 'project',
          deletable: canDelete(resource, cwd, global),
        };
      });
    const packages = inventory.packages.filter(pkg => !global || pkg.scope === 'user').map(pkg => ({
      ...pkg, removable:pkg.scope === (global ? 'user' : 'project') && trusted,
    }));
    const layers = global ? null : pi.settingsLayers(cwd, agentDir, trusted);
    const defaults = layers ? pi.settingsDefaults?.() : null;
    const effective = !layers ? [] : settings.map(spec => {
      const project = spec.globalOnly ? undefined : settingAt(layers.project, spec.key);
      const user = settingAt(layers.user, spec.key);
      const value = settingAt(spec.globalOnly ? layers.user : layers.effective, spec.key) ?? settingAt(defaults, spec.key) ?? null;
      const source = project !== undefined
        ? (user !== undefined && JSON.stringify(value) !== JSON.stringify(project) ? 'merged' : 'project')
        : user !== undefined ? 'user' : 'default';
      return {key:spec.key, source, value};
    });
    const paths = new Set(resources.map(resource => resource.path));
    const packageSources = new Set(packages.map(pkg => pkg.source));
    const scannedIssues = (inventory.issues ?? []).filter(issue => !global || issue.scope === 'user');
    const runtimeIssues = (report?.issues ?? []).filter(issue => !global || paths.has(issue.path) || packageSources.has(issue.path));
    const trustSource = own?.trust != null ? 'web' : report ? 'runtime' : 'pi';
    return { trusted, trustSource, lastLoadedAt:report?.loadedAt ?? null, trustOverride: own?.trust ?? null, resources, packages, effective, issues:[...scannedIssues,...runtimeIssues] };
  }

  async function maintain(owner, operation) {
    if (blocks(owner) || busy(owner)) throw failure('settings.error.busy', 409);
    if (owner === undefined) beforeGlobalMaintenance();
    maintenance.add(owner);
    try {
      await quiesce(owner);
      return await operation();
    } finally {
      maintenance.delete(owner);
      changed(owner);
    }
  }

  async function save(cwd, global, body) {
    if (!body || typeof body !== 'object') throw failure('resources.invalid');
    if (body.action === 'reload') {
      const owner = global ? undefined : cwd;
      if (blocks(owner)) throw failure('settings.error.busy', 409);
      changed(owner);
      return {ok:true};
    }
    if (body.action === 'remove-package') {
      const owner = global ? undefined : cwd;
      const {packages, trusted} = await list(cwd, global);
      if (!packages.some(pkg => pkg.removable && pkg.source === body.source)) throw failure('resources.cannotDelete', 409);
      await maintain(owner, () => pi.removeConfiguredPackage({cwd, agentDir, global, trusted, source:body.source}));
      return {ok:true};
    }
    const resource = body.action === 'trust' ? null : (await list(cwd, global)).resources.find(item =>
      item.path === body.path && item.kind === body.kind);
    if (body.action === 'delete') {
      if (!resource || !canDelete(resource, cwd, global)) throw failure('resources.cannotDelete', 409);
      return maintain(global ? undefined : cwd, () => {
        if (!canDelete(resource, cwd, global)) throw failure('resources.cannotDelete', 409);
        fs.unlinkSync(resource.path);
        const state = read();
        const selections = (global ? state.global : workspaceEntry(state, cwd))?.[resource.kind];
        if (selections && Object.hasOwn(selections, resource.path)) {
          delete selections[resource.path];
          writeJsonFileAtomic(file, state, {indent:2});
        }
        return {ok:true};
      });
    }
    if (blocks(global ? undefined : cwd)) throw failure('settings.error.busy', 409);
    const state = read();
    let own;
    if (global) own = state.global ??= {};
    else {
      const id = workspaceId(cwd);
      if (!id) throw failure('workspace.unavailable', 404);
      state.workspaces ??= {};
      own = state.workspaces[id] ??= {};
    }
    switch (body.action) {
      case 'trust':
        if (global || (body.value !== null && typeof body.value !== 'boolean')) throw failure('resources.invalid');
        if (body.value === null) delete own.trust;
        else own.trust = body.value;
        break;
      case 'enable':
      case 'disable':
      case 'inherit': {
        if (!resource) throw failure('resources.missing', 404);
        const selections = own[resource.kind] ??= {};
        if (body.action === 'inherit') delete selections[resource.path];
        else selections[resource.path] = body.action === 'enable';
        break;
      }
      default:
        throw failure('resources.invalid');
    }
    writeJsonFileAtomic(file, state, { indent: 2 });
    changed(global ? undefined : cwd);
    return { ok: true };
  }

  function forgetWorkspace(id) {
    const state = read();
    if (!state.workspaces || !Object.hasOwn(state.workspaces, id)) return;
    delete state.workspaces[id];
    writeJsonFileAtomic(file, state, {indent:2});
  }

  return { list, save, policy, blocks, blocksGlobal: () => maintenance.has(undefined), forgetWorkspace };
}
