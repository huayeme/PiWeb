import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { canonicalizePath as resolveFilesystemPath, DATA_SCHEMA_VERSION, expandHome, resolveInstancePaths } from './instance-paths.mjs';
import { writeJsonFileAtomic, writeTextFileAtomic } from './json-store.mjs';
import { acquirePidLock, isProcessAlive, readPidLock } from './process-lock.mjs';

export { isProcessAlive };
export const RELEASE_REF_RE = /^releases\/release\.[A-Za-z0-9._-]+$/;
export const VALID_BACKENDS = new Set(['systemd', 'managed']);

// Preserve the path spelling used by existing installation IDs and login cookies.
export function canonicalizePath(target) {
  return resolveFilesystemPath(target, fs.realpathSync);
}

function readConfigFile(configPath) {
  let raw;
  try { raw = fs.readFileSync(configPath, 'utf8'); }
  catch (error) {
    if (error.code === 'ENOENT') throw new Error(`Missing configuration: ${configPath}`);
    throw new Error(`Failed to read config file ${configPath}: ${error.message}`);
  }
  let parsed;
  try { parsed = JSON.parse(raw); }
  catch (error) { throw new Error(`Invalid JSON in config file ${configPath}: ${error.message}`); }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error(`Config file ${configPath} must contain a top-level JSON object.`);
  }
  return parsed;
}

function parsePort(value, source) {
  if (typeof value === 'string' && !value.trim()) {
    throw new Error(`Invalid port (${source}): empty value. Expected an integer between 0 and 65535.`);
  }
  const num = typeof value === 'number'
    ? value
    : typeof value === 'string'
      ? Number(value.trim())
      : NaN;
  if (!Number.isSafeInteger(num) || num < 0 || num > 65535) {
    throw new Error(`Invalid port (${source}): ${value}. Expected an integer between 0 and 65535.`);
  }
  return num;
}

function parseHost(value, source) {
  if (typeof value !== 'string' || !value.trim()) {
    throw new Error(`Invalid host (${source}): expected a non-empty string such as "127.0.0.1".`);
  }
  return value.trim();
}

function parseDir(value, baseDir, source) {
  if (typeof value !== 'string' || !value.trim()) {
    throw new Error(`Invalid directory (${source}): expected a non-empty path.`);
  }
  return path.resolve(baseDir, expandHome(value.trim()));
}

export function resolveAppRoot(appDir) {
  const resolved = canonicalizePath(appDir);
  const parent = path.dirname(resolved);
  if (path.basename(parent) === 'releases' && path.basename(resolved).startsWith('release.')) {
    return path.dirname(parent);
  }
  return resolved;
}

export function resolveControlPaths(rootDir) {
  const directory = path.join(rootDir, '.piweb-run');
  return {
    deployLockFile: path.join(directory, '.deploy.lock'),
    hostLockFile: path.join(directory, '.host.lock'),
    restartNonceFile: path.join(directory, '.restart-nonce'),
    stopNonceFile: path.join(directory, '.stop-nonce'),
    autostartScriptFile: path.join(directory, 'autostart.ps1'),
  };
}

export function isValidReleaseRef(value) {
  return typeof value === 'string' && RELEASE_REF_RE.test(value) && !value.includes('..');
}

/**
 * Read the active managed release manifest (`current.json`) under a green installation root.
 * `current.json` is the single authoritative source of truth across all platforms.
 */
export function readActiveRelease(rootDir) {
  const root = path.resolve(rootDir);
  const selectorFile = path.join(root, 'current.json');
  try {
    const parsed = JSON.parse(fs.readFileSync(selectorFile, 'utf8'));
    if (isValidReleaseRef(parsed?.release)) {
      const dir = path.join(root, parsed.release);
      if (fs.existsSync(path.join(dir, 'server.mjs'))) {
        const backend = VALID_BACKENDS.has(parsed.backend) ? parsed.backend : null;
        return { rel: parsed.release, dir, backend };
      }
    }
  } catch {}
  return null;
}

/**
 * Atomically update the active release manifest (`current.json`) for a green installation root.
 * On POSIX, also refreshes the non-authoritative `current` convenience symlink (for Nginx includes);
 * if refreshing that symlink fails, `current.json` is immediately restored so the two never diverge.
 * Pass null to clear the active release pointer.
 *
 * @param {string} rootDir
 * @param {string | null} releaseRel
 * @param {{ backend?: 'systemd' | 'managed' | null, updateSymlink?: (target: string, linkPath: string) => void }} [options]
 */
