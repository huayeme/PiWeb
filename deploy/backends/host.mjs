import crypto from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { mkdir } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { readActiveRelease, readInstanceLock, rootServiceId, writeActiveRelease } from '../../core/instance-config.mjs';
import { sameFilesystemPath } from '../../core/instance-paths.mjs';
import { writeTextFileAtomic } from '../../core/json-store.mjs';
import { checkPortFree, connectHostFor, waitProcessGone } from '../health.mjs';
import { quoteWindowsArg } from '../package-release.mjs';
import { readHostLock } from '../service-host.mjs';
import { deploymentSetupLine, setupCodeFromHostLog } from '../setup-output.mjs';

const WINDOWS_RUN_KEY = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run';

function fail(message) {
  throw new Error(message);
}

async function writeNonceAtomic(nonceFile) {
  await mkdir(path.dirname(nonceFile), { recursive: true, mode: 0o700 });
  writeTextFileAtomic(nonceFile, `${crypto.randomUUID()}\n`, { mode: 0o600 });
}

export function buildWindowsAutostartScript({ nodeExec, hostScript, rootDir }) {
  const psQuote = value => `'${String(value).replaceAll("'", "''")}'`;
  const argsLine = quoteWindowsArg(hostScript);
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

async function spawnHostProcess({ nodeExec, hostScript, rootDir, env }) {
  const hostChild = spawn(nodeExec, [hostScript], {
    cwd: rootDir,
    env,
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

async function stopHostIfAlive(paths) {
  const hostLock = readHostLock(paths.hostLockFile);
  if (!hostLock?.alive) return true;
  await writeNonceAtomic(paths.stopNonceFile);
  return waitProcessGone(() => Boolean(readHostLock(paths.hostLockFile)?.alive));
}

export function createHostBackend({ autostartApi = null } = {}) {
  return {
    mode: 'managed',

    validateEnvironment() {},

    inspect({ paths }) {
      const hostLock = readHostLock(paths.hostLockFile);
      return { wasActive: Boolean(hostLock?.alive), hostLock };
    },

    async startInstalled({rootDir, config, nodeExec, env, active, pkgVersion, waitHealthy, inspected}) {
      const {host, port, dataDir, paths} = config;
      const hostScript = path.join(active.dir, 'deploy', 'service-host.mjs');
      const lock = readInstanceLock(dataDir);
      const {hostLock, wasActive} = inspected;
      if (wasActive && (!hostLock.hostScript || !sameFilesystemPath(hostLock.hostScript, hostScript))) return null;
      if (lock?.alive && (!wasActive || !lock.appDir || !sameFilesystemPath(lock.appDir, active.dir))) return null;

      let spawned = false;
      try {
        if (!wasActive) {
          await checkPortFree(host, port);
          await spawnHostProcess({nodeExec, hostScript, rootDir, env});
          spawned = true;
        }
        const healthy = await waitHealthy({host, port, dataDir, expectedVersion:pkgVersion,
          expectedAppDir:active.dir, intervalMs:100});
        if (!healthy) fail('The installed PiWeb release did not pass its local HTTP check. See the service log or use --deploy to reinstall.');
        return lock?.alive ? 'already running' : 'started';
      } catch (error) {
        if (spawned) await stopHostIfAlive(paths).catch(() => {});
        throw error;
      }
    },

    async activate({
      rootDir,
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
    }, rollback) {
      const { wasActive, hostLock } = inspected;
      const nextHostScript = path.join(releaseDir, 'deploy', 'service-host.mjs');
      const winRunName = windowsRunName(rootDir);
      const macPlistFile = macOsLaunchAgentPath(rootDir, env);
      const regApi = autostartApi || {
        read: () => readWindowsAutostart(winRunName),
        write: cmd => writeWindowsAutostart(winRunName, cmd),
        remove: () => deleteWindowsAutostart(winRunName),
      };

      if (wasActive && previousActive) {
        rollback.push(async () => {
          const failedLock = readInstanceLock(dataDir);
          const prevHostScript = path.join(previousActive.dir, 'deploy', 'service-host.mjs');
          const currentHost = readHostLock(paths.hostLockFile);
          if (currentHost?.alive && currentHost.hostScript && sameFilesystemPath(currentHost.hostScript, prevHostScript)) {
            await writeNonceAtomic(paths.restartNonceFile);
          } else {
            if (currentHost?.alive) {
              await stopHostIfAlive(paths).catch(() => {});
            }
            await spawnHostProcess({ nodeExec, hostScript: prevHostScript, rootDir, env });
          }
          const healthy = await waitHealthy({
            host: appHost,
            port: appPort,
            dataDir,
            previousPid: failedLock?.alive ? failedLock.pid : null,
          });
          if (!healthy) fail('Previous release failed its local HTTP check.');
          if (!quiet) console.error('PiWeb: previous release restored.');
        });
      }

      const needsHostReplacement = Boolean(hostLock?.alive &&
        (!hostLock.hostScript || !sameFilesystemPath(hostLock.hostScript, nextHostScript)));
      if (needsHostReplacement) {
        const gone = await stopHostIfAlive(paths);
        if (!gone) fail(`Existing PiWeb host (PID ${hostLock.pid}) did not stop in time.`);
      }

      rollback.push(() => {
        try { writeActiveRelease(rootDir, previousActive?.rel ?? null, { backend: previousActive?.backend ?? undefined }); } catch {}
      });
      writeRelease(rootDir, releaseRel, { backend: 'managed' });

      if (process.platform === 'win32') {
        const previousAutostart = regApi.read();
        let previousAutostartScript = null;
        try { previousAutostartScript = fs.readFileSync(paths.autostartScriptFile, 'utf8'); } catch {}
        rollback.push(() => {
          if (previousAutostartScript !== null) {
            writeTextFileAtomic(paths.autostartScriptFile, previousAutostartScript, { mode: 0o600 });
          } else {
            fs.rmSync(paths.autostartScriptFile, { force: true });
          }
          if (previousAutostart !== null) regApi.write(previousAutostart);
          else regApi.remove();
        });
        if (autostart) {
          const scriptContent = buildWindowsAutostartScript({ nodeExec, hostScript: nextHostScript, rootDir });
          writeTextFileAtomic(paths.autostartScriptFile, scriptContent, { mode: 0o600 });
          regApi.write(buildWindowsAutostartCommand({ scriptPath: paths.autostartScriptFile }));
        } else if (previousAutostart !== null || previousAutostartScript !== null) {
          regApi.remove();
          fs.rmSync(paths.autostartScriptFile, { force: true });
        }
      } else if (process.platform === 'darwin') {
        let previousPlistContent = null;
        try { previousPlistContent = fs.readFileSync(macPlistFile, 'utf8'); } catch {}
        rollback.push(() => {
          if (previousPlistContent !== null) writeTextFileAtomic(macPlistFile, previousPlistContent, { mode: 0o644 });
          else fs.rmSync(macPlistFile, { force: true });
        });
        if (autostart) {
          writeTextFileAtomic(macPlistFile, buildMacOsLaunchAgentPlist({
            label: macOsLaunchAgentLabel(rootDir),
            nodeExec,
            hostScript: nextHostScript,
            rootDir,
          }), { mode: 0o644 });
        } else if (previousPlistContent !== null) {
          fs.rmSync(macPlistFile, { force: true });
        }
      }

      rollback.push(async () => {
        if (!wasActive || needsHostReplacement) {
          await stopHostIfAlive(paths).catch(() => {});
        }
      });
      if (hostLock?.alive && !needsHostReplacement) {
        await writeNonceAtomic(paths.restartNonceFile);
      } else {
        await spawnHostProcess({ nodeExec, hostScript: nextHostScript, rootDir, env });
      }

      const healthy = await waitHealthy({
        host: appHost,
        port: appPort,
        dataDir,
        expectedVersion: pkgVersion,
        previousPid: baselinePid,
      });
      if (!healthy) fail(`PiWeb v${pkgVersion} did not pass local HTTP check after startup.`);
    },

    async stop({ rootDir, config }) {
      const hostLock = readHostLock(config.paths.hostLockFile);
      if (hostLock?.alive) {
        const gone = await stopHostIfAlive(config.paths);
        if (!gone) fail(`Failed to stop PiWeb host (PID ${hostLock.pid}) within timeout.`);
      }
      console.log(`PiWeb stopped (${rootDir}).`);
    },

    async restart({ rootDir, config, env, nodeExec }) {
      const hostLock = readHostLock(config.paths.hostLockFile);
      if (hostLock?.alive) {
        await writeNonceAtomic(config.paths.restartNonceFile);
        console.log(`PiWeb restart signaled (${rootDir}).`);
        return;
      }
      const active = readActiveRelease(rootDir);
      const hostScript = path.join(active?.dir || rootDir, 'deploy', 'service-host.mjs');
      await spawnHostProcess({ nodeExec, hostScript, rootDir, env });
      console.log(`PiWeb started (${rootDir}).`);
    },

    async uninstall({ rootDir, config, env }) {
      await this.stop({ rootDir, config });
      if (process.platform === 'win32') {
        const name = windowsRunName(rootDir);
        deleteWindowsAutostart(name);
        fs.rmSync(config.paths.autostartScriptFile, { force: true });
        console.log(`Removed Windows autostart entry ${name}. Data preserved in ${config.dataDir}.`);
        return;
      }
      if (process.platform === 'darwin') {
        const plistFile = macOsLaunchAgentPath(rootDir, env);
        spawnSync('launchctl', ['unload', plistFile], { encoding: 'utf8' });
        fs.rmSync(plistFile, { force: true });
        console.log(`Removed macOS LaunchAgent ${macOsLaunchAgentLabel(rootDir)}. Data preserved in ${config.dataDir}.`);
        return;
      }
      console.log(`PiWeb service stopped. Data preserved in ${config.dataDir}.`);
    },

    status({ rootDir, config, active, lock }) {
      const hostLock = readHostLock(config.paths.hostLockFile);
      const running = Boolean(lock?.alive || hostLock?.alive);
      console.log(`Root: ${rootDir}`);
      console.log('Mode: persistent background host');
      console.log(`Release: ${active?.rel || '(source checkout)'}`);
      console.log(`Status: ${running ? `running (PID ${lock?.pid ?? hostLock?.pid ?? 'unknown'}, v${lock?.appVersion || '?'})` : 'stopped'}`);
      console.log(`URL: http://${connectHostFor(config.host)}:${config.port}`);
      console.log(`Logs: ${config.paths.serviceLogFile}`);
      return { root: rootDir, mode: 'managed', active: active?.rel || null, running, pid: lock?.pid ?? null, version: lock?.appVersion ?? null };
    },

    async printDeploySummary({ rootDir, paths, appHost, appPort, pkgVersion, releaseId, autostart, action = 'deployed' }) {
      const setupLine = await deploymentSetupLine({
        host:appHost, port:appPort, dataDir:paths.dataDir,
        readCode:pid => setupCodeFromHostLog(paths.serviceLogFile, pid),
      });
      const autostartInfo = autostart && process.platform === 'win32'
        ? ` (autostart: ${windowsRunName(rootDir)})`
        : autostart && process.platform === 'darwin'
          ? ` (LaunchAgent: ${macOsLaunchAgentLabel(rootDir)})`
          : '';
      console.log(`\nPiWeb v${pkgVersion} ${action} at ${rootDir} (${releaseId})`);
      console.log(`URL: http://${connectHostFor(appHost)}:${appPort}`);
      if (setupLine) console.log(setupLine);
      console.log(`Service: persistent background host${autostartInfo}`);
      console.log(`Logs: ${paths.serviceLogFile}`);
    },
  };
}
