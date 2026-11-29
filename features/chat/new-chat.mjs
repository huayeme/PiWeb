import fs from 'node:fs';

export function createSavedChat(SessionManager, cwd, directory) {
  const manager = SessionManager.create(cwd, directory);
  const file = manager.getSessionFile();
  fs.mkdirSync(directory, {recursive:true});
  fs.writeFileSync(file, JSON.stringify(manager.getHeader()) + '\n', {flag:'wx', mode:0o600});
  return SessionManager.open(file, directory, cwd);
}
