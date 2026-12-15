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
  saveWorkspaceDirectories,
} from './workspace-directories.mjs';

export function createWorkspaceService({ dirsFile, defaultWorkspace, getPanelCwd, readJson, json, onDirectoriesChanged = () => {},
  onListChanged = () => {}, beforeRemove = (_cwd) => {}, onRemoved = (_cwd) => {} }) {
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
  const details = cwd => ({starred:state.settings[cwd]?.starred === true, lastUsed:state.settings[cwd]?.lastUsed ?? 0});
  function recordVisit(cwd) {
    if (!state.dirs.includes(cwd)) return;
    update(next => { (next.settings[cwd] ??= {}).lastUsed = Date.now(); });
    onListChanged();
  }
  const resolveDirectory = cwd => canonicalizePath(cwd);
  const workspaceIdFor = cwd => state.dirs.includes(cwd) ? state.ids[cwd] : undefined;
  const directoryForId = id => typeof id === 'string' ? state.dirs.find(dir => state.ids[dir] === id) : undefined;
  const defaultCwd = () => defaultWorkspace;
  const unavailableWorkspace = () => Object.assign(new Error(t('workspace.unavailable')), { status: 404 });
  const readParentAgentsOverride = cwd => state.settings[cwd]?.readParentAgents ?? null;
  function saveParentAgentsOverride(cwd, patch) {
    const value = patch?.readParentAgents;
    if ((value !== null && typeof value !== 'boolean') ||
        Object.keys(patch).some(key => key !== 'readParentAgents')) {
      throw Object.assign(new Error(t('prompt.invalidPayload')), {status:400});
    }
    if (readParentAgentsOverride(cwd) === value) return;
    update(next => {
      if (value === null) delete next.settings[cwd].readParentAgents;
      else (next.settings[cwd] ??= {}).readParentAgents = value;
    });
  }

  const allows = cwd => state.dirs.includes(cwd) && isWorkspaceDirectory(cwd);

  function workspaceFor({workspaceId, panel}) {
    const bound = getPanelCwd(panel);
    const cwd = workspaceId == null ? bound ?? defaultCwd() : directoryForId(workspaceId);
    if (!allows(cwd)) throw unavailableWorkspace();
    if (panel && bound && bound !== cwd) throw Object.assign(new Error(t('workspace.wrongTab')), { status: 409 });
    return cwd;
  }

  const workspaceForRequest = (url, panel) => workspaceFor({workspaceId:url.searchParams.get('workspace'), panel});
  function boundWorkspaceForRequest(url, panel) {
    const workspaceId = url.searchParams.get('workspace');
    if (!workspaceId || !panel || !getPanelCwd(panel)) throw unavailableWorkspace();
    const cwd = workspaceFor({workspaceId, panel});
    if (path.relative(cwd, canonicalizePath(cwd)) !== '') throw unavailableWorkspace();
    return cwd;
  }

  function registerDirectory(cwd) {
    cwd = canonicalizePath(cwd);
    if (!workspaceIdFor(cwd)) {
      update(next => {
        next.dirs.push(cwd);
        next.ids[cwd] ??= crypto.randomUUID();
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
      if (!Object.hasOwn(state.ids, dir)) out.push(dir);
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

  async function starDir(req, res) {
    const {workspaceId, starred} = await readJson(req);
    const cwd = directoryForId(workspaceId);
    if (!cwd) throw unavailableWorkspace();
    if (typeof starred !== 'boolean') return json(res, {error:t('workspace.invalidStar')}, 400);
    update(next => { (next.settings[cwd] ??= {}).starred = starred; });
    onListChanged();
    return json(res, {ok:true, starred});
  }

  async function removeDir(req, res, activeWorkspace = () => getPanelCwd(undefined)) {
    const {workspaceId} = await readJson(req) ?? {};
    const cwd = directoryForId(workspaceId);
    if (!cwd) throw unavailableWorkspace();
    if (cwd === defaultWorkspace || cwd === activeWorkspace()) {
      throw Object.assign(new Error(t('workspace.removeCurrent')), {status:409});
    }
    beforeRemove(cwd);
    // Keep the workspace identity and preferences so reopening the directory restores them.
    update(next => { next.dirs = next.dirs.filter(dir => dir !== cwd); });
    onDirectoriesChanged();
    onRemoved(cwd);
    onListChanged();
    return json(res, {ok:true});
  }

  return {
    dirs,
    labels,
    details,
    recordVisit,
    resolveDirectory,
    workspaceIdFor,
    directoryForId,
    defaultCwd,
    unavailableWorkspace,
    allows,
    workspaceFor,
    workspaceForRequest,
    boundWorkspaceForRequest,
    readParentAgentsOverride,
    saveParentAgentsOverride,
    registerDirectory,
    suggest,
    browseDirs,
    addDir,
    renameDir,
    starDir,
    removeDir,
  };
}
