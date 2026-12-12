import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import fs, { createWriteStream, constants as fsConstants } from 'node:fs';
import { access, cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import {
  isProcessAlive,
  readActiveRelease,
  readInstanceLock,
  writeActiveRelease,
} from '../../core/instance-config.mjs';
import { writeJsonFileAtomic } from '../../core/json-store.mjs';
import { isNewer, isVersion, latestRelease, releaseCommit, REPOSITORY, SIGNER_WORKFLOW } from './releases.mjs';

const DOWNLOAD_HOSTS = new Set([
  'github.com',
  'release-assets.githubusercontent.com',
  'objects.githubusercontent.com',
  'github-releases.githubusercontent.com',
]);

const RELEASE_DIRS = ['core', 'features', 'public', 'routes', 'shared', 'vendor'];
const REQUIRED_FILES = [
  'package.json',
  'package-lock.json',
  'server.mjs',
  'start.mjs',
  'piweb.config.example.json',
  'vendor/node-signet-1.0.0.tgz',
];
const OPTIONAL_COPY_FILES = ['start.cmd', 'start.sh', 'deploy.sh', 'README.md'];
const SIGNET_ARCHIVE = 'node-signet-1.0.0.tgz';

async function isExecutable(file) {
  if (!file) return false;
  try {
    await access(file, process.platform === 'win32' ? fsConstants.F_OK : fsConstants.X_OK);
    return true;
  } catch {
    return false;
  }
}

async function searchPath(names, extraDirs = []) {
  const dirs = [
    ...(process.env.PATH || '').split(path.delimiter).filter(Boolean),
    ...extraDirs,
  ];
  for (const dir of dirs) {
    for (const name of names) {
      const candidate = path.join(dir, name);
      if (await isExecutable(candidate)) return candidate;
    }
  }
  return null;
}

export async function findGhExecutable() {
  if (process.platform === 'win32') {
    const programFiles = process.env.ProgramFiles || 'C:\\Program Files';
    const localAppData = process.env.LOCALAPPDATA || '';
    const extra = [
      path.join(programFiles, 'GitHub CLI'),
      ...(localAppData ? [path.join(localAppData, 'Programs', 'GitHub CLI')] : []),
    ];
    return searchPath(['gh.exe', 'gh.cmd'], extra);
  }
  return searchPath(['gh'], ['/usr/local/bin', '/usr/bin']);
}

export async function findSystemdRun() {
  if (process.platform !== 'linux') return null;
  return searchPath(['systemd-run'], ['/usr/bin', '/bin']);
}

export async function findTarExecutable() {
  if (process.platform === 'win32') {
    const systemRoot = process.env.SystemRoot || 'C:\\Windows';
    const sysTar = path.join(systemRoot, 'System32', 'tar.exe');
    if (await isExecutable(sysTar)) return sysTar;
    return (await searchPath(['tar.exe'])) || 'tar';
  }
  return (await searchPath(['tar'], ['/usr/bin', '/bin'])) || 'tar';
}

function runCommand(command, args, { capture = false, onRestart, ...options } = {}) {
  return new Promise((resolve, reject) => {
    const stdio = [
      'ignore',
      capture ? 'pipe' : 'inherit',
      capture ? 'pipe' : 'inherit',
      ...(onRestart ? ['pipe'] : []),
    ];
    const child = spawn(command, args, { stdio, windowsHide: true, ...options });
    let stdout = '';
    let stderr = '';
    let reporting;
    if (capture) {
      child.stdout.on('data', chunk => { stdout += chunk.toString('utf8'); });
      child.stderr.on('data', chunk => { stderr += chunk.toString('utf8'); });
    }
    if (onRestart) {
      const marker = 'restarting\n';
      let received = '';
      child.stdio[3].on('error', err => console.error('[PiWeb update progress]', err.message));
      child.stdio[3].on('data', chunk => {
        if (received === null) return;
        received += chunk.subarray(0, marker.length - received.length).toString('ascii');
        if (received === marker) {
          received = null;
          reporting = Promise.resolve().then(onRestart).catch(err => console.error('[PiWeb update progress]', err.message));
        } else if (!marker.startsWith(received)) {
          received = null;
        }
      });
    }
    child.once('error', reject);
    child.once('close', async (code, signal) => {
      await reporting;
      if (code === 0) resolve({ stdout, stderr });
      else reject(new Error(`${path.basename(command)} failed (${signal ?? code})${stderr ? `: ${stderr.trim()}` : ''}`));
    });
  });
}

export async function downloadReleaseAsset({ url, size }, destination) {
  const signal = AbortSignal.timeout(120_000);
  let currentUrl = url;
  for (let i = 0; i < 5; i++) {
    const location = new URL(currentUrl);
    if (
      location.protocol !== 'https:'
      || location.port
      || location.username
      || location.password
      || !DOWNLOAD_HOSTS.has(location.hostname)
    ) {
      throw new Error('Unexpected release download host');
    }
    const response = await fetch(location, { signal, redirect: 'manual' });
    if ([301, 302, 303, 307, 308].includes(response.status) && response.headers.has('location')) {
      await response.body?.cancel();
      currentUrl = new URL(response.headers.get('location'), location).href;
      continue;
    }
    if (!response.ok || !response.body) throw new Error(`Release download HTTP ${response.status}`);
    let bytes = 0;
    const limit = new Transform({
      transform(chunk, _, callback) {
        bytes += chunk.length;
        if (bytes > size) callback(new Error('Unexpected release asset size'));
        else callback(null, chunk);
      },
    });
    await pipeline(
      Readable.fromWeb(response.body),
      limit,
      createWriteStream(destination, { flags: 'wx', mode: 0o600 }),
      { signal }
    );
    if (bytes !== size) throw new Error('Incomplete release download');
    return;
  }
  throw new Error('Too many release download redirects');
}

export async function verifyAttestation({ archive, bundle, tag, sha, stage, ghPath }) {
  const gh = ghPath || await findGhExecutable();
  if (!gh) throw new Error('GitHub CLI (gh) is required to verify release signatures');
  const ghHome = path.join(stage, 'gh-home');
  const ghCache = path.join(stage, 'gh-cache');
  const ghConfig = path.join(stage, 'gh-config');
  await mkdir(ghHome, { recursive: true, mode: 0o700 });
  await mkdir(ghCache, { recursive: true, mode: 0o700 });
  await mkdir(ghConfig, { recursive: true, mode: 0o700 });
  const env = {
    ...process.env,
    HOME: ghHome,
    USERPROFILE: ghHome,
    XDG_CACHE_HOME: ghCache,
    GH_CONFIG_DIR: ghConfig,
    GH_HOST: 'github.com',
    GH_TOKEN: '',
    GITHUB_TOKEN: '',
    GH_PROMPT_DISABLED: '1',
  };
  await runCommand(gh, [
    'attestation', 'verify', archive,
    '--bundle', bundle,
    '--repo', REPOSITORY,
    '--signer-workflow', SIGNER_WORKFLOW,
    '--source-ref', `refs/tags/${tag}`,
    '--source-digest', sha,
    '--deny-self-hosted-runners',
  ], { env });
}

export function assertSafeTarListing(listing) {
  const entries = listing.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  if (!entries.length) throw new Error('Empty release archive');
  for (const entry of entries) {
    const normalized = entry.replaceAll('\\', '/');
    if (
      normalized.startsWith('/')
      || /^[A-Za-z]:/.test(normalized)
      || normalized.split('/').includes('..')
      || (normalized !== 'PiWeb' && !normalized.startsWith('PiWeb/'))
    ) {
      throw new Error(`Unsafe archive entry: ${entry}`);
    }
  }
}

export async function unpackArchive(archive, stage) {
  const tar = await findTarExecutable();
  const { stdout } = await runCommand(tar, ['-tzf', archive], { capture: true });
  assertSafeTarListing(stdout);
  const args = process.platform === 'win32'
    ? ['-xzf', archive, '-C', stage]
    : ['--extract', '--gzip', '--file', archive, '--directory', stage, '--no-same-owner', '--no-same-permissions'];
  await runCommand(tar, args);
  return path.join(stage, 'PiWeb');
}

export async function verifyExtractedPackage(packageDir, expectedVersion) {
  for (const dir of RELEASE_DIRS) {
    const full = path.join(packageDir, dir);
    if (!fs.existsSync(full) || !fs.statSync(full).isDirectory()) {
      throw new Error(`Incomplete release package: missing ${dir}/`);
    }
  }
  for (const file of REQUIRED_FILES) {
    const full = path.join(packageDir, file);
    if (!fs.existsSync(full) || !fs.statSync(full).isFile()) {
      throw new Error(`Incomplete release package: missing ${file}`);
    }
  }
  const pkg = JSON.parse(await readFile(path.join(packageDir, 'package.json'), 'utf8'));
  const lock = JSON.parse(await readFile(path.join(packageDir, 'package-lock.json'), 'utf8'));
  if (pkg.version !== expectedVersion || lock.version !== expectedVersion || lock.packages?.['']?.version !== expectedVersion) {
    throw new Error('Release package version metadata mismatch');
  }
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

function canReuseNodeModules(previousDir, sourceDir, nodeDigest) {
  if (!previousDir) return false;
  try {
    const receiptPath = path.join(previousDir, '.dependency-runtime');
    if (fs.existsSync(receiptPath)) {
      if (fs.readFileSync(receiptPath, 'utf8').trim() !== nodeDigest) return false;
    }
    const prevSignet = path.join(previousDir, 'vendor', SIGNET_ARCHIVE);
    const nextSignet = path.join(sourceDir, 'vendor', SIGNET_ARCHIVE);
    if (!fs.existsSync(prevSignet) || sha256File(prevSignet) !== sha256File(nextSignet)) return false;
    const prevInputs = normalizedPackageInputs(previousDir);
    const nextInputs = normalizedPackageInputs(sourceDir);
    if (!isDeepStrictEqual(prevInputs, nextInputs)) return false;
    const deps = Object.keys(prevInputs[0].dependencies ?? {});
    return deps.every(name => fs.existsSync(path.join(previousDir, 'node_modules', name, 'package.json')));
  } catch {
    return false;
  }
}

async function runNpmCi(buildDir, nodeExec) {
  const nodeDir = path.dirname(nodeExec);
  const npmCli = path.join(nodeDir, 'node_modules', 'npm', 'bin', 'npm-cli.js');
  const env = {
    ...process.env,
    HOME: buildDir,
    USERPROFILE: buildDir,
    PATH: `${nodeDir}${path.delimiter}${process.env.PATH || ''}`,
  };
  if (fs.existsSync(npmCli)) {
    await runCommand(nodeExec, [npmCli, 'ci', '--omit=dev', '--no-audit', '--no-fund'], { cwd: buildDir, env });
    return;
  }
  const npmBin = process.platform === 'win32'
    ? path.join(nodeDir, 'npm.cmd')
    : path.join(nodeDir, 'npm');
  const command = fs.existsSync(npmBin) ? npmBin : (process.platform === 'win32' ? 'npm.cmd' : 'npm');
  if (process.platform === 'win32') {
    await runCommand('cmd.exe', ['/d', '/s', '/c', command, 'ci', '--omit=dev', '--no-audit', '--no-fund'], { cwd: buildDir, env });
  } else {
    await runCommand(command, ['ci', '--omit=dev', '--no-audit', '--no-fund'], { cwd: buildDir, env });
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
}) {
  const origin = `http://${connectHostFor(host)}:${port}`;
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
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

async function triggerSupervisorRestart(restartNonceFile) {
  await mkdir(path.dirname(restartNonceFile), { recursive: true, mode: 0o700 });
  const tmp = `${restartNonceFile}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  await writeFile(tmp, `${crypto.randomUUID()}\n`, { mode: 0o600, flag: 'wx' });
  fs.renameSync(tmp, restartNonceFile);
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

export async function deploySupervisorRelease({
  sourceDir,
  rootDir,
  dataDir,
  restartNonceFile,
  targetVersion,
  host,
  port,
  oldPid = null,
  stage,
  nodeExec = process.execPath,
  progress = async () => {},
  waitHealthy = waitServerHealthy,
}) {
  await verifyExtractedPackage(sourceDir, targetVersion);

  const releasesDir = path.join(rootDir, 'releases');
  await mkdir(releasesDir, { recursive: true, mode: 0o755 });
  const previousActive = readActiveRelease(rootDir);
  const previousDir = previousActive?.dir ?? rootDir;
  const nodeDigest = sha256File(nodeExec);

  let npmSourceDir;
  if (canReuseNodeModules(previousDir, sourceDir, nodeDigest)) {
    npmSourceDir = path.join(previousDir, 'node_modules');
  } else {
    const buildDir = path.join(stage, 'npm-build');
    await mkdir(path.join(buildDir, 'vendor'), { recursive: true, mode: 0o755 });
    await cp(path.join(sourceDir, 'package.json'), path.join(buildDir, 'package.json'));
    await cp(path.join(sourceDir, 'package-lock.json'), path.join(buildDir, 'package-lock.json'));
    await cp(path.join(sourceDir, 'vendor', SIGNET_ARCHIVE), path.join(buildDir, 'vendor', SIGNET_ARCHIVE));
    await runNpmCi(buildDir, nodeExec);
    npmSourceDir = path.join(buildDir, 'node_modules');
  }

  const releaseId = `release.${targetVersion}.${crypto.randomBytes(4).toString('hex')}`;
  const releaseRel = `releases/${releaseId}`;
  const releaseDir = path.join(releasesDir, releaseId);
  await mkdir(releaseDir, { recursive: true, mode: 0o755 });

  let switched = false;
  try {
    for (const dir of RELEASE_DIRS) {
      await cp(path.join(sourceDir, dir), path.join(releaseDir, dir), { recursive: true });
    }
    if (fs.existsSync(path.join(sourceDir, 'deploy'))) {
      await cp(path.join(sourceDir, 'deploy'), path.join(releaseDir, 'deploy'), { recursive: true });
    }
    for (const file of ['package.json', 'package-lock.json', 'server.mjs', 'start.mjs', 'piweb.config.example.json', ...OPTIONAL_COPY_FILES]) {
      const from = path.join(sourceDir, file);
      if (fs.existsSync(from)) await cp(from, path.join(releaseDir, file));
    }
    await cp(npmSourceDir, path.join(releaseDir, 'node_modules'), { recursive: true, verbatimSymlinks: true });
    await writeFile(path.join(releaseDir, '.dependency-runtime'), `${nodeDigest}\n`, 'utf8');

    const lockBefore = readInstanceLock(dataDir);
    const baselinePid = lockBefore?.alive ? lockBefore.pid : oldPid;

    await progress('restarting');
    writeActiveRelease(rootDir, releaseRel);
    switched = true;
    await triggerSupervisorRestart(restartNonceFile);

    const healthy = await waitHealthy({
      host,
      port,
      dataDir,
      expectedVersion: targetVersion,
      previousPid: baselinePid,
    });
    if (!healthy) {
      throw new Error(`PiWeb v${targetVersion} did not pass local health check after restart.`);
    }
    return { release: releaseRel };
  } catch (error) {
    if (switched) {
      const failedLock = readInstanceLock(dataDir);
      writeActiveRelease(rootDir, previousActive?.rel ?? null);
      await triggerSupervisorRestart(restartNonceFile);
      await waitHealthy({
        host,
        port,
        dataDir,
        previousPid: failedLock?.alive ? failedLock.pid : null,
      }).catch(() => false);
    }
    await removeDirWithRetries(releaseDir);
    throw error;
  }
}

export async function deploySystemdRelease({
  sourceDir,
  rootDir,
  baseline = '',
  progress = async () => {},
}) {
  const script = path.join(sourceDir, 'deploy.sh');
  await runCommand('/usr/bin/bash', [script], {
    env: {
      ...process.env,
      PIWEB_ROOT: rootDir,
      PIWEB_OTA_BASE: baseline,
      PIWEB_OTA_RESTART_REPORT: '1',
    },
    onRestart: () => progress('restarting'),
  });
}

export function acquireUpdateLock(lockFile, version) {
  fs.mkdirSync(path.dirname(lockFile), { recursive: true, mode: 0o700 });
  const payload = JSON.stringify({ pid: process.pid, version, startedAt: new Date().toISOString() }) + '\n';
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
        throw Object.assign(new Error('Another update is already in progress'), { code: 'updateBusy' });
      }
      fs.rmSync(lockFile, { force: true });
    }
  }
  throw Object.assign(new Error('Could not acquire update lock'), { code: 'updateBusy' });
}

export function writeUpdateStatus(statusFile, payload) {
  writeJsonFileAtomic(statusFile, payload, { mode: 0o600, indent: 2 });
}

export async function applyUpdate({
  tag,
  current,
  stage,
  mode = 'supervisor',
  rootDir,
  dataDir,
  restartNonceFile,
  host = '127.0.0.1',
  port = 5599,
  oldPid = null,
  baseline = '',
  progress = async () => {},
}, {
  latest = latestRelease,
  commit = releaseCommit,
  downloadAsset = downloadReleaseAsset,
  verifyAsset = verifyAttestation,
  extract = unpackArchive,
  deploy = null,
} = {}) {
  if (typeof tag !== 'string' || !tag.startsWith('v') || !isNewer(tag.slice(1), current)) {
    throw new Error('Update must be newer than the installed version');
  }
  const targetVersion = tag.slice(1);
  const release = await latest();
  if (release?.tag !== tag || !release.files) {
    throw new Error('Requested version is not the latest signed release');
  }
  const sha = await commit(tag);
  const archive = path.join(stage, 'release.tar.gz');
  const bundle = path.join(stage, 'release.sigstore.json');

  await progress('downloading');
  await downloadAsset(release.files.archive, archive);
  await downloadAsset(release.files.bundle, bundle);

  await progress('verifying');
  await verifyAsset({ archive, bundle, tag, sha, stage });

  await progress('installing');
  const sourceDir = await extract(archive, stage);
  if (deploy) {
    await deploy({ sourceDir, targetVersion, rootDir, baseline, stage, onRestart: () => progress('restarting') });
  } else if (mode === 'systemd') {
    await deploySystemdRelease({ sourceDir, rootDir, baseline, progress });
  } else {
    await deploySupervisorRelease({
      sourceDir,
      rootDir,
      dataDir,
      restartNonceFile,
      targetVersion,
      host,
      port,
      oldPid,
      stage,
      progress,
    });
  }
}

async function runFromEnv() {
  const tag = process.env.PIWEB_UPDATE_TARGET_TAG || '';
  const current = process.env.PIWEB_UPDATE_CURRENT_VERSION || '';
  const rootDir = process.env.PIWEB_UPDATE_ROOT || '';
  const dataDir = process.env.PIWEB_UPDATE_DATA_DIR || '';
  const statusFile = process.env.PIWEB_UPDATE_STATUS_FILE || '';
  const lockFile = process.env.PIWEB_UPDATE_LOCK_FILE || '';
  const restartNonceFile = process.env.PIWEB_UPDATE_RESTART_NONCE_FILE || '';
  const mode = process.env.PIWEB_UPDATE_MODE || 'supervisor';
  const host = process.env.PIWEB_UPDATE_HOST || '127.0.0.1';
  const port = Number(process.env.PIWEB_UPDATE_PORT || 5599);
  const oldPid = Number(process.env.PIWEB_UPDATE_OLD_PID || 0) || null;

  if (!tag.startsWith('v') || !isVersion(tag.slice(1)) || !rootDir || !dataDir || !statusFile || !lockFile) {
    throw new Error('Missing required updater parameters');
  }

  const version = tag.slice(1);
  const releaseLock = acquireUpdateLock(lockFile, version);
  const tmpBase = path.join(dataDir, '.tmp');
  await mkdir(tmpBase, { recursive: true, mode: 0o700 });
  const stage = await mkdtemp(path.join(tmpBase, 'update-'));
  const report = async (phase, step) => {
    const payload = { version, phase, at: Date.now() };
    if (step) payload.step = step;
    writeUpdateStatus(statusFile, payload);
  };

  try {
    const baseline = readActiveRelease(rootDir)?.rel ?? '';
    await report('updating', 'downloading');
    await applyUpdate({
      tag,
      current,
      stage,
      mode,
      rootDir,
      dataDir,
      restartNonceFile,
      host,
      port,
      oldPid,
      baseline,
      progress: step => report('updating', step),
    });
    await report('succeeded');
  } catch (error) {
    console.error('[PiWeb update failed]', error?.stack || error?.message || error);
    try { await report('failed'); } catch {}
    process.exitCode = 1;
  } finally {
    await removeDirWithRetries(stage);
    releaseLock();
  }
}

const isEntrypoint = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isEntrypoint) {
  runFromEnv().catch(error => {
    console.error('[PiWeb updater fatal]', error?.message || error);
    process.exit(1);
  });
}
