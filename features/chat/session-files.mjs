import fs from 'node:fs';
import path from 'node:path';

export function canReopenSession(manager, session = null) {
  if (session?.hasPendingTools) return false;
  const file = manager.getSessionFile();
  if (!file || !fs.existsSync(file)) {
    const changed = manager.getEntries?.() ?? [];
    return !session?.hasChangedThinking && changed.every(entry => ['model_change', 'thinking_level_change'].includes(entry.type));
  }
  return (manager.getEntries().at(-1)?.id ?? null) === manager.getLeafId();
}

export function createSessionFiles({index, archive, managers, directory, defaultWorkspace, getAllowedDirs, getCurrentCwd}) {
  async function recentUnarchived(cwd) {
    const archived = await archive.list();

    const latest = await index.latest(path.resolve(cwd || defaultWorkspace), archived);
    return latest ? managers.open(latest.path, directory, cwd) : managers.create(cwd, directory);
  }
  async function load(id, workspace) {
    const target = await index.find(id);
    const cwd = path.resolve(target?.cwd || defaultWorkspace);
    if (!target || (workspace !== undefined && cwd !== workspace) || !getAllowedDirs().includes(cwd)) return null;
    return {manager: managers.open(target.path, directory, cwd), cwd};
  }
  async function reopen(current) {
    const cwd = current.getCwd?.() || getCurrentCwd();
    const file = current.getSessionFile?.();
    if (file && fs.existsSync(file)) return {manager: managers.open(file, directory, cwd), cwd};
    return {manager: managers.create(cwd, directory), cwd};
  }
  return {recentUnarchived, load, reopen};
}
