
export function treeBranch(manager, entryId) {
  if (!manager.getEntry(entryId)) return null;
  const entries = manager.getEntries();
  const children = new Map();
  for (const e of entries) {
    if (!children.has(e.parentId)) children.set(e.parentId, []);
    children.get(e.parentId).push(e);
  }
  const active = new Set(manager.getBranch().map(e => e.id));
  let end = manager.getEntry(entryId);
  while (true) {
    const next = children.get(end.id) || [];
    if (!next.length) break;
    end = next.find(e => active.has(e.id)) || next.at(-1);
  }
  return manager.getBranch(end.id);
}
