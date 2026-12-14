import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { createPiResourceAdapter } from './pi-resource-adapter.mjs';
import { createModuleHealth } from './module-health.mjs';
import { t } from './i18n.mjs';
import { canSteer, removeSteering, steer } from './pi-steering.mjs';
import { hasRestrictedSessionTools, readSessionPreferences, validSessionPreferences, writeSessionPreferences } from './session-preferences.mjs';
import { PiChatRules } from '../shared/chat-rules.js';

const requireSdk = createRequire(import.meta.url);
const packageName = '@earendil-works/pi-coding-agent';
let sdkEntryUrl;
const sdkEntry = () => sdkEntryUrl ??= import.meta.resolve(packageName);
const sdkModule = file => requireSdk(fileURLToPath(new URL(file, sdkEntry())));
const toolSettings = () => sdkModule('core/settings-manager.js');
const nativeTools = () => sdkModule('core/tools/index.js');
const toolNames = () => [...nativeTools().allToolNames, 'codemode'];
const readOnlyTools = new Set(['read', 'grep', 'find', 'ls']);
const mcpTools = ['mcp__*', 'list_mcp_resources', 'list_mcp_resource_templates', 'read_mcp_resource'];
const explicitModelEntry = 'PiWeb-explicit-model';
const treePositionEntry = 'PiWeb-tree-position';
const selectedModels = new WeakMap();
const draftThinking = new WeakMap();
const commandPrompts = new WeakMap();
const sessionModelObservers = new WeakMap();
const nativeSessionState = new WeakMap();

function toolScope(settings) {
  const builtins = new Set(toolNames());
  const defaults = new Set(settings?.getDefaultTools() ?? toolSettings().DEFAULT_TOOL_NAMES);
  const switches = [settings?.getGlobalSettings().defaultTools, settings?.getProjectSettings().defaultTools];
  const disabled = new Set(switches.flatMap(items => Array.isArray(items) ? items.filter(item =>
    typeof item === 'string' && item.startsWith('-')).map(item => item.slice(1)) : []));
  const allows = name => defaults.has(name) || (!builtins.has(name) && !disabled.has(name));
  return {builtins, defaults, allows};
}

function sessionTools(instance) {
  const {builtins, allows} = toolScope(instance.settingsManager);
  const cwd = instance.sessionManager.getCwd();
  const definitions = nativeTools().createAllToolDefinitions(cwd);
  const tools = new Map(Object.entries(definitions));
  for (const {definition} of instance.extensionRunner?.getAllRegisteredTools() ?? []) tools.set(definition.name, definition);
  return [...tools.keys()].filter(name => allows(name) && PiChatRules.toolNamePattern.test(name) && tools.get(name).exposure !== 'hidden')
    .map(name => ({name, description:tools.get(name).description, builtin:builtins.has(name), readOnly:readOnlyTools.has(name)}));
}

function forkModel(manager, branch = manager.getBranch()) {
  if (!manager.getHeader().parentSession) return null;
  const selection = branch.findLast(entry => entry.type === 'model_change');
  return selection ? {provider:selection.provider, id:selection.modelId} : null;
}

function trackNativeSession(instance) {
  const state = {acceptsSteering:false, settingThinking:false};
  nativeSessionState.set(instance, state);
  // Extensions can change settings or start a run during session_start.
  instance.subscribe(event => {
    if (event.type === 'agent_start') state.acceptsSteering = true;
    else if (event.type === 'agent_end' || event.type === 'agent_settled') state.acceptsSteering = false;
    else if (event.type === 'thinking_level_changed') draftThinking.set(instance.sessionManager, event.level);
  });
}

