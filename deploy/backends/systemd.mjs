import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { readInstanceLock, rootServiceId, writeActiveRelease } from '../../core/instance-config.mjs';
import { writeTextFileAtomic } from '../../core/json-store.mjs';
import { connectHostFor } from '../health.mjs';
import { deploymentSetupLine, setupCodeFromLog } from '../setup-output.mjs';

const UNIT_MARKER = '# Managed by PiWeb deploy';

function fail(message) {
  throw new Error(message);
}

export function systemdUnitName(rootDir) {
  return `piweb-${rootServiceId(rootDir)}.service`;
}

export function systemdUnitDir(env = process.env) {
  const xdg = env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config');
  return path.join(xdg, 'systemd', 'user');
}

export function runSystemctl(args, env = process.env) {
  return spawnSync('systemctl', ['--user', ...args], {
    encoding: 'utf8',
    env,
    windowsHide: true,
  });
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

export function buildSystemdUnit({ rootDir, nodeBin }) {
  const selectRelease = [
    'const fs = require("node:fs");',
    'const { release } = JSON.parse(fs.readFileSync("current.json", "utf8"));',
    'if (typeof release !== "string" || !/^releases\\/release\\.[A-Za-z0-9._-]+$/.test(release) || release.includes("..")) process.exit(1);',
    'process.stdout.write(release);',
  ].join(' ');
  const launch = `release=$("$1" -e '${selectRelease}') && exec /usr/bin/bash "$release/deploy/systemd-exec.sh" "$release/node" "$release/server.mjs"`;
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
    'Delegate=memory',
    'OOMPolicy=stop',
    `ExecStart=:/usr/bin/bash -c ${quoteSystemdExecArg(launch)} piweb ${quoteSystemdExecArg(path.join(nodeBin, "node"))}`,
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

export function createSystemdBackend({ systemctlRunner = runSystemctl } = {}) {
  return {
    mode: 'systemd',

    validateEnvironment({ allowRoot = false } = {}) {
      if (!allowRoot && typeof process.getuid === 'function' && process.getuid() === 0) {
        fail('Run as a normal user (do not use sudo or root).');
      }
    },

    inspect({ rootDir, env }) {
      const unitName = systemdUnitName(rootDir);
      const unitDir = systemdUnitDir(env);
      const unitFile = path.join(unitDir, unitName);
      const fragRes = systemctlRunner(['show', '-p', 'FragmentPath', '--value', unitName], env);
      const fragment = fragRes.status === 0 ? fragRes.stdout.trim() : '';
      let previousUnitContent = null;
      if (fragment) {
        let managed = false;
        try {
          const text = fs.readFileSync(fragment, 'utf8');
          managed = fragment === unitFile && !fs.lstatSync(fragment).isSymbolicLink() && text.includes(UNIT_MARKER);
          previousUnitContent = text;
        } catch {}
        if (!managed) fail(`An unmanaged ${unitName} already exists: ${fragment}`);
      }
      const wasActive = systemctlRunner(['is-active', '--quiet', unitName], env).status === 0;
      const wasEnabled = systemctlRunner(['is-enabled', '--quiet', unitName], env).status === 0;
      return { unitName, unitDir, unitFile, previousUnitContent, wasActive, wasEnabled };
    },

    async activate({
      rootDir,
      releaseRel,
      nodeExec,
      env,
      appHost,
      appPort,
      dataDir,
      pkgVersion,
      baselinePid,
      previousActive,
      writeRelease,
      waitHealthy,
      inspected,
      autostart,
      quiet,
    }, rollback) {
      const { unitName, unitDir, unitFile, previousUnitContent, wasActive, wasEnabled } = inspected;

      if (wasActive && previousActive) {
        rollback.push(async () => {
          const failedLock = readInstanceLock(dataDir);
          systemctlRunner(['reset-failed', unitName], env);
          const started = systemctlRunner(['start', unitName], env);
          if (started.status !== 0) fail(`Previous release failed to start: ${started.stderr}`);
          const healthy = await waitHealthy({
            host: appHost,
            port: appPort,
            dataDir,
            previousPid: failedLock?.alive ? failedLock.pid : null,
            extraCheck: async () => systemctlRunner(['is-active', '--quiet', unitName], env).status === 0,
          });
          if (!healthy) fail('Previous release failed its local HTTP check.');
          if (!quiet) console.error('PiWeb: previous release restored.');
        });
      }

      if (wasActive) {
        const stopRes = systemctlRunner(['stop', unitName], env);
        if (stopRes.status !== 0) fail(`Failed to stop ${unitName}: ${stopRes.stderr}`);
      }

      rollback.push(() => {
        try { writeActiveRelease(rootDir, previousActive?.rel ?? null, { backend: previousActive?.backend ?? undefined }); } catch {}
      });
      writeRelease(rootDir, releaseRel, { backend: 'systemd' });

      rollback.push(() => {
        if (previousUnitContent !== null) writeTextFileAtomic(unitFile, previousUnitContent, { mode: 0o644 });
        else fs.rmSync(unitFile, { force: true });
        systemctlRunner(['daemon-reload'], env);
      });
      fs.mkdirSync(unitDir, { recursive: true, mode: 0o755 });
      writeTextFileAtomic(unitFile, buildSystemdUnit({ rootDir, nodeBin: path.dirname(nodeExec) }), { mode: 0o644 });
      const reloadRes = systemctlRunner(['daemon-reload'], env);
      if (reloadRes.status !== 0) fail(`systemctl --user daemon-reload failed: ${reloadRes.stderr}`);

      rollback.push(() => {
        systemctlRunner(['stop', unitName], env);
      });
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

      if (autostart !== wasEnabled) {
        rollback.push(() => {
          systemctlRunner([wasEnabled ? 'enable' : 'disable', unitName], env);
        });
        const action = autostart ? 'enable' : 'disable';
        const result = systemctlRunner([action, unitName], env);
        if (result.status !== 0) fail(`Failed to ${action} ${unitName}: ${result.stderr}`);
      }
    },

    async stop({ rootDir, env }) {
      const unitName = systemdUnitName(rootDir);
      const res = systemctlRunner(['stop', unitName], env);
      if (res.status !== 0) fail(`Failed to stop ${unitName}: ${res.stderr}`);
      console.log(`PiWeb stopped (${unitName}).`);
    },

    async restart({ rootDir, env }) {
      const unitName = systemdUnitName(rootDir);
      const res = systemctlRunner(['restart', unitName], env);
      if (res.status !== 0) fail(`Failed to restart ${unitName}: ${res.stderr}`);
      console.log(`PiWeb restarted (${unitName}).`);
    },

    async uninstall({ rootDir, env, config }) {
      const unitName = systemdUnitName(rootDir);
      const unitFile = path.join(systemdUnitDir(env), unitName);
      await this.stop({ rootDir, env });
      systemctlRunner(['disable', unitName], env);
      fs.rmSync(unitFile, { force: true });
      systemctlRunner(['daemon-reload'], env);
      console.log(`Removed user systemd unit ${unitName}. Data preserved in ${config.dataDir}.`);
    },

    status({ rootDir, env, config, active, lock }) {
      const unitName = systemdUnitName(rootDir);
      const running = systemctlRunner(['is-active', '--quiet', unitName], env).status === 0;
      console.log(`Root: ${rootDir}`);
      console.log(`Mode: systemd --user (${unitName})`);
      console.log(`Release: ${active?.rel || '(source checkout)'}`);
      console.log(`Status: ${running ? `running (PID ${lock?.pid ?? 'unknown'}, v${lock?.appVersion || '?'})` : 'stopped'}`);
      console.log(`URL: http://${connectHostFor(config.host)}:${config.port}`);
      console.log(`Logs: journalctl --user -u ${unitName} -o cat -n 50`);
      return { root: rootDir, mode: 'systemd', active: active?.rel || null, running, pid: lock?.pid ?? null, version: lock?.appVersion ?? null };
    },

    async printDeploySummary({ rootDir, env, paths, appHost, appPort, pkgVersion, releaseId }) {
      const unitName = systemdUnitName(rootDir);
      const setupLine = await deploymentSetupLine({
        host:appHost, port:appPort, dataDir:paths.dataDir,
        readCode(pid) {
          const result = systemctlRunner(['show', '--property=InvocationID', '--value', unitName], env);
          const invocation = result.stdout?.trim();
          if (result.status !== 0 || !/^[a-f0-9]{32}$/i.test(invocation)) return null;
          const journal = spawnSync('journalctl', [
            '--user', '--unit', unitName, '--no-pager', '--output=cat',
            `_SYSTEMD_INVOCATION_ID=${invocation}`, `_PID=${pid}`,
          ], {encoding:'utf8', env, timeout:2000});
          return journal.status === 0 ? setupCodeFromLog(journal.stdout) : null;
        },
      });
      console.log(`\nPiWeb v${pkgVersion} deployed at ${rootDir} (${releaseId})`);
      console.log(`URL: http://${connectHostFor(appHost)}:${appPort}`);
      if (setupLine) console.log(setupLine);
      console.log(`Service: ${unitName} (systemd --user)`);
      console.log(`Logs: journalctl --user -u ${unitName} -o cat -n 50`);
      console.log(`Nginx HTTPS template: ${rootDir}/current/deploy/nginx.conf`);
      const user = env.USER || os.userInfo().username;
      const linger = spawnSync('loginctl', ['show-user', user, '-p', 'Linger', '--value'], { encoding: 'utf8' });
      if (linger.status === 0 && linger.stdout.trim() !== 'yes') {
        console.log(`Tip: enable boot/post-logout persistence with: loginctl enable-linger ${user}`);
      }
    },
  };
}
