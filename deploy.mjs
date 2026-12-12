#!/usr/bin/env node
import crypto from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import {
  isProcessAlive,
  loadInstanceConfig,
  readActiveRelease,
  readInstanceLock,
  resolveAppRoot,
  rootServiceId,
  writeActiveRelease,
} from './core/instance-config.mjs';
import { WRITABLE_SUBDIRS } from './core/instance-paths.mjs';
import { writeTextFileAtomic } from './core/json-store.mjs';
import { readHostLock } from './deploy/service-host.mjs';

const THIS_DIR = path.dirname(fileURLToPath(import.meta.url));
export const SIGNET_ARCHIVE = 'node-signet-1.0.0.tgz';
export const KEEP_RELEASES = 3;
export const RELEASE_DIRS = Object.freeze(['core', 'features', 'public', 'routes', 'shared', 'vendor', 'deploy']);
export const REQUIRED_FILES = Object.freeze([
  'package.json',
  'package-lock.json',
  'server.mjs',
  'deploy.mjs',
  'deploy.cmd',
  'deploy.sh',
  'piweb.config.example.json',
  `vendor/${SIGNET_ARCHIVE}`,
  'deploy/nginx.conf',
  'deploy/start-managed.sh',
  'deploy/service-host.mjs',
]);
export const OPTIONAL_COPY_FILES = Object.freeze(['README.md']);

const WINDOWS_RUN_KEY = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run';
const UNIT_MARKER = '# Managed by PiWeb deploy';
const SHIM_MARKER = '// Managed by PiWeb deploy';
const SH_SHIM_MARKER = '# Managed by PiWeb deploy';
const CMD_SHIM_MARKER = 'REM Managed by PiWeb deploy';

function fail(message) {
  throw new Error(message);
}

export function checkPackage(sourceDir) {
  const dir = path.resolve(sourceDir);
  for (const sub of RELEASE_DIRS) {
    const full = path.join(dir, sub);
    if (!fs.existsSync(full) || !fs.statSync(full).isDirectory()) {
      fail(`Incomplete release: ${sub}/ is missing.`);
    }
  }
  for (const file of REQUIRED_FILES) {
    const full = path.join(dir, file);
    if (!fs.existsSync(full) || !fs.statSync(full).isFile()) {
      fail(`Incomplete release: ${file} is missing.`);
    }
  }
  const pkg = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'));
  const lock = JSON.parse(fs.readFileSync(path.join(dir, 'package-lock.json'), 'utf8'));
  const version = pkg.version;
  if (typeof version !== 'string' || !/^[A-Za-z0-9._-]+$/.test(version)) {
    fail(`Invalid package.json version: ${JSON.stringify(version)}`);
  }
  if (lock.version !== version || lock.packages?.['']?.version !== version) {
    fail(`Package version metadata mismatch (package.json=${version}, package-lock.json=${lock.version}).`);
  }
  return { version, pkg, lock };
}

function sha256File(filePath) {
  return crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
}

function normalizedPackageInputs(dir) {
  const pkg = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'));
  const lock = JSON.parse(fs.readFileSync(path.join(dir, 'package-lock.json'), 'utf8'));
  delete pkg.version;
  delete lock.version;
  if (lock.packages?.['']) delete lock.packages[''].version;
  return [pkg, lock];
}

function isPosixTrustedPath(target, uid) {
  if (process.platform === 'win32') return true;
  try {
    const stat = fs.lstatSync(target);
    if (stat.isSymbolicLink() || (!stat.isDirectory() && !stat.isFile())) return false;
    return stat.uid === uid && (stat.mode & 0o022) === 0;
  } catch {
    return false;
  }
}

function isPosixTrustedTree(rootTarget, uid) {
  if (process.platform === 'win32') return true;
  const stack = [rootTarget];
  while (stack.length) {
    const current = stack.pop();
    let stat;
    try { stat = fs.lstatSync(current); } catch { return false; }
    if (stat.uid !== uid) return false;
    if (!stat.isSymbolicLink() && (stat.mode & 0o022) !== 0) return false;
    if (!stat.isDirectory() && !stat.isFile() && !stat.isSymbolicLink()) return false;
    if (stat.isDirectory() && !stat.isSymbolicLink()) {
      for (const entry of fs.readdirSync(current)) {
        stack.push(path.join(current, entry));
      }
    }
  }
  return true;
}

export function canReuseNodeModules(previousDir, sourceDir, nodeDigest, { uid = process.getuid?.() ?? 0 } = {}) {
  if (!previousDir) return false;
  try {
    const receiptPath = path.join(previousDir, '.dependency-runtime');
    if (!fs.existsSync(receiptPath) || !isPosixTrustedPath(receiptPath, uid)) return false;
    if (fs.readFileSync(receiptPath, 'utf8').trim() !== nodeDigest) return false;
    const prevSignet = path.join(previousDir, 'vendor', SIGNET_ARCHIVE);
    const nextSignet = path.join(sourceDir, 'vendor', SIGNET_ARCHIVE);
    if (!isPosixTrustedPath(prevSignet, uid) || sha256File(prevSignet) !== sha256File(nextSignet)) return false;
    if (!isPosixTrustedPath(path.join(previousDir, 'package.json'), uid)) return false;
    if (!isPosixTrustedPath(path.join(previousDir, 'package-lock.json'), uid)) return false;
    const prevNodeModules = path.join(previousDir, 'node_modules');
    if (!fs.existsSync(prevNodeModules) || !isPosixTrustedTree(prevNodeModules, uid)) return false;
    const prevInputs = normalizedPackageInputs(previousDir);
    const nextInputs = normalizedPackageInputs(sourceDir);
    if (!isDeepStrictEqual(prevInputs, nextInputs)) return false;
    const deps = Object.keys(prevInputs[0].dependencies ?? {});
    return deps.every(name => fs.existsSync(path.join(prevNodeModules, name, 'package.json')));
  } catch {
    return false;
  }
}

/**
 * @param {string} command
 * @param {string[]} args
 * @param {{ capture?: boolean, cwd?: string, env?: NodeJS.ProcessEnv, windowsVerbatimArguments?: boolean }} [options]
 */
