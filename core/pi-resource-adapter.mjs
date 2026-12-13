import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

const resourceKinds = ['extensions', 'skills'];
const outsideAgentSkills = path.join(process.env.HOME || os.homedir(), '.agents');
const keepResource = resource => !resource.metadata.baseDir || path.relative(outsideAgentSkills, resource.metadata.baseDir) !== '';
const resourceName = resourcePath => {
  const stem = path.basename(resourcePath, path.extname(resourcePath));
  return /^(?:index|skill)$/i.test(stem) ? path.basename(path.dirname(resourcePath)) : stem;
};
function readPromptFile(file) {
  if (!file) return;
  try { return fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
}

export function createPiResourceAdapter({kernel, sdkEntry, requireSdk, health, createPort, methods}) {
  const loaderContexts = new WeakMap();
  const modelListeners = new WeakMap();
  const reportResources = new Map();
  const reportVersions = new Map();
  let globalReportVersion = 0;
  const reportVersion = cwd => `${globalReportVersion}/${reportVersions.get(cwd) ?? 0}`;
  const sdkResourcePaths = () => requireSdk(fileURLToPath(new URL('core/source-info.js', sdkEntry())));
  function matchingResourcePath(paths, filePath) {
    const { getResourcePathKey, isSyntheticPath } = sdkResourcePaths();
    let key = getResourcePathKey(filePath);
    if (isSyntheticPath(filePath)) return paths.get(key);
    for (;;) {
      if (paths.has(key)) return paths.get(key);
      const parent = path.dirname(key);
      if (parent === key) return undefined;
      key = parent;
    }
  }
  const projectTrust = (cwd, agentDir, override) => {
    if (typeof override === 'boolean') return override;
    const decision = new (kernel().ProjectTrustStore)(agentDir).get(cwd);
    if (decision !== null) return decision;
    const settings = kernel().SettingsManager.create(cwd, agentDir, { projectTrusted: false });
    return !kernel().hasTrustRequiringProjectResources(cwd) || settings.getDefaultProjectTrust() === 'always';
  };
  async function listResourceInventory({cwd, agentDir, trusted}) {
    const settingsManager = kernel().SettingsManager.create(cwd, agentDir, {
      projectTrusted:projectTrust(cwd, agentDir, trusted),
    });
    const manager = new (kernel().DefaultPackageManager)({cwd, agentDir, settingsManager});
    const resolved = await manager.resolve(async () => 'skip');
    const { getResourcePathKey } = sdkResourcePaths();
    const entries = resourceKinds.flatMap(kind => resolved[kind].filter(resource =>
      keepResource(resource) && ['user', 'project'].includes(resource.metadata.scope),
    ).map(resource => ({
      kind, path:resource.path, scope:resource.metadata.scope, enabled:resource.enabled,
    })));
    const skillPaths = entries.filter(entry => entry.kind === 'skills').map(entry => entry.path);
    const skillByPath = new Map(skillPaths.map(entry => [getResourcePathKey(entry), entry]));
    const names = new Map();
    const {skills} = kernel().loadSkills({cwd, agentDir, skillPaths, includeDefaults:false});
    for (const skill of skills) {
      const entry = matchingResourcePath(skillByPath, skill.filePath);
      if (entry && !names.has(entry)) names.set(entry, skill.name);
    }
    return {resources:entries.map(entry => ({...entry, name:names.get(entry.path) ?? resourceName(entry.path)}))};
  }
  const loaders = createPort(loader => ({
    ...methods(loader, ['getExtensions', 'getSkills', 'getPrompts']),
    async reload() {
      const { cwd, agentDir, settingsManager, resourcePolicy } = loaderContexts.get(loader);
      const trustStore = new (kernel().ProjectTrustStore)(agentDir);
      if (typeof resourcePolicy?.trust === 'boolean' || !kernel().hasTrustRequiringProjectResources(cwd)) {
        settingsManager.setProjectTrusted(projectTrust(cwd, agentDir, resourcePolicy?.trust));
        await loader.reload();
      } else {
        const { resolveProjectTrusted } = requireSdk(fileURLToPath(new URL('core/project-trust.js', sdkEntry())));
        const { createProjectTrustContext } = requireSdk(fileURLToPath(new URL('cli/project-trust.js', sdkEntry())));
        const projectTrustContext = createProjectTrustContext({ cwd, mode:'rpc', hasUI:false, settingsManager });
        await loader.reload({
          resolveProjectTrust: ({ extensionsResult }) => resolveProjectTrusted({
            cwd, trustStore, extensionsResult, projectTrustContext,
            defaultProjectTrust: settingsManager.getDefaultProjectTrust(),
            onExtensionError: message => health.recordTransient('piExtensions', new Error(message)),
          }),
        });
      }
    },
  }));
  function reportLoadedResources(loader) {
    const {cwd, settingsManager, version, resolvedPaths} = loaderContexts.get(loader);
    if (version !== reportVersion(cwd)) return;
    const loadedResource = (kind, filePath, name) => ({
      kind, filePath, name,
      path:matchingResourcePath(resolvedPaths.get(kind), filePath) ?? filePath,
    });
    const extensions = loader.getExtensions().extensions
      .filter(extension => !extension.path.startsWith('<inline'))
      .map(extension => loadedResource('extensions', extension.resolvedPath, resourceName(extension.path)));
    const skills = loader.getSkills().skills.map(skill => loadedResource('skills', skill.filePath, skill.name));
    const resources = [...extensions, ...skills];
    const loaded = [...new Set(resources.flatMap(resource => [resource.path, resource.filePath]))];
    reportResources.set(cwd, {trusted:settingsManager.isProjectTrusted(), loaded, resources});
  }
  return {
    unwrap:loaders.unwrap,
    settingsFor:loader => loaderContexts.get(loader)?.settingsManager,
    observeModel(loader, listener) {
      const listeners = modelListeners.get(loader);
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    reportLoaded(loader) {
      if (loader && loaderContexts.has(loader)) reportLoadedResources(loader);
    },
    clearExtensionCache() {
      requireSdk(fileURLToPath(new URL('core/extensions/loader.js', sdkEntry()))).clearExtensionCache();
    },
    projectTrust,
    listResourceInventory,
    resourceReport: cwd => reportResources.get(cwd),
    invalidateResourceReports(cwd) {
      if (cwd === undefined) {
        globalReportVersion++;
        reportResources.clear();
        reportVersions.clear();
      } else {
        reportVersions.set(cwd, (reportVersions.get(cwd) ?? 0) + 1);
        reportResources.delete(cwd);
      }
    },
    createResourceLoader({beforeAgentStart, resourcePolicy, ...options}) {
      let loader;
      const listeners = new Set();
      if (beforeAgentStart) {
        options.extensionFactories = [...(options.extensionFactories || []), pi => {
          pi.on('model_select', () => {
            for (const listener of listeners) listener();
          });
          pi.on('before_agent_start', event => {
            const {contextFiles} = beforeAgentStart();
            const current = event.systemPromptOptions;
            if (current.customPrompt === loader.getSystemPrompt()) {
              current.customPrompt = readPromptFile(loader.discoverSystemPromptFile());
            }
            if (current.appendSystemPrompt === loader.getAppendSystemPrompt().join('\n\n')) {
              current.appendSystemPrompt = readPromptFile(loader.discoverAppendSystemPromptFile()) || '';
            }
            const baseContext = loader.getAgentsFiles().agentsFiles;
            if (current.contextFiles.length === baseContext.length &&
                current.contextFiles.every((file, index) => {
                  const original = baseContext[index];
                  return file.path === original.path && file.content === original.content;
                })) {
              current.contextFiles = contextFiles;
            }
          });
        }];
      }
      const { cwd, agentDir } = options;
      const settingsManager = kernel().SettingsManager.create(cwd, agentDir, { projectTrusted: false });
      loader = new (kernel().DefaultResourceLoader)({ ...options, settingsManager });
      modelListeners.set(loader, listeners);
      const resolveResources = loader.packageManager.resolve.bind(loader.packageManager);
      const resolvedPaths = new Map(resourceKinds.map(kind => [kind, new Map()]));
      loader.packageManager.resolve = async (...args) => {
        const resolved = await resolveResources(...args);
        const { getResourcePathKey } = sdkResourcePaths();
        for (const kind of resourceKinds) {
          resolved[kind] = resolved[kind].filter(keepResource)
            .map(resource => ({
              ...resource,
              enabled: resourcePolicy?.[kind]?.[resource.path] ?? resource.enabled,
            }));
          resolvedPaths.set(kind, new Map(resolved[kind].filter(resource => resource.enabled)
            .map(resource => [getResourcePathKey(resource.path), resource.path])));
        }
        return resolved;
      };
      loaderContexts.set(loader, { cwd, agentDir, settingsManager, resourcePolicy, resolvedPaths, version:reportVersion(cwd) });
      return loaders.wrap(loader);
    },
  };
}
