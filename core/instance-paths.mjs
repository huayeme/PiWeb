import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const DATA_SCHEMA_VERSION = 2;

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

export const fileStatSignature = stat => `${stat.dev}:${stat.ino}:${stat.size}:${stat.mtimeMs}:${stat.ctimeMs}`;

export function isEntrypoint(moduleUrl, entry = process.argv[1]) {
  return Boolean(entry && sameFilesystemPath(entry, fileURLToPath(moduleUrl)));
}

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

    lockFile: path.join(runDir, '.piweb.lock'),
    updateLockFile: path.join(runDir, '.update.lock'),
    updateStatusFile: path.join(runDir, 'update-status.json'),
    serviceLogFile: path.join(runDir, 'piweb.log'),

    metaFile: path.join(configDir, 'instance-meta.json'),
    siteAuthDir,
    siteAuthDb: path.join(siteAuthDir, 'signet.db'),
    siteSetupFile: path.join(siteAuthDir, 'setup-complete'),
    directoriesFile: path.join(configDir, 'directories.json'),
    localSettingsFile: path.join(configDir, 'PiWeb.json'),
    sessionIndexFile: path.join(configDir, 'session-index.json'),
    sessionArchiveFile: path.join(configDir, 'session-archive.json'),
    sessionStarsFile: path.join(configDir, 'session-stars.json'),

    modelsFile: path.join(agentDir, 'models.json'),
    settingsFile: path.join(agentDir, 'settings.json'),
    extensionsDir: path.join(agentDir, 'extensions'),

    uploadsDir: path.join(tmpDir, 'uploads'),
    voiceCacheDir: path.join(cacheDir, 'sensevoice'),
  });
}