function runCommand(command, args, { capture = false, ...options } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      stdio: ['ignore', capture ? 'pipe' : 'inherit', capture ? 'pipe' : 'inherit'],
      windowsHide: true,
      ...options,
    });
    let stdout = '';
    let stderr = '';
    if (capture) {
      child.stdout?.on('data', chunk => { stdout += chunk.toString('utf8'); });
      child.stderr?.on('data', chunk => { stderr += chunk.toString('utf8'); });
    }
    child.once('error', reject);
    child.once('close', (code, signal) => {
      if (code === 0) resolve({ stdout, stderr });
      else reject(new Error(`${path.basename(command)} failed (${signal ?? code})${stderr ? `: ${stderr.trim()}` : ''}`));
    });
  });
}

export function buildWindowsCmdInvocation(command, args = []) {
  const inner = [quoteWindowsArg(command), ...args.map(quoteWindowsArg)].join(' ');
  return ['/d', '/s', '/c', `"${inner}"`];
}

async function runNpmCi(buildDir, nodeExec, env = process.env) {
  const nodeDir = path.dirname(nodeExec);
  const npmCli = path.join(nodeDir, 'node_modules', 'npm', 'bin', 'npm-cli.js');
  const nextEnv = {
    ...env,
    HOME: buildDir,
    USERPROFILE: buildDir,
    PATH: `${nodeDir}${path.delimiter}${env.PATH || ''}`,
  };
  if (fs.existsSync(npmCli)) {
    await runCommand(nodeExec, [npmCli, 'ci', '--omit=dev', '--no-audit', '--no-fund'], { cwd: buildDir, env: nextEnv });
    return;
  }
  const npmBin = process.platform === 'win32'
    ? path.join(nodeDir, 'npm.cmd')
    : path.join(nodeDir, 'npm');
  const command = fs.existsSync(npmBin) ? npmBin : (process.platform === 'win32' ? 'npm.cmd' : 'npm');
  if (process.platform === 'win32') {
    const cmdArgs = buildWindowsCmdInvocation(command, ['ci', '--omit=dev', '--no-audit', '--no-fund']);
    await runCommand('cmd.exe', cmdArgs, { cwd: buildDir, env: nextEnv, windowsVerbatimArguments: true });
  } else {
    await runCommand(command, ['ci', '--omit=dev', '--no-audit', '--no-fund'], { cwd: buildDir, env: nextEnv });
  }
}

function connectHostFor(host) {
  if (!host || host === '0.0.0.0') return '127.0.0.1';
  if (host === '::' || host === '[::]') return '[::1]';
  return host.includes(':') && !host.startsWith('[') ? `[${host}]` : host;
}

export async function waitServerHealthy({
  host,
  port,
  dataDir,
  expectedVersion = null,
  previousPid = null,
  timeoutMs = 30_000,
  intervalMs = 500,
  fetcher = fetch,
  extraCheck = null,
}) {
  const origin = `http://${connectHostFor(host)}:${port}`;
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      if (extraCheck && !(await extraCheck())) {
        await new Promise(resolve => setTimeout(resolve, intervalMs));
        continue;
      }
      const lock = readInstanceLock(dataDir);
      const pidMatches = !previousPid || (lock?.alive && lock.pid !== previousPid);
      const versionMatches = !expectedVersion || lock?.appVersion === expectedVersion;
      if (pidMatches && versionMatches) {
        const setup = await fetcher(`${origin}/setup.html`, { signal: AbortSignal.timeout(2000), redirect: 'manual' });
        await setup.body?.cancel();
        if (setup.status === 200) {
          const accessRes = await fetcher(`${origin}/api/site/access`, { signal: AbortSignal.timeout(2000), redirect: 'manual' });
          await accessRes.body?.cancel();
          if (accessRes.status === 401 && accessRes.headers.get('x-pi-site-entry') === 'login') {
            return true;
          }
        }
      }
    } catch {}
    await new Promise(resolve => setTimeout(resolve, intervalMs));
  }
  return false;
}

async function checkPortFree(host, port) {
  if (!port) return;
  await new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.unref();
    probe.once('error', /** @param {NodeJS.ErrnoException} error */ error => {
      if (error.code === 'EADDRINUSE') {
        reject(new Error(`TCP port ${host}:${port} is already in use. Configure a free port in piweb.config.json.`));
      } else {
        resolve(undefined);
      }
    });
    probe.listen(port, host, () => probe.close(() => resolve(undefined)));
  });
}

function acquireDeployLock(rootDir) {
  const lockFile = path.join(rootDir, '.deploy.lock');
  fs.mkdirSync(rootDir, { recursive: true, mode: 0o755 });
  const payload = JSON.stringify({ pid: process.pid, startedAt: new Date().toISOString() }) + '\n';
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      fs.writeFileSync(lockFile, payload, { flag: 'wx', mode: 0o600 });
      let released = false;
      return () => {
        if (released) return;
        released = true;
        try {
          const saved = JSON.parse(fs.readFileSync(lockFile, 'utf8'));
          if (saved?.pid === process.pid) fs.rmSync(lockFile, { force: true });
        } catch {}
      };
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
      let existing = null;
      try { existing = JSON.parse(fs.readFileSync(lockFile, 'utf8')); } catch {}
      if (existing && existing.pid !== process.pid && isProcessAlive(existing.pid)) {
        fail('Another PiWeb deployment is in progress for this directory.');
      }
      fs.rmSync(lockFile, { force: true });
    }
  }
  fail('Could not acquire deployment lock.');
}

async function removeDirWithRetries(dir) {
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      await rm(dir, { recursive: true, force: true });
      return;
    } catch {
      await new Promise(resolve => setTimeout(resolve, 400));
    }
  }
}

export async function pruneOldReleases(rootDir, { activeRel = null, keep = KEEP_RELEASES } = {}) {
  const releasesDir = path.join(rootDir, 'releases');
  if (!fs.existsSync(releasesDir)) return [];
  const entries = fs.readdirSync(releasesDir, { withFileTypes: true })
    .filter(entry => entry.isDirectory() && entry.name.startsWith('release.'))
    .map(entry => {
      const rel = `releases/${entry.name}`;
      const full = path.join(releasesDir, entry.name);
      let mtimeMs = 0;
      try { mtimeMs = fs.statSync(full).mtimeMs; } catch {}
      return { rel, full, mtimeMs };
    })
    .sort((a, b) => b.mtimeMs - a.mtimeMs);

  const kept = new Set();
  if (activeRel) kept.add(activeRel);
  for (const entry of entries) {
    if (kept.size >= Math.max(1, keep)) break;
    kept.add(entry.rel);
  }
  const removed = [];
  for (const entry of entries) {
    if (kept.has(entry.rel)) continue;
    try {
      await removeDirWithRetries(entry.full);
      removed.push(entry.rel);
    } catch {}
  }
  return removed;
}

