import path from 'node:path';
import { createPromptLoader } from './prompt-loader.mjs';
import { readSessionIdentity } from '../features/chat/session-identity.mjs';
import { createPiResources } from '../features/workspace/pi-resources.mjs';

export function createAgentSessionService({pi, health, workspaces, paths, settings, getRegistry, getModelRuntime}) {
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
    changed:reloadResources,
    busy:cwd => getRegistry().hasBusySessions(cwd) || getRegistry().hasActiveRequests(cwd),
  });

  async function build(manager, cwd) {
    const loader = resourceLoader(cwd, {
      resourcePolicy:resources.policy(cwd),
      beforeAgentStart:() => {
        const readParentAgents = workspaces.readParentAgentsOverride(cwd) ?? (settings.readLocal().readParentAgents !== false);
        return {
          contextFiles:contextFiles(cwd, {readParentAgents}),
          appendPrompt:readSessionIdentity(manager).prompt,
        };
      },
    });
    await loader.reload();
    const {session} = await pi.createAgentSession({
      cwd, sessionManager:manager, modelRuntime:await getModelRuntime(), resourceLoader:loader,
    });
    return session;
  }

  return {build, reloadResources, resources};
}
