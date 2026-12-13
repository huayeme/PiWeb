import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { createModuleHealth } from './module-health.mjs';
import { t } from './i18n.mjs';

const requireSdk = createRequire(import.meta.url);
const packageName = '@earendil-works/pi-coding-agent';
const explicitModelEntry = 'PiWeb-explicit-model';
const selectedModels = new WeakMap();
const toolSelections = new WeakMap();
const changedThinking = new WeakSet();
const resourceKinds = ['extensions', 'skills'];
const outsideAgentSkills = path.join(process.env.HOME || os.homedir(), '.agents');
const keepResource = resource => !resource.metadata.baseDir || path.relative(outsideAgentSkills, resource.metadata.baseDir) !== '';
function readPromptFile(file) {
  if (!file) return;
  try { return fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
}

function selectedModel(manager) {
  const count = manager.getEntryCount?.();
  const cached = selectedModels.get(manager);
  if (cached && count !== undefined && cached.count === count) return cached.selection;
  const explicit = manager.getEntries().findLast(entry => entry.type === 'custom' && entry.customType === explicitModelEntry);
  const selection = explicit?.data ?? null;
  selectedModels.set(manager, {count, selection});
  return selection;
}

function unavailableModel(session) {
  const selection = selectedModel(session.sessionManager);
  if (!selection) return null;
  const { provider, id } = selection;
  return session.modelRuntime.getModel(provider, id) && session.modelRuntime.hasConfiguredAuth(provider)
    ? null : selection;
}

function assertModelAvailable(session) {
  const model = unavailableModel(session);
  if (model) throw Object.assign(new Error(t('model.explicitUnavailable', { model: `${model.provider}/${model.id}` })), { status: 409 });
}

function pendingTools(session) {
  const choice = toolSelections.get(session);
  if (!choice) return null;
  const branch = session.sessionManager.getBranch();
  const anchor = choice.leaf === null ? -1 : branch.findIndex(entry => entry.id === choice.leaf);
  if (anchor === -1 && choice.leaf !== null) return null;
  return branch.slice(anchor + 1).some(entry => entry.type === 'message') ? null : choice;
}

// The application receives explicit ports, not Pi instances. Only this module unwraps them.
function createPort(wrap) {
  const ports = new WeakMap();
  const instances = new WeakMap();
  return {
    wrap(instance) {
      if (instance == null) return instance;
      if (!ports.has(instance)) {
        const port = Object.freeze(wrap(instance));
        ports.set(instance, port);
        instances.set(port, instance);
      }
      return ports.get(instance);
    },
    unwrap(port) {
      if (port == null) return port;
      const instance = instances.get(port);
      if (!instance) throw new TypeError('Expected a PiWeb adapter port');
      return instance;
    },
  };
}

function methods(instance, required, optional = []) {
  const names = [...required, ...optional.filter(name => typeof instance[name] === 'function')];
  return Object.fromEntries(names.map(name => [name, (...args) => instance[name](...args)]));
}

const managers = createPort(instance => methods(instance, [
  'getSessionId', 'getSessionFile', 'getSessionDir', 'getCwd', 'getHeader', 'getEntries',
  'getEntry', 'getBranch', 'getLeafId', 'appendSessionInfo', 'appendCustomEntry',
  'branch', 'resetLeaf', 'createBranchedSession', 'newSession',
], ['getSessionName']));
const runtimes = createPort(instance => methods(instance, [
  'getAvailable', 'getAvailableSnapshot', 'getProviders', 'getModels', 'getModel',
  'getProviderAuthStatus', 'listCredentials', 'completeSimple', 'login', 'logout',
], ['getProvider', 'refresh']));
const sessions = createPort(instance => ({
  ...methods(instance, [
    'subscribe', 'abort', 'navigateTree',
    'getAllTools', 'setSessionName', 'exportToHtml', 'exportToJsonl',
  ], [
    'dispose', 'abortCompaction', 'getActiveToolNames',
    'getAvailableThinkingLevels', 'getLastAssistantText', 'getSessionStats',
  ]),
  get sessionId() { return instance.sessionId; },
  get sessionManager() { return managers.wrap(instance.sessionManager); },
  get modelRuntime() { return runtimes.wrap(instance.modelRuntime); },
  get model() { return unavailableModel(instance) ? null : instance.model; },
  get unavailableModel() { return unavailableModel(instance); },
  get explicitModel() { return selectedModel(instance.sessionManager) || null; },
  get hasPendingTools() { return !!pendingTools(instance); },
  get hasChangedThinking() { return changedThinking.has(instance); },
  get thinkingLevel() { return instance.thinkingLevel; },
  get isIdle() { return instance.isIdle; },
  async setModel(model, options) {
    await instance.setModel(model, options);
    instance.sessionManager.appendCustomEntry(explicitModelEntry, { provider: model.provider, id: model.id });
  },
  async selectAutomaticModel() {
    const { findInitialModel } = requireSdk(fileURLToPath(new URL('core/model-resolver.js', import.meta.resolve(packageName))));
    const settings = instance.settingsManager;
    const { model } = await findInitialModel({
      scopedModels: [], isContinuing: false, modelRuntime: instance.modelRuntime,
      defaultProvider: settings.getDefaultProvider(), defaultModelId: settings.getDefaultModel(),
      defaultThinkingLevel: settings.getDefaultThinkingLevel(), modelThinkingLevels: settings.getAllModelThinkingLevels(),
    });
    if (!model) return false;
    await instance.setModel(model, { persist:false });
    instance.sessionManager.appendCustomEntry(explicitModelEntry, null);
    return true;
  },
  setActiveToolsByName(names) {
    instance.setActiveToolsByName(names);
    toolSelections.set(instance, { names, leaf: instance.sessionManager.getLeafId() });
  },
  setThinkingLevel(level, options) {
    instance.setThinkingLevel(level, options);
    changedThinking.add(instance);
  },
  prompt(...args) { assertModelAvailable(instance); return instance.prompt(...args); },
  compact(...args) { assertModelAvailable(instance); return instance.compact(...args); },
  shutdownExtensions: async (reason = 'quit') => {
    const runner = instance.extensionRunner;
    if (runner?.hasHandlers?.('session_shutdown')) {
      await runner.emit({ type: 'session_shutdown', reason });
    }
  },
  getExtensionCommands: () => instance.extensionRunner?.getRegisteredCommands?.() || [],
  async executeExtensionCommand(name, args) {
    if (!instance.extensionRunner?.getCommand(name)) return false;
    await instance.prompt(args ? `/${name} ${args}` : `/${name}`);
    return true;
  },
  getSkills: () => instance.resourceLoader?.getSkills()?.skills || [],
  getPrompts: () => instance.resourceLoader?.getPrompts()?.prompts || [],
  skillCommandsEnabled: () => instance.settingsManager?.getEnableSkillCommands?.() !== false,
}));

// Keep SDK loading lazy: the web server sets its instance-specific agent directory first.
export function createPiAdapter(health = createModuleHealth()) {
  let namespace, entry, modelResolver, settingsValidators, nativeDefaults;
  const sdkEntry = () => entry ??= import.meta.resolve(packageName);
  const kernel = () => namespace ??= health.create('piKernel', () => requireSdk(fileURLToPath(sdkEntry())));
  const forward = name => (...args) => kernel()[name](...args);
  const loaderContexts = new WeakMap();
  const reportResources = new Map();
  const reportVersions = new Map();
  let globalReportVersion = 0;
  const reportVersion = cwd => `${globalReportVersion}/${reportVersions.get(cwd) ?? 0}`;
  const makeProjectSettings = (cwd, agentDir, projectTrusted) =>
    kernel().SettingsManager.create(cwd, agentDir, { projectTrusted });
  const settingsLayers = settings => ({
    effective: settings.getSettings(),
    project: settings.getProjectSettings(),
    user: settings.getGlobalSettings(),
  });
  const resourceEntries = resolved => resourceKinds.flatMap(kind => resolved[kind]
    .filter(keepResource)
    .map(resource => ({
      kind, path: resource.path, enabled: resource.enabled,
      scope: resource.metadata.scope, origin: resource.metadata.origin,
      source: resource.metadata.source,
    })));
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
        // Explicit Web decisions apply to this directory only.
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
    const extensions = loader.getExtensions();
    const skills = loader.getSkills();
    reportResources.set(cwd, {
      loaded: [...extensions.extensions.map(extension => extension.path), ...skills.skills.map(skill => skill.filePath)],
      trusted: settingsManager.isProjectTrusted(),
      loadedAt:Date.now(),
      issues: [...extensions.errors, ...(extensions.warnings || []), ...skills.diagnostics]
        .map(issue => ({ path:issue.path, message:String(issue.error || issue.message || issue) })),
    });
  }
  return Object.freeze({
    async createAgentSession({sessionManager, modelRuntime, resourceLoader, previous, retry = false, ...options}) {
      const loader = loaders.unwrap(resourceLoader);
      const manager = managers.unwrap(sessionManager);
      const runtime = runtimes.unwrap(modelRuntime);
      const explicit = manager && selectedModel(manager);
      const oldSession = sessions.unwrap(previous);
      const currentModel = retry && oldSession?.model?.id !== 'unknown' ? oldSession?.model : null;
      const desiredModel = currentModel ?? explicit;
      if (desiredModel && runtime) {
        const model = runtime.getModel(desiredModel.provider, desiredModel.id);
        options.model = model && runtime.hasConfiguredAuth(desiredModel.provider) ? model : {
          provider: 'unknown', api: 'unknown', id: 'unknown', name: 'unknown', baseUrl: '', reasoning: false,
          input: [], contextWindow: 0, maxTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
        };
      }
      const previousTools = oldSession && (retry ? { names:oldSession.getActiveToolNames() } : pendingTools(oldSession));
      if (oldSession && (retry || (changedThinking.has(oldSession) && !manager.getBranch().some(entry => entry.type === 'message')))) {
        options.thinkingLevel = oldSession.thinkingLevel;
      }
      const {session} = await kernel().createAgentSession({
        ...options,
        settingsManager: loaderContexts.get(loader)?.settingsManager,
        sessionManager: manager,
        modelRuntime: runtime,
        resourceLoader: loader,
      });
      try {
        if (loader) await session.bindExtensions({
          mode: 'rpc',
          commandContextActions: {
            waitForIdle: () => session.waitForIdle(),
            newSession: async () => ({cancelled:true}),
            fork: async () => ({cancelled:true}),
            navigateTree: async () => ({cancelled:true}),
            switchSession: async () => ({cancelled:true}),
            reload: async () => { throw new Error(t('resources.useWebReload')); },
          },
          onError: error => health.recordTransient('piExtensions', new Error(`${error.extensionPath}: ${error.error}`)),
        });
        if (desiredModel && session.model?.id === 'unknown' && runtime.hasConfiguredAuth(desiredModel.provider)) {
          const model = runtime.getModel(desiredModel.provider, desiredModel.id);
          if (model) await session.setModel(model, { persist:false });
        }
        if (retry && oldSession) session.setThinkingLevel(oldSession.thinkingLevel, {persist:false});
        if (oldSession && changedThinking.has(oldSession)) changedThinking.add(session);
        if (previousTools) {
          session.setActiveToolsByName(previousTools.names);
          toolSelections.set(session, { names:previousTools.names, leaf:manager.getLeafId() });
        }
      } catch (error) {
        session.dispose();
        throw error;
      }
      if (loader && loaderContexts.has(loader)) reportLoadedResources(loader);
      return {session:sessions.wrap(session)};
    },
    sessionEntryToContextMessages: forward('sessionEntryToContextMessages'),
    getAgentDir: forward('getAgentDir'),
    loadProjectContextFiles: forward('loadProjectContextFiles'),
    clearExtensionCache() {
      requireSdk(fileURLToPath(new URL('core/extensions/loader.js', sdkEntry()))).clearExtensionCache();
    },
    settingsDefaults() {
      if (!nativeDefaults) {
        const { SETTINGS_DEFAULTS } = requireSdk(fileURLToPath(new URL('core/settings-defaults.js', sdkEntry())));
        const { DEFAULT_THINKING_LEVEL } = requireSdk(fileURLToPath(new URL('core/defaults.js', sdkEntry())));
        const { DEFAULT_HTTP_IDLE_TIMEOUT_MS } = requireSdk(fileURLToPath(new URL('core/http-dispatcher.js', sdkEntry())));
        nativeDefaults = {
          ...SETTINGS_DEFAULTS,
          defaultThinkingLevel:DEFAULT_THINKING_LEVEL,
          httpIdleTimeoutMs:DEFAULT_HTTP_IDLE_TIMEOUT_MS,
        };
      }
      return nativeDefaults;
    },
    defaultToolOptions() {
      const { allToolNames } = requireSdk(fileURLToPath(new URL('core/tools/index.js', sdkEntry())));
      const { DEFAULT_TOOL_NAMES } = requireSdk(fileURLToPath(new URL('core/settings-manager.js', sdkEntry())));
      return { names:[...allToolNames], defaults:[...DEFAULT_TOOL_NAMES] };
    },
    projectTrust,
    async validateSettingsValues(patch) {
      settingsValidators ??= (async () => {
        const requireFromPi = createRequire(new URL(sdkEntry()));
        const [{SettingsSchema}, {Compile}] = await Promise.all([
          import(new URL('core/settings-schema.js', sdkEntry())),
          import(pathToFileURL(requireFromPi.resolve('typebox/compile')).href),
        ]);
        return {SettingsSchema, Compile, checks:new Map()};
      })();
      const {SettingsSchema, Compile, checks} = await settingsValidators;
      for (const [key, value] of Object.entries(patch)) {
        if (value === undefined) continue;
        const schema = key.split('.').reduce((node, name) => node?.properties?.[name], SettingsSchema);
        if (!schema) continue;
        if (!checks.has(key)) checks.set(key, Compile(schema));
        if (!checks.get(key).Check(value)) return key;
      }
      return null;
    },
    async listResourceInventory({ cwd, agentDir, global }) {
      const settingsManager = makeProjectSettings(cwd, agentDir, !global);
      const manager = new (kernel().DefaultPackageManager)({ cwd, agentDir, settingsManager });
      const resolved = await manager.resolve(() => Promise.resolve('skip'));
      return {
        resources: resourceEntries(resolved),
        packages: manager.listConfiguredPackages(),
        issues: (resolved.installFailures || []).map(issue => ({path:issue.source, message:issue.message, scope:issue.scope})),
      };
    },
    async removeConfiguredPackage({cwd, agentDir, source, global, trusted}) {
      const settingsManager = makeProjectSettings(cwd, agentDir, global ? false : trusted);
      const manager = new (kernel().DefaultPackageManager)({cwd, agentDir, settingsManager, commandOutput:'capture'});
      if (!manager.listConfiguredPackages().some(pkg => pkg.source === source && pkg.scope === (global ? 'user' : 'project'))) {
        throw Object.assign(new Error(t('resources.missing')), {status:404});
      }
      await manager.removeAndPersist(source, {local:!global});
      await settingsManager.flush();
      const error = settingsManager.drainErrors().find(issue => issue.scope === (global ? 'global' : 'project'));
      if (error) throw error.error;
    },
    settingsLayers: (cwd, agentDir, trusted) => settingsLayers(makeProjectSettings(cwd, agentDir, trusted)),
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
    promptSources(cwd, agentDir, override) {
      const settingsManager = kernel().SettingsManager.create(cwd, agentDir, { projectTrusted: projectTrust(cwd, agentDir, override) });
      const loader = new (kernel().DefaultResourceLoader)({ cwd, agentDir, settingsManager });
      return { system: loader.discoverSystemPromptFile(), append: loader.discoverAppendSystemPromptFile() };
    },
    createResourceLoader({beforeAgentStart, resourcePolicy, ...options}) {
      let loader;
      if (beforeAgentStart) {
        options.extensionFactories = [...(options.extensionFactories || []), pi => {
          pi.on('before_agent_start', event => {
            const {contextFiles, appendPrompt} = beforeAgentStart();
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
            if (appendPrompt) event.systemPromptOptions.appendSystemPrompt =
              [event.systemPromptOptions.appendSystemPrompt, appendPrompt].filter(Boolean).join('\n\n');
          });
        }];
      }
      const { cwd, agentDir } = options;
      const settingsManager = kernel().SettingsManager.create(cwd, agentDir, { projectTrusted: false });
      loader = new (kernel().DefaultResourceLoader)({ ...options, settingsManager });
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
    ModelRuntime: Object.freeze({create: async (...args) => runtimes.wrap(await kernel().ModelRuntime.create(...args))}),
    SessionManager: Object.freeze({
      create: (...args) => managers.wrap(kernel().SessionManager.create(...args)),
      open: (...args) => managers.wrap(kernel().SessionManager.open(...args)),
    }),
    async findExactModelReferenceMatch(query, models) {
      // Pi does not expose this helper from its public SDK.
      modelResolver ??= (async () => {
        try {
          const mod = await import(new URL('core/model-resolver.js', sdkEntry()));
          if (typeof mod.findExactModelReferenceMatch !== 'function') throw new Error('Missing Pi model resolver');
          return mod.findExactModelReferenceMatch;
        } catch (error) {
          health.record('piModelResolver', error);
          return () => null;
        }
      })();
      return (await modelResolver)(query, models);
    },
  });
}
