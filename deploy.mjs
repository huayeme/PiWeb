#!/usr/bin/env node
import crypto from 'node:crypto';
import fs from 'node:fs';
import { cp, mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  assertInstanceSchema,
  canonicalizePath,
  initializeConfigFile,
  loadInstanceConfig,
  readActiveRelease,
  readInstanceLock,
  resolveAppRoot,
  resolveControlPaths,
  writeActiveRelease,
} from './core/instance-config.mjs';
import { markRuntimeRestart } from './core/runtime-status.mjs';
import { isEntrypoint, WRITABLE_SUBDIRS } from './core/instance-paths.mjs';
import { removeDirWithRetries } from './core/json-store.mjs';
import { acquirePidLock } from './core/process-lock.mjs';
import { checkPortFree, waitServerHealthy } from './deploy/health.mjs';
import {
  buildRootDeployShShim,
  buildWindowsCmdInvocation,
  canReuseNodeModules,
  checkPackage,
  copyReleaseFiles,
  installRootEntryShims,
  isPosixTrustedPath,
  KEEP_RELEASES,
  pruneOldReleases,
  quoteWindowsArg,
  RELEASE_DIRS,
  releaseMatchesSource,
  REQUIRED_FILES,
  runNpmCi,
  sha256File,
  SIGNET_ARCHIVE,
} from './deploy/package-release.mjs';
import {
  buildMacOsLaunchAgentPlist,
  buildWindowsAutostartCommand,
  buildWindowsAutostartScript,
  createHostBackend,
  macOsLaunchAgentLabel,
} from './deploy/backends/host.mjs';
import {
  buildSystemdUnit,
  createSystemdBackend,
  quoteSystemdExecArg,
  runSystemctl,
} from './deploy/backends/systemd.mjs';

export {
  buildMacOsLaunchAgentPlist,
  buildRootDeployShShim,
  buildSystemdUnit,
  buildWindowsAutostartCommand,
  buildWindowsAutostartScript,
  buildWindowsCmdInvocation,
  canReuseNodeModules,
  checkPackage,
  installRootEntryShims,
  KEEP_RELEASES,
  macOsLaunchAgentLabel,
  pruneOldReleases,
  quoteSystemdExecArg,
  quoteWindowsArg,
  RELEASE_DIRS,
  REQUIRED_FILES,
  SIGNET_ARCHIVE,
  waitServerHealthy,
};

const THIS_DIR = path.dirname(fileURLToPath(import.meta.url));
const DEPLOYMENT_CONFIG_RECEIPT = '.deployment-config';

function fail(message) {
  throw new Error(message);
}

export function detectBackend({ platform = process.platform, env = process.env } = {}) {
  if (platform === 'linux' && fs.existsSync('/run/systemd/system')) {
    const probe = runSystemctl(['show', '-p', 'Version', '--value'], env);
    if (probe.status === 0 && probe.stdout.trim()) return 'systemd';
  }
  return 'managed';
}

export function resolveInstalledBackend(rootDir, { platform = process.platform, env = process.env } = {}) {
  const config = loadInstanceConfig(rootDir);
  return readActiveRelease(rootDir)?.backend
    ?? (config.backend === 'auto' ? detectBackend({ platform, env }) : config.backend);
}

function createBackend(mode, { systemctlRunner = runSystemctl, autostartApi = null } = {}) {
  return mode === 'systemd'
    ? createSystemdBackend({ systemctlRunner })
    : createHostBackend({ autostartApi });
}

export function createRollbackStack() {
  /** @type {Array<() => void | Promise<void>>} */
  const actions = [];
  return {
    push(fn) { actions.push(fn); },
    async run() {
      while (actions.length) {
        const undo = actions.pop();
        try {
          await undo();
        } catch (error) {
          console.error(`[PiWeb] Rollback warning: ${error.message}`);
        }
      }
    },
  };
}

function acquireDeploymentLock(rootDir) {
  return acquirePidLock(resolveControlPaths(rootDir).deployLockFile, { rootDir }, {
    onBusy: () => fail('Another PiWeb deployment is in progress for this directory.'),
    onFailure: () => fail('Could not acquire deployment lock.'),
  });
}

function initializeInstanceLayout({ dataDir }) {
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
}

function deploymentConfigMatches(dir, fingerprint) {
  try { return fs.readFileSync(path.join(dir, DEPLOYMENT_CONFIG_RECEIPT), 'utf8').trim() === fingerprint; }
  catch { return false; }
}

