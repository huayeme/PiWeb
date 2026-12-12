import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { t } from '../../core/i18n.mjs';
import { PiChatRules as chatRules } from '../../shared/chat-rules.js';
import {
  browseWorkspaceDirectories,
  expandWorkspacePath,
  isWorkspaceDirectory,
  loadWorkspaceDirectories,
  removeWorkspaceDirectory,
  saveWorkspaceDirectories,
} from './workspace-directories.mjs';

export function createWorkspaceService({ dirsFile, defaultWorkspace, getPanelCwd, readJson, json }) {
  let state = loadWorkspaceDirectories(dirsFile, defaultWorkspace);

  function update(mutator) {
    const next = structuredClone(state);
    mutator(next);
    saveWorkspaceDirectories(dirsFile, next);
    state = next;
  }

  const dirs = () => state.dirs;
  const labels = () => state.labels;
  const hiddenHistory = () => [...state.hiddenHistory];
  const workspaceIdFor = cwd => state.ids[cwd];
  const directoryForId = id => typeof id === 'string' && state.dirs.find(dir => workspaceIdFor(dir) === id);
  const defaultCwd = () => defaultWorkspace;
  const unavailableWorkspace = () => Object.assign(new Error(t('workspace.unavailable')), { status: 404 });

  function workspaceForRequest(url, panel) {
    const requested = url.searchParams.get('workspace');
    const bound = getPanelCwd(panel);
    // Old bookmarks may name a registered directory. The first snapshot replaces it with its ID.
    const cwd = requested === null ? bound ?? defaultCwd()
      : directoryForId(requested) || (state.dirs.includes(requested) ? requested : null);
    if (!cwd || !state.dirs.includes(cwd) || !isWorkspaceDirectory(cwd)) throw unavailableWorkspace();
    if (panel && bound && bound !== cwd) throw Object.assign(new Error(t('workspace.wrongTab')), { status: 409 });
    return cwd;
  }

  function registerDirectory(cwd) {
    if (!workspaceIdFor(cwd)) {
      update(next => {
        next.dirs.push(cwd);
        next.ids[cwd] = crypto.randomUUID();
      });
    }
    return workspaceIdFor(cwd);
  }

  function suggest() {
    const out = [...state.dirs];
    for (const candidate of ['projects', 'code'].map(name => path.join(os.homedir(), name))) {
      if (fs.existsSync(candidate) && !out.includes(candidate)) out.push(candidate);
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
    const cwd = expandWorkspacePath(raw);
    if (!isWorkspaceDirectory(cwd)) {
      if (fs.existsSync(cwd)) return json(res, { error: t('workspace.missingPath', { path: cwd }) }, 400);
      if (!create) return json(res, { error: t('workspace.missingPath', { path: cwd }), code: 'DIR_NOT_FOUND', path: cwd }, 400);
      try { fs.mkdirSync(cwd, { recursive: true }); }
      catch (error) { return json(res, { error: t('workspace.createFailed', { message: error.message }) }, 400); }
      if (!isWorkspaceDirectory(cwd)) return json(res, { error: t('workspace.missingPath', { path: cwd }) }, 400);
    }
    const workspaceId = registerDirectory(cwd);
    if (state.hiddenHistory.includes(cwd)) {
      update(next => { next.hiddenHistory = next.hiddenHistory.filter(dir => dir !== cwd); });
    }
    json(res, { ok: true, workspaceId });
  }

  async function hideHistory(req, res) {
    const { dir } = await readJson(req);
    if (typeof dir !== 'string' || !path.isAbsolute(dir)) {
      return json(res, { error: t('workspace.historySaveFailed') }, 400);
    }
    const cwd = path.resolve(dir);
    if (!state.hiddenHistory.includes(cwd)) update(next => { next.hiddenHistory.push(cwd); });
    return json(res, { ok: true });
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
    json(res, { ok: true });
  }

  return {
    dirs,
    labels,
    hiddenHistory,
    workspaceIdFor,
    directoryForId,
    defaultCwd,
    unavailableWorkspace,
    workspaceForRequest,
    registerDirectory,
    suggest,
    browseDirs,
    addDir,
    hideHistory,
    renameDir,
    removeDir,
  };
}
