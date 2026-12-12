import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const DATA_SCHEMA_VERSION = 1;

export const WRITABLE_SUBDIRS = Object.freeze([
  'config',
  'run',
  'sessions',
  'workspace',
  'agent',
  '.cache',
  '.tmp',
]);

export const expandHome = value => String(value).replace(/^~(?=$|[\\/])/, os.homedir());

// Resolve links and filesystem casing, even when only the parent of a new path exists.
export function canonicalizePath(target, realpath = fs.realpathSync.native) {
  let current = path.resolve(target);
  const tail = [];
  while (true) {
    try {
      const real = realpath(current);
      return tail.length ? path.join(real, ...tail.reverse()) : real;
    } catch {
      const parent = path.dirname(current);
      if (parent === current) return path.resolve(target);
      tail.push(path.basename(current));
      current = parent;
    }
  }
}

export function sameFilesystemPath(left, right) {
  return canonicalizePath(left) === canonicalizePath(right);
}

// Node may keep a link in argv while reporting the real file in import.meta.url.
export function isEntrypoint(moduleUrl, entry = process.argv[1]) {
  return Boolean(entry && sameFilesystemPath(entry, fileURLToPath(moduleUrl)));
}

/**
 * Single source of truth for all runtime paths belonging to one PiWeb instance.
 * Persistent configuration lives in `config/`; data-scoped locks and logs live in `run/`. Installation controls live alongside the deployment manifest.
 */
export function resolveInstancePaths(dataDir, { workspaceDir = undefined } = {}) {
  const root = path.resolve(dataDir);
  const configDir = path.join(root, 'config');
  const runDir = path.join(root, 'run');
  const sessionsDir = path.join(root, 'sessions');
  const defaultWorkspaceDir = workspaceDir ? path.resolve(workspaceDir) : path.join(root, 'workspace');
  const agentDir = path.join(root, 'agent');
  const cacheDir = path.join(root, '.cache');
  const tmpDir = path.join(root, '.tmp');
  const siteAuthDir = path.join(configDir, 'site-auth');

  return Object.freeze({
    dataDir: root,
    configDir,
    runDir,
    sessionsDir,
    workspaceDir: defaultWorkspaceDir,
    agentDir,
    cacheDir,
    tmpDir,

    // Ephemeral runtime state, locks, and logs (data/run/)
    lockFile: path.join(runDir, '.piweb.lock'),
    updateLockFile: path.join(runDir, '.update.lock'),
    updateStatusFile: path.join(runDir, 'update-status.json'),
    serviceLogFile: path.join(runDir, 'piweb.log'),
    diagnosticsLog: path.join(runDir, 'client-diagnostics.log'),

    // Persistent instance configuration (data/config/)
    metaFile: path.join(configDir, 'instance-meta.json'),
    siteAuthDir,
    siteAuthDb: path.join(siteAuthDir, 'signet.db'),
    siteSetupFile: path.join(siteAuthDir, 'setup-complete'),
    directoriesFile: path.join(configDir, 'directories.json'),
    localSettingsFile: path.join(configDir, 'PiWeb.json'),
    sessionIndexFile: path.join(configDir, 'session-index.json'),
    sessionArchiveFile: path.join(configDir, 'session-archive.json'),
    sessionStarsFile: path.join(configDir, 'session-stars.json'),

    // Pi kernel home (data/agent/)
    modelsFile: path.join(agentDir, 'models.json'),
    settingsFile: path.join(agentDir, 'settings.json'),
    extensionsDir: path.join(agentDir, 'extensions'),

    // Temporary uploads and model cache
    uploadsDir: path.join(tmpDir, 'uploads'),
    voiceCacheDir: path.join(cacheDir, 'sensevoice'),
  });
}
