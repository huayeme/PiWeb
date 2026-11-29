import { t } from './i18n.mjs';

class ModuleUnavailable extends Error {
  constructor(module, cause) {
    const reason = cause?.message || String(cause || t('error.unknownReason'));
    super(t('fault.module', { module, message: reason }));
    this.name = 'ModuleUnavailable';
    this.module = module;
    this.code = 'MODULE_UNAVAILABLE';
    this.status = 503;
    this.cause = cause;
  }
}

const PASSTHROUGH = new Set([Symbol.toPrimitive, Symbol.iterator, Symbol.asyncIterator, 'then', 'catch', 'finally']);

function makeStub(failure) {
  return new Proxy(function () {}, {
    get(target, prop) {
      if (typeof prop === 'symbol' || PASSTHROUGH.has(prop)) return undefined;
      return makeStub(failure);
    },
    apply() { throw failure(); },
    construct() { throw failure(); },
    set() { throw failure(); },
    defineProperty() { throw failure(); },
    deleteProperty() { throw failure(); },
  });
}

export function createModuleHealth({ clock = Date.now, log = console.error } = {}) {
  const failures = new Map();
  const listeners = new Set();

  const failureOf = (module) => () => new ModuleUnavailable(module, failures.get(module)?.cause);

  function record(module, cause) {
    const existing = failures.get(module);
    if (existing) {

      existing.lastMessage = cause?.message || String(cause);
      return existing;
    }
    const entry = { module, message: cause?.message || String(cause), cause, at: new Date(clock()).toISOString(), lastMessage: '' };
    failures.set(module, entry);
    log(`[module] ${module} failed: ${entry.message}`);
    for (const listener of listeners) {
      try { listener({ module, message: entry.message, at: entry.at }); } catch {}
    }
    return entry;
  }

  const health = {
    record,
    failed: (module) => failures.has(module),
    stub: (module) => makeStub(failureOf(module)),
    status: () => ({
      ok: failures.size === 0,
      modules: [...failures.values()].map(({ module, message, at }) => ({ module, message, at })),
    }),

    create(module, factory) {
      try { return factory(); } catch (error) { record(module, error); return health.stub(module); }
    },
    async createAsync(module, factory) {
      try { return await factory(); } catch (error) { record(module, error); return health.stub(module); }
    },

    async load(module, specifier) {
      try { return await import(specifier); } catch (error) { record(module, error); return health.stub(module); }
    },

    pick(module, namespace, key) {
      const value = namespace?.[key];
      if (value !== undefined) return value;
      record(module, new Error(`Missing export ${key}`));
      return health.stub(module);
    },
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
  };
  return health;
}

export const moduleFailure = (module, cause) => {
  const error = cause?.code === 'MODULE_UNAVAILABLE' ? cause : new ModuleUnavailable(module, cause);
  return { error: error.message, code: 'MODULE_UNAVAILABLE', module: error.module };
};
