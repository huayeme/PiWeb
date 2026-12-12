export function createRuntimeRegistry() {
  const entries = new Map();

  function register(name, descriptor) {
    entries.set(name, descriptor);
    return () => {
      if (entries.get(name) === descriptor) entries.delete(name);
    };
  }

  function snapshot() {
    const result = {};
    for (const [name, descriptor] of entries) {
      if (typeof descriptor?.metrics !== 'function') continue;
      try {
        result[name] = descriptor.metrics();
      } catch {
        result[name] = null;
      }
    }
    return result;
  }

  async function shutdownAll() {
    const tasks = [];
    for (const descriptor of entries.values()) {
      if (typeof descriptor?.shutdown === 'function') {
        tasks.push(Promise.resolve().then(() => descriptor.shutdown()));
      }
    }
    await Promise.allSettled(tasks);
  }

  return Object.freeze({ register, snapshot, shutdownAll });
}
