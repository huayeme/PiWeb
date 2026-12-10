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
    throw new Error(`无法读取配置文件 ${configPath}：${error.message}`);
  }
  let parsed;
  try { parsed = JSON.parse(raw); }
  catch (error) { throw new Error(`配置文件 ${configPath} 不是合法的 JSON：${error.message}`); }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error(`配置文件 ${configPath} 顶层必须是 JSON 对象。`);
  }
  return { exists: true, data: parsed };
}

function parsePort(value, source) {
  const num = Number(value);
  if (!Number.isInteger(num) || num < 1 || num > 65535) {
    throw new Error(`无效的端口配置（${source}）：${value}，请填写 1-65535 之间的整数。`);
  }
  return num;
}

function parseHost(value, source) {
  if (typeof value !== 'string' || !value.trim()) {
    throw new Error(`无效的监听地址（${source}）：请填写非空字符串，例如 "127.0.0.1"。`);
  }
  return value.trim();
}

function parseDir(value, baseDir, source) {
  if (typeof value !== 'string' || !value.trim()) {
    throw new Error(`无效的目录配置（${source}）：请填写非空路径。`);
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
    ? parsePort(env.PORT, 'PORT')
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
  fs.mkdirSync(dataDir, { recursive: true });
  const lockFile = path.join(dataDir, '.piweb.lock');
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
        throw new Error(`数据目录 ${dataDir} 正被另一个 PiWeb 实例占用（PID ${existing.pid}），请修改 piweb.config.json 中的 dataDir 或先停止原实例。`);
      }
      fs.rmSync(lockFile, { force: true });
    }
  }
  throw new Error(`无法锁定数据目录 ${dataDir}，请稍后重试。`);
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
