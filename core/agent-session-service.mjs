import path from 'node:path';
import { createPromptLoader } from './prompt-loader.mjs';
import { effectiveRolePrompt, readSessionPreferences } from './session-preferences.mjs';

export function createAgentSessionService({pi, health, workspaces, paths, settings, getRegistry, getModelRuntime, createPiResources, resolvePrompts}) {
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
    backupDir:path.join(paths.configDir, 'resource-backups'),
    workspaceId:workspaces.workspaceIdFor,
    pi,
    settings,
    changed:reloadResources,
    busy:cwd => getRegistry().hasBusySessions(cwd) || getRegistry().hasActiveRequests(cwd),
    quiesce:cwd => getRegistry().quiesceResources(cwd),
  });

  function projectPreferences(cwd) {
    const readParentAgentsOverride = workspaces.readParentAgentsOverride(cwd);
    const readParentAgentsDefault = settings.readLocal().readParentAgents !== false;
    return {
      readParentAgentsOverride, readParentAgentsDefault,
      readParentAgents:readParentAgentsOverride ?? readParentAgentsDefault,
    };
  }
  const nativePromptSources = cwd => ({
    global:pi.promptSources(cwd, paths.agentDir, false),
    effective:resources.promptSources(cwd),
    context:contextFiles(cwd),
    readParentAgents:projectPreferences(cwd).readParentAgents,
  });

  async function build(manager, cwd) {
    resources.assertAvailable(cwd);
    const loader = resourceLoader(cwd, {
      resourcePolicy:resources.policy(cwd),
      beforeAgentStart:() => resolvePrompts(cwd, effectiveRolePrompt(readSessionPreferences(manager))),
    });
    await loader.reload();
    const {session} = await pi.createAgentSession({
      cwd, sessionManager:manager, modelRuntime:await getModelRuntime(), resourceLoader:loader,
    });
    return session;
  }

  return {build, reloadResources, resources, nativePromptSources, projectPreferences};
}
