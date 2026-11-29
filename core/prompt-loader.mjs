

import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const requireSdk = createRequire(import.meta.url);
let sdk;
function kernel() {
  return sdk ??= requireSdk(fileURLToPath(import.meta.resolve("@earendil-works/pi-coding-agent")));
}

function workspaceAgentsFile(cwd) {
  const file = path.join(cwd, "AGENTS.md");
  try {
    if (fs.statSync(file).isFile()) {
      return [{ path: file, content: fs.readFileSync(file, "utf8").replace(/^\uFEFF/, "") }];
    }
  } catch (error) { if (error.code !== 'ENOENT') throw error; }
  return [];
}

export function promptContext(cwd, {readParentAgents = true} = {}) {
  const {getAgentDir, loadProjectContextFiles} = kernel();
  const agentDir = getAgentDir();
  const systemFile = path.join(agentDir, 'SYSTEM.md');
  let systemPrompt;
  try { systemPrompt = fs.readFileSync(systemFile, 'utf8').replace(/^\uFEFF/, ''); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
  const contextFiles = readParentAgents
    ? loadProjectContextFiles({cwd, agentDir}) : workspaceAgentsFile(cwd);
  return {systemFile, systemPrompt, contextFiles};
}

export function resourceLoader(cwd, { readParentAgents = true, extensionFactories = [] } = {}) {
  const { DefaultResourceLoader, getAgentDir } = kernel();
  const globalSystem = path.join(getAgentDir(), "SYSTEM.md");
  return new DefaultResourceLoader({
    cwd,
    agentDir: getAgentDir(),
    extensionFactories,
    // Only skills under this instance's agent/ dir are loaded; ~/.agents/skills is not scanned.
    noSkills: true,
    additionalSkillPaths: [path.join(getAgentDir(), "skills")],

    systemPrompt: fs.existsSync(globalSystem) ? globalSystem : "",
    appendSystemPrompt: [],
    ...(readParentAgents
      ? {}
      : { noContextFiles: true, agentsFilesOverride: () => ({ agentsFiles: workspaceAgentsFile(cwd) }) }),
  });
}
