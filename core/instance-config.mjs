import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DATA_SCHEMA_VERSION, expandHome, resolveInstancePaths } from './instance-paths.mjs';
import { writeJsonFileAtomic } from './json-store.mjs';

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

export function parseInstanceArg(argv = []) {
  let value = null;
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (token === '--instance') {
      const next = argv[i + 1];
      if (typeof next !== 'string' || !next.trim() || next.startsWith('--')) {
        throw new Error('Invalid CLI option (--instance): expected an instance directory path.');
      }
      value = next.trim();
      i++;
    } else if (token.startsWith('--instance=')) {
      const rest = token.slice('--instance='.length).trim();
      if (!rest) {
        throw new Error('Invalid CLI option (--instance): expected an instance directory path.');
      }
      value = rest;
    }
  }
  return value;
}

export function loadInstanceConfig(appDir, { argv = [], env = process.env, cwd = process.cwd() } = {}) {
  const rootDir = path.resolve(appDir);
  const cliInstance = parseInstanceArg(argv);
  const instanceDir = cliInstance !== null
    ? parseDir(cliInstance, cwd, '--instance')
    : env.PIWEB_INSTANCE_DIR !== undefined
      ? parseDir(env.PIWEB_INSTANCE_DIR, cwd, 'PIWEB_INSTANCE_DIR')
      : path.join(rootDir, 'instances', 'default');

  const configPath = path.join(instanceDir, 'piweb.config.json');
  const { exists, data } = readConfigFile(configPath);

  const host = env.HOST !== undefined
    ? parseHost(env.HOST, 'HOST')
    : data.host !== undefined ? parseHost(data.host, 'piweb.config.json: host') : '127.0.0.1';

  const port = env.PORT !== undefined
    ? parsePort(env.PORT, 'PORT', { allowZero: true })
    : data.port !== undefined ? parsePort(data.port, 'piweb.config.json: port') : 5599;

  const dataDir = env.PIWEB_DATA_DIR !== undefined
    ? parseDir(env.PIWEB_DATA_DIR, instanceDir, 'PIWEB_DATA_DIR')
    : data.dataDir !== undefined ? parseDir(data.dataDir, instanceDir, 'piweb.config.json: dataDir') : path.join(instanceDir, 'data');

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
    appDir: rootDir,
    instanceDir,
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
          `Data directory ${dataDir} is already in use by another PiWeb instance (PID ${existing.pid}${ownerApp}). ` +
          'Stop the other instance or start with a different --instance directory.'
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
        `which is newer than this app's supported schema v${schemaVersion}. Start this instance with a newer PiWeb release.`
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
