import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DATA_SCHEMA_VERSION, expandHome, resolveInstancePaths } from './instance-paths.mjs';
import { writeJsonFileAtomic } from './json-store.mjs';

export const RELEASE_REF_RE = /^releases\/release\.[A-Za-z0-9._-]+$/;

function readConfigFile(configPath) {
  let raw;
  try { raw = fs.readFileSync(configPath, 'utf8'); }
  catch (error) {
    if (error.code === 'ENOENT') return { exists: false, data: {} };
    throw new Error(`Failed to read config file ${configPath}: ${error.message}`);
  }
  let parsed;
  try { parsed = JSON.parse(raw); }
  catch (error) { throw new Error(`Invalid JSON in config file ${configPath}: ${error.message}`); }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error(`Config file ${configPath} must contain a top-level JSON object.`);
  }
  return { exists: true, data: parsed };
}

function parsePort(value, source, { allowZero = false } = {}) {
  const min = allowZero ? 0 : 1;
  if (typeof value === 'string' && !value.trim()) {
    throw new Error(`Invalid port (${source}): empty value. Expected an integer between ${min} and 65535.`);
  }
  const num = typeof value === 'number'
    ? value
    : typeof value === 'string'
      ? Number(value.trim())
      : NaN;
  if (!Number.isSafeInteger(num) || num < min || num > 65535) {
    throw new Error(`Invalid port (${source}): ${value}. Expected an integer between ${min} and 65535.`);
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

/**
 * Resolve the green installation root for a PiWeb app directory.
 * - Explicit PIWEB_ROOT always wins.
 * - Managed release layout (<root>/releases/<id> or <root>/current) resolves to <root>.
 * - Direct source checkout resolves to appDir itself.
 */
export function resolveAppRoot(appDir, { env = process.env, cwd = process.cwd() } = {}) {
  if (env.PIWEB_ROOT !== undefined && String(env.PIWEB_ROOT).trim() !== '') {
    return parseDir(env.PIWEB_ROOT, cwd, 'PIWEB_ROOT');
  }
  const resolved = path.resolve(appDir);
  const base = path.basename(resolved);
  const parent = path.dirname(resolved);
  if (path.basename(parent) === 'releases') return path.dirname(parent);
  if (base === 'current') return parent;
  return resolved;
}

export function isValidReleaseRef(value) {
  return typeof value === 'string' && RELEASE_REF_RE.test(value) && !value.includes('..');
}

/**
 * Read the active managed release under a green installation root.
 * Checks current.json first (cross-platform, works without Windows symlink privileges),
 * then falls back to the POSIX `current` symlink.
 */
export function readActiveRelease(rootDir) {
  const root = path.resolve(rootDir);
  const selectorFile = path.join(root, 'current.json');
  try {
    const parsed = JSON.parse(fs.readFileSync(selectorFile, 'utf8'));
    if (isValidReleaseRef(parsed?.release)) {
      const dir = path.join(root, parsed.release);
      if (fs.existsSync(path.join(dir, 'server.mjs'))) {
        return { rel: parsed.release, dir };
      }
    }
  } catch (error) {
    if (error.code !== 'ENOENT') {
      // Ignore corrupt selector only if symlink fallback exists; otherwise caller handles fallback.
    }
  }
  try {
    const target = fs.readlinkSync(path.join(root, 'current')).replaceAll('\\', '/');
    if (isValidReleaseRef(target)) {
      const dir = path.join(root, target);
      if (fs.existsSync(path.join(dir, 'server.mjs'))) {
        return { rel: target, dir };
      }
    }
  } catch {}
  return null;
}

/**
 * Atomically update the active release pointer for a green installation root.
 * Pass null to revert to running directly from rootDir.
 */
export function writeActiveRelease(rootDir, releaseRel) {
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
  const targetDir = path.join(root, releaseRel);
  if (!fs.existsSync(path.join(targetDir, 'server.mjs'))) {
    throw new Error(`Release entrypoint missing: ${path.join(targetDir, 'server.mjs')}`);
  }
  writeJsonFileAtomic(selectorFile, { release: releaseRel }, { mode: 0o644, indent: 2 });
  if (process.platform !== 'win32') {
    const tmpLink = path.join(root, `.current-${process.pid}-${crypto.randomBytes(4).toString('hex')}`);
    try {
      fs.symlinkSync(releaseRel, tmpLink);
      fs.renameSync(tmpLink, linkPath);
    } finally {
      fs.rmSync(tmpLink, { force: true });
    }
  }
  return { rel: releaseRel, dir: targetDir };
}

export function loadInstanceConfig(appDir, { env = process.env, cwd = process.cwd() } = {}) {
  const resolvedAppDir = path.resolve(appDir);
  const rootDir = resolveAppRoot(resolvedAppDir, { env, cwd });
  const configPath = path.join(rootDir, 'piweb.config.json');
  const { exists, data } = readConfigFile(configPath);

  const host = env.HOST !== undefined
    ? parseHost(env.HOST, 'HOST')
    : data.host !== undefined ? parseHost(data.host, 'piweb.config.json: host') : '127.0.0.1';

  const port = env.PORT !== undefined
    ? parsePort(env.PORT, 'PORT', { allowZero: true })
    : data.port !== undefined ? parsePort(data.port, 'piweb.config.json: port') : 5599;

  const dataDir = env.PIWEB_DATA_DIR !== undefined
    ? parseDir(env.PIWEB_DATA_DIR, rootDir, 'PIWEB_DATA_DIR')
    : path.join(rootDir, 'data');

  const workspaceDir = env.PIWEB_CWD !== undefined
    ? parseDir(env.PIWEB_CWD, dataDir, 'PIWEB_CWD')
    : data.workspaceDir !== undefined
      ? parseDir(data.workspaceDir, dataDir, 'piweb.config.json: workspaceDir')
      : path.join(dataDir, 'workspace');

  const instanceId = crypto.createHash('sha256').update(dataDir).digest('hex').slice(0, 8);
  const paths = resolveInstancePaths(dataDir, { workspaceDir, env });
  const cookies = Object.freeze({
    session: `sid_${instanceId}`,
    csrf: `csrf_${instanceId}`,
  });
  return {
    appDir: resolvedAppDir,
    rootDir,
    configPath,
    configExists: exists,
    host,
    port,
    dataDir,
    workspaceDir,
    instanceId,
    paths,
    cookies,
  };
}

export function rootServiceId(rootDir) {
  const resolved = path.resolve(rootDir);
  let canonical = resolved;
  try { canonical = fs.realpathSync(resolved); } catch {}
  return crypto.createHash('sha256').update(canonical).digest('hex').slice(0, 8);
}

export function isProcessAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try { process.kill(pid, 0); return true; }
  catch (error) { return error.code === 'EPERM'; }
}

export function readInstanceLock(dataDir) {
  const lockFile = resolveInstancePaths(dataDir).lockFile;
  try {
    const parsed = JSON.parse(fs.readFileSync(lockFile, 'utf8'));
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    return { ...parsed, alive: isProcessAlive(parsed.pid) };
  } catch {
    return null;
  }
}

export function acquireInstanceLock(dataDir, meta = {}) {
  const lockFile = resolveInstancePaths(dataDir).lockFile;
  fs.mkdirSync(path.dirname(lockFile), { recursive: true, mode: 0o700 });
  const payload = JSON.stringify({ pid: process.pid, ...meta, startedAt: new Date().toISOString() }) + '\n';

  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      fs.writeFileSync(lockFile, payload, { flag: 'wx', mode: 0o600 });
      let released = false;
      return () => {
        if (released) return;
        released = true;
        try {
          const current = JSON.parse(fs.readFileSync(lockFile, 'utf8'));
          if (current?.pid === process.pid) fs.rmSync(lockFile, { force: true });
        } catch {}
      };
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
      let existing = null;
      try { existing = JSON.parse(fs.readFileSync(lockFile, 'utf8')); } catch {}
      if (existing && existing.pid !== process.pid && isProcessAlive(existing.pid)) {
        const ownerApp = existing.appDir
          ? `, app ${existing.appDir}${existing.appVersion ? ` v${existing.appVersion}` : ''}`
          : '';
        throw new Error(
          `Data directory ${dataDir} is already in use by another PiWeb process (PID ${existing.pid}${ownerApp}). ` +
          'Stop the other process or run PiWeb from a separate directory.'
        );
      }
      fs.rmSync(lockFile, { force: true });
    }
  }
  throw new Error(`Failed to acquire lock for data directory ${dataDir}. Please try again.`);
}

export function verifyInstanceSchema(dataDir, { appVersion = '', schemaVersion = DATA_SCHEMA_VERSION } = {}) {
  const metaFile = resolveInstancePaths(dataDir).metaFile;
  let saved = null;
  try {
    saved = JSON.parse(fs.readFileSync(metaFile, 'utf8'));
  } catch (error) {
    if (error.code !== 'ENOENT') {
      throw new Error(`Failed to read instance metadata ${metaFile}: ${error.message}`);
    }
  }
  if (saved !== null) {
    const savedSchema = saved?.schemaVersion;
    if (!Number.isSafeInteger(savedSchema) || savedSchema < 1) {
      throw new Error(`Invalid schemaVersion in ${metaFile}: expected a positive integer.`);
    }
    if (savedSchema > schemaVersion) {
      const writer = typeof saved.appVersion === 'string' && saved.appVersion ? `v${saved.appVersion}` : 'a newer version';
      throw new Error(
        `Instance data at ${dataDir} uses schema v${savedSchema} (written by PiWeb ${writer}), ` +
        `which is newer than this app's supported schema v${schemaVersion}. Start with a newer PiWeb release.`
      );
    }
  }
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
