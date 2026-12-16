import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import { cp, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { removeDirWithRetries } from '../core/json-store.mjs';

export const SIGNET_ARCHIVE = 'node-signet-1.0.0.tgz';
export const KEEP_RELEASES = 3;
export const RELEASE_DIRS = Object.freeze(['core', 'features', 'public', 'routes', 'shared', 'vendor', 'deploy']);
const RELEASE_ROOT_FILES = Object.freeze([
  'package.json',
  'package-lock.json',
  'server.mjs',
  'deploy.mjs',
  'deploy.cmd',
  'deploy.sh',
  'piweb.config.example.json',
]);
export const REQUIRED_FILES = Object.freeze([
  ...RELEASE_ROOT_FILES,
  `vendor/${SIGNET_ARCHIVE}`,
  'deploy/nginx.conf',
  'deploy/health.mjs',
  'deploy/package-release.mjs',
  'deploy/service-host.mjs',
  'deploy/setup-output.mjs',
  'deploy/systemd-exec.sh',
  'deploy/backends/host.mjs',
  'deploy/backends/systemd.mjs',
]);

const SHIM_MARKER = '// Managed by PiWeb deploy';
const SH_SHIM_MARKER = '# Managed by PiWeb deploy';
const CMD_SHIM_MARKER = 'REM Managed by PiWeb deploy';

function fail(message) {
  throw new Error(message);
}

export function sha256File(filePath) {
  return crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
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

function normalizedPackageInputs(dir) {
  const pkg = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'));
  const lock = JSON.parse(fs.readFileSync(path.join(dir, 'package-lock.json'), 'utf8'));
  delete pkg.version;
  delete lock.version;
  if (lock.packages?.['']) delete lock.packages[''].version;
  return [pkg, lock];
}

export function isPosixTrustedPath(target, uid) {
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

export function quoteWindowsArg(arg) {
  const str = String(arg);
  if (str.length > 0 && !/[\s"]/.test(str)) return str;
  return `"${str.replace(/(\\*)"/g, '$1$1\\"').replace(/(\\+)$/, '$1$1')}"`;
}

export function buildWindowsCmdInvocation(command, args = []) {
  const inner = [quoteWindowsArg(command), ...args.map(quoteWindowsArg)].join(' ');
  return ['/d', '/s', '/c', `"${inner}"`];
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

export async function runNpmCi(buildDir, nodeExec, env = process.env) {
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

export async function copyReleaseFiles(sourceDir, releaseDir, npmSourceDir, nodeExec, nodeDigest) {
  for (const dir of RELEASE_DIRS) {
    await cp(path.join(sourceDir, dir), path.join(releaseDir, dir), { recursive: true });
  }
  for (const file of RELEASE_ROOT_FILES) {
    const from = path.join(sourceDir, file);
    if (fs.existsSync(from)) await cp(from, path.join(releaseDir, file));
  }
  await cp(npmSourceDir, path.join(releaseDir, 'node_modules'), { recursive: true, verbatimSymlinks: true });
  await writeFile(path.join(releaseDir, '.dependency-runtime'), `${nodeDigest}\n`, 'utf8');

  if (process.platform !== 'win32') {
    const nodeLink = path.join(releaseDir, 'node');
    fs.rmSync(nodeLink, { force: true });
    fs.symlinkSync(nodeExec, nodeLink);
    for (const exe of ['deploy.mjs', 'deploy.sh', 'deploy/systemd-exec.sh', 'deploy/service-host.mjs']) {
      try { fs.chmodSync(path.join(releaseDir, exe), 0o755); } catch {}
    }
    try { fs.chmodSync(releaseDir, 0o755); } catch {}
  }
}

export function releaseMatchesSource(sourceDir, releaseDir) {
  if (sourceDir === releaseDir) return true;
  function matches(source, release) {
    const from = fs.lstatSync(source);
    const to = fs.lstatSync(release);
    if (from.isDirectory() && to.isDirectory()) {
      const names = fs.readdirSync(source).sort();
      if (!isDeepStrictEqual(names, fs.readdirSync(release).sort())) return false;
      return names.every(name => matches(path.join(source, name), path.join(release, name)));
    }
    return from.isFile() && to.isFile() && from.size === to.size &&
      fs.readFileSync(source).equals(fs.readFileSync(release));
  }

  try {
    return [...RELEASE_ROOT_FILES, ...RELEASE_DIRS].every(name =>
      matches(path.join(sourceDir, name), path.join(releaseDir, name)));
  } catch {
    return false;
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
    "if (!rel) { console.error('PiWeb: no active release found in ' + root); process.exit(1); }",
    "const target = path.join(root, rel, 'deploy.mjs');",
    'const argv = process.argv.slice(2);',
    "const res = spawnSync(process.execPath, [target, ...argv], { cwd: root, stdio: 'inherit' });",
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
