import {randomUUID} from 'node:crypto';
import {createSyncJsonStore} from '../../core/json-store.mjs';

export function createSessionUnread(file) {
  const store = createSyncJsonStore({file, fallback:() => ({})});
  return {
    list:() => store.read(),
    mark(id) {
      const marker = randomUUID();
      store.write({...store.read(), [id]:marker});
      return marker;
    },
    clear(id, marker) {
      const all = store.read();
      if (!Object.hasOwn(all, id) || all[id] !== marker) return false;
      delete all[id];
      store.write(all);
      return true;
    },
  };
}