async function writeNonceAtomic(nonceFile) {
  await mkdir(path.dirname(nonceFile), { recursive: true, mode: 0o700 });
  writeTextFileAtomic(nonceFile, `${crypto.randomUUID()}\n`, { mode: 0o600 });
}

export function quoteWindowsArg(arg) {
  const str = String(arg);
  if (str.length > 0 && !/[\s"]/.test(str)) return str;
  return `"${str.replace(/(\\*)"/g, '$1$1\\"').replace(/(\\+)$/, '$1$1')}"`;
}

export function buildWindowsAutostartScript({ nodeExec, hostScript, rootDir }) {
  const psQuote = value => `'${String(value).replaceAll("'", "''")}'`;
  const argsLine = [quoteWindowsArg(hostScript), '--root', quoteWindowsArg(rootDir)].join(' ');
  return [
    "$ErrorActionPreference = 'Stop'",
    '$psi = New-Object System.Diagnostics.ProcessStartInfo',
    `$psi.FileName = ${psQuote(nodeExec)}`,
    `$psi.Arguments = ${psQuote(argsLine)}`,
    `$psi.WorkingDirectory = ${psQuote(rootDir)}`,
    '$psi.UseShellExecute = $false',
    '$psi.CreateNoWindow = $true',
    '[void][System.Diagnostics.Process]::Start($psi)',
    '',
  ].join('\r\n');
}

export function buildWindowsAutostartCommand({ scriptPath }) {
  const command = `powershell.exe -NoP -W Hidden -EP Bypass -File "${scriptPath}"`;
  if (command.length > 260) {
    throw new Error(`Windows autostart command exceeds 260-character Run limit (${command.length} chars). Install PiWeb in a shorter directory path.`);
  }
  return command;
}

function xmlEscape(value) {
  return String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;');
}

export function macOsLaunchAgentLabel(rootDir) {
  return `com.piweb.${rootServiceId(rootDir)}`;
}

function macOsLaunchAgentPath(rootDir, env = process.env) {
  const home = env.HOME || os.homedir();
  return path.join(home, 'Library', 'LaunchAgents', `${macOsLaunchAgentLabel(rootDir)}.plist`);
}

export function buildMacOsLaunchAgentPlist({ label, nodeExec, hostScript, rootDir }) {
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">',
    '<plist version="1.0">',
    '<dict>',
    '  <key>Label</key>',
    `  <string>${xmlEscape(label)}</string>`,
    '  <key>ProgramArguments</key>',
    '  <array>',
    `    <string>${xmlEscape(nodeExec)}</string>`,
    `    <string>${xmlEscape(hostScript)}</string>`,
    '    <string>--root</string>',
    `    <string>${xmlEscape(rootDir)}</string>`,
    '  </array>',
    '  <key>WorkingDirectory</key>',
    `  <string>${xmlEscape(rootDir)}</string>`,
    '  <key>RunAtLoad</key>',
    '  <true/>',
    '</dict>',
    '</plist>',
    '',
  ].join('\n');
}

function windowsRunName(rootDir) {
  return `PiWeb-${rootServiceId(rootDir)}`;
}

function readWindowsAutostart(name) {
  if (process.platform !== 'win32') return null;
  const res = spawnSync('reg.exe', ['query', WINDOWS_RUN_KEY, '/v', name], {
    encoding: 'utf8',
    windowsHide: true,
  });
  if (res.status !== 0) return null;
  const match = res.stdout.match(new RegExp(`^\\s*${name}\\s+REG_SZ\\s+(.+)$`, 'm'));
  return match ? match[1].trim() : null;
}

function writeWindowsAutostart(name, command) {
  if (process.platform !== 'win32') return;
  const res = spawnSync('reg.exe', ['add', WINDOWS_RUN_KEY, '/v', name, '/t', 'REG_SZ', '/d', command, '/f'], {
    encoding: 'utf8',
    windowsHide: true,
  });
  if (res.status !== 0) {
    throw new Error(`Failed to register Windows autostart (${name}): ${(res.stderr || res.stdout || '').trim()}`);
  }
}

function deleteWindowsAutostart(name) {
  if (process.platform !== 'win32') return;
  spawnSync('reg.exe', ['delete', WINDOWS_RUN_KEY, '/v', name, '/f'], {
    encoding: 'utf8',
    windowsHide: true,
  });
}

function systemdUnitName(rootDir) {
  return `piweb-${rootServiceId(rootDir)}.service`;
}

function systemdUnitDir(env = process.env) {
  const xdg = env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config');
  return path.join(xdg, 'systemd', 'user');
}

function runSystemctl(args, env = process.env) {
  return spawnSync('systemctl', ['--user', ...args], {
    encoding: 'utf8',
    env,
    windowsHide: true,
  });
}

export function detectBackend({ platform = process.platform, env = process.env } = {}) {
  if (env.PIWEB_DEPLOY_BACKEND === 'systemd' || env.PIWEB_DEPLOY_BACKEND === 'managed') {
    return env.PIWEB_DEPLOY_BACKEND;
  }
  if (platform === 'linux' && fs.existsSync('/run/systemd/system')) {
    const probe = runSystemctl(['show', '-p', 'Version', '--value'], env);
    if (probe.status === 0 && probe.stdout.trim()) return 'systemd';
  }
  return 'managed';
}

export function quoteSystemdExecArg(value) {
  const escaped = String(value)
    .replaceAll('\\', '\\\\')
    .replaceAll('"', '\\"')
    .replaceAll('%', '%%');
  return `"${escaped}"`;
}

function escapeSystemdValue(value) {
  return String(value).replaceAll('%', '%%');
}

export function buildSystemdUnit({ rootDir, nodeBin, unitName }) {
  const current = path.join(rootDir, 'current');
  const startManaged = path.join(current, 'deploy', 'start-managed.sh');
  const nodeLink = path.join(current, 'node');
  const serverEntry = path.join(current, 'server.mjs');
  return [
    UNIT_MARKER,
    '[Unit]',
    `Description=PiWeb (${escapeSystemdValue(rootDir)})`,
    'After=network.target',
    '',
    '[Service]',
    'Type=simple',
    `WorkingDirectory=${escapeSystemdValue(rootDir)}`,
    `Environment=${quoteSystemdExecArg(`PATH=${nodeBin}:/usr/local/bin:/usr/bin:/bin`)}`,
    `Environment=${quoteSystemdExecArg(`PIWEB_ROOT=${rootDir}`)}`,
    'Environment=PIWEB_UPDATE_MODE=systemd',
    `Environment=${quoteSystemdExecArg(`PIWEB_SYSTEMD_UNIT=${unitName}`)}`,
    'Environment=SIGNET_COOKIE_SECURE=1',
    'Delegate=memory',
    'OOMPolicy=stop',
    `ExecStart=/usr/bin/bash ${quoteSystemdExecArg(startManaged)} ${quoteSystemdExecArg(nodeLink)} ${quoteSystemdExecArg(serverEntry)}`,
    'Restart=on-failure',
    'RestartSec=3',
    'NoNewPrivileges=true',
    'UMask=0077',
    '',
    '[Install]',
    'WantedBy=default.target',
    '',
  ].join('\n');
}

function readFirstSetupCode(logFile) {
  try {
    const content = fs.readFileSync(logFile, 'utf8');
    const lines = content.split(/\r?\n/).reverse();
    return lines.find(line => line.includes('one-time setup code')) || null;
  } catch {
    return null;
  }
}

function initializeInstanceLayout(rootDir) {
  const dataDir = path.join(rootDir, 'data');
  fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  if (process.platform !== 'win32') {
    try { fs.chmodSync(dataDir, 0o700); } catch {}
  }
  for (const sub of WRITABLE_SUBDIRS) {
    const full = path.join(dataDir, sub);
    if (fs.existsSync(full) && (fs.lstatSync(full).isSymbolicLink() || !fs.statSync(full).isDirectory())) {
      fail(`Invalid data directory: ${full}`);
    }
    fs.mkdirSync(full, { recursive: true, mode: 0o700 });
  }
  fs.mkdirSync(path.join(dataDir, 'agent', 'skills'), { recursive: true, mode: 0o700 });
  fs.mkdirSync(path.join(dataDir, 'agent', 'extensions'), { recursive: true, mode: 0o700 });

  const configPath = path.join(rootDir, 'piweb.config.json');
  if (!fs.existsSync(configPath)) {
    const defaultConfig = JSON.stringify({ host: '127.0.0.1', port: 5599, workspaceDir: './workspace' }, null, 2) + '\n';
    fs.writeFileSync(configPath, defaultConfig, { mode: 0o600, flag: 'wx' });
  }
}

async function copyReleaseFiles(sourceDir, releaseDir, npmSourceDir, nodeExec, nodeDigest) {
  for (const dir of RELEASE_DIRS) {
    await cp(path.join(sourceDir, dir), path.join(releaseDir, dir), { recursive: true });
  }
  const rootFiles = [
    'package.json',
    'package-lock.json',
    'server.mjs',
    'deploy.mjs',
    'deploy.cmd',
    'deploy.sh',
    'piweb.config.example.json',
    ...OPTIONAL_COPY_FILES,
  ];
  for (const file of rootFiles) {
    const from = path.join(sourceDir, file);
    if (fs.existsSync(from)) await cp(from, path.join(releaseDir, file));
  }
  await cp(npmSourceDir, path.join(releaseDir, 'node_modules'), { recursive: true, verbatimSymlinks: true });
  await writeFile(path.join(releaseDir, '.dependency-runtime'), `${nodeDigest}\n`, 'utf8');

  if (process.platform !== 'win32') {
    const nodeLink = path.join(releaseDir, 'node');
    fs.rmSync(nodeLink, { force: true });
    fs.symlinkSync(nodeExec, nodeLink);
    for (const exe of ['deploy.mjs', 'deploy.sh', 'deploy/start-managed.sh', 'deploy/service-host.mjs']) {
      try { fs.chmodSync(path.join(releaseDir, exe), 0o755); } catch {}
    }
    try { fs.chmodSync(releaseDir, 0o755); } catch {}
  }
}

function buildRootDeployMjsShim() {
  return [
    '#!/usr/bin/env node',
    SHIM_MARKER,
    "import { spawnSync } from 'node:child_process';",
    "import fs from 'node:fs';",
    "import path from 'node:path';",
    "import { fileURLToPath } from 'node:url';",
    '',
    'const root = path.dirname(fileURLToPath(import.meta.url));',
    'const refRe = /^releases\\/release\\.[A-Za-z0-9._-]+$/;',
    'let rel = null;',
    'try {',
    "  const parsed = JSON.parse(fs.readFileSync(path.join(root, 'current.json'), 'utf8'));",
    "  if (typeof parsed?.release === 'string' && refRe.test(parsed.release)) rel = parsed.release;",
    '} catch {}',
    'if (!rel) {',
    '  try {',
    "    const target = fs.readlinkSync(path.join(root, 'current')).replaceAll('\\\\', '/');",
    '    if (refRe.test(target)) rel = target;',
    '  } catch {}',
    '}',
    "if (!rel) { console.error('PiWeb: no active release found in ' + root); process.exit(1); }",
    "const target = path.join(root, rel, 'deploy.mjs');",
    'const argv = process.argv.slice(2);',
    "const hasRoot = argv.some(arg => arg === '--root' || arg.startsWith('--root='));",
    "const nextArgs = hasRoot || argv.includes('--check-package') || argv.includes('--help') || argv.includes('-h')",
    '  ? argv',
    "  : ['--root', root, ...argv];",
    "const res = spawnSync(process.execPath, [target, ...nextArgs], { cwd: root, stdio: 'inherit' });",
    'if (res.error) { console.error(res.error.message); process.exit(1); }',
    'process.exit(res.status ?? 1);',
    '',
  ].join('\n');
}

function buildRootDeployCmdShim() {
  return [
    '@echo off',
    CMD_SHIM_MARKER,
    'setlocal',
    'cd /d "%~dp0"',
    'node "%~dp0deploy.mjs" %*',
    '',
  ].join('\r\n');
}

export function buildRootDeployShShim() {
  return [
    '#!/usr/bin/env bash',
    SH_SHIM_MARKER,
    'set -Eeuo pipefail',
    'root=$(cd -P -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)',
    'node_ok() {',
    '  [[ -x $1/node ]] && "$1/node" -e \'const [a,b]=process.versions.node.split(".").map(Number);process.exit(Number(!(a>22||(a===22&&b>=19))))\' 2>/dev/null',
    '}',
    'node_bin=',
    'for cand in "$root"/runtime/node-*/bin; do',
    '  if [[ -d $cand ]] && node_ok "$cand"; then node_bin=$cand; break; fi',
    'done',
    'if [[ -z $node_bin ]] && command -v node >/dev/null 2>&1; then',
    '  cand=$(dirname -- "$(command -v node)")',
    '  if node_ok "$cand"; then node_bin=$cand; fi',
    'fi',
    'if [[ -z $node_bin ]] && node_ok /usr/bin; then',
    '  node_bin=/usr/bin',
    'fi',
    '[[ -n $node_bin ]] || { printf "PiWeb: Node.js >=22.19 executable not found.\\n" >&2; exit 1; }',
    'export PATH="$node_bin:$PATH"',
    'exec "$node_bin/node" "$root/deploy.mjs" "$@"',
    '',
  ].join('\n');
}

function writeManagedFile(filePath, content, marker, mode) {
  if (fs.existsSync(filePath)) {
    let existing = '';
    try { existing = fs.readFileSync(filePath, 'utf8'); } catch { return; }
    if (!existing.includes(marker)) return;
  }
  fs.writeFileSync(filePath, content, { mode });
  if (process.platform !== 'win32') {
    try { fs.chmodSync(filePath, mode); } catch {}
  }
}

export function installRootEntryShims(rootDir) {
  writeManagedFile(path.join(rootDir, 'deploy.mjs'), buildRootDeployMjsShim(), SHIM_MARKER, 0o755);
  writeManagedFile(path.join(rootDir, 'deploy.cmd'), buildRootDeployCmdShim(), CMD_SHIM_MARKER, 0o644);
  writeManagedFile(path.join(rootDir, 'deploy.sh'), buildRootDeployShShim(), SH_SHIM_MARKER, 0o755);
}

async function spawnHostProcess({ nodeExec, hostScript, rootDir, env }) {
  const hostChild = spawn(nodeExec, [hostScript, '--root', rootDir], {
    cwd: rootDir,
    env: { ...env, PIWEB_ROOT: rootDir },
    detached: true,
    stdio: 'ignore',
    windowsHide: true,
  });
  await new Promise((resolve, reject) => {
    hostChild.once('error', reject);
    hostChild.once('spawn', () => {
      hostChild.unref();
      resolve(undefined);
    });
  });
}

export async function deployRelease({
  sourceDir = THIS_DIR,
  rootDir = null,
  env = process.env,
  nodeExec = process.execPath,
  backend = null,
  otaBase = env.PIWEB_OTA_BASE || '',
  keepReleases = KEEP_RELEASES,
  autostart = env.PIWEB_NO_AUTOSTART !== '1',
  skipPortCheck = false,
  allowRoot = false,
  waitHealthy = waitServerHealthy,
  npmInstaller = runNpmCi,
  autostartApi = null,
  writeRelease = writeActiveRelease,
  systemctlRunner = runSystemctl,
  onRestart = null,
  quiet = false,
} = {}) {
  const resolvedSource = path.resolve(sourceDir);
  const canonicalSource = (() => {
    try { return fs.realpathSync(resolvedSource); } catch { return resolvedSource; }
  })();
  const { version: pkgVersion } = checkPackage(resolvedSource);

  const resolvedRoot = path.resolve(rootDir || resolveAppRoot(resolvedSource, { env }));
  const mode = backend || detectBackend({ env });
  const uid = typeof process.getuid === 'function' ? process.getuid() : 0;

  if (mode === 'systemd' && !allowRoot && typeof process.getuid === 'function' && process.getuid() === 0) {
    fail('Run as a normal user (do not use sudo or root).');
  }

  fs.mkdirSync(resolvedRoot, { recursive: true, mode: 0o755 });
  const canonicalRoot = (() => {
    try { return fs.realpathSync(resolvedRoot); } catch { return resolvedRoot; }
  })();

  if (process.platform !== 'win32') {
    for (const dir of [canonicalRoot, path.join(canonicalRoot, 'runtime'), path.join(canonicalRoot, 'releases')]) {
      if (fs.existsSync(dir) && !isPosixTrustedPath(dir, uid)) {
        fail(`Unsafe installation directory: ${dir}`);
      }
    }
  }

  const releaseDeployLock = acquireDeployLock(canonicalRoot);
  let stage = null;
  let releaseDir = null;
  let stopped = false;
  let switched = false;
  let unitTouched = false;
  let started = false;
  let enableAttempted = false;
  let wasEnabled = false;
  let wasActive = false;
  let previousUnitContent = null;
  let previousAutostart = null;
  let previousAutostartScript = null;
  let previousPlistContent = null;
  let autostartTouched = false;
  let previousActive = null;

  const unitName = systemdUnitName(canonicalRoot);
  const unitDir = systemdUnitDir(env);
  const unitFile = path.join(unitDir, unitName);
  const winRunName = windowsRunName(canonicalRoot);
  const macPlistFile = macOsLaunchAgentPath(canonicalRoot, env);
  const regApi = autostartApi || {
    read: () => readWindowsAutostart(winRunName),
    write: cmd => writeWindowsAutostart(winRunName, cmd),
    remove: () => deleteWindowsAutostart(winRunName),
  };

  try {
    stage = await mkdtemp(path.join(canonicalRoot, '.piweb-deploy-'));
    previousActive = readActiveRelease(canonicalRoot);
    const oldTarget = previousActive?.rel || '';
    if (otaBase && oldTarget !== otaBase) {
      fail(`Installed release changed while update was preparing (expected ${otaBase}, found ${oldTarget || 'none'}).`);
    }

    initializeInstanceLayout(canonicalRoot);
    const config = loadInstanceConfig(resolvedSource, { env: { ...env, PIWEB_ROOT: canonicalRoot } });
    const { host: appHost, port: appPort, dataDir, paths } = config;

    let fragment = '';
    if (mode === 'systemd') {
      const fragRes = systemctlRunner(['show', '-p', 'FragmentPath', '--value', unitName], env);
      fragment = fragRes.status === 0 ? fragRes.stdout.trim() : '';
      if (fragment) {
        let managed = false;
        try {
          const text = fs.readFileSync(fragment, 'utf8');
          managed = fragment === unitFile && !fs.lstatSync(fragment).isSymbolicLink() && text.includes(UNIT_MARKER);
          previousUnitContent = text;
        } catch {}
        if (!managed) fail(`An unmanaged ${unitName} already exists: ${fragment}`);
      }
      wasActive = systemctlRunner(['is-active', '--quiet', unitName], env).status === 0;
      wasEnabled = systemctlRunner(['is-enabled', '--quiet', unitName], env).status === 0;
    } else {
      wasActive = Boolean(readHostLock(paths.hostLockFile)?.alive);
    }

    const firstInstall = !previousActive && !wasActive;
    if (firstInstall && !skipPortCheck) {
      await checkPortFree(appHost, appPort);
    }

    const nodeDigest = sha256File(nodeExec);
    let npmSourceDir;
    if (previousActive && canReuseNodeModules(previousActive.dir, resolvedSource, nodeDigest, { uid })) {
      npmSourceDir = path.join(previousActive.dir, 'node_modules');
      if (!quiet) console.log('PiWeb: reusing unchanged npm dependencies.');
    } else {
      const buildDir = path.join(stage, 'npm-build');
      await mkdir(path.join(buildDir, 'vendor'), { recursive: true, mode: 0o755 });
      await cp(path.join(resolvedSource, 'package.json'), path.join(buildDir, 'package.json'));
      await cp(path.join(resolvedSource, 'package-lock.json'), path.join(buildDir, 'package-lock.json'));
      await cp(path.join(resolvedSource, 'vendor', SIGNET_ARCHIVE), path.join(buildDir, 'vendor', SIGNET_ARCHIVE));
      await npmInstaller(buildDir, nodeExec, env);
      npmSourceDir = path.join(buildDir, 'node_modules');
    }

    const releasesDir = path.join(canonicalRoot, 'releases');
    await mkdir(releasesDir, { recursive: true, mode: 0o755 });
    const releaseId = `release.${pkgVersion}.${crypto.randomBytes(4).toString('hex')}`;
    const releaseRel = `releases/${releaseId}`;
    releaseDir = path.join(releasesDir, releaseId);
    await mkdir(releaseDir, { recursive: true, mode: 0o755 });

    await copyReleaseFiles(resolvedSource, releaseDir, npmSourceDir, nodeExec, nodeDigest);

    const lockBefore = readInstanceLock(dataDir);
    const baselinePid = lockBefore?.alive ? lockBefore.pid : null;

    if (onRestart) await onRestart();
    if (env.PIWEB_OTA_RESTART_REPORT === '1') {
      try { process.send?.({ type: 'piweb:ota-step', step: 'restarting' }); } catch {}
    }

    if (mode === 'systemd') {
      if (wasActive) {
        stopped = true;
        const stopRes = systemctlRunner(['stop', unitName], env);
        if (stopRes.status !== 0) fail(`Failed to stop ${unitName}: ${stopRes.stderr}`);
      }
      switched = true;
      writeRelease(canonicalRoot, releaseRel);

      fs.mkdirSync(unitDir, { recursive: true, mode: 0o755 });
      writeTextFileAtomic(unitFile, buildSystemdUnit({ rootDir: canonicalRoot, nodeBin: path.dirname(nodeExec), unitName }), { mode: 0o644 });
      unitTouched = true;

      const reloadRes = systemctlRunner(['daemon-reload'], env);
      if (reloadRes.status !== 0) fail(`systemctl --user daemon-reload failed: ${reloadRes.stderr}`);

      started = true;
      const startRes = systemctlRunner(['start', unitName], env);
      if (startRes.status !== 0) fail(`Service ${unitName} failed to start on the new release.`);

      const healthy = await waitHealthy({
        host: appHost,
        port: appPort,
        dataDir,
        expectedVersion: pkgVersion,
        previousPid: baselinePid,
        extraCheck: async () => systemctlRunner(['is-active', '--quiet', unitName], env).status === 0,
      });
      if (!healthy) fail(`Service ${unitName} did not pass its local HTTP check on the new release.`);

      if (firstInstall || !wasEnabled) {
        enableAttempted = true;
        const enableRes = systemctlRunner(['enable', unitName], env);
        if (enableRes.status !== 0) fail(`Failed to enable ${unitName}: ${enableRes.stderr}`);
      }
    } else {
      const nextHostScript = path.join(releaseDir, 'deploy', 'service-host.mjs');
      const hostLock = readHostLock(paths.hostLockFile);
      const needsHostReplacement = Boolean(hostLock?.alive && path.resolve(hostLock.hostScript || '') !== path.resolve(nextHostScript));
      if (needsHostReplacement) {
        stopped = true;
        await writeNonceAtomic(paths.stopNonceFile);
        const gone = await waitProcessGone(() => Boolean(readHostLock(paths.hostLockFile)?.alive));
        if (!gone) fail(`Existing PiWeb host (PID ${hostLock.pid}) did not stop in time.`);
      }

      switched = true;
      writeRelease(canonicalRoot, releaseRel);

      if (autostart && process.platform === 'win32') {
        previousAutostart = regApi.read();
        try { previousAutostartScript = fs.readFileSync(paths.autostartScriptFile, 'utf8'); } catch {}
        const scriptContent = buildWindowsAutostartScript({ nodeExec, hostScript: nextHostScript, rootDir: canonicalRoot });
        fs.mkdirSync(path.dirname(paths.autostartScriptFile), { recursive: true, mode: 0o700 });
        writeTextFileAtomic(paths.autostartScriptFile, scriptContent, { mode: 0o600 });
        autostartTouched = true;
        regApi.write(buildWindowsAutostartCommand({ scriptPath: paths.autostartScriptFile }));
      } else if (autostart && process.platform === 'darwin') {
        try { previousPlistContent = fs.readFileSync(macPlistFile, 'utf8'); } catch {}
        fs.mkdirSync(path.dirname(macPlistFile), { recursive: true, mode: 0o755 });
        writeTextFileAtomic(macPlistFile, buildMacOsLaunchAgentPlist({
          label: macOsLaunchAgentLabel(canonicalRoot),
          nodeExec,
          hostScript: nextHostScript,
          rootDir: canonicalRoot,
        }), { mode: 0o644 });
        autostartTouched = true;
      }

      started = true;
      if (hostLock?.alive && !needsHostReplacement) {
        await writeNonceAtomic(paths.restartNonceFile);
      } else {
        await spawnHostProcess({ nodeExec, hostScript: nextHostScript, rootDir: canonicalRoot, env });
      }

      const healthy = await waitHealthy({
        host: appHost,
        port: appPort,
        dataDir,
        expectedVersion: pkgVersion,
        previousPid: baselinePid,
      });
      if (!healthy) fail(`PiWeb v${pkgVersion} did not pass local HTTP check after startup.`);
    }

    if (canonicalRoot !== canonicalSource) {
      installRootEntryShims(canonicalRoot);
    }

    const pruned = await pruneOldReleases(canonicalRoot, { activeRel: releaseRel, keep: keepReleases });

    if (!quiet) {
      console.log(`\nPiWeb v${pkgVersion} deployed at ${canonicalRoot} (${releaseId})`);
      console.log(`URL: http://${connectHostFor(appHost)}:${appPort}`);
      if (mode === 'systemd') {
        console.log(`Service: ${unitName} (systemd --user)`);
        console.log(`Logs: journalctl --user -u ${unitName} -o cat -n 50`);
        console.log(`Nginx HTTPS template: ${canonicalRoot}/current/deploy/nginx.conf`);
        const linger = spawnSync('loginctl', ['show-user', env.USER || os.userInfo().username, '-p', 'Linger', '--value'], { encoding: 'utf8' });
        if (linger.status === 0 && linger.stdout.trim() !== 'yes') {
          console.log(`Tip: enable boot/post-logout persistence with: loginctl enable-linger ${env.USER || os.userInfo().username}`);
        }
      } else {
        const autostartInfo = autostart && process.platform === 'win32'
          ? ` (autostart: ${winRunName})`
          : autostart && process.platform === 'darwin'
            ? ` (LaunchAgent: ${macOsLaunchAgentLabel(canonicalRoot)})`
            : '';
        console.log(`Service: persistent background host${autostartInfo}`);
        console.log(`Logs: ${paths.serviceLogFile}`);
        if (firstInstall) {
          const setupLine = readFirstSetupCode(paths.serviceLogFile);
          if (setupLine) console.log(setupLine);
        }
      }
    }

    return { release: releaseRel, version: pkgVersion, rootDir: canonicalRoot, mode, pruned };
  } catch (error) {
    if (stopped || switched || unitTouched || autostartTouched || started) {
      const config = loadInstanceConfig(resolvedSource, { env: { ...env, PIWEB_ROOT: canonicalRoot } });
      const failedLock = readInstanceLock(config.dataDir);
      try {
        if (mode === 'systemd') {
          if (started) systemctlRunner(['stop', unitName], env);
          if (enableAttempted && !wasEnabled) systemctlRunner(['disable', unitName], env);
          if (switched) {
            try { writeActiveRelease(canonicalRoot, previousActive?.rel ?? null); } catch {}
          }
          if (unitTouched) {
            if (previousUnitContent !== null) writeTextFileAtomic(unitFile, previousUnitContent, { mode: 0o644 });
            else fs.rmSync(unitFile, { force: true });
            systemctlRunner(['daemon-reload'], env);
          }
          if (wasActive && previousActive) {
            systemctlRunner(['reset-failed', unitName], env);
            systemctlRunner(['start', unitName], env);
            await waitHealthy({
              host: config.host,
              port: config.port,
              dataDir: config.dataDir,
              previousPid: failedLock?.alive ? failedLock.pid : null,
              extraCheck: async () => systemctlRunner(['is-active', '--quiet', unitName], env).status === 0,
            }).catch(() => false);
            if (!quiet) console.error('PiWeb: previous release restored.');
          }
        } else {
          if (switched) {
            try { writeActiveRelease(canonicalRoot, previousActive?.rel ?? null); } catch {}
          }
          if (autostartTouched) {
            if (process.platform === 'win32') {
              if (previousAutostartScript !== null) {
                writeTextFileAtomic(config.paths.autostartScriptFile, previousAutostartScript, { mode: 0o600 });
              } else {
                fs.rmSync(config.paths.autostartScriptFile, { force: true });
              }
              if (previousAutostart !== null) regApi.write(previousAutostart);
              else regApi.remove();
            } else if (process.platform === 'darwin') {
              if (previousPlistContent !== null) writeTextFileAtomic(macPlistFile, previousPlistContent, { mode: 0o644 });
              else fs.rmSync(macPlistFile, { force: true });
            }
          }
          if (wasActive && previousActive) {
            const prevHostScript = path.join(previousActive.dir, 'deploy', 'service-host.mjs');
            const currentHost = readHostLock(config.paths.hostLockFile);
            if (currentHost?.alive && path.resolve(currentHost.hostScript || '') === path.resolve(prevHostScript)) {
              await writeNonceAtomic(config.paths.restartNonceFile);
            } else {
              if (currentHost?.alive) {
                await writeNonceAtomic(config.paths.stopNonceFile).catch(() => {});
                await waitProcessGone(() => Boolean(readHostLock(config.paths.hostLockFile)?.alive));
              }
              await spawnHostProcess({ nodeExec, hostScript: prevHostScript, rootDir: canonicalRoot, env });
            }
            await waitHealthy({
              host: config.host,
              port: config.port,
              dataDir: config.dataDir,
              previousPid: failedLock?.alive ? failedLock.pid : null,
            }).catch(() => false);
            if (!quiet) console.error('PiWeb: previous release restored.');
          } else if (started) {
            await writeNonceAtomic(config.paths.stopNonceFile).catch(() => {});
          }
        }
      } catch (rollbackError) {
        console.error(`[PiWeb] Rollback warning: ${rollbackError.message}`);
      }
    }
    if (releaseDir) await removeDirWithRetries(releaseDir);
    throw error;
  } finally {
    if (stage) await removeDirWithRetries(stage);
    releaseDeployLock();
  }
}

async function waitProcessGone(checkAlive, timeoutMs = 8_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (!checkAlive()) return true;
    await new Promise(resolve => setTimeout(resolve, 200));
  }
  return !checkAlive();
}

