import path from 'node:path';

export function createPromptLoader({ getAgentDir, loadProjectContextFiles, createResourceLoader }) {
  function contextFiles(cwd, {readParentAgents = true} = {}) {
    const agentDir = getAgentDir();
    const nativeContext = loadProjectContextFiles({cwd, agentDir});
    return readParentAgents ? nativeContext : nativeContext.filter(({path: file}) =>
      [path.resolve(cwd), path.resolve(agentDir)].includes(path.resolve(path.dirname(file))));
  }

  function resourceLoader(cwd, { beforeAgentStart = undefined, resourcePolicy = undefined } = {}) {
    return createResourceLoader({
      cwd,
      agentDir: getAgentDir(),
      beforeAgentStart,
      resourcePolicy,
    });
  }
  return { contextFiles, resourceLoader };
}
