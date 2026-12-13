import path from 'node:path';
import { readJsonFile, writeJsonFileAtomic } from '../../core/json-store.mjs';
import { t } from '../../core/i18n.mjs';

const kinds = ['extensions', 'skills'];
const failure = (key, status = 400) => Object.assign(new Error(t(key)), { status });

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

export function createPiResources({ file, agentDir, pi, settings, workspaceId, changed, busy }) {
  const read = () => readJsonFile(file, () => ({}));
  const workspaceEntry = (state, cwd) => state.workspaces?.[workspaceId(cwd)] ?? {};
  const policy = cwd => {
    const state = read();
    const workspace = workspaceEntry(state, cwd);
    return {
      trust: workspace.trust,
      ...Object.fromEntries(kinds.map(kind => [kind, { ...state.global?.[kind], ...workspace[kind] }])),
    };
  };

  function trust(cwd) {
    const current = policy(cwd);
    const trustOverride = current.trust ?? null;
    const report = pi.resourceReport(cwd);
    return {
      trusted: trustOverride ?? report?.trusted ?? pi.projectTrust(cwd, agentDir),
      trustOverride,
      inheritedOverrides:kinds.some(kind => Object.keys(current[kind]).length > 0),
      trustSource: trustOverride !== null ? 'web' : report ? 'runtime' : 'pi',
    };
  }

  const trustedForInventory = (state, cwd) => workspaceEntry(state, cwd).trust ?? pi.projectTrust(cwd, agentDir);

  async function inventory(cwd, validate) {
    validate();
    if (!workspaceId(cwd)) throw failure('workspace.unavailable', 404);
    const trusted = trustedForInventory(read(), cwd);
    const {resources} = await pi.listResourceInventory({cwd, agentDir, trusted});
    return {resources, trusted};
  }

  function snapshot(cwd, scanned, validate) {
    validate();
    const state = read();
    return {...scanned, state, trusted:scanned.trusted && trustedForInventory(state, cwd)};
  }

  function describe(cwd, {resources, state, trusted}) {
    const own = workspaceEntry(state, cwd);
    const report = pi.resourceReport(cwd);
    const loaded = report?.trusted === trusted ? report : null;
    const result = {tools:settings.viewTools(), extensions:[], skills:[]};
    for (const resource of resources) {
      const {kind, path, name, scope} = resource;
      if (!kinds.includes(kind) || (scope !== 'user' && (scope !== 'project' || !trusted))) continue;
      const preference = own[kind]?.[path];
      result[kind].push({
        path, name, scope,
        enabled:preference ?? state.global?.[kind]?.[path] ?? resource.enabled,
        loaded:isLoaded(resource, loaded),
        ...(scope === 'user' && typeof preference === 'boolean' ? {overrideScope:'project'} : {}),
      });
    }
    return result;
  }

  async function listAgent(cwd, validate = () => {}) {
    return describe(cwd, snapshot(cwd, await inventory(cwd, validate), validate));
  }

  async function saveAgent(cwd, body, validate = () => {}) {
    const {kind, enabled} = body ?? {};
    if (typeof enabled !== 'boolean' || (kind !== 'tools' && !kinds.includes(kind))) {
      throw failure('resources.invalid');
    }
    if (kind !== 'tools' && (typeof body.path !== 'string' || !path.isAbsolute(body.path) ||
        !['user', 'project'].includes(body.scope))) {
      throw failure('resources.invalid');
    }
    const current = snapshot(cwd, await inventory(cwd, validate), validate);
    if (kind === 'tools') {
      if (busy(undefined)) throw failure('settings.error.busy', 409);
      if (settings.saveTool(body.name, enabled)) changed(undefined);
    } else {
      const item = describe(cwd, current)[kind].find(row => row.path === body.path && row.scope === body.scope);
      if (!item) throw failure('resources.missing', 404);
      const project = item.scope === 'project' || item.overrideScope === 'project';
      const owner = project ? cwd : undefined;
      if (busy(owner)) throw failure('settings.error.busy', 409);
      if (item.enabled !== enabled) {
        const {state} = current;
        let own;
        if (project) {
          state.workspaces ??= {};
          own = state.workspaces[workspaceId(cwd)] ??= {};
        } else own = state.global ??= {};
        const selections = own[kind] ??= {};
        selections[item.path] = enabled;
        writeJsonFileAtomic(file, state, {indent:2});
        changed(owner);
      }
    }
    return describe(cwd, current);
  }

  function saveTrust(cwd, body) {
    if (body?.action !== 'trust' || (body.value !== null && typeof body.value !== 'boolean')) {
      throw failure('resources.invalid');
    }
    const id = workspaceId(cwd);
    if (!id) throw failure('workspace.unavailable', 404);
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

  return { trust, saveTrust, listAgent, saveAgent, policy };
}