export async function stopService({ rootDir = THIS_DIR, env = process.env, backend = null } = {}) {
  const root = path.resolve(rootDir);
  const mode = backend || detectBackend({ env });
  const config = loadInstanceConfig(root, { env: { ...env, PIWEB_ROOT: root } });
  if (mode === 'systemd') {
    const unitName = systemdUnitName(root);
    runSystemctl(['stop', unitName], env);
    console.log(`PiWeb stopped (${unitName}).`);
    return;
  }
  const hostLock = readHostLock(config.paths.hostLockFile);
  if (hostLock?.alive) {
    await writeNonceAtomic(config.paths.stopNonceFile);
    const gone = await waitProcessGone(() => Boolean(readHostLock(config.paths.hostLockFile)?.alive));
    if (!gone) fail(`Failed to stop PiWeb host (PID ${hostLock.pid}) within timeout.`);
  }
  console.log(`PiWeb stopped (${root}).`);
}

export async function restartService({ rootDir = THIS_DIR, env = process.env, backend = null, nodeExec = process.execPath } = {}) {
  const root = path.resolve(rootDir);
  const mode = backend || detectBackend({ env });
  const config = loadInstanceConfig(root, { env: { ...env, PIWEB_ROOT: root } });
  if (mode === 'systemd') {
    const unitName = systemdUnitName(root);
    const res = runSystemctl(['restart', unitName], env);
    if (res.status !== 0) fail(`Failed to restart ${unitName}: ${res.stderr}`);
    console.log(`PiWeb restarted (${unitName}).`);
    return;
  }
  const hostLock = readHostLock(config.paths.hostLockFile);
  if (hostLock?.alive) {
    await writeNonceAtomic(config.paths.restartNonceFile);
    console.log(`PiWeb restart signaled (${root}).`);
    return;
  }
  const active = readActiveRelease(root);
  const hostScript = path.join(active?.dir || root, 'deploy', 'service-host.mjs');
  await spawnHostProcess({ nodeExec, hostScript, rootDir: root, env });
  console.log(`PiWeb started (${root}).`);
}

