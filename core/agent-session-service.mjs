import path from 'node:path';
import { createPromptLoader } from './prompt-loader.mjs';

export function createAgentSessionService({pi, health, workspaces, paths, settings, getRegistry, getModelRuntime, createPiResources}) {
  const {resourceLoader, contextFiles} = health.create('promptLoader', () => createPromptLoader(pi));

  function reloadResources(cwd) {
    pi.clearExtensionCache();
    pi.invalidateResourceReports(cwd);
    const registry = getRegistry();
    registry.invalidate(cwd, {retire:true});
    if (cwd === undefined) registry.broadcast({kind:'model'});
    else registry.broadcastWorkspace(cwd, {kind:'model'});
  }

  const resources = createPiResources({
    file:path.join(paths.configDir, 'pi-resources.json'),
    agentDir:paths.agentDir,
    workspaceId:workspaces.workspaceIdFor,
    pi,
    settings,
    changed:reloadResources,
    busy:cwd => getRegistry().hasBusySessions(cwd) || getRegistry().hasActiveRequests(cwd),
  });

  function projectPreferences(cwd) {
    const readParentAgentsOverride = workspaces.readParentAgentsOverride(cwd);
    const readParentAgentsDefault = settings.readLocal().readParentAgents !== false;
    return {
      readParentAgentsOverride, readParentAgentsDefault,
      readParentAgents:readParentAgentsOverride ?? readParentAgentsDefault,
    };
  }
  const projectContext = cwd => contextFiles(cwd, projectPreferences(cwd));

  async function build(manager, cwd) {
    const loader = resourceLoader(cwd, {
      resourcePolicy:resources.policy(cwd),
      beforeAgentStart:() => ({contextFiles:projectContext(cwd)}),
    });
    await loader.reload();
    const {session} = await pi.createAgentSession({
      cwd, sessionManager:manager, modelRuntime:await getModelRuntime(), resourceLoader:loader,
    });
    return session;
  }

  return {build, reloadResources, resources, projectContext, projectPreferences};
}
