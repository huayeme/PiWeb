import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { createModuleHealth } from './module-health.mjs';

const requireSdk = createRequire(import.meta.url);
const packageName = '@earendil-works/pi-coding-agent';

// Keep SDK loading lazy: the web server sets its instance-specific agent directory first.
export function createPiAdapter(health = createModuleHealth()) {
  let namespace, entry, modelResolver;
  const sdkEntry = () => entry ??= import.meta.resolve(packageName);
  const kernel = () => namespace ??= health.create('piKernel', () => requireSdk(fileURLToPath(sdkEntry())));
  const forward = name => (...args) => kernel()[name](...args);
  const staticMethods = (name, methods) => Object.freeze(Object.fromEntries(methods.map(method => [method,
    (...args) => kernel()[name][method](...args),
  ])));

  return Object.freeze({
    createAgentSession: forward('createAgentSession'),
    sessionEntryToContextMessages: forward('sessionEntryToContextMessages'),
    getAgentDir: forward('getAgentDir'),
    loadProjectContextFiles: forward('loadProjectContextFiles'),
    createResourceLoader: options => new (kernel().DefaultResourceLoader)(options),
    ModelRuntime: staticMethods('ModelRuntime', ['create']),
    SessionManager: staticMethods('SessionManager', ['create', 'open']),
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