export function writeActiveRelease(rootDir, releaseRel, { backend = undefined, updateSymlink = null } = {}) {
  const root = path.resolve(rootDir);
  const selectorFile = path.join(root, 'current.json');
  const linkPath = path.join(root, 'current');
  if (releaseRel === null) {
    fs.rmSync(selectorFile, { force: true });
    try {
      if (fs.lstatSync(linkPath).isSymbolicLink()) fs.rmSync(linkPath, { force: true });
    } catch {}
    return null;
  }
  if (!isValidReleaseRef(releaseRel)) {
    throw new Error(`Invalid release reference: ${releaseRel}`);
  }
  if (backend !== undefined && backend !== null && !VALID_BACKENDS.has(backend)) {
    throw new Error(`Invalid service backend: ${backend}`);
  }
  const targetDir = path.join(root, releaseRel);
  if (!fs.existsSync(path.join(targetDir, 'server.mjs'))) {
    throw new Error(`Release entrypoint missing: ${path.join(targetDir, 'server.mjs')}`);
  }

  let previousSelectorRaw = null;
  try { previousSelectorRaw = fs.readFileSync(selectorFile, 'utf8'); } catch {}

  const resolvedBackend = backend !== undefined
    ? backend
    : (() => {
      try {
        const prev = JSON.parse(previousSelectorRaw || '');
        return VALID_BACKENDS.has(prev?.backend) ? prev.backend : null;
      } catch {
        return null;
      }
    })();

  const manifest = resolvedBackend ? { release: releaseRel, backend: resolvedBackend } : { release: releaseRel };
  writeJsonFileAtomic(selectorFile, manifest, { mode: 0o644, indent: 2 });

  if (process.platform !== 'win32' || updateSymlink) {
    const applyLink = updateSymlink || ((target, dest) => {
      const tmpLink = path.join(root, `.current-${process.pid}-${crypto.randomBytes(4).toString('hex')}`);
      try {
        fs.symlinkSync(target, tmpLink);
        fs.renameSync(tmpLink, dest);
      } finally {
        fs.rmSync(tmpLink, { force: true });
      }
    });
    try {
      applyLink(releaseRel, linkPath);
    } catch (error) {
      try {
        if (previousSelectorRaw !== null) writeTextFileAtomic(selectorFile, previousSelectorRaw, { mode: 0o644 });
        else fs.rmSync(selectorFile, { force: true });
      } catch {}
      throw error;
    }
  }
  return { rel: releaseRel, dir: targetDir, backend: resolvedBackend };
}

export const DEFAULT_CONFIG = Object.freeze({
  host: '127.0.0.1',
  port: 5599,
  dataDir: './data',
  workspaceDir: './workspace',
  backend: 'auto',
  autostart: true,
  trace: false,
  secureCookies: false,
  trustedProxies: Object.freeze([]),
  memoryLimitMiB: 0,
});