export async function uninstallService({ rootDir = THIS_DIR, env = process.env, backend = null } = {}) {
  const root = path.resolve(rootDir);
  const mode = backend || detectBackend({ env });
  await stopService({ rootDir: root, env, backend: mode });
  if (mode === 'systemd') {
    const unitName = systemdUnitName(root);
    const unitFile = path.join(systemdUnitDir(env), unitName);
    runSystemctl(['disable', unitName], env);
    fs.rmSync(unitFile, { force: true });
    runSystemctl(['daemon-reload'], env);
    console.log(`Removed user systemd unit ${unitName}. Data preserved in ${path.join(root, 'data')}.`);
    return;
  }
  if (process.platform === 'win32') {
    const config = loadInstanceConfig(root, { env: { ...env, PIWEB_ROOT: root } });
    deleteWindowsAutostart(windowsRunName(root));
    fs.rmSync(config.paths.autostartScriptFile, { force: true });
    console.log(`Removed Windows autostart entry ${windowsRunName(root)}. Data preserved in ${path.join(root, 'data')}.`);
    return;
  }
  if (process.platform === 'darwin') {
    const plistFile = macOsLaunchAgentPath(root, env);
    spawnSync('launchctl', ['unload', plistFile], { encoding: 'utf8' });
    fs.rmSync(plistFile, { force: true });
    console.log(`Removed macOS LaunchAgent ${macOsLaunchAgentLabel(root)}. Data preserved in ${path.join(root, 'data')}.`);
    return;
  }
  console.log(`PiWeb service stopped. Data preserved in ${path.join(root, 'data')}.`);
}

