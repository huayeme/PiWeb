import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { t } from './i18n.mjs';

const resourceKinds = ['extensions', 'skills'];
const outsideAgentSkills = path.join(process.env.HOME || os.homedir(), '.agents');
function keepResource(resource, agentDir) {
  if (resource.metadata.baseDir && path.relative(outsideAgentSkills, resource.metadata.baseDir) === '') return false;
  const backups = path.join(path.dirname(agentDir), 'config', 'resource-backups');
  const relative = path.relative(backups, resource.path);
  return path.isAbsolute(relative) || relative === '..' || relative.startsWith('..' + path.sep);
}
const resourceName = resourcePath => {
  const stem = path.basename(resourcePath, path.extname(resourcePath));
  return /^(?:index|skill)$/i.test(stem) ? path.basename(path.dirname(resourcePath)) : stem;
};
function ownPath(file) {
  try { return path.relative(file, fs.realpathSync(file)) === ''; }
  catch { return false; }
}

export function createPiResourceAdapter({kernel, sdkEntry, requireSdk, health, createPort, methods}) {
  const loaderContexts = new WeakMap();
  const modelListeners = new WeakMap();
  const reportResources = new Map();
  const loadedAt = new Map();
  const reportVersions = new Map();
  let globalReportVersion = 0;
  let defaults, settingsSchema, compile;
  const validators = new Map();
  const reportVersion = cwd => `${globalReportVersion}/${reportVersions.get(cwd) ?? 0}`;
  const sdkModule = file => requireSdk(fileURLToPath(new URL(file, sdkEntry())));
  const sdkResourcePaths = () => sdkModule('core/source-info.js');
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

  function packageInfo(manager, item) {
    const resolved = manager.parseSource(item.source);
    const root = resolved.type === 'git' ? manager.getGitInstallRoot(item.scope)
      : resolved.type === 'npm' ? manager.getNpmInstallRoot(item.scope, false) : null;
    let uninstall = false;
    if (root && item.installedPath) {
      const relative = path.relative(root, item.installedPath);
      uninstall = !!relative && !path.isAbsolute(relative) && relative !== '..' && !relative.startsWith('..' + path.sep) &&
        ownPath(item.installedPath);
    }
    const settingsFile = path.join(manager.getBaseDirForScope(item.scope), 'settings.json');
    return {source:item.source, scope:item.scope, installed:!!item.installedPath, uninstall,
      ...(ownPath(settingsFile) ? {} : {removable:false})};
  }

  function settingsLayers(cwd, agentDir, trusted) {
    const manager = kernel().SettingsManager.create(cwd, agentDir, {projectTrusted:projectTrust(cwd, agentDir, trusted)});
    return {user:manager.getGlobalSettings(), project:manager.getProjectSettings(), effective:manager.getSettings()};
  }

  function promptSources(cwd, agentDir, trusted) {
    const settingsManager = kernel().SettingsManager.create(cwd, agentDir, {projectTrusted:trusted});
    const loader = new (kernel().DefaultResourceLoader)({cwd, agentDir, settingsManager});
    return {system:loader.discoverSystemPromptFile() ?? null, append:loader.discoverAppendSystemPromptFile() ?? null};
  }

  async function removeConfiguredPackage({cwd, agentDir, scope, source, uninstall, trusted}) {
    const local = scope === 'project';
    const file = path.join(local ? path.join(cwd, '.pi') : agentDir, 'settings.json');
    if (!ownPath(file)) {
      throw Object.assign(new Error(t('resources.cannotRemove')), {status:409});
    }
    const settingsManager = kernel().SettingsManager.create(cwd, agentDir, {projectTrusted:local && trusted});
    const manager = new (kernel().DefaultPackageManager)({cwd, agentDir, settingsManager, commandOutput:'capture'});
    const declared = manager.listConfiguredPackages().find(item => item.scope === scope && item.source === source);
    if (!declared) throw Object.assign(new Error(t('resources.missing')), {status:404});
    if (uninstall !== packageInfo(manager, declared).uninstall) {
      throw Object.assign(new Error(t('settings.error.conflict')), {status:409});
    }
    if (uninstall) await manager.removeAndPersist(source, {local});
    else manager.removeSourceFromSettings(source, {local});
    await settingsManager.flush();
    const error = settingsManager.drainErrors().find(issue => issue.scope === (local ? 'project' : 'global'));
    if (error) throw error.error;
  }

  async function listResourceInventory({cwd, agentDir, trusted, global = false, inspectBlocked = false}) {
    const settingsManager = kernel().SettingsManager.create(cwd, agentDir, {
      projectTrusted:!global && (inspectBlocked || projectTrust(cwd, agentDir, trusted)),
    });
    const manager = new (kernel().DefaultPackageManager)({cwd, agentDir, settingsManager});
    const resolved = await manager.resolve(async () => 'skip');
    const { getResourcePathKey } = sdkResourcePaths();
    const entries = resourceKinds.flatMap(kind => resolved[kind].filter(resource =>
      keepResource(resource, agentDir) && ['user', 'project'].includes(resource.metadata.scope),
    ).map(resource => ({
      kind, path:resource.path, scope:resource.metadata.scope, origin:resource.metadata.origin, enabled:resource.enabled,
    })));
    const skillPaths = entries.filter(entry => entry.kind === 'skills').map(entry => entry.path);
    const skillByPath = new Map(skillPaths.map(entry => [getResourcePathKey(entry), entry]));
    const names = new Map();
    const {skills, diagnostics} = kernel().loadSkills({cwd, agentDir, skillPaths, includeDefaults:false});
    for (const skill of skills) {
      const entry = matchingResourcePath(skillByPath, skill.filePath);
      if (entry && !names.has(entry)) names.set(entry, skill.name);
    }
    return {
      resources:entries.map(entry => ({...entry, name:names.get(entry.path) ?? resourceName(entry.path)})),
      packages:manager.listConfiguredPackages().map(item => packageInfo(manager, item)),
      issues:[...(resolved.installFailures ?? []).map(({source, scope, message}) => ({path:source, scope, message, type:'error'})),
        ...diagnostics.map(({path, type, message}) => ({path, type, message, scope:path && matchingResourcePath(skillByPath, path)?.scope}))],
    };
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
    const {cwd, settingsManager, version, resolvedPaths, issues} = loaderContexts.get(loader);
    if (version !== reportVersion(cwd)) return;
    const loadedResource = (kind, filePath, name) => ({
      kind, filePath, name,
      path:matchingResourcePath(resolvedPaths.get(kind), filePath) ?? filePath,
    });
    const extensionResult = loader.getExtensions();
    const skillResult = loader.getSkills();
    const extensions = extensionResult.extensions
      .filter(extension => !extension.path.startsWith('<inline') && !extension.path.startsWith('builtin:'))
      .map(extension => loadedResource('extensions', extension.resolvedPath, resourceName(extension.path)));
    const skills = skillResult.skills.map(skill => loadedResource('skills', skill.filePath, skill.name));
    const resources = [...extensions, ...skills];
    const loaded = [...new Set(resources.flatMap(resource => [resource.path, resource.filePath]))];
    const diagnostics = [
      ...issues.map(({source, scope, message}) => ({path:source, scope, message, type:'error'})),
      ...extensionResult.errors.map(({path, error}) => ({path, message:error, type:'error'})),
      ...(extensionResult.warnings ?? []).map(({path, warning}) => ({path, message:warning, type:'warning'})),
      ...skillResult.diagnostics,
      ...loader.getPrompts().diagnostics ?? [],
    ];
    loadedAt.set(cwd, Date.now());
    reportResources.set(cwd, {trusted:settingsManager.isProjectTrusted(), loaded, resources,
      ...(diagnostics.length ? {issues:diagnostics} : {})});
  }
  return {
    settingsDefaults() {
      defaults ??= {
        ...sdkModule('core/settings-defaults.js').SETTINGS_DEFAULTS,
        httpIdleTimeoutMs:sdkModule('core/http-dispatcher.js').DEFAULT_HTTP_IDLE_TIMEOUT_MS,
      };
      return defaults;
    },
    validateSettingsValues(values) {
      settingsSchema ??= sdkModule('core/settings-schema.js').SettingsSchema;
      compile ??= createRequire(new URL(sdkEntry()))('typebox/compile').Compile;
      for (const [key, value] of Object.entries(values)) {
        if (value === null) continue;
        if (!validators.has(key)) {
          const schema = key.split('.').reduce((node, name) => node?.properties?.[name], settingsSchema);
          if (!schema) return key;
          validators.set(key, compile(schema));
        }
        if (!validators.get(key).Check(value)) return key;
      }
      return null;
    },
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
    settingsLayers,
    promptSources,
    removeConfiguredPackage,
    listResourceInventory,
    resourceReport: cwd => reportResources.get(cwd),
    resourceLoadedAt: cwd => loadedAt.get(cwd) ?? null,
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
      options.extensionFactories = [
        {name:'codemode', factory:kernel().createCodemodeExtension(), replaceable:true, builtin:true},
        ...(options.extensionFactories ?? []),
      ];
      if (beforeAgentStart) {
        options.extensionFactories = [...(options.extensionFactories || []), pi => {
          pi.on('model_select', () => {
            for (const listener of listeners) listener();
          });
          pi.on('before_agent_start', event => {
            const {contextFiles, customPrompt, appendSystemPrompt, addedPrompt} = beforeAgentStart();
            const current = event.systemPromptOptions;
            if (current.customPrompt === loader.getSystemPrompt()) {
              current.customPrompt = customPrompt;
            }
            if (current.forceSystemPrompt !== undefined) {
              current.forceSystemPrompt = [current.forceSystemPrompt, addedPrompt].filter(Boolean).join('\n\n');
            } else if (current.appendSystemPrompt === loader.getAppendSystemPrompt().join('\n\n')) {
              current.appendSystemPrompt = appendSystemPrompt;
            } else if (addedPrompt) current.appendSystemPrompt = [current.appendSystemPrompt, addedPrompt].filter(Boolean).join('\n\n');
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
      const context = {cwd, agentDir, settingsManager, resourcePolicy, resolvedPaths, issues:[], version:reportVersion(cwd)};
      loader.packageManager.resolve = async (...args) => {
        const resolved = await resolveResources(...args);
        context.issues = resolved.installFailures ?? [];
        const { getResourcePathKey } = sdkResourcePaths();
        for (const kind of resourceKinds) {
          resolved[kind] = resolved[kind].filter(resource => keepResource(resource, agentDir))
            .map(resource => ({
              ...resource,
              // Pi sets trust to false while loading extensions that decide project trust.
              enabled: (settingsManager.isProjectTrusted() ? resourcePolicy?.project?.[kind]?.[resource.path] : undefined)
                ?? resourcePolicy?.[kind]?.[resource.path] ?? resource.enabled,
            }));
          resolvedPaths.set(kind, new Map(resolved[kind].filter(resource => resource.enabled)
            .map(resource => [getResourcePathKey(resource.path), resource.path])));
        }
        return resolved;
      };
      loaderContexts.set(loader, context);
      return loaders.wrap(loader);
    },
  };
}
