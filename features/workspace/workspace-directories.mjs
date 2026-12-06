import fs from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import { PiWorkspaceLink } from '../../public/core/workspace-link.js';

export function isWorkspaceDirectory(dir) {
  try { return fs.statSync(dir).isDirectory(); }
  catch { return false; }
}

export function saveWorkspaceDirectories(file, state) {
  fs.mkdirSync(path.dirname(file), {recursive:true});
  const temporary = `${file}.${randomUUID()}.tmp`;
  try {
    fs.writeFileSync(temporary, JSON.stringify(state, null, 2) + '\n', {flag:'wx', mode:0o600});
    fs.renameSync(temporary, file);
  } finally { fs.rmSync(temporary, {force:true}); }
}

export function loadWorkspaceDirectories(file, defaultWorkspace) {
  let saved;
  try { saved = JSON.parse(fs.readFileSync(file, 'utf8')); }
  catch (error) { if (error.code !== 'ENOENT') throw error; saved = {}; }
  if (!saved || typeof saved !== 'object' || Array.isArray(saved)) throw new Error('Invalid workspace registry');
  const dirs = [...new Set((Array.isArray(saved.dirs) ? saved.dirs : [defaultWorkspace])
    .filter(dir => typeof dir === 'string' && dir).map(dir => path.resolve(dir)))];
  const current = dirs.includes(saved.current) && isWorkspaceDirectory(saved.current)
    ? saved.current : dirs.find(isWorkspaceDirectory) ?? defaultWorkspace;
  if (!dirs.includes(current)) dirs.push(current);
  const used = new Set();
  const ids = Object.fromEntries(dirs.map(dir => {
    let id = saved.ids?.[dir];
    if (!PiWorkspaceLink.isId(id) || used.has(id)) {
      do { id = randomUUID(); } while (used.has(id));
    }
    used.add(id);
    return [dir, id];
  }));
  const labels = Object.fromEntries(Object.entries(saved.labels || {}).filter(([dir, name]) => dirs.includes(dir) && typeof name === 'string'));
  const state = {dirs, labels, current, ids};
  // Persist new IDs before returning them to clients. Unavailable directories keep their IDs.
  if (dirs.some(dir => saved.ids?.[dir] !== ids[dir])) saveWorkspaceDirectories(file, state);
  return state;
}

export function removeWorkspaceDirectory(state, dir, defaultWorkspace) {
  state.dirs = state.dirs.filter(value => value !== dir);
  if (!state.dirs.some(isWorkspaceDirectory) && !state.dirs.includes(defaultWorkspace)) state.dirs.push(defaultWorkspace);
  if (!state.dirs.includes(dir)) {
    delete state.ids[dir];
    delete state.labels[dir];
  }
  if (state.dirs.includes(defaultWorkspace)) state.ids[defaultWorkspace] ??= randomUUID();
  if (!state.dirs.includes(state.current)) state.current = state.dirs.find(isWorkspaceDirectory) ?? defaultWorkspace;
}
