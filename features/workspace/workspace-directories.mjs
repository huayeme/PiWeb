import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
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
  const missing = Symbol('missing workspace registry');
  const saved = readJsonFile(file, () => missing);
  if (saved === missing) {
    const state = {dirs:[defaultWorkspace], ids:{[defaultWorkspace]:randomUUID()}, labels:{}, settings:{}};
    saveWorkspaceDirectories(file, state);
    return state;
  }

  const isRecord = value => value !== null && typeof value === 'object' && !Array.isArray(value);
  if (!isRecord(saved)) throw new Error('Invalid workspace registry');
  const {dirs, ids, labels, settings} = saved;
  if (!Array.isArray(dirs) || !isRecord(ids) || !isRecord(labels) || !isRecord(settings) ||
      dirs.some(dir => typeof dir !== 'string' || !path.isAbsolute(dir) || !PiWorkspaceLink.isId(ids[dir])) ||
      new Set(dirs).size !== dirs.length || new Set(dirs.map(dir => ids[dir])).size !== dirs.length) {
    throw new Error('Invalid workspace registry');
  }
  const state = {dirs, ids, labels, settings};
  if (!dirs.includes(defaultWorkspace)) {
    dirs.push(defaultWorkspace);
    ids[defaultWorkspace] = randomUUID();
    saveWorkspaceDirectories(file, state);
  }
  return state;
}

export function removeWorkspaceDirectory(state, dir) {
  state.dirs = state.dirs.filter(value => value !== dir);
  delete state.ids[dir];
  delete state.labels[dir];
  delete state.settings[dir];
}
