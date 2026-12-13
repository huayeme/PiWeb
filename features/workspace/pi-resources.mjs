import { readJsonFile, writeJsonFileAtomic } from '../../core/json-store.mjs';
import { t } from '../../core/i18n.mjs';

const kinds = ['extensions', 'skills'];
const failure = (key, status = 400) => Object.assign(new Error(t(key)), { status });

export function createPiResources({ file, agentDir, pi, workspaceId, changed, busy }) {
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

  return { trust, saveTrust, policy };
}
