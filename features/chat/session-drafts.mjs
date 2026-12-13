import { isDeepStrictEqual } from 'node:util';
import { createSyncJsonStore } from '../../core/json-store.mjs';
import { promptReceiptType } from './prompt-receipts.mjs';
import { isSessionDraft } from './session-files.mjs';

const maxAge = 7 * 24 * 60 * 60_000;
const capacity = 100;
const validId = id => typeof id === 'string' && /^[a-zA-Z0-9-]{16,80}$/.test(id);

export function createSessionDrafts({file, managers, directory, allowed, readPreferences, restorePreferences, now = Date.now}) {
  const store = createSyncJsonStore({file, fallback:() => ({}), indent:2});
  const byAge = (a, b) => a[1].updatedAt - b[1].updatedAt;

  function save(manager) {
    const id = manager.getSessionId();
    if (!validId(id)) return;
    const all = store.read();
    if (!isSessionDraft(manager)) {
      if (Object.hasOwn(all, id)) {
        delete all[id];
        store.write(all);
      }
      return;
    }
    const preferences = readPreferences(manager);
    const name = manager.getSessionName?.();
    const parentSession = manager.getHeader?.()?.parentSession;
    const receipts = manager.getEntries().filter(entry => entry.type === 'custom' && entry.customType === promptReceiptType)
      .map(entry => entry.data).slice(-20);
    const updatedAt = now();
    const row = {cwd:manager.getCwd(), preferences, name, parentSession, receipts};
    const previous = all[id];
    if (previous) {
      const {updatedAt:lastSaved, ...details} = previous;
      if (updatedAt - lastSaved < 60 * 60_000 &&
          isDeepStrictEqual(details, JSON.parse(JSON.stringify(row)))) return;
    }
    all[id] = {...row, updatedAt};
    const available = Object.entries(all).filter(([, draft]) => draft?.updatedAt > updatedAt - maxAge)
      .sort(byAge).slice(-capacity);
    store.write(Object.fromEntries(available));
  }

  function find(id) {
    if (!validId(id)) return null;
    const row = store.read()[id];
    return row?.updatedAt > now() - maxAge && allowed().includes(row.cwd) ? row : null;
  }

  function load(id, cwd) {
    const row = find(id);
    if (!row || (cwd !== undefined && cwd !== row.cwd)) return null;
    const manager = managers.create(row.cwd, directory, {id, parentSession:row.parentSession});
    restorePreferences(manager, row.preferences ?? {});
    if (row.name) manager.appendSessionInfo(row.name);
    if (Array.isArray(row.receipts)) for (const receipt of row.receipts) manager.appendCustomEntry(promptReceiptType, receipt);
    return {manager, cwd:row.cwd};
  }

  function list(cwd) {
    const dirs = new Set(allowed());
    const cutoff = now() - maxAge;
    return Object.entries(store.read()).flatMap(([id, row]) => {
      if (!validId(id) || !(row?.updatedAt > cutoff) || !dirs.has(row.cwd) || (cwd !== undefined && cwd !== row.cwd)) return [];
      const preferences = row.preferences?.session;
      if (!row.name && !row.preferences?.model && !row.preferences?.thinking && !row.parentSession &&
          !preferences?.name && !preferences?.avatar && !preferences?.prompt &&
          (!preferences?.toolMode || preferences.toolMode === 'inherit')) return [];
      return [{id, cwd:row.cwd, name:row.name, modified:new Date(row.updatedAt)}];
    });
  }

  return {find, load, save, list};
}
