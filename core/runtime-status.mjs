import path from 'node:path';
import {createSyncJsonStore} from './json-store.mjs';
import {inspectUploads} from './uploads-cleanup.mjs';

export function createRuntimeStatus({paths, version, startedAt, onError}) {
  const eventStore = createSyncJsonStore({file:path.join(paths.configDir, 'runtime-events.json'), fallback:() => []});
  let sampled, pending;
  const storage = async () => {
    if (sampled && Date.now() - sampled.at < 30_000) return sampled;
    pending ??= Promise.allSettled([paths.sessionsDir, paths.uploadsDir, paths.voiceCacheDir].map(directory => inspectUploads(directory)))
      .then(results => sampled = {at:Date.now(), bytes:results.map(result => result.status === 'fulfilled' ? result.value.bytes : null)})
      .finally(() => { pending = null; });
    return pending;
  };
  return {
    event(kind, reason = null) {
      try { eventStore.write([...eventStore.read().slice(-29), {kind, reason, at:Date.now(), version}]); }
      catch (error) { onError(error); }
    },
    async read() {
      const {at, bytes:[sessions, uploads, voice]} = await storage();
      const usage = process.cpuUsage();
      return {version, startedAt, sampledAt:Date.now(), cpuMicros:usage.user + usage.system,
        storage:{sessions, uploads, voice, sampledAt:at}, events:eventStore.read()};
    },
  };
}