export function statusService({ rootDir = THIS_DIR, env = process.env, backend = null } = {}) {
  const root = path.resolve(rootDir);
  const mode = backend || detectBackend({ env });
  const config = loadInstanceConfig(root, { env: { ...env, PIWEB_ROOT: root } });
  const active = readActiveRelease(root);
  const lock = readInstanceLock(config.dataDir);
  const hostLock = readHostLock(config.paths.hostLockFile);
  const systemdActive = mode === 'systemd'
    ? runSystemctl(['is-active', '--quiet', systemdUnitName(root)], env).status === 0
    : false;
  const running = mode === 'systemd' ? systemdActive : Boolean(lock?.alive || hostLock?.alive);

  console.log(`Root: ${root}`);
  console.log(`Mode: ${mode === 'systemd' ? `systemd --user (${systemdUnitName(root)})` : 'persistent background host'}`);
  console.log(`Release: ${active?.rel || '(source checkout)'}`);
  console.log(`Status: ${running ? `running (PID ${lock?.pid ?? hostLock?.pid ?? 'unknown'}, v${lock?.appVersion || '?'})` : 'stopped'}`);
  console.log(`URL: http://${connectHostFor(config.host)}:${config.port}`);
  if (mode === 'systemd') {
    console.log(`Logs: journalctl --user -u ${systemdUnitName(root)} -o cat -n 50`);
  } else {
    console.log(`Logs: ${config.paths.serviceLogFile}`);
  }
  return { root, mode, active: active?.rel || null, running, pid: lock?.pid ?? null, version: lock?.appVersion ?? null };
}

