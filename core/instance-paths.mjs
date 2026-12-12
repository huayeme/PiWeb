import os from 'node:os';
import path from 'node:path';

export const DATA_SCHEMA_VERSION = 1;

export const WRITABLE_SUBDIRS = Object.freeze([
  'config',
  'sessions',
  'workspace',
  'agent',
  '.cache',
  '.tmp',
]);

export const expandHome = value => String(value).replace(/^~(?=$|[\\/])/, os.homedir());

function resolveOptionalOverride(raw, baseDir) {
  if (typeof raw !== 'string' || !raw.trim()) return null;
  return path.resolve(baseDir, expandHome(raw.trim()));
}

/**
 * Single source of truth for all runtime paths belonging to one PiWeb instance.
 * Every writable runtime path lives strictly inside one of WRITABLE_SUBDIRS,
 * never directly in dataDir root (which may be read-only on hardened deployments).
 */
export function resolveInstancePaths(dataDir, { workspaceDir = undefined, env = process.env } = {}) {
  const root = path.resolve(dataDir);
  const configDir = path.join(root, 'config');
  const sessionsDir = path.join(root, 'sessions');
  const defaultWorkspaceDir = workspaceDir ? path.resolve(workspaceDir) : path.join(root, 'workspace');
  const agentDir = resolveOptionalOverride(env.PIWEB_AGENT_DIR, root) ?? path.join(root, 'agent');
  const cacheDir = path.join(root, '.cache');
  const tmpDir = path.join(root, '.tmp');
  const siteAuthDir = path.join(configDir, 'site-auth');

  return Object.freeze({
    dataDir: root,
    configDir,
    sessionsDir,
    workspaceDir: defaultWorkspaceDir,
    agentDir,
    cacheDir,
    tmpDir,
    lockFile: path.join(configDir, '.piweb.lock'),
    hostLockFile: path.join(configDir, '.host.lock'),
    metaFile: path.join(configDir, 'instance-meta.json'),
    updateStatusFile: path.join(configDir, 'update-status.json'),
    updateLockFile: path.join(configDir, '.update.lock'),
    restartNonceFile: path.join(configDir, '.restart-nonce'),
    stopNonceFile: path.join(configDir, '.stop-nonce'),
    autostartScriptFile: path.join(configDir, 'autostart.ps1'),
    serviceLogFile: path.join(configDir, 'piweb.log'),
    diagnosticsLog: resolveOptionalOverride(env.PIWEB_DIAGNOSTICS_LOG, root) ?? path.join(configDir, 'client-diagnostics.log'),
    siteAuthDir,
    siteAuthDb: path.join(siteAuthDir, 'signet.db'),
    siteSetupFile: path.join(siteAuthDir, 'setup-complete'),
    directoriesFile: path.join(configDir, 'directories.json'),
    localSettingsFile: path.join(configDir, 'PiWeb.json'),
    sessionIndexFile: path.join(configDir, 'session-index.json'),
    sessionArchiveFile: path.join(configDir, 'session-archive.json'),
    sessionStarsFile: path.join(configDir, 'session-stars.json'),
    modelsFile: resolveOptionalOverride(env.PIWEB_MODELS_PATH, root) ?? path.join(agentDir, 'models.json'),
    settingsFile: path.join(agentDir, 'settings.json'),
    extensionsDir: path.join(agentDir, 'extensions'),
    uploadsDir: path.join(tmpDir, 'uploads'),
    voiceCacheDir: path.join(cacheDir, 'sensevoice'),
  });
}
