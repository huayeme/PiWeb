#!/usr/bin/env node
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadInstanceConfig, readInstanceLock } from './core/instance-config.mjs';
import { WRITABLE_SUBDIRS, expandHome } from './core/instance-paths.mjs';
import { writeJsonFileAtomic } from './core/json-store.mjs';

const APP_DIR = path.dirname(fileURLToPath(import.meta.url));
const INSTANCE_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

export function resolveDefaultRoot(appDir = APP_DIR) {
  const resolved = path.resolve(appDir);
  const base = path.basename(resolved);
  const parent = path.dirname(resolved);
  if (path.basename(parent) === 'releases') return path.dirname(parent);
  if (base === 'current') return parent;
  return resolved;
}

export function isExplicitPath(target) {
  return target.includes('/') || target.includes('\\') || target.startsWith('.') || target.startsWith('~') || path.isAbsolute(target);
}

export function resolveInstanceTarget(target, { rootDir, cwd = process.cwd() }) {
  const raw = typeof target === 'string' && target.trim() ? target.trim() : 'default';
  if (isExplicitPath(raw)) {
    return path.resolve(cwd, expandHome(raw));
  }
  if (!INSTANCE_NAME_RE.test(raw)) {
    throw new Error(`Invalid instance name "${raw}". Use 1-64 letters, digits, ".", "_", or "-".`);
  }
  return path.join(path.resolve(rootDir), 'instances', raw);
}

export function initInstance(instanceDir, { host = '127.0.0.1', port = 5599, workspaceDir = './workspace', force = false } = {}) {
  const resolved = path.resolve(instanceDir);
  const configPath = path.join(resolved, 'piweb.config.json');
  if (!force && fs.existsSync(configPath)) {
    throw new Error(`Instance config already exists: ${configPath} (pass --force to overwrite)`);
  }
  if (!Number.isSafeInteger(port) || port < 1 || port > 65535) {
    throw new Error(`Invalid port: ${port}. Expected an integer between 1 and 65535.`);
  }
  if (typeof host !== 'string' || !host.trim()) {
    throw new Error('Invalid host: expected a non-empty string.');
  }

  fs.mkdirSync(resolved, { recursive: true, mode: 0o700 });
  const dataDir = path.join(resolved, 'data');
  fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  for (const sub of WRITABLE_SUBDIRS) {
    fs.mkdirSync(path.join(dataDir, sub), { recursive: true, mode: 0o700 });
  }
  fs.mkdirSync(path.join(dataDir, 'agent', 'skills'), { recursive: true, mode: 0o700 });
  fs.mkdirSync(path.join(dataDir, 'agent', 'extensions'), { recursive: true, mode: 0o700 });

  const config = { host: host.trim(), port, workspaceDir };
  writeJsonFileAtomic(configPath, config, { mode: 0o600, indent: 2 });
  return { instanceDir: resolved, configPath, dataDir, config };
}

export function listInstances(rootDir) {
  const instancesRoot = path.join(path.resolve(rootDir), 'instances');
  let entries = [];
  try {
    entries = fs.readdirSync(instancesRoot, { withFileTypes: true });
  } catch (error) {
    if (error.code === 'ENOENT') return [];
    throw error;
  }
  const rows = [];
  for (const entry of entries) {
    if (!entry.isDirectory() || entry.name.startsWith('.')) continue;
    const instanceDir = path.join(instancesRoot, entry.name);
    let config = null;
    let configError = null;
    try {
      config = loadInstanceConfig(APP_DIR, { argv: ['--instance', instanceDir], env: {} });
    } catch (error) {
      configError = error.message;
    }
    const dataDir = config?.dataDir ?? path.join(instanceDir, 'data');
    const lock = readInstanceLock(dataDir);
    let schemaVersion = null;
    try {
      const meta = JSON.parse(fs.readFileSync(path.join(dataDir, 'config', 'instance-meta.json'), 'utf8'));
      if (Number.isSafeInteger(meta?.schemaVersion)) schemaVersion = meta.schemaVersion;
    } catch {}
    rows.push({
      name: entry.name,
      instanceDir,
      host: config?.host ?? null,
      port: config?.port ?? null,
      configExists: config?.configExists ?? false,
      configError,
      schemaVersion,
      running: Boolean(lock?.alive),
      pid: lock?.alive ? lock.pid : null,
      appDir: lock?.alive ? (lock.appDir ?? null) : null,
      appVersion: lock?.alive ? (lock.appVersion ?? null) : null,
    });
  }
  rows.sort((a, b) => a.name.localeCompare(b.name));
  return rows;
}

