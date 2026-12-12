import fs from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

/**
 * Discovers optional background services exported by installed Pi extensions
 * inside the single canonical `<dataDir>/agent/extensions/` directory.
 * Extensions are completely optional and removable; missing directories or
 * extensions without `startService` are silently skipped.
 */
export async function startExtensionServices({
  extensionsDir = '',
  onError = (_source, _error) => {},
} = {}) {
  const active = new Map();
  let entries = [];
  if (extensionsDir) {
    try {
      entries = await fs.readdir(extensionsDir, { withFileTypes: true });
    } catch (error) {
      if (error?.code !== 'ENOENT') onError('extensions', error);
    }
  }

  for (const entry of entries) {
    if (!entry.isDirectory() || entry.name.startsWith('.')) continue;
    const entryFile = path.join(extensionsDir, entry.name, 'index.js');
    try {
      await fs.access(entryFile);
    } catch {
      continue;
    }
    try {
      const mod = await import(pathToFileURL(entryFile).href);
      if (typeof mod?.startService !== 'function') continue;
      const dataDir = path.join(extensionsDir, entry.name, 'data');
      const service = await mod.startService({ dataDir });
      if (service) active.set(entry.name, service);
    } catch (error) {
      onError(`extension:${entry.name}`, error);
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
