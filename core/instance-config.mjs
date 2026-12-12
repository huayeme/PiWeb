import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { expandHome, resolveInstancePaths } from './instance-paths.mjs';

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

export function loadInstanceConfig(projectDir, env = process.env) {
  const rootDir = path.resolve(projectDir);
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
    : data.dataDir !== undefined ? parseDir(data.dataDir, rootDir, 'piweb.config.json: dataDir') : path.join(rootDir, 'data');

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
  return { configPath, configExists: exists, host, port, dataDir, workspaceDir, instanceId, paths, cookies };
}

function isProcessAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try { process.kill(pid, 0); return true; }
  catch (error) { return error.code === 'EPERM'; }
}

export function acquireInstanceLock(dataDir, meta = {}) {
  const lockFile = resolveInstancePaths(dataDir).lockFile;
  fs.mkdirSync(path.dirname(lockFile), { recursive: true });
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
        throw new Error(`Data directory ${dataDir} is already in use by another PiWeb instance (PID ${existing.pid}). Change dataDir in piweb.config.json or stop the other instance.`);
      }
      fs.rmSync(lockFile, { force: true });
    }
  }
  throw new Error(`Failed to acquire lock for data directory ${dataDir}. Please try again.`);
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
