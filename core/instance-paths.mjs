import os from 'node:os';
import path from 'node:path';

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
