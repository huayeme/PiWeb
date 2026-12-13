import fs from 'node:fs';

export function isSessionDraft(manager) {
  const file = manager.getSessionFile?.();
  if (file && fs.existsSync(file)) return false;
  return (manager.getEntries?.() ?? []).every(entry =>
    ['model_change', 'thinking_level_change', 'session_info', 'custom', 'custom_message'].includes(entry.type) ||
    (entry.type === 'message' && entry.message?.role === 'system'));
}

export function canReopenSession(manager) {
  if (isSessionDraft(manager)) return true;
  const file = manager.getSessionFile();
  return !!file && fs.existsSync(file) && (manager.getEntries().at(-1)?.id ?? null) === manager.getLeafId();
}

export function createSessionFiles({index, archive, managers, directory}) {
  return Object.freeze({
    find: index.find,
    async recent(cwd, excluded) {
      const archived = await archive.list();
      return index.latest(cwd, new Set([...archived, ...excluded]));
    },
    create: cwd => managers.create(cwd, directory),
    open({id, path, cwd}) {
      if (!fs.existsSync(path)) return null;
      const manager = managers.open(path, directory, cwd);
      return manager.getSessionId() === id ? manager : null;
    },
  });
}
