import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { t } from '../../core/i18n.mjs';
import { canonicalizePath } from '../../core/instance-paths.mjs';
import { PiChatRules as chatRules } from '../../shared/chat-rules.js';
import {
  browseWorkspaceDirectories,
  expandWorkspacePath,
  isWorkspaceDirectory,
  loadWorkspaceDirectories,
  removeWorkspaceDirectory,
  saveWorkspaceDirectories,
} from './workspace-directories.mjs';

export function createWorkspaceService({ dirsFile, defaultWorkspace, getPanelCwd, readJson, json, onDirectoriesChanged = () => {} }) {
  defaultWorkspace = canonicalizePath(defaultWorkspace);
  let state = loadWorkspaceDirectories(dirsFile, defaultWorkspace);

  function update(mutator) {
    const next = structuredClone(state);
    mutator(next);
    saveWorkspaceDirectories(dirsFile, next);
    state = next;
  }

  const dirs = () => state.dirs;
  const labels = () => state.labels;
  const registeredDirectory = dir => Object.hasOwn(state.ids, dir) ? dir : state.pathAliases[dir];
  function resolveDirectory(cwd) {
    const dir = path.resolve(cwd);
    return registeredDirectory(dir) ?? canonicalizePath(dir);
  }
  const workspaceIdFor = cwd => state.ids[cwd];
  // Before login, translate only paths already recorded by this installation.
  const workspaceIdForBookmark = value => typeof value === 'string' && path.isAbsolute(value)
    ? workspaceIdFor(registeredDirectory(path.resolve(value))) : undefined;
  const directoryForId = id => typeof id === 'string' &&
    (Object.hasOwn(state.idAliases, id) ? state.idAliases[id] : state.dirs.find(dir => workspaceIdFor(dir) === id));
  const defaultCwd = () => defaultWorkspace;
  const unavailableWorkspace = () => Object.assign(new Error(t('workspace.unavailable')), { status: 404 });
  const readParentAgentsOverride = cwd => state.settings[cwd]?.readParentAgents ?? null;

  function saveSettings(cwd, input) {
    const value = input?.readParentAgents;
    if (value !== null && typeof value !== 'boolean') {
      throw Object.assign(new Error(t('workspace.invalidPromptInheritance')), { status: 400 });
    }
    if (value !== readParentAgentsOverride(cwd)) {
      update(next => {
        if (value === null) delete next.settings[cwd];
        else next.settings[cwd] = { readParentAgents: value };
      });
    }
    return { ok: true, readParentAgentsOverride: value };
  }

  function workspaceForRequest(url, panel) {
    const requested = url.searchParams.get('workspace');
    const bound = getPanelCwd(panel);
    // Old bookmarks may name a registered directory. The first snapshot replaces it with its ID.
    const cwd = requested === null ? bound ?? defaultCwd()
      : directoryForId(requested) || (path.isAbsolute(requested) ? resolveDirectory(requested) : null);
    if (!cwd || !state.dirs.includes(cwd) || !isWorkspaceDirectory(cwd)) throw unavailableWorkspace();
    if (panel && bound && bound !== cwd) throw Object.assign(new Error(t('workspace.wrongTab')), { status: 409 });
    return cwd;
  }

  function registerDirectory(cwd) {
    cwd = canonicalizePath(cwd);
    if (!workspaceIdFor(cwd)) {
      update(next => {
        next.dirs.push(cwd);
        next.ids[cwd] = crypto.randomUUID();
      });
      onDirectoriesChanged();
    }
    return workspaceIdFor(cwd);
  }

  function suggest() {
    const out = [...state.dirs];
    for (const candidate of ['projects', 'code'].map(name => path.join(os.homedir(), name))) {
      if (!isWorkspaceDirectory(candidate)) continue;
      const dir = canonicalizePath(candidate);
      if (!out.includes(dir)) out.push(dir);
    }
    return out;
  }

  async function browseDirs(req, res, url) {
    json(res, browseWorkspaceDirectories(url.searchParams.get('path') || '', os.homedir()));
  }

  async function addDir(req, res) {
    const body = await readJson(req);
    const raw = body?.dir;
    const create = body?.create === true;
    if (typeof raw !== 'string' || !raw.trim()) return json(res, { error: t('workspace.emptyPath') }, 400);
    const directory = expandWorkspacePath(raw);
    if (!isWorkspaceDirectory(directory)) {
      if (fs.existsSync(directory)) return json(res, { error: t('workspace.missingPath', { path: directory }) }, 400);
      if (!create) return json(res, { error: t('workspace.missingPath', { path: directory }), code: 'DIR_NOT_FOUND', path: directory }, 400);
      try { fs.mkdirSync(directory, { recursive: true }); }
      catch (error) { return json(res, { error: t('workspace.createFailed', { message: error.message }) }, 400); }
      if (!isWorkspaceDirectory(directory)) return json(res, { error: t('workspace.missingPath', { path: directory }) }, 400);
    }
    const workspaceId = registerDirectory(directory);
    json(res, { ok: true, workspaceId, dir: directoryForId(workspaceId) });
  }

  async function renameDir(req, res) {
    const { workspaceId, name } = await readJson(req);
    const dir = directoryForId(workspaceId);
    if (!dir || typeof name !== 'string' || name.trim().length > chatRules.workspaceNameLength) {
      return json(res, { error: t('workspace.invalidName') }, 400);
    }
    update(next => {
      if (name.trim()) next.labels[dir] = name.trim();
      else delete next.labels[dir];
    });
    json(res, { ok: true });
  }

  async function removeDir(req, res) {
    const { workspaceId } = await readJson(req);
    const dir = directoryForId(workspaceId);
    if (!dir) throw unavailableWorkspace();
    if (dir === defaultWorkspace) return json(res, { error: t('workspace.configuredDefault') }, 409);
    update(next => removeWorkspaceDirectory(next, dir));
    onDirectoriesChanged();
    json(res, { ok: true });
  }

  return {
    dirs,
    labels,
    resolveDirectory,
    workspaceIdFor,
    workspaceIdForBookmark,
    directoryForId,
    defaultCwd,
    unavailableWorkspace,
    workspaceForRequest,
    readParentAgentsOverride,
    saveSettings,
    registerDirectory,
    suggest,
    browseDirs,
    addDir,
    renameDir,
    removeDir,
  };
}
