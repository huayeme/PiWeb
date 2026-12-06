import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { createModuleHealth } from './module-health.mjs';
import { closeIdleSessionBrowsers, sessionBrowserBusy, sessionBrowserLastUsed } from './browser-lifecycle.mjs';

const requireSdk = createRequire(import.meta.url);
const packageName = '@earendil-works/pi-coding-agent';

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
const loaders = createPort(instance => methods(instance, ['reload', 'getExtensions', 'getSkills', 'getPrompts']));
const sessions = createPort(instance => ({
  ...methods(instance, [
    'subscribe', 'prompt', 'abort', 'compact', 'navigateTree', 'setModel', 'setActiveToolsByName',
    'getAllTools', 'setSessionName', 'exportToHtml', 'exportToJsonl',
  ], [
    'dispose', 'abortCompaction', 'setThinkingLevel', 'getActiveToolNames',
    'getAvailableThinkingLevels', 'getLastAssistantText', 'getSessionStats',
  ]),
  get sessionId() { return instance.sessionId; },
  get sessionManager() { return managers.wrap(instance.sessionManager); },
  get modelRuntime() { return runtimes.wrap(instance.modelRuntime); },
  get model() { return instance.model; },
  get thinkingLevel() { return instance.thinkingLevel; },
  get isIdle() { return instance.isIdle; },
  get browserBusy() { return sessionBrowserBusy(instance.sessionManager); },
  get browserLastUsed() { return sessionBrowserLastUsed(instance.sessionManager); },
  closeIdleBrowser: () => closeIdleSessionBrowsers(instance.sessionManager),
  getExtensionCommands: () => instance.extensionRunner?.getRegisteredCommands?.() || [],
  getSkills: () => instance.resourceLoader?.getSkills()?.skills || [],
  getPrompts: () => instance.resourceLoader?.getPrompts()?.prompts || [],
  skillCommandsEnabled: () => instance.settingsManager?.getEnableSkillCommands?.() !== false,
}));

// Keep SDK loading lazy: the web server sets its instance-specific agent directory first.
export function createPiAdapter(health = createModuleHealth()) {
  let namespace, entry, modelResolver;
  const sdkEntry = () => entry ??= import.meta.resolve(packageName);
  const kernel = () => namespace ??= health.create('piKernel', () => requireSdk(fileURLToPath(sdkEntry())));
  const forward = name => (...args) => kernel()[name](...args);
  return Object.freeze({
    async createAgentSession({sessionManager, modelRuntime, resourceLoader, ...options}) {
      const {session} = await kernel().createAgentSession({
        ...options,
        sessionManager: managers.unwrap(sessionManager),
        modelRuntime: runtimes.unwrap(modelRuntime),
        resourceLoader: loaders.unwrap(resourceLoader),
      });
      return {session: sessions.wrap(session)};
    },
    sessionEntryToContextMessages: forward('sessionEntryToContextMessages'),
    getAgentDir: forward('getAgentDir'),
    loadProjectContextFiles: forward('loadProjectContextFiles'),
    createResourceLoader({beforeAgentStart, ...options}) {
      if (beforeAgentStart) {
        options.extensionFactories = [pi => {
          pi.on('before_agent_start', event => {
            const {systemPrompt, contextFiles, appendPrompt} = beforeAgentStart();
            event.systemPromptOptions.customPrompt = systemPrompt;
            event.systemPromptOptions.contextFiles = contextFiles;
            if (appendPrompt) event.systemPromptOptions.appendSystemPrompt =
              [event.systemPromptOptions.appendSystemPrompt, appendPrompt].filter(Boolean).join('\n\n');
          });
        }];
      }
      return loaders.wrap(new (kernel().DefaultResourceLoader)(options));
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
