import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

const resourceKinds = ['extensions', 'skills'];
const outsideAgentSkills = path.join(process.env.HOME || os.homedir(), '.agents');
const keepResource = resource => !resource.metadata.baseDir || path.relative(outsideAgentSkills, resource.metadata.baseDir) !== '';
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
  const projectTrust = (cwd, agentDir, override) => {
    if (typeof override === 'boolean') return override;
    const decision = new (kernel().ProjectTrustStore)(agentDir).get(cwd);
    if (decision !== null) return decision;
    const settings = kernel().SettingsManager.create(cwd, agentDir, { projectTrusted: false });
    return !kernel().hasTrustRequiringProjectResources(cwd) || settings.getDefaultProjectTrust() === 'always';
  };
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
    const {cwd, settingsManager, version} = loaderContexts.get(loader);
    if (version !== reportVersion(cwd)) return;
    reportResources.set(cwd, { trusted: settingsManager.isProjectTrusted() });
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
      loader.packageManager.resolve = async (...args) => {
        const resolved = await resolveResources(...args);
        for (const kind of resourceKinds) {
          resolved[kind] = resolved[kind].filter(keepResource)
            .map(resource => ({
              ...resource,
              enabled: resourcePolicy?.[kind]?.[resource.path] ?? resource.enabled,
            }));
        }
        return resolved;
      };
      loaderContexts.set(loader, { cwd, agentDir, settingsManager, resourcePolicy, version:reportVersion(cwd) });
      return loaders.wrap(loader);
    },
  };
}