export function initializeConfigFile(appDir) {
  const configPath = path.join(resolveAppRoot(appDir), 'piweb.config.json');
  try {
    fs.writeFileSync(configPath, JSON.stringify(DEFAULT_CONFIG, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
  }
}

export function loadInstanceConfig(appDir) {
  const resolvedAppDir = canonicalizePath(appDir);
  const rootDir = resolveAppRoot(resolvedAppDir);
  const configPath = path.join(rootDir, 'piweb.config.json');
  const data = readConfigFile(configPath);
  const values = { ...DEFAULT_CONFIG, ...data };
  const host = parseHost(values.host, 'piweb.config.json: host');
  const port = parsePort(values.port, 'piweb.config.json: port');
  const dataDir = canonicalizePath(parseDir(values.dataDir, rootDir, 'piweb.config.json: dataDir'));
  const workspaceDir = resolveFilesystemPath(parseDir(values.workspaceDir, dataDir, 'piweb.config.json: workspaceDir'));
  if (values.backend !== 'auto' && !VALID_BACKENDS.has(values.backend)) {
    throw new Error('Invalid backend in piweb.config.json (expected auto, systemd, or managed).');
  }
  for (const key of ['autostart', 'trace', 'secureCookies']) {
    if (typeof values[key] !== 'boolean') throw new Error(`Invalid ${key} in piweb.config.json (expected a boolean).`);
  }
  if (!Array.isArray(values.trustedProxies) || values.trustedProxies.some(proxy => (
    typeof proxy !== 'string' || !/^(?:\d{1,3}\.){3}\d{1,3}(?:\/\d{1,2})?$/.test(proxy)
    || proxy.split('/')[0].split('.').some(part => Number(part) > 255)
    || Number(proxy.split('/')[1] ?? 32) > 32
  ))) {
    throw new Error('Invalid trustedProxies in piweb.config.json (expected an array of IPv4 addresses or CIDRs).');
  }
  if (!Number.isInteger(values.memoryLimitMiB) || (values.memoryLimitMiB !== 0
    && (values.memoryLimitMiB < 256 || values.memoryLimitMiB > 999999))) {
    throw new Error('Invalid memoryLimitMiB in piweb.config.json (expected 0 or 256–999999).');
  }
  const instanceId = crypto.createHash('sha256').update(dataDir).digest('hex').slice(0, 8);
  const paths = Object.freeze({
    ...resolveInstancePaths(dataDir, { workspaceDir }),
    ...resolveControlPaths(rootDir),
  });
  const cookies = Object.freeze({
    session: `sid_${instanceId}`,
    csrf: `csrf_${instanceId}`,
  });
  return {
    appDir: resolvedAppDir, rootDir, configPath,
    host, port, dataDir, workspaceDir, instanceId, paths, cookies,
    backend: values.backend,
    autostart: values.autostart,
    trace: values.trace,
    secureCookies: values.secureCookies,
    trustedProxies: values.trustedProxies,
    memoryLimitMiB: values.memoryLimitMiB,
  };
}

export function saveConfiguredMemoryLimit(appDir, memoryLimitMiB) {
  const { configPath } = loadInstanceConfig(appDir);
  const data = readConfigFile(configPath);
  writeJsonFileAtomic(configPath, { ...data, memoryLimitMiB }, { mode: 0o600, indent: 2 });
}

export function rootServiceId(rootDir) {
  return crypto.createHash('sha256').update(canonicalizePath(rootDir)).digest('hex').slice(0, 8);
}

export function readInstanceLock(dataDir) {
  return readPidLock(resolveInstancePaths(dataDir).lockFile);
}

export function acquireInstanceLock(dataDir, meta = {}) {
  const lockFile = resolveInstancePaths(dataDir).lockFile;
  return acquirePidLock(lockFile, meta, {
    onBusy: existing => {
      const ownerApp = existing.appDir
        ? `, app ${existing.appDir}${existing.appVersion ? ` v${existing.appVersion}` : ''}`
        : '';
      throw new Error(
        `Data directory ${dataDir} is already in use by another PiWeb process (PID ${existing.pid}${ownerApp}). ` +
        'Stop the other process or run PiWeb from a separate directory.'
      );
    },
    onFailure: () => {
      throw new Error(`Failed to acquire lock for data directory ${dataDir}. Please try again.`);
    },
  });
}

export function assertInstanceSchema(dataDir, schemaVersion = DATA_SCHEMA_VERSION) {
  const {metaFile, configDir, sessionsDir} = resolveInstancePaths(dataDir);
  let saved;
  try {
    saved = JSON.parse(fs.readFileSync(metaFile, 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT') {
      // A workspace may already contain source files, and deploy creates empty directories.
      // Host configuration and saved sessions identify an existing PiWeb instance.
      for (const directory of [configDir, sessionsDir]) {
        try {
          if (fs.readdirSync(directory).length) {
            throw new Error(`Instance data at ${dataDir} has no schema metadata. Use a new data directory for this release.`);
          }
        } catch (cause) {
          if (cause.code !== 'ENOENT') throw cause;
        }
      }
      return metaFile;
    }
    throw new Error(`Failed to read instance metadata ${metaFile}: ${error.message}`);
  }
  const savedSchema = saved?.schemaVersion;
  if (!Number.isSafeInteger(savedSchema) || savedSchema < 1) {
    throw new Error(`Invalid schemaVersion in ${metaFile}: expected a positive integer.`);
  }
  if (savedSchema !== schemaVersion) {
    throw new Error(
      `Instance data at ${dataDir} uses schema v${savedSchema}. This release requires schema v${schemaVersion}. ` +
      'Use a new data directory for this release.'
    );
  }
  return metaFile;
}

export function verifyInstanceSchema(dataDir, { appVersion = '', schemaVersion = DATA_SCHEMA_VERSION } = {}) {
  const metaFile = assertInstanceSchema(dataDir, schemaVersion);
  const next = {
    schemaVersion,
    appVersion: String(appVersion || ''),
    updatedAt: new Date().toISOString(),
  };
  writeJsonFileAtomic(metaFile, next, { mode: 0o600, indent: 2 });
  return next;
}

export function assertSignetCompatibility(createSignet) {
  let supported = false;
  try {
    const instance = createSignet({
      dbPath: ':memory:',
      mode: 'single',
      sessionCookie: 'invalid cookie',
      csrfCookie: 'invalid cookie',
    });
    instance?.close?.();
  } catch (error) {
    supported = error instanceof TypeError && /sessionCookie|csrfCookie/.test(error.message);
  }
  if (!supported) {
    throw new Error(
      'Installed node-signet is outdated and does not support per-instance session/CSRF cookies. ' +
      'Run "npm ci" (or "npm.cmd ci" on Windows) and restart PiWeb.'
    );
  }
}
