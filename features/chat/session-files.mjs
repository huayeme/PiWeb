import fs from 'node:fs';
import path from 'node:path';

export function isSessionDraft(manager) {
  const file = manager.getSessionFile?.();
  if (file && fs.existsSync(file)) return false;
  return (manager.getEntries?.() ?? []).every(entry =>
    ['model_change', 'thinking_level_change', 'session_info', 'custom'].includes(entry.type) ||
    (entry.type === 'message' && entry.message?.role === 'system'));
}

export function canReopenSession(manager) {
  if (isSessionDraft(manager)) return true;
  const file = manager.getSessionFile();
  return !!file && fs.existsSync(file) && (manager.getEntries().at(-1)?.id ?? null) === manager.getLeafId();
}

export function createSessionFiles({index, archive, managers, directory, defaultWorkspace, getAllowedDirs, getCurrentCwd, preparingSessionIds = () => []}) {
  async function recentUnarchived(cwd) {
    const excluded = await archive.list();
    const workspace = path.resolve(cwd || defaultWorkspace);
    for (;;) {
      for (const id of preparingSessionIds()) excluded.add(id);
      const latest = await index.latest(workspace, excluded);
      if (!latest) return managers.create(cwd, directory);
      if (excluded.has(latest.id)) return managers.create(cwd, directory);
      if (!preparingSessionIds().includes(latest.id) && fs.existsSync(latest.path)) return managers.open(latest.path, directory, cwd);
      excluded.add(latest.id);
    }
  }
  async function load(id, workspace) {
    const target = await index.find(id);
    const cwd = path.resolve(target?.cwd || defaultWorkspace);
    if (!target || (workspace !== undefined && cwd !== workspace) || !getAllowedDirs().includes(cwd)) return null;
    if (!fs.existsSync(target.path)) return null;
    const manager = managers.open(target.path, directory, cwd);
    return manager.getSessionId() === id ? {manager, cwd} : null;
  }
  async function reopen(current) {
    const cwd = current.getCwd?.() || getCurrentCwd();
    const file = current.getSessionFile?.();
    if (file && fs.existsSync(file)) return {manager: managers.open(file, directory, cwd), cwd};
    return {manager: managers.create(cwd, directory), cwd};
  }
  return {recentUnarchived, load, reopen};
}
