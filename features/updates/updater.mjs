import { spawn } from 'node:child_process';
import fs, { createWriteStream, constants as fsConstants } from 'node:fs';
import { access, mkdir, mkdtemp, rm } from 'node:fs/promises';
import path from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import { isProcessAlive, readActiveRelease } from '../../core/instance-config.mjs';
import { writeJsonFileAtomic } from '../../core/json-store.mjs';
import { isNewer, isVersion, latestRelease, releaseCommit, REPOSITORY, SIGNER_WORKFLOW } from './releases.mjs';

const DOWNLOAD_HOSTS = new Set([
  'github.com',
  'release-assets.githubusercontent.com',
  'objects.githubusercontent.com',
  'github-releases.githubusercontent.com',
]);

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

function runCommand(command, args, { capture = false, onMessage = null, ...options } = {}) {
  return new Promise((resolve, reject) => {
    const stdio = [
      'ignore',
      capture ? 'pipe' : 'inherit',
      capture ? 'pipe' : 'inherit',
      ...(onMessage ? ['ipc'] : []),
    ];
    const child = spawn(command, args, { stdio, windowsHide: true, ...options });
    let stdout = '';
    let stderr = '';
    let pending = Promise.resolve();
    if (capture) {
      child.stdout?.on('data', chunk => { stdout += chunk.toString('utf8'); });
      child.stderr?.on('data', chunk => { stderr += chunk.toString('utf8'); });
    }
    if (onMessage) {
      child.on('message', message => {
        pending = pending
          .then(() => onMessage(message))
          .catch(err => console.error('[PiWeb update progress]', err?.message || err));
      });
    }
    child.once('error', reject);
    child.once('close', async (code, signal) => {
      await pending;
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

export async function deployExtractedRelease({
  sourceDir,
  rootDir,
  baseline = '',
  progress = async () => {},
  nodeExec = process.execPath,
}) {
  const deployScript = path.join(sourceDir, 'deploy.mjs');
  if (!fs.existsSync(deployScript)) {
    throw new Error('Release package is missing deploy.mjs');
  }
  let reportedRestart = false;
  await runCommand(nodeExec, [deployScript, '--root', rootDir], {
    cwd: sourceDir,
    env: {
      ...process.env,
      PIWEB_ROOT: rootDir,
      PIWEB_OTA_BASE: baseline,
      PIWEB_OTA_RESTART_REPORT: '1',
    },
    onMessage: async msg => {
      if (!reportedRestart && msg?.type === 'piweb:ota-step' && msg.step === 'restarting') {
        reportedRestart = true;
        await progress('restarting');
      }
    },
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
  rootDir,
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
  } else {
    await deployExtractedRelease({ sourceDir, rootDir, baseline, progress });
  }
}

async function runFromEnv() {
  const tag = process.env.PIWEB_UPDATE_TARGET_TAG || '';
  const current = process.env.PIWEB_UPDATE_CURRENT_VERSION || '';
  const rootDir = process.env.PIWEB_UPDATE_ROOT || '';
  const dataDir = process.env.PIWEB_UPDATE_DATA_DIR || '';
  const statusFile = process.env.PIWEB_UPDATE_STATUS_FILE || '';
  const lockFile = process.env.PIWEB_UPDATE_LOCK_FILE || '';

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
      rootDir,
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
