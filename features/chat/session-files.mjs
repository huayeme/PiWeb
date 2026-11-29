import path from 'node:path';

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
    return {manager: file ? managers.open(file, directory, cwd) : await recentUnarchived(cwd), cwd};
  }
  return {recentUnarchived, load, reopen};
}
