import fs from 'node:fs';
import path from 'node:path';

const recordExtension = '.json';
const temporarySuffix = '.tmp';
const fileMode = 0o600;
const runIdPattern = /^[a-zA-Z0-9_-]+$/;

export function createRunStore(directory) {
  fs.mkdirSync(directory, { recursive: true });
  const records = new Map();
  for (const name of fs.readdirSync(directory).filter(entry => entry.endsWith(recordExtension))) {
    const record = JSON.parse(fs.readFileSync(path.join(directory, name), 'utf8'));
    records.set(record.id, record);
  }
  const ordered = () => [...records.values()].sort((a, b) => b.startedAt - a.startedAt || b.id.localeCompare(a.id));
  function put(record) {
    if (typeof record.id !== 'string' || !runIdPattern.test(record.id)) throw new Error('Invalid run record id');
    const file = path.join(directory, record.id + recordExtension);
    fs.writeFileSync(file + temporarySuffix, JSON.stringify(record), { mode: fileMode });
    fs.renameSync(file + temporarySuffix, file);
    records.set(record.id, structuredClone(record));
  }
  return {
    put,
    has: id => records.has(id),
    get: id => structuredClone(records.get(id)),
    all: () => structuredClone(ordered()),
    recent: (limit = 20) => structuredClone(ordered().slice(0, limit)),
    latestByTask: () => {
      const latest = new Map();
      for (const run of ordered()) {
        if (!latest.has(run.taskId)) latest.set(run.taskId, { id: run.id, status: run.status, startedAt: run.startedAt, endedAt: run.endedAt });
      }
      return latest;
    },
  };
}
