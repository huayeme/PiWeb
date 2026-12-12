import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import { canonicalizePath } from '../../core/instance-paths.mjs';
import { readJsonFile, writeJsonFileAtomic } from '../../core/json-store.mjs';
import { PiWorkspaceLink } from '../../shared/workspace-link.js';

export function isWorkspaceDirectory(dir) {
  try { return fs.statSync(dir).isDirectory(); }
  catch { return false; }
}

export function expandWorkspacePath(raw) {
  const trimmed = String(raw || '').trim();
  const expanded = trimmed.replace(/^~(?=$|[\\/])/, os.homedir());
  const normalized = process.platform === 'win32' && /^[a-zA-Z]:$/.test(expanded) ? `${expanded}\\` : expanded;
  return path.resolve(normalized);
}

export function browseWorkspaceDirectories(rawInput, fallbackDir = os.homedir(), { limit = 50 } = {}) {
  const trimmed = typeof rawInput === 'string' ? rawInput.trim() : '';
  let base, prefix = '', resolved, exists;
  if (!trimmed) {
    base = path.resolve(fallbackDir || os.homedir());
    resolved = base;
    exists = isWorkspaceDirectory(base);
  } else {
    const expanded = trimmed.replace(/^~(?=$|[\\/])/, os.homedir());
    const normalized = process.platform === 'win32' && /^[a-zA-Z]:$/.test(expanded) ? `${expanded}\\` : expanded;
    const endsWithSep = /[\\/]$/.test(normalized);
    resolved = path.resolve(normalized);
    exists = isWorkspaceDirectory(resolved);
    if (endsWithSep || exists) {
      base = resolved;
    } else {
      base = path.dirname(resolved);
      prefix = path.basename(resolved);
    }
  }
  const parentDir = path.dirname(base);
  const parent = parentDir !== base ? parentDir : null;
  const showHidden = prefix.startsWith('.');
  const showSystem = prefix.startsWith('$');
  const needle = prefix.toLowerCase();
  const entries = [];
  try {
    for (const dirent of fs.readdirSync(base, { withFileTypes: true })) {
      if (!showHidden && dirent.name.startsWith('.')) continue;
      if (process.platform === 'win32' && !showSystem && dirent.name.startsWith('$')) continue;
      const fullPath = path.join(base, dirent.name);
      const isDir = dirent.isDirectory() || (dirent.isSymbolicLink() && isWorkspaceDirectory(fullPath));
      if (!isDir) continue;
      const lower = dirent.name.toLowerCase();
      if (needle && !lower.includes(needle)) continue;
      entries.push({ name: dirent.name, path: fullPath, rank: needle && !lower.startsWith(needle) ? 1 : 0 });
    }
  } catch {}
  entries.sort((a, b) => (a.rank - b.rank) || a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));
  return {
    base,
    parent,
    sep: path.sep,
    exists,
    resolved,
    entries: entries.slice(0, limit).map(({ name, path: entryPath }) => ({ name, path: entryPath })),
  };
}

export function saveWorkspaceDirectories(file, state) {
  writeJsonFileAtomic(file, state, { indent: 2 });
}

export function loadWorkspaceDirectories(file, defaultWorkspace) {
  const saved = readJsonFile(file, () => ({}));
  if (!saved || typeof saved !== 'object' || Array.isArray(saved)) throw new Error('Invalid workspace registry');
  const previous = {
    dirs: Array.isArray(saved.dirs) ? saved.dirs : [],
    labels: saved.labels ?? {}, ids: saved.ids ?? {}, settings: saved.settings ?? {},
    pathAliases: saved.pathAliases ?? {}, idAliases: saved.idAliases ?? {},
  };
  const groups = new Map();
  for (const original of new Set([...previous.dirs, defaultWorkspace])) {
    if (typeof original !== 'string' || !original) continue;
    const dir = canonicalizePath(original);
    if (!groups.has(dir)) groups.set(dir, []);
    const group = groups.get(dir);
    if (original === dir) group.unshift(original);
    else group.push(original);
  }

  const dirs = [...groups.keys()];
  const ids = {}, labels = {}, settings = {}, pathAliases = {}, idAliases = {};
  const primaryIds = new Set();
  const reservedIds = new Set([...Object.values(previous.ids), ...Object.keys(previous.idAliases)]);
  for (const [dir, group] of groups) {
    // Keep the real directory's own record first. A legacy alias can fill in missing fields.
    let id = group.map(original => previous.ids[original])
      .find(candidate => PiWorkspaceLink.isId(candidate) && !primaryIds.has(candidate));
    if (!id) {
      do { id = randomUUID(); } while (reservedIds.has(id));
      reservedIds.add(id);
    }
    ids[dir] = id;
    primaryIds.add(id);
    const label = group.map(original => previous.labels[original]).find(value => typeof value === 'string');
    if (label !== undefined) labels[dir] = label;
    const readParentAgents = group.map(original => previous.settings[original]?.readParentAgents)
      .find(value => typeof value === 'boolean');
    if (readParentAgents !== undefined) settings[dir] = {readParentAgents};
  }

  // Keep old URLs and session headers readable even after a redundant directory link is removed.
  for (const [alias, target] of Object.entries(previous.pathAliases)) {
    if (!path.isAbsolute(alias) || typeof target !== 'string' || !path.isAbsolute(target)) continue;
    const original = path.resolve(alias), dir = canonicalizePath(target);
    if (original !== dir && !groups.has(original)) pathAliases[original] = dir;
  }
  for (const [id, target] of Object.entries(previous.idAliases)) {
    if (!PiWorkspaceLink.isId(id) || primaryIds.has(id) || typeof target !== 'string' || !path.isAbsolute(target)) continue;
    const dir = canonicalizePath(target);
    if (groups.has(dir)) idAliases[id] = dir;
  }
  for (const [dir, group] of groups) {
    for (const original of group) {
      const alias = path.resolve(original);
      if (alias !== dir) pathAliases[alias] = dir;
      const id = previous.ids[original];
      if (PiWorkspaceLink.isId(id) && !primaryIds.has(id) && !Object.hasOwn(idAliases, id)) idAliases[id] = dir;
    }
  }

  const state = {dirs, labels, ids, settings, pathAliases, idAliases};
  if (JSON.stringify(previous) !== JSON.stringify(state)) saveWorkspaceDirectories(file, state);
  return state;
}

export function removeWorkspaceDirectory(state, dir) {
  state.dirs = state.dirs.filter(value => value !== dir);
  delete state.ids[dir];
  delete state.labels[dir];
  delete state.settings[dir];
  // Removing a workspace only unregisters it. Historical session headers may still use its old paths.
  for (const [alias, target] of Object.entries(state.idAliases)) {
    if (target === dir) delete state.idAliases[alias];
  }
}
