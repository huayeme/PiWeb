import { AsyncLocalStorage } from 'node:async_hooks';

const requestContext = new AsyncLocalStorage();

export function runWithRequestContext(context, fn) {
  return requestContext.run(context, fn);
}

export function getRequestContext() {
  return requestContext.getStore() || null;
}

export function bindRequestContext(fn) {
  return AsyncLocalStorage.bind(fn);
}

export function isTraceEnabled(env = process.env) {
  const value = String(env?.PIWEB_TRACE || '').trim().toLowerCase();
  return value === '1' || value === 'true';
}

export function createLogger(scope, { sink = console, trace = isTraceEnabled } = {}) {
  const emit = (level, event, fields = {}) => {
    const context = requestContext.getStore();
    const record = {
      time: new Date().toISOString(),
      level,
      scope,
      event,
      ...(context ? { requestId: context.requestId, method: context.method, route: context.route } : {}),
      ...fields,
    };
    const method = level === 'error' ? 'error' : level === 'warn' ? 'warn' : 'info';
    sink[method](`[${scope}]`, JSON.stringify(record));
  };

  return Object.freeze({
    info: (event, fields) => emit('info', event, fields),
    warn: (event, fields) => emit('warn', event, fields),
    error: (event, fields) => emit('error', event, fields),
    debug: (event, fields) => {
      if (trace()) emit('debug', event, fields);
    },
  });
}