export async function deployRelease({
  sourceDir = THIS_DIR,
  rootDir = null,
  env = process.env,
  nodeExec = process.execPath,
  otaBase = '',
  keepReleases = KEEP_RELEASES,
  skipPortCheck = false,
  allowRoot = false,
  waitHealthy = waitServerHealthy,
  npmInstaller = runNpmCi,
  autostartApi = null,
  writeRelease = writeActiveRelease,
  systemctlRunner = runSystemctl,
  onRestart = null,
  quiet = false,
  reuseInstalled = false,
} = {}) {
  const resolvedSource = path.resolve(sourceDir);
  const canonicalSource = canonicalizePath(resolvedSource);
  const { version: pkgVersion } = checkPackage(resolvedSource);

  const resolvedRoot = path.resolve(rootDir || resolveAppRoot(resolvedSource));
  fs.mkdirSync(resolvedRoot, { recursive: true, mode: 0o755 });
  const canonicalRoot = canonicalizePath(resolvedRoot);
  const uid = typeof process.getuid === 'function' ? process.getuid() : 0;
  if (process.platform !== 'win32') {
    for (const dir of [canonicalRoot, path.join(canonicalRoot, 'runtime'), path.join(canonicalRoot, 'releases')]) {
      if (fs.existsSync(dir) && !isPosixTrustedPath(dir, uid)) {
        fail(`Unsafe installation directory: ${dir}`);
      }
    }
  }

  const releaseDeployLock = acquireDeploymentLock(canonicalRoot);

  const rollback = createRollbackStack();
  let stage = null;
  let releaseDir = null;

  try {
    initializeConfigFile(canonicalRoot);
    const config = loadInstanceConfig(canonicalRoot);
    const { host: appHost, port: appPort, dataDir, paths, autostart } = config;
    if (appPort === 0) fail('Managed deployment requires a fixed port in piweb.config.json.');
    assertInstanceSchema(dataDir);
    const previousActive = readActiveRelease(canonicalRoot);
    const mode = config.backend === 'auto'
      ? previousActive?.backend ?? detectBackend({ env })
      : config.backend;
    if (previousActive?.backend && previousActive.backend !== mode) {
      fail('Run deploy.mjs --uninstall before changing the installed backend.');
    }
    const serviceBackend = createBackend(mode, { systemctlRunner, autostartApi });
    serviceBackend.validateEnvironment({ allowRoot });
    const oldTarget = previousActive?.rel || '';
    if (otaBase && oldTarget !== otaBase) {
      fail(`Installed release changed while update was preparing (expected ${otaBase}, found ${oldTarget || 'none'}).`);
    }

    initializeInstanceLayout(config);

    const inspected = serviceBackend.inspect({ rootDir: canonicalRoot, env, paths });
    const firstInstall = !previousActive && !inspected.wasActive;
    if (firstInstall && !skipPortCheck) {
      await checkPortFree(appHost, appPort);
    }

    const nodeDigest = sha256File(nodeExec);
    const reuseDependencies = previousActive && canReuseNodeModules(previousActive.dir, resolvedSource, nodeDigest, { uid });
    const configFingerprint = process.platform === 'win32' && mode === 'managed'
      ? crypto.createHash('sha256').update(JSON.stringify([config, path.resolve(nodeExec)])).digest('hex')
      : null;
    if (reuseInstalled && !otaBase && !onRestart && reuseDependencies && configFingerprint &&
        previousActive.backend === 'managed' && 'startInstalled' in serviceBackend &&
        deploymentConfigMatches(previousActive.dir, configFingerprint) &&
        releaseMatchesSource(canonicalSource, previousActive.dir)) {
      const action = await serviceBackend.startInstalled({
        rootDir:canonicalRoot, config, nodeExec, env, active:previousActive, pkgVersion, waitHealthy, inspected,
      });
      if (action) {
        if (!quiet) await serviceBackend.printDeploySummary({
          rootDir:canonicalRoot, env, paths, appHost, appPort, pkgVersion, releaseId:path.basename(previousActive.rel), autostart, action,
        });
        return {release:previousActive.rel, version:pkgVersion, rootDir:canonicalRoot, mode, pruned:[]};
      }
    }

    stage = await mkdtemp(path.join(canonicalRoot, '.piweb-deploy-'));
    let npmSourceDir;
    if (reuseDependencies) {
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
    if (configFingerprint) await writeFile(path.join(releaseDir, DEPLOYMENT_CONFIG_RECEIPT), `${configFingerprint}\n`, 'utf8');

    const lockBefore = readInstanceLock(dataDir);
    const baselinePid = lockBefore?.alive ? lockBefore.pid : null;

    if (onRestart) await onRestart();
    const clearRestart = baselinePid ? markRuntimeRestart(paths,
      otaBase || (lockBefore.appVersion && lockBefore.appVersion !== pkgVersion) ? 'upgrade' : 'manual', releaseDir) : null;
    if (clearRestart) rollback.push(clearRestart);
    await serviceBackend.activate({
      rootDir: canonicalRoot,
      releaseDir,
      releaseRel,
      nodeExec,
      env,
      appHost,
      appPort,
      dataDir,
      paths,
      pkgVersion,
      baselinePid,
      previousActive,
      writeRelease,
      waitHealthy,
      inspected,
      autostart,
      quiet,
    }, rollback);

    if (canonicalRoot !== canonicalSource) {
      installRootEntryShims(canonicalRoot);
    }

    const pruned = await pruneOldReleases(canonicalRoot, { activeRel: releaseRel, keep: keepReleases });

    if (!quiet) {
      await serviceBackend.printDeploySummary({
        rootDir: canonicalRoot,
        env,
        paths,
        appHost,
        appPort,
        pkgVersion,
        releaseId,
        autostart,
      });
    }

    return { release: releaseRel, version: pkgVersion, rootDir: canonicalRoot, mode, pruned };
  } catch (error) {
    await rollback.run();
    if (releaseDir) await removeDirWithRetries(releaseDir);
    throw error;
  } finally {
    if (stage) await removeDirWithRetries(stage);
    releaseDeployLock();
  }
}

export async function stopService({ rootDir = THIS_DIR, env = process.env, systemctlRunner = runSystemctl } = {}) {
  const root = resolveAppRoot(rootDir);
  const mode = resolveInstalledBackend(root, { env });
  const config = loadInstanceConfig(root);
  return createBackend(mode, { systemctlRunner }).stop({ rootDir: root, env, config });
}

export async function restartService({ rootDir = THIS_DIR, env = process.env, nodeExec = process.execPath, systemctlRunner = runSystemctl } = {}) {
  const root = resolveAppRoot(rootDir);
  const mode = resolveInstalledBackend(root, { env });
  const config = loadInstanceConfig(root);
  const clearRestart = markRuntimeRestart(config.paths, 'manual');
  try { return await createBackend(mode, { systemctlRunner }).restart({ rootDir: root, env, config, nodeExec }); }
  catch (error) { clearRestart(); throw error; }
}

export async function uninstallService({ rootDir = THIS_DIR, env = process.env, systemctlRunner = runSystemctl } = {}) {
  const root = resolveAppRoot(rootDir);
  const releaseLock = acquireDeploymentLock(root);
  try {
    const mode = resolveInstalledBackend(root, { env });
    const config = loadInstanceConfig(root);
    await createBackend(mode, { systemctlRunner }).uninstall({ rootDir: root, env, config });
    const active = readActiveRelease(root);
    if (active) writeActiveRelease(root, active.rel, { backend: null });
  } finally {
    releaseLock();
  }
}

export function statusService({ rootDir = THIS_DIR, env = process.env, systemctlRunner = runSystemctl } = {}) {
  const root = resolveAppRoot(rootDir);
  const mode = resolveInstalledBackend(root, { env });
  const config = loadInstanceConfig(root);
  const active = readActiveRelease(root);
  const lock = readInstanceLock(config.dataDir);
  return createBackend(mode, { systemctlRunner }).status({ rootDir: root, env, config, active, lock });
}

function usage() {
  console.log([
    'Usage: node deploy.mjs [--deploy | --status | --restart | --stop | --uninstall | --check-package | --recovery-code]',
    'Edit piweb.config.json to configure this installation.',
  ].join('\n'));
}

if (isEntrypoint(import.meta.url)) {
  (async () => {
    const [action, ...extra] = process.argv.slice(2);
    if (extra.length) fail('Expected one action. Configure PiWeb in piweb.config.json.');
    const rootDir = resolveAppRoot(THIS_DIR);
    if (action === '--help' || action === '-h') { usage(); return; }
    if (action === '--check-package') { checkPackage(THIS_DIR); return; }
    if (action === '--recovery-code') {
      const {generateRecoveryCode} = await import('node-signet');
      const {paths} = loadInstanceConfig(rootDir);
      console.log(generateRecoveryCode(paths.siteAuthDb));
      return;
    }
    if (action === '--status') { statusService({ rootDir }); return; }
    if (action === '--stop') { await stopService({ rootDir }); return; }
    if (action === '--restart') { await restartService({ rootDir }); return; }
    if (action === '--uninstall') { await uninstallService({ rootDir }); return; }
    if (action !== undefined && action !== '--deploy') fail(`Unknown option: ${action}. Configure PiWeb in piweb.config.json.`);
    await deployRelease({ sourceDir: THIS_DIR, rootDir, reuseInstalled: action === undefined });
  })().catch(error => {
    console.error(`PiWeb: ${error.message}`);
    process.exit(1);
  });
}
