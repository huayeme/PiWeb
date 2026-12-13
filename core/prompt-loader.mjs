

import path from 'node:path';

export function createPromptLoader({ getAgentDir, loadProjectContextFiles, createResourceLoader, promptSources }) {
  function contextFiles(cwd, {readParentAgents = true} = {}) {
    const agentDir = getAgentDir();
    const nativeContext = loadProjectContextFiles({cwd, agentDir});
    return readParentAgents ? nativeContext : nativeContext.filter(({path: file}) =>
      [path.resolve(cwd), path.resolve(agentDir)].includes(path.resolve(path.dirname(file))));
  }

  function promptContext(cwd, preferences = {}) {
    const agentDir = getAgentDir();
    return {
      systemFile: path.join(agentDir, 'SYSTEM.md'),
      contextFiles: contextFiles(cwd, preferences),
      sources: promptSources(cwd, agentDir, preferences.trust),
    };
  }

  function resourceLoader(cwd, { beforeAgentStart, resourcePolicy } = {}) {
    return createResourceLoader({
      cwd,
      agentDir: getAgentDir(),
      beforeAgentStart,
      resourcePolicy,
    });
  }
  return { promptContext, contextFiles, resourceLoader };
}