function usage() {
  console.log([
    'Usage:',
    '  node deploy.mjs [--root <dir>]          Install/upgrade PiWeb and run as a persistent background service',
    '  node deploy.mjs --status [--root <dir>] Show service status and log location',
    '  node deploy.mjs --restart [--root <dir>] Restart the persistent service',
    '  node deploy.mjs --stop [--root <dir>]   Stop the persistent service',
    '  node deploy.mjs --uninstall [--root <dir>] Stop and remove autostart registration (keeps data/)',
    '  node deploy.mjs --check-package         Verify release package integrity',
  ].join('\n'));
}

function parseArgs(argv) {
  let action = 'deploy';
  let rootArg = null;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--check-package') action = 'check-package';
    else if (arg === '--status') action = 'status';
    else if (arg === '--restart') action = 'restart';
    else if (arg === '--stop') action = 'stop';
    else if (arg === '--uninstall') action = 'uninstall';
    else if (arg === '--help' || arg === '-h') action = 'help';
    else if (arg === '--root') {
      if (!argv[i + 1]) fail('Missing value for --root.');
      rootArg = argv[++i];
    } else if (arg.startsWith('--root=')) {
      rootArg = arg.slice('--root='.length);
    } else {
      fail(`Unknown option: ${arg}`);
    }
  }
  return { action, rootArg };
}

const isEntrypoint = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isEntrypoint) {
  (async () => {
    const { action, rootArg } = parseArgs(process.argv.slice(2));
    if (action === 'help') { usage(); return; }
    if (action === 'check-package') { checkPackage(THIS_DIR); return; }
    const rootDir = path.resolve(rootArg || resolveAppRoot(THIS_DIR));
    if (action === 'status') { statusService({ rootDir }); return; }
    if (action === 'stop') { await stopService({ rootDir }); return; }
    if (action === 'restart') { await restartService({ rootDir }); return; }
    if (action === 'uninstall') { await uninstallService({ rootDir }); return; }
    await deployRelease({ sourceDir: THIS_DIR, rootDir });
  })().catch(error => {
    console.error(`PiWeb: ${error.message}`);
    process.exit(1);
  });
}
