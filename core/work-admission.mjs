const registeredWork = new WeakSet();

export function workRoute(handler) {
  registeredWork.add(handler);
  return handler;
}

export function admitsWork(handler, method) {
  return method !== 'GET' && method !== 'HEAD' && registeredWork.has(handler);
}

export async function runWork(begin, operation) {
  const finish = begin?.();
  try { return await operation(); }
  finally { finish?.(); }
}