function selectedModel(manager) {
  const count = manager.getEntryCount?.();
  const leaf = manager.getLeafId();
  const cached = selectedModels.get(manager);
  if (cached && count !== undefined && cached.count === count && cached.leaf === leaf) return cached.selection;
  const branch = manager.getBranch();
  const index = branch.findLastIndex(entry => entry.type === 'custom' && [explicitModelEntry, treePositionEntry].includes(entry.customType));
  const pin = branch[index];
  let selection = (pin?.customType === treePositionEntry ? pin.data?.selection : pin?.data) ?? null;
  // A later native change (for example, from an extension) supersedes a Web pin.
  if (selection && branch.slice(index + 1).some(entry => entry.type === 'model_change' &&
      (entry.provider !== selection.provider || entry.modelId !== selection.id))) selection = null;
  selectedModels.set(manager, {count, leaf, selection});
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

const managers = createPort(instance => ({...methods(instance, [
  'getSessionId', 'getSessionFile', 'getSessionDir', 'getCwd', 'getHeader', 'getEntries',
  'getBranch', 'getLeafId', 'getEntry', 'appendSessionInfo', 'appendCustomEntry',
  'createBranchedSession', 'newSession',
], ['getSessionName', 'getEntryCount']),
  exportHtml: target => sdkModule('core/export-html/index.js').exportSessionToHtml(instance, undefined, {outputPath:target}),
  exportJsonl: target => sdkModule('core/session-export.js').exportSessionToJsonl(instance, target),
}));
const runtimes = createPort(instance => methods(instance, [
  'getAvailable', 'getAvailableSnapshot', 'getProviders', 'getModels', 'getModel',
  'getProviderAuthStatus', 'listCredentials', 'completeSimple', 'login', 'logout',
], ['getProvider', 'refresh']));
function getExtensionCommand(instance, text) {
  const name = /^\/([^ ]+)/.exec(text)?.[1];
  return name && instance.extensionRunner?.getCommand(name) ? name : null;
}

function treePosition(instance) {
  const {sessionManager, thinkingLevel, model} = instance;
  return {selection:selectedModel(sessionManager), thinking:thinkingLevel,
    model:model && {provider:model.provider, id:model.id}};
}

async function prompt(instance, text, options, commandName) {
  if (!commandName) return instance.prompt(text, options);
  const command = {path:`command:${commandName}`, error:null};
  commandPrompts.set(instance, command);
  try {
    await instance.prompt(text, {
      ...options,
      preflightResult(result) {
        if (result !== 'handled' || !command.error) options.preflightResult?.(result);
      },
    });
    if (command.error) throw command.error;
  } finally {
    commandPrompts.delete(instance);
  }
}

const sessions = createPort(instance => ({
  ...methods(instance, [
    'abort', 'setSessionName', 'waitForIdle',
  ], [
    'dispose', 'abortCompaction', 'getActiveToolNames',
    'getAvailableThinkingLevels', 'getLastAssistantText', 'getSessionStats', 'getContextUsage',
  ]),
  subscribe(listener) {
    const unsubscribe = instance.subscribe(event => {
      if (event.type === 'thinking_level_changed') {
        if (!nativeSessionState.get(instance).settingThinking) listener({type:'web_thinking_changed'});
        return;
      }
      const role = event.message?.role;
      if (role === 'user' && event.type !== 'message_end') return;
      if (event.type !== 'message_end' || !['user', 'assistant'].includes(role)) {
        listener(event);
        return;
      }
      // Pi emits message_end immediately before writing the same object.
      queueMicrotask(() => {
        const manager = instance.sessionManager;
        const leaf = manager.getLeafEntry();
        const entry = leaf?.message === event.message ? leaf :
          manager.getBranch().findLast(entry => entry.type === 'message' && entry.message === event.message);
        if (role === 'assistant') listener({...event, entryId:entry?.id ?? null});
        else if (entry) listener({type:'web_user_persisted', entry});
      });
    });
    const unsubscribeModel = sessionModelObservers.get(instance)?.(() => listener({type:'web_model_changed'}));
    return () => {
      unsubscribeModel?.();
      unsubscribe();
    };
  },
  get sessionId() { return instance.sessionId; },
  get sessionManager() { return managers.wrap(instance.sessionManager); },
  get modelRuntime() { return runtimes.wrap(instance.modelRuntime); },
  get model() { return unavailableModel(instance) ? null : instance.model; },
  get explicitModel() { return selectedModel(instance.sessionManager); },
  get unavailableModel() { return unavailableModel(instance); },
  get thinkingLevel() { return instance.thinkingLevel; },
  get isIdle() { return instance.isIdle; },
  get runActive() { return instance.isStreaming; },
  get liveAssistant() {
    const message = instance.agent.state.streamingMessage;
    return message?.role === 'assistant' ? message : null;
  },
  get canSteer() { return nativeSessionState.get(instance).acceptsSteering && !!canSteer(instance); },
  steer: (text, options) => steer(instance, text, options),
  removeSteering: owned => removeSteering(instance, owned),
  getSessionTools: () => sessionTools(instance),
  getEffectiveToolNames: () => [...new Set([...instance.getActiveToolNames(), ...instance.getCallableToolNames()])],
  selectPromptBranch(id) {
    const manager = instance.sessionManager;
    const priorLeaf = manager.getLeafId();
    const saved = treePosition(instance);
    const select = leaf => leaf === null ? manager.resetLeaf() : manager.branch(leaf);
    try {
      select(id);
      instance.refreshContext();
      manager.appendCustomEntry(treePositionEntry, saved);
    } catch (error) {
      select(priorLeaf);
      instance.refreshContext();
      throw error;
    }
  },
  async navigateTree(id) {
    const manager = instance.sessionManager;
    const target = manager.getEntry(id);
    const expected = target?.message?.role === 'user' || target?.type === 'custom_message' ? target.parentId : id;
    const previous = manager.getLeafId();
    const tools = instance.getActiveToolNames();
    const saved = treePosition(instance);
    const result = await instance.navigateTree(id, {summarize:false});
    if (result.cancelled) return result;
    const leafId = manager.getLeafId();
    const leaf = manager.getEntry(leafId);
    const destination = leaf?.type === 'label' && leaf.targetId === id ? leaf.parentId : leafId;
    if (destination !== expected || !instance.isIdle) return {...result, interrupted:true};
    if (previous !== leafId) {
      instance.setActiveToolsByName(tools);
      // Branching alone only changes Pi's in-memory pointer. A context-free entry persists the selection.
      manager.appendCustomEntry(treePositionEntry, saved);
    }
    return result;
  },
  compact(instructions) {
    assertModelAvailable(instance);
    return instance.compact(instructions);
  },
  inheritPreferences(port, {copyModel = false} = {}) {
    const source = instance.sessionManager;
    const target = managers.unwrap(port);
    writeSessionPreferences(target, readSessionPreferences(source));
    const model = instance.model;
    const available = model?.id && model.id !== 'unknown';
    if (available) target.appendModelChange(model.provider, model.id);
    target.appendCustomEntry(explicitModelEntry, selectedModel(source) ??
      (copyModel && available ? {provider:model.provider, id:model.id} : null));
    target.appendThinkingLevelChange(instance.thinkingLevel);
    draftThinking.set(target, instance.thinkingLevel);
  },
  async findAutomaticModel() {
    const {settingsManager, modelRuntime} = instance;
    const {model} = await sdkModule('core/model-resolver.js').findInitialModel({
      scopedModels:[], isContinuing:false, defaultProvider:settingsManager.getDefaultProvider(),
      defaultModelId:settingsManager.getDefaultModel(), defaultThinkingLevel:settingsManager.getDefaultThinkingLevel(),
      modelThinkingLevels:settingsManager.getAllModelThinkingLevels(), modelRuntime,
    });
    return model;
  },
  async useAutomaticModel(model) {
    await instance.setModel(model, {persist:false});
    if (draftThinking.has(instance.sessionManager)) draftThinking.set(instance.sessionManager, instance.thinkingLevel);
    instance.sessionManager.appendCustomEntry(explicitModelEntry, null);
  },
  async setModel(model, options) {
    await instance.setModel(model, options);
    if (draftThinking.has(instance.sessionManager)) draftThinking.set(instance.sessionManager, instance.thinkingLevel);
    if (instance.model?.id === model.id && instance.model.provider === model.provider) {
      instance.sessionManager.appendCustomEntry(explicitModelEntry, {provider:model.provider, id:model.id});
    }
  },
  setThinkingLevel(level, options) {
    const state = nativeSessionState.get(instance);
    state.settingThinking = true;
    try {
      instance.setThinkingLevel(level, options);
      draftThinking.set(instance.sessionManager, instance.thinkingLevel);
    } finally { state.settingThinking = false; }
  },
  hasExtensionCommand: text => !!getExtensionCommand(instance, text),
  prompt(text, {extensionOnly = false, ...options} = {}) {
    const commandName = getExtensionCommand(instance, text);
    if (extensionOnly) {
      if (!commandName) throw new Error(t('error.unknownCommand'));
    } else assertModelAvailable(instance);
    return prompt(instance, text, options, commandName);
  },
  shutdownExtensions: async (reason = 'quit') => {
    const runner = instance.extensionRunner;
    if (runner?.hasHandlers?.('session_shutdown')) {
      await runner.emit({ type: 'session_shutdown', reason });
    }
  },
  getExtensionCommands: () => instance.extensionRunner?.getRegisteredCommands?.() || [],
  async executeExtensionCommand(name, args) {
    if (!instance.extensionRunner?.getCommand(name)) return false;
    await prompt(instance, args ? `/${name} ${args}` : `/${name}`, {}, name);
    return true;
  },
  getSkills: () => instance.resourceLoader?.getSkills()?.skills || [],
  getPrompts: () => instance.resourceLoader?.getPrompts()?.prompts || [],
  skillCommandsEnabled: () => instance.settingsManager?.getEnableSkillCommands?.() !== false,
}));

export function createPiAdapter(health = createModuleHealth()) {
  let namespace, modelResolver;
  const kernel = () => namespace ??= health.create('piKernel', () => requireSdk(fileURLToPath(sdkEntry())));
  const forward = name => (...args) => kernel()[name](...args);
  const resources = createPiResourceAdapter({kernel, sdkEntry, requireSdk, health, createPort, methods});
  function configuredToolModifiers(settings) {
    const { isToolModifier, DEFAULT_TOOL_NAMES } = toolSettings();
    const configured = [settings.getGlobalSettings().defaultTools, settings.getProjectSettings().defaultTools]
      .flatMap(entries => Array.isArray(entries) ? entries.filter(isToolModifier) : []);
    if (!configured.length) return [];
    const marked = new Set(configured.map(entry => entry.slice(1)));
    const selected = new Set(settings.getDefaultTools() ?? DEFAULT_TOOL_NAMES);
    // SDK modifiers also apply to tools restored from the transcript, unlike defaultTools alone.
    return [...toolNames()].filter(name => marked.has(name))
      .map(name => (selected.has(name) ? '+' : '-') + name);
  }
  return Object.freeze({
    async createAgentSession({sessionManager, modelRuntime, resourceLoader, ...options}) {
      const loader = resources.unwrap(resourceLoader);
      const settingsManager = resources.settingsFor(loader);
      const manager = managers.unwrap(sessionManager);
      const runtime = runtimes.unwrap(modelRuntime);
      const desiredModel = manager && selectedModel(manager);
      if (desiredModel && runtime) {
        const model = runtime.getModel(desiredModel.provider, desiredModel.id);
        options.model = model && runtime.hasConfiguredAuth(desiredModel.provider) ? model : {
          provider: 'unknown', api: 'unknown', id: 'unknown', name: 'unknown', baseUrl: '', reasoning: false,
          input: [], contextWindow: 0, maxTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
        };
      }
      const branch = manager?.getBranch();
      const position = branch?.findLastIndex(entry => entry.type === 'custom' && entry.customType === treePositionEntry) ?? -1;
      const navigation = position >= 0 ? branch[position].data : null;
      const afterNavigation = position >= 0 ? branch.slice(position + 1) : [];
      if (!options.model && navigation?.model && !afterNavigation.some(entry => entry.type === 'model_change')) {
        const model = runtime?.getModel(navigation.model.provider, navigation.model.id);
        if (model && runtime.hasConfiguredAuth(model.provider)) options.model = model;
      }
      if (options.thinkingLevel === undefined && navigation?.thinking &&
          !afterNavigation.some(entry => entry.type === 'thinking_level_change')) options.thinkingLevel = navigation.thinking;
      const draft = branch && !branch.some(entry => entry.type === 'message' && ['user', 'assistant'].includes(entry.message.role));
      if (draft && !options.model && runtime) {
        const inherited = forkModel(manager, branch);
        if (inherited && runtime.hasConfiguredAuth(inherited.provider)) options.model = runtime.getModel(inherited.provider, inherited.id);
      }
      if (options.thinkingLevel === undefined && draft) {
        // Pi only resumes thinking from the transcript after a message. Keep the level an open draft already received.
        options.thinkingLevel = draftThinking.get(manager)
          ?? branch.findLast(entry => entry.type === 'thinking_level_change')?.thinkingLevel;
      }
      const {toolMode, tools} = readSessionPreferences(manager);
      if (toolMode !== 'inherit') {
        const {builtins, allows} = toolScope(settingsManager);
        const candidates = toolMode === 'custom' ? tools : [...builtins];
        const allowed = toolMode === 'disabled' ? [] : candidates.filter(name =>
          allows(name) && (toolMode !== 'readonly' || readOnlyTools.has(name)));
        options.tools = allowed;
        options.noTools = 'all';
        // Native allowlists filter MCP tools when they contain an MCP name. Otherwise keep the same exact scope.
        const excludeMcp = allowed.some(name => name.startsWith('mcp__')) ? [] : mcpTools.filter(name => !allowed.includes(name));
        options.excludeTools = [...(options.excludeTools ?? []), ...excludeMcp];
        if (toolMode === 'readonly') {
          // A trusted extension may register its own implementation under a built-in name.
          const native = nativeTools().createAllToolDefinitions(options.cwd ?? process.cwd(), {
            read:{autoResizeImages:settingsManager?.getImageAutoResize()},
          });
          options.customTools = allowed.map(name => native[name]);
        }
      } else if (settingsManager && options.tools === undefined && !options.noTools) {
        const modifiers = configuredToolModifiers(settingsManager);
        if (modifiers.length) options.tools = modifiers;
      }
      const {session} = await kernel().createAgentSession({
        ...options,
        settingsManager,
        sessionManager: manager,
        modelRuntime: runtime,
        resourceLoader: loader,
      });
      try {
        trackNativeSession(session);
        if (toolMode === 'inherit' && hasRestrictedSessionTools(manager)) {
          // A restricted run can record tool removals. Switching back restores enabled defaults.
          const defaults = settingsManager?.getDefaultTools() ?? toolSettings().DEFAULT_TOOL_NAMES;
          const allowed = new Set(defaults);
          const builtins = new Set(toolNames());
          session.setActiveToolsByName(session.getAllTools().filter(({name, exposure}) =>
            ['direct','model-only'].includes(exposure) && (builtins.has(name) ? allowed.has(name) :
              session.getToolDefinition(name)?.defaultActive !== false)).map(tool => tool.name));
        }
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
          onError: error => {
            const command = commandPrompts.get(session);
            if (error.event === 'command' && command?.path === error.extensionPath) {
              command.error = new Error(`/${command.path.slice('command:'.length)}: ${error.error}`);
            }
            health.recordTransient('piExtensions', new Error(`${error.extensionPath}: ${error.error}`));
          },
        });
        if (desiredModel && session.model?.id === 'unknown' && runtime.hasConfiguredAuth(desiredModel.provider)) {
          const model = runtime.getModel(desiredModel.provider, desiredModel.id);
          if (model) await session.setModel(model, { persist:false });
        }
      } catch (error) {
        try {
          try {
            if (session.isStreaming) await session.abort();
          } finally { session.dispose(); }
        } catch (cleanupError) { health.recordTransient('piExtensions', cleanupError); }
        throw error;
      }
      resources.reportLoaded(loader);
      if (loader) sessionModelObservers.set(session, listener => resources.observeModel(loader, listener));
      return {session:sessions.wrap(session)};
    },
    sessionEntryToContextMessages: forward('sessionEntryToContextMessages'),
    getAgentDir: forward('getAgentDir'),
    loadProjectContextFiles: forward('loadProjectContextFiles'),
    createResourceLoader:resources.createResourceLoader,
    clearExtensionCache:resources.clearExtensionCache,
    projectTrust:resources.projectTrust,
    listResourceInventory:resources.listResourceInventory,
    settingsLayers:resources.settingsLayers,
    promptSources:resources.promptSources,
    removeConfiguredPackage:resources.removeConfiguredPackage,
    settingsDefaults:resources.settingsDefaults,
    validateSettingsValues:resources.validateSettingsValues,
    resourceReport:resources.resourceReport,
    resourceLoadedAt:resources.resourceLoadedAt,
    invalidateResourceReports:resources.invalidateResourceReports,
    builtinTools() {
      return {names:[...toolNames()], defaults:[...toolSettings().DEFAULT_TOOL_NAMES]};
    },
    thinkingLevels: () => sdkModule('core/defaults.js').THINKING_LEVEL_OPTIONS,
    imageAutoResize(cwd, agentDir, trusted) {
      return kernel().SettingsManager.create(cwd, agentDir, {projectTrusted:trusted}).getImageAutoResize();
    },
    resolveDefaultTools(defaultTools) {
      const settings = kernel().SettingsManager.inMemory({defaultTools});
      return settings.getDefaultTools() ?? [...toolSettings().DEFAULT_TOOL_NAMES];
    },
    readDraftPreferences(port) {
      const manager = managers.unwrap(port);
      return {model:selectedModel(manager), forkModel:forkModel(manager), thinking:draftThinking.get(manager), session:readSessionPreferences(manager)};
    },
    restoreDraftPreferences(port, {model, forkModel:inherited, thinking, session}) {
      const manager = managers.unwrap(port);
      if (inherited?.provider && inherited?.id) manager.appendModelChange(inherited.provider, inherited.id);
      if (model?.provider && model?.id) manager.appendCustomEntry(explicitModelEntry, model);
      if (thinking) draftThinking.set(manager, thinking);
      if (validSessionPreferences(session)) writeSessionPreferences(manager, session);
    },
    ModelRuntime: Object.freeze({create: async (...args) => runtimes.wrap(await kernel().ModelRuntime.create(...args))}),
    SessionManager: Object.freeze({
      create: (...args) => managers.wrap(kernel().SessionManager.create(...args)),
      open: (...args) => managers.wrap(kernel().SessionManager.open(...args)),
    }),
    async findExactModelReferenceMatch(query, models) {
      modelResolver ??= (async () => {
        try {
          const mod = await import(new URL('core/model-resolver.js', sdkEntry()).href);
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
