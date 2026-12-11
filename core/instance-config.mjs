import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const expandHome = value => value.replace(/^~(?=$|[\\/])/, os.homedir());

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
  if (typeof value === 'string' && !value.trim()) {
    throw new Error(`Invalid port (${source}): empty value. Expected an integer between ${allowZero ? 0 : 1} and 65535.`);
  }
  const num = Number(value);
  const min = allowZero ? 0 : 1;
  if (typeof value === 'boolean' || value === null || !Number.isInteger(num) || num < min || num > 65535) {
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
    : data.dataDir !== undefined ? parseDir(data.dataDir, rootDir, 'piweb.config.json: dataDir') : rootDir;

  const workspaceDir = env.PIWEB_CWD !== undefined
    ? parseDir(env.PIWEB_CWD, dataDir, 'PIWEB_CWD')
    : data.workspaceDir !== undefined
      ? parseDir(data.workspaceDir, dataDir, 'piweb.config.json: workspaceDir')
      : path.join(dataDir, 'workspace');

  const instanceId = crypto.createHash('sha256').update(dataDir).digest('hex').slice(0, 8);
  return { configPath, configExists: exists, host, port, dataDir, workspaceDir, instanceId };
}

function isProcessAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try { process.kill(pid, 0); return true; }
  catch (error) { return error.code === 'EPERM'; }
}

export function acquireInstanceLock(dataDir, meta = {}) {
  const lockDir = path.join(dataDir, 'config');
  fs.mkdirSync(lockDir, { recursive: true });
  const lockFile = path.join(lockDir, '.piweb.lock');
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

export function scopeIncomingCookies(cookieHeader, instanceId) {
  if (!cookieHeader) return '';
  const sidKey = `sid_${instanceId}=`;
  const csrfKey = `csrf_${instanceId}=`;
  const kept = [];
  for (const part of String(cookieHeader).split(';')) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    if (trimmed.startsWith(sidKey)) kept.push('sid=' + trimmed.slice(sidKey.length));
    else if (trimmed.startsWith(csrfKey)) kept.push('csrf=' + trimmed.slice(csrfKey.length));
    else if (!/^(?:sid|csrf)(?:_[0-9a-f]{8})?=/.test(trimmed)) kept.push(trimmed);
  }
  return kept.join('; ');
}

export function scopeOutgoingCookies(value, instanceId) {
  const list = Array.isArray(value) ? value : [value];
  return list.map(cookie => String(cookie)
    .replace(/^sid=/, `sid_${instanceId}=`)
    .replace(/^csrf=/, `csrf_${instanceId}=`));
}
