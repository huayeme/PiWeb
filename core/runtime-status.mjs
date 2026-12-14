import fs from 'node:fs';
import path from 'node:path';
import {createSyncJsonStore, readJsonFile, writeJsonFileAtomic} from './json-store.mjs';
import {inspectUploads} from './uploads-cleanup.mjs';

const intentFile = paths => path.join(paths.runDir, 'runtime-restart.json');

export function markRuntimeRestart(paths, reason, target = null) {
  const file = intentFile(paths);
  const intent = {reason, target, at:Date.now()};
  writeJsonFileAtomic(file, intent);
  return () => {
    const current = readJsonFile(file, null);
    if (current?.at === intent.at && current.reason === reason) fs.rmSync(file, {force:true});
  };
}

export function createRuntimeStatus({paths, version, startedAt, appDir = '', onError}) {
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
      try {
        const history = eventStore.read();
        const at = Date.now();
        if (kind === 'start') {
          const file = intentFile(paths);
          const intent = readJsonFile(file, null);
          const previous = history.at(-1);
          if (previous?.kind === 'start') {
            history.push({kind:'interrupted', reason:null, at, version:previous.version});
          }
          if (intent && (!previous || intent.at >= previous.at || previous.kind === 'stop') &&
              intent.at <= at && at - intent.at <= 10 * 60_000 &&
              (!intent.target || path.relative(appDir, intent.target) === '') && ['manual','upgrade'].includes(intent.reason)) {
            reason = intent.reason;
          } else if (previous?.kind === 'stop' && previous.reason === 'restore') reason = 'restore';
          eventStore.write([...history.slice(-29), {kind, reason, at, version}]);
          if (intent) fs.rmSync(file, {force:true});
        } else eventStore.write([...history.slice(-29), {kind, reason, at, version}]);
      }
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