function parseFlags(args) {
  const positional = [];
  const flags = {};
  for (let i = 0; i < args.length; i++) {
    const token = args[i];
    if (token === '--force' || token === '--help' || token === '-h') {
      flags[token.replace(/^-+/, '')] = true;
    } else if (token.startsWith('--')) {
      const eq = token.indexOf('=');
      if (eq !== -1) {
        flags[token.slice(2, eq)] = token.slice(eq + 1);
      } else {
        const next = args[i + 1];
        if (next === undefined || next.startsWith('--')) {
          throw new Error(`Missing value for option ${token}`);
        }
        flags[token.slice(2)] = next;
        i++;
      }
    } else {
      positional.push(token);
    }
  }
  return { positional, flags };
}

function printHelp() {
  console.log(`Usage:
  node cli.mjs init <name|path> [--port 5599] [--host 127.0.0.1] [--workspace ./workspace] [--root <dir>] [--force]
  node cli.mjs start [name|path] [--root <dir>]
  node cli.mjs list [--root <dir>]

Examples:
  node cli.mjs init default --port 5599
  node cli.mjs init work --port 5600
  node cli.mjs start work
  node cli.mjs list`);
}

function runCli(argv) {
  const [command, ...rest] = argv;
  if (!command || command === 'help' || command === '--help' || command === '-h') {
    printHelp();
    return;
  }
  const { positional, flags } = parseFlags(rest);
  if (flags.help || flags.h) {
    printHelp();
    return;
  }
  const rootDir = flags.root ? path.resolve(process.cwd(), expandHome(flags.root)) : resolveDefaultRoot(APP_DIR);

  if (command === 'init') {
    const target = positional[0] || 'default';
    const instanceDir = resolveInstanceTarget(target, { rootDir });
    const port = flags.port !== undefined ? Number(flags.port) : 5599;
    const result = initInstance(instanceDir, {
      host: flags.host ?? '127.0.0.1',
      port,
      workspaceDir: flags.workspace ?? './workspace',
      force: Boolean(flags.force),
    });
    console.log(`[PiWeb] Initialized instance at ${result.instanceDir}`);
    console.log(`[PiWeb] Config: ${result.configPath} (${result.config.host}:${result.config.port})`);
    console.log(`[PiWeb] Start:  node "${path.join(APP_DIR, 'server.mjs')}" --instance "${result.instanceDir}"`);
    return;
  }

  if (command === 'start') {
    const target = positional[0] || 'default';
    const instanceDir = resolveInstanceTarget(target, { rootDir });
    const child = spawn(process.execPath, [path.join(APP_DIR, 'server.mjs'), '--instance', instanceDir], {
      cwd: APP_DIR,
      stdio: 'inherit',
    });
    const forward = signal => {
      if (child.exitCode === null) child.kill(signal);
    };
    process.once('SIGINT', () => forward('SIGINT'));
    process.once('SIGTERM', () => forward('SIGTERM'));
    child.once('exit', (code, signal) => {
      if (signal) process.kill(process.pid, signal);
      else process.exit(code ?? 0);
    });
    return;
  }

  if (command === 'list') {
    const rows = listInstances(rootDir);
    if (!rows.length) {
      console.log(`No instances found under ${path.join(rootDir, 'instances')}`);
      return;
    }
    for (const row of rows) {
      const addr = row.configError ? `ERROR: ${row.configError}` : `${row.host}:${row.port}`;
      const status = row.running
        ? `running (PID ${row.pid}${row.appVersion ? `, v${row.appVersion}` : ''}${row.appDir ? `, ${row.appDir}` : ''})`
        : 'stopped';
      const schema = row.schemaVersion ? `schema v${row.schemaVersion}` : 'uninitialized';
      console.log(`${row.name}\t${addr}\t${schema}\t${status}`);
    }
    return;
  }

  throw new Error(`Unknown command: ${command}`);
}

const isEntrypoint = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isEntrypoint) {
  try {
    runCli(process.argv.slice(2));
  } catch (error) {
    console.error(`[PiWeb] ${error.message}`);
    process.exit(1);
  }
}
