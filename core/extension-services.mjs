import fs from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

/**
 * Discovers optional background services exported by installed Pi extensions.
 * Extensions are completely optional and removable; missing directories or
 * extensions without `startService` are silently skipped.
 */
export async function startExtensionServices({
  extensionsDir = '',
  searchDirs = null,
  dataRoot = extensionsDir,
  onError = (_source, _error) => {},
} = {}) {
  const active = new Map();
  const dirs = [];
  for (const dir of (searchDirs || [extensionsDir])) {
    if (!dir) continue;
    const resolved = path.resolve(dir);
    if (!dirs.includes(resolved)) dirs.push(resolved);
  }
  const discovered = new Map();
  for (const dir of dirs) {
    let entries = [];
    try {
      entries = await fs.readdir(dir, { withFileTypes: true });
    } catch (error) {
      if (error?.code !== 'ENOENT') onError('extensions', error);
      continue;
    }
    for (const entry of entries) {
      if (!entry.isDirectory() || entry.name.startsWith('.') || discovered.has(entry.name)) continue;
      const entryFile = path.join(dir, entry.name, 'index.js');
      try {
        await fs.access(entryFile);
        discovered.set(entry.name, entryFile);
      } catch {}
    }
  }

  for (const [name, entryFile] of discovered) {
    try {
      const mod = await import(pathToFileURL(entryFile).href);
      if (typeof mod?.startService !== 'function') continue;
      const dataDir = path.join(dataRoot || path.dirname(path.dirname(entryFile)), name, 'data');
      const service = await mod.startService({ dataDir });
      if (service) active.set(name, service);
    } catch (error) {
      onError(`extension:${name}`, error);
    }
  }

  function metrics() {
    const result = {};
    for (const [name, service] of active) {
      if (typeof service?.metrics !== 'function') continue;
      try {
        result[name] = service.metrics();
      } catch {
        result[name] = null;
      }
    }
    return result;
  }

  async function stop() {
    await Promise.allSettled(
      [...active.values()].map(service => Promise.resolve().then(() => service?.stop?.()))
    );
    active.clear();
  }

  return Object.freeze({
    metrics,
    stop,
    names: () => [...active.keys()],
  });
}
