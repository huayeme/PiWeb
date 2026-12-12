import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import fs, {
  existsSync,
  mkdtempSync,
  mkdirSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path, { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { loadInstanceConfig, readActiveRelease } from '../core/instance-config.mjs';
import { WRITABLE_SUBDIRS } from '../core/instance-paths.mjs';
import {
  buildMacOsLaunchAgentPlist,
  buildRootDeployShShim,
  buildSystemdUnit,
  buildWindowsAutostartCommand,
  buildWindowsAutostartScript,
  buildWindowsCmdInvocation,
  checkPackage,
  createRollbackStack,
  deployRelease,
  pruneOldReleases,
  quoteWindowsArg,
  RELEASE_DIRS,
  REQUIRED_FILES,
  resolveInstalledBackend,
  statusService,
  stopService,
} from '../deploy.mjs';
import { readHostLock } from '../deploy/service-host.mjs';

function makeTempDir(t) {
  const dir = mkdtempSync(join(tmpdir(), 'piweb-deploy-test-'));
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));
  return dir;
}

test('deployment entry scripts still run when opened through an installation link', t => {
  const dir = makeTempDir(t);
  const source = fileURLToPath(new URL('..', import.meta.url));
  const link = join(dir, 'PiWeb link');
  symlinkSync(source, link, process.platform === 'win32' ? 'junction' : 'dir');
  for (const [file, status, message] of [
    ['deploy.mjs', 0, /Usage: node deploy/],
    ['deploy/service-host.mjs', 1, /Configure PiWeb/],
    ['features/updates/updater.mjs', 1, /Missing required update tag/],
  ]) {
    const run = spawnSync(process.execPath, [join(link, file), '--help'], {
      cwd: dir, encoding: 'utf8', timeout: 5000, windowsHide: true,
    });
    assert.equal(run.status, status, file);
    assert.match(run.stdout + run.stderr, message, file);
  }
});

function writeConfig(root, values) {
  mkdirSync(root, { recursive: true });
  writeFileSync(join(root, 'piweb.config.json'), JSON.stringify(values));
}

function createFakeSource(dir, version = '0.2.0', transitive = '1.0.0') {
  for (const sub of RELEASE_DIRS) {
    mkdirSync(join(dir, sub), { recursive: true });
  }
  const manifest = { name: 'PiWeb', version, dependencies: { fixture: '1.0.0' } };
  writeFileSync(join(dir, 'package.json'), JSON.stringify(manifest));
  writeFileSync(join(dir, 'package-lock.json'), JSON.stringify({
    ...manifest,
    lockfileVersion: 3,
    packages: {
      '': manifest,
      'node_modules/fixture': { version: '1.0.0' },
      'node_modules/transitive': { version: transitive },
    },
  }));
  writeFileSync(join(dir, 'server.mjs'), `// ${version}\n`);
  fs.cpSync(new URL('../core', import.meta.url), join(dir, 'core'), { recursive: true });
  fs.cpSync(new URL('../deploy', import.meta.url), join(dir, 'deploy'), { recursive: true });
  writeFileSync(join(dir, 'deploy.mjs'), readFileSync(new URL('../deploy.mjs', import.meta.url)));
  writeFileSync(join(dir, 'deploy.cmd'), '@echo off\n');
  writeFileSync(join(dir, 'deploy.sh'), '#!/usr/bin/env bash\n');
  writeFileSync(join(dir, 'piweb.config.example.json'), '{}\n');
  writeFileSync(join(dir, 'vendor/node-signet-1.0.0.tgz'), 'fixture-signet-tarball\n');
  writeFileSync(join(dir, 'deploy/nginx.conf'), '# nginx\n');
  writeFileSync(join(dir, 'deploy/systemd-exec.sh'), ':\n');
  // Dummy service-host that exits immediately when spawned directly while still exporting readHostLock.
  writeFileSync(join(dir, 'deploy/service-host.mjs'), 'export function readHostLock() { return null; }\n');
}

test('checkPackage verifies all required unified deploy files and version sync', t => {
  const dir = makeTempDir(t);
  createFakeSource(dir, '0.2.0');
  assert.equal(checkPackage(dir).version, '0.2.0');

  for (const file of REQUIRED_FILES) {
    const full = join(dir, file);
    const saved = readFileSync(full);
    rmSync(full);
    assert.throws(() => checkPackage(dir), new RegExp(`Incomplete release: ${file.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} is missing`));
    writeFileSync(full, saved);
  }
});

test('buildWindowsAutostartCommand stays well below 260-char Run limit and quotes args properly', () => {
  const scriptPath = "D:\\My Apps\\Pi'Web\\data\\run\\autostart.ps1";
  const cmd = buildWindowsAutostartCommand({ scriptPath });
  assert.ok(cmd.length < 260, `Run command too long (${cmd.length} chars): ${cmd}`);
  assert.ok(cmd.includes('-W Hidden'));
  assert.ok(cmd.includes('-EP Bypass'));
  assert.ok(cmd.includes(`-File "${scriptPath}"`));

  assert.equal(quoteWindowsArg('plain'), 'plain');
  assert.equal(quoteWindowsArg('D:\\My Apps\\PiWeb'), '"D:\\My Apps\\PiWeb"');
  assert.equal(quoteWindowsArg('a "b" c\\'), '"a \\"b\\" c\\\\"');

  const ps1 = buildWindowsAutostartScript({
    nodeExec: 'C:\\Program Files\\nodejs\\node.exe',
    hostScript: "D:\\My Apps\\Pi'Web\\releases\\release.0.3.0\\deploy\\service-host.mjs",
    rootDir: "D:\\My Apps\\Pi'Web",
  });
  assert.ok(ps1.includes("System.Diagnostics.ProcessStartInfo"));
  assert.ok(ps1.includes('$psi.CreateNoWindow = $true'));
  assert.ok(ps1.includes("Pi''Web"));

  assert.throws(
    () => buildWindowsAutostartCommand({ scriptPath: `C:\\${'a'.repeat(230)}\\autostart.ps1` }),
    /260-character Run limit/
  );
});

test('buildWindowsCmdInvocation executes a .cmd inside a spaced directory with exact args on Windows', {
  skip: process.platform !== 'win32' ? 'Windows cmd.exe test only' : false,
  timeout: 10000,
}, t => {
  const tmp = makeTempDir(t);
  const binDir = join(tmp, 'My Node Bin');
  mkdirSync(binDir, { recursive: true });
  const outFile = join(tmp, 'cmd-out.txt');
  const fakeNpm = join(binDir, 'my npm.cmd');
  writeFileSync(fakeNpm, `@echo off\r\necho %*>"${outFile}"\r\n`);

  const args = buildWindowsCmdInvocation(fakeNpm, ['ci', '--omit=dev', '--no-audit', '--no-fund']);
  const res = spawnSync('cmd.exe', args, { encoding: 'utf8', windowsHide: true, windowsVerbatimArguments: true });
  assert.equal(res.status, 0, res.stderr || res.stdout);
  assert.equal(readFileSync(outFile, 'utf8').trim(), 'ci --omit=dev --no-audit --no-fund');
});

test('buildRootDeployShShim is POSIX-portable and prefers managed runtime Node >=22.19 over old system Node', () => {
  const shim = buildRootDeployShShim();
  assert.doesNotMatch(shim, /readlink -f/);
  assert.ok(shim.includes('cd -P --'));
  assert.ok(shim.includes('node_ok'));
  assert.ok(shim.indexOf('"$root"/runtime/node-*/bin') < shim.indexOf('command -v node'));
});

test('Windows autostart script actually executes via powershell.exe with spaces and quotes in paths', {
  skip: process.platform !== 'win32' ? 'Windows execution test only' : false,
  timeout: 15000,
}, async t => {
  const tmp = makeTempDir(t);
  const rootDir = join(tmp, "My PiWeb's App");
  const scriptDir = join(rootDir, 'data', 'run');
  const hostDir = join(rootDir, 'releases', 'release.0.3.0.12345678', 'deploy');
  mkdirSync(scriptDir, { recursive: true });
  mkdirSync(hostDir, { recursive: true });

  const outFile = join(rootDir, 'autostart-ran.json');
  const hostScript = join(hostDir, 'service-host.mjs');
  writeFileSync(hostScript, `
    import fs from 'node:fs';
    fs.writeFileSync(${JSON.stringify(outFile)}, JSON.stringify({
      argv: process.argv.slice(2),
      cwd: process.cwd(),
    }));
  `);

  const scriptPath = join(scriptDir, 'autostart.ps1');
  writeFileSync(scriptPath, buildWindowsAutostartScript({
    nodeExec: process.execPath,
    hostScript,
    rootDir,
  }));
  const runCommand = buildWindowsAutostartCommand({ scriptPath });
  assert.ok(runCommand.length <= 260, `Run value exceeds 260 chars: ${runCommand.length}`);

  // Execute verbatim (matching Windows Explorer CreateProcess for HKCU\...\Run).
  const execRes = spawnSync('cmd.exe', ['/d', '/c', runCommand], {
    encoding: 'utf8',
    windowsHide: true,
    windowsVerbatimArguments: true,
    timeout: 10000,
  });
  assert.equal(execRes.status, 0, execRes.stderr || execRes.stdout);

  const deadline = Date.now() + 8000;
  while (Date.now() < deadline && !existsSync(outFile)) {
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  assert.equal(existsSync(outFile), true, 'autostart.ps1 did not launch the Node process');
  const ran = JSON.parse(readFileSync(outFile, 'utf8'));
  assert.deepEqual(ran.argv, []);
  assert.equal(path.resolve(ran.cwd), path.resolve(rootDir));
});

test('buildSystemdUnit reads the active manifest at launch and quotes paths with spaces', () => {
  const rootDir = '/home/u/My PiWeb %1';
  const nodeBin = '/home/u/My PiWeb %1/runtime/bin';
  const unit = buildSystemdUnit({ rootDir, nodeBin });
  assert.ok(unit.includes('WorkingDirectory=/home/u/My PiWeb %%1'));
  assert.ok(unit.includes('Environment="PATH=/home/u/My PiWeb %%1/runtime/bin:/usr/local/bin:/usr/bin:/bin"'));
  assert.match(unit, /^ExecStart=:.*current\.json/m);
  assert.doesNotMatch(unit, /PIWEB_ROOT|\/current\//);
});

test('buildMacOsLaunchAgentPlist escapes XML special characters and preserves spaced paths', () => {
  const plist = buildMacOsLaunchAgentPlist({
    label: 'com.piweb.a1b2c3d4',
    nodeExec: '/usr/local/bin/node',
    hostScript: '/Users/a/My Apps & Tools/PiWeb/releases/release.0.3.0/deploy/service-host.mjs',
    rootDir: '/Users/a/My Apps & Tools/PiWeb',
  });
  assert.ok(plist.includes('<string>com.piweb.a1b2c3d4</string>'));
  assert.ok(plist.includes('<string>/Users/a/My Apps &amp; Tools/PiWeb</string>'));
  assert.ok(plist.includes('<key>RunAtLoad</key>'));
  assert.ok(plist.includes('<true/>'));
});

test('deployRelease (managed backend) installs shims at --root, reuses deps, rolls back autostart/pointer, and prunes old releases', async t => {
  const tmp = makeTempDir(t);
  const root = join(tmp, 'green root');
  const source = join(tmp, 'source');
  writeConfig(root, { backend: 'managed', autostart: true });
  createFakeSource(source, '0.2.0');

  let npmCalls = 0;
  const fakeNpmInstaller = async buildDir => {
    npmCalls++;
    mkdirSync(join(buildDir, 'node_modules', 'fixture'), { recursive: true });
    writeFileSync(join(buildDir, 'node_modules', 'fixture', 'package.json'), '{"name":"fixture","version":"1.0.0"}\n');
  };

  let savedAutostart = null;
  const autostartApi = {
    read: () => savedAutostart,
    write: value => { savedAutostart = value; },
    remove: () => { savedAutostart = null; },
  };

  // 1. Fresh deploy (v0.2.0) to separate --root
  const first = await deployRelease({
    sourceDir: source,
    rootDir: root,
    skipPortCheck: true,
    keepReleases: 2,
    autostartApi,
    npmInstaller: fakeNpmInstaller,
    waitHealthy: async () => true,
    quiet: true,
  });

  assert.equal(npmCalls, 1);
  assert.equal(readActiveRelease(root)?.rel, first.release);
  for (const sub of WRITABLE_SUBDIRS) {
    assert.ok(existsSync(join(root, 'data', sub)), `missing data/${sub}`);
  }
  assert.deepEqual(
    JSON.parse(readFileSync(join(root, 'piweb.config.json'), 'utf8')),
    { backend: 'managed', autostart: true }
  );
  assert.equal(readActiveRelease(root)?.backend, 'managed');

  // Stable root entry shims must exist in --root and work independently even after deleting source!
  for (const shim of ['deploy.mjs', 'deploy.cmd', 'deploy.sh']) {
    assert.equal(existsSync(join(root, shim)), true, `missing root shim ${shim}`);
  }
  if (process.platform === 'win32') {
    assert.ok(savedAutostart && savedAutostart.length < 260);
    assert.ok(existsSync(loadInstanceConfig(root).paths.autostartScriptFile));
    assert.ok(readFileSync(loadInstanceConfig(root).paths.autostartScriptFile, 'utf8').includes(path.basename(first.release)));
  }

  // 2. Upgrade to v0.3.0 with identical dependencies -> reuses node_modules without npm ci!
  createFakeSource(source, '0.3.0');
  const restarts = [];
  const second = await deployRelease({
    sourceDir: source,
    rootDir: root,
    otaBase: first.release,
    skipPortCheck: true,
    keepReleases: 2,
    autostartApi,
    npmInstaller: fakeNpmInstaller,
    waitHealthy: async () => true,
    onRestart: () => { restarts.push('0.3.0'); },
    quiet: true,
  });

  assert.equal(npmCalls, 1);
  assert.deepEqual(restarts, ['0.3.0']);
  assert.notEqual(second.release, first.release);
  assert.equal(readActiveRelease(root)?.rel, second.release);
  const autostartAfterSecond = savedAutostart;
  const autostartScriptAfterSecond = process.platform === 'win32'
    ? readFileSync(loadInstanceConfig(root).paths.autostartScriptFile, 'utf8')
    : null;

  // 3. Stale otaBase rejects concurrent upgrade.
  await assert.rejects(() => deployRelease({
    sourceDir: source,
    rootDir: root,
    otaBase: first.release,
    skipPortCheck: true,
    autostartApi,
    npmInstaller: fakeNpmInstaller,
    waitHealthy: async () => true,
    quiet: true,
  }), /Installed release changed/);

  // 4. Failed upgrade (v0.4.0 with changed dep) rolls back current.json, autostart.ps1, registry, and deletes broken dir.
  createFakeSource(source, '0.4.0', '2.0.0');
  await assert.rejects(() => deployRelease({
    sourceDir: source,
    rootDir: root,
    skipPortCheck: true,
    keepReleases: 2,
    autostartApi,
    npmInstaller: fakeNpmInstaller,
    waitHealthy: async () => false,
    quiet: true,
  }), /did not pass local HTTP check/);

  assert.equal(npmCalls, 2);
  assert.equal(readActiveRelease(root)?.rel, second.release);
  assert.equal(savedAutostart, autostartAfterSecond);
  if (process.platform === 'win32') {
    assert.equal(readFileSync(loadInstanceConfig(root).paths.autostartScriptFile, 'utf8'), autostartScriptAfterSecond);
  }
  assert.equal(fs.readdirSync(join(root, 'releases')).length, 2);

  // 5. Third successful release (v0.5.0) prunes oldest release when keepReleases = 2.
  const olderDate = new Date(Date.now() - 60_000);
  fs.utimesSync(join(root, first.release), olderDate, olderDate);
  createFakeSource(source, '0.5.0');
  const third = await deployRelease({
    sourceDir: source,
    rootDir: root,
    skipPortCheck: true,
    keepReleases: 2,
    autostartApi,
    npmInstaller: fakeNpmInstaller,
    waitHealthy: async () => true,
    quiet: true,
  });
  const remaining = fs.readdirSync(join(root, 'releases')).sort();
  assert.equal(remaining.length, 2);
  assert.ok(remaining.includes(path.basename(third.release)));
  assert.ok(!remaining.includes(path.basename(first.release)));

  // 6. Delete original source directory and verify root deploy.mjs shim works standalone!
  rmSync(source, { recursive: true, force: true });
  const statusRes = spawnSync(process.execPath, [join(root, 'deploy.mjs'), '--status'], {
    encoding: 'utf8',
    cwd: root,
    env: { ...process.env, PIWEB_DEPLOY_BACKEND: 'managed' },
  });
  assert.equal(statusRes.status, 0, statusRes.stderr);
  assert.ok(statusRes.stdout.includes(third.release), statusRes.stdout);
});

test('pruneOldReleases always preserves activeRel even if older', async t => {
  const root = makeTempDir(t);
  const rels = ['releases/release.0.1.0.11111111', 'releases/release.0.2.0.22222222', 'releases/release.0.3.0.33333333'];
  const now = Date.now();
  rels.forEach((rel, idx) => {
    const full = join(root, rel);
    mkdirSync(full, { recursive: true });
    const ts = new Date(now - (3 - idx) * 10_000);
    fs.utimesSync(full, ts, ts);
  });
  const removed = await pruneOldReleases(root, { activeRel: rels[0], keep: 2 });
  assert.deepEqual(removed, [rels[1]]);
  assert.equal(existsSync(join(root, rels[0])), true);
  assert.equal(existsSync(join(root, rels[2])), true);
});

test('systemd rollback restarts previously active service even if writeRelease fails right after stop', async t => {
  const tmp = makeTempDir(t);
  const root = join(tmp, 'green root');
  const source = join(tmp, 'source');
  const xdgConfig = join(tmp, 'xdg');
  writeConfig(root, { backend: 'systemd' });
  createFakeSource(source, '0.2.0');

  let active = false;
  let enabled = false;
  const calls = [];
  const fakeSystemctl = args => {
    calls.push(args[0]);
    if (args[0] === 'show') {
      const unitFile = join(xdgConfig, 'systemd', 'user', args.at(-1));
      return { status: 0, stdout: existsSync(unitFile) ? `${unitFile}\n` : '', stderr: '' };
    }
    if (args[0] === 'is-active') return { status: active ? 0 : 3, stdout: '', stderr: '' };
    if (args[0] === 'is-enabled') return { status: enabled ? 0 : 1, stdout: '', stderr: '' };
    if (args[0] === 'stop') { active = false; return { status: 0, stdout: '', stderr: '' }; }
    if (args[0] === 'start') { active = true; return { status: 0, stdout: '', stderr: '' }; }
    if (args[0] === 'enable') { enabled = true; return { status: 0, stdout: '', stderr: '' }; }
    if (args[0] === 'disable') { enabled = false; return { status: 0, stdout: '', stderr: '' }; }
    return { status: 0, stdout: '', stderr: '' };
  };

  const fakeNpmInstaller = async buildDir => {
    mkdirSync(join(buildDir, 'node_modules', 'fixture'), { recursive: true });
    writeFileSync(join(buildDir, 'node_modules', 'fixture', 'package.json'), '{"name":"fixture","version":"1.0.0"}\n');
  };

  const env = { ...process.env, XDG_CONFIG_HOME: xdgConfig };
  const first = await deployRelease({
    sourceDir: source,
    rootDir: root,
    env,
    allowRoot: true,
    skipPortCheck: true,
    npmInstaller: fakeNpmInstaller,
    systemctlRunner: fakeSystemctl,
    waitHealthy: async () => active,
    quiet: true,
  });
  assert.equal(active, true);

  // Now simulate writeRelease throwing RIGHT AFTER systemctl stop!
  calls.length = 0;
  createFakeSource(source, '0.3.0');
  await assert.rejects(() => deployRelease({
    sourceDir: source,
    rootDir: root,
    env,
    allowRoot: true,
    skipPortCheck: true,
    npmInstaller: fakeNpmInstaller,
    systemctlRunner: fakeSystemctl,
    writeRelease: () => { throw new Error('Simulated pointer failure'); },
    waitHealthy: async () => active,
    quiet: true,
  }), /Simulated pointer failure/);

  assert.equal(active, true, 'Original service must be restarted after pointer write failure');
  assert.ok(calls.includes('stop') && calls.includes('start'), `Expected stop then start, got: ${calls.join(', ')}`);
  assert.equal(readActiveRelease(root)?.rel, first.release);
});

test('managed upgrade replaces a running older service-host process with the new release host', { timeout: 15000 }, async t => {
  const tmp = makeTempDir(t);
  const root = join(tmp, 'managed-host-upgrade');
  const source = join(tmp, 'source');
  writeConfig(root, { backend: 'managed', autostart: false });
  createFakeSource(source, '0.2.0');
  // Use the real service-host.mjs and a tiny fake server.mjs that just stays alive until IPC shutdown.
  const realHostCode = readFileSync(new URL('../deploy/service-host.mjs', import.meta.url), 'utf8');
  const fakeServerCode = `
    const keep = setInterval(() => {}, 1000);
    process.on('message', msg => { if (msg?.type === 'piweb:shutdown') { clearInterval(keep); process.exit(0); } });
  `;
  const patchSource = version => {
    createFakeSource(source, version);
    writeFileSync(join(source, 'deploy/service-host.mjs'), realHostCode);
    writeFileSync(join(source, 'server.mjs'), fakeServerCode);
  };
  patchSource('0.2.0');

  const fakeNpmInstaller = async buildDir => {
    mkdirSync(join(buildDir, 'node_modules', 'fixture'), { recursive: true });
    writeFileSync(join(buildDir, 'node_modules', 'fixture', 'package.json'), '{"name":"fixture","version":"1.0.0"}\n');
  };

  t.after(async () => {
    try { await stopService({ rootDir: root }); } catch {}
  });

  const hostLockFile = loadInstanceConfig(root).paths.hostLockFile;
  const waitForHost = async expectedReleaseDir => {
    const deadline = Date.now() + 8000;
    while (Date.now() < deadline) {
      const lock = readHostLock(hostLockFile);
      if (lock?.alive && lock.hostScript && path.resolve(lock.hostScript).startsWith(path.resolve(expectedReleaseDir))) {
        return lock;
      }
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    return null;
  };

  const first = await deployRelease({
    sourceDir: source,
    rootDir: root,
    skipPortCheck: true,
    npmInstaller: fakeNpmInstaller,
    waitHealthy: async () => Boolean(await waitForHost(join(root, readActiveRelease(root).rel))),
    quiet: true,
  });
  const firstHost = await waitForHost(join(root, first.release));
  assert.ok(firstHost?.alive, 'first service-host should be running');

  patchSource('0.3.0');
  const second = await deployRelease({
    sourceDir: source,
    rootDir: root,
    skipPortCheck: true,
    npmInstaller: fakeNpmInstaller,
    waitHealthy: async () => Boolean(await waitForHost(join(root, readActiveRelease(root).rel))),
    quiet: true,
  });
  const secondHost = await waitForHost(join(root, second.release));
  assert.ok(secondHost?.alive, 'second service-host should be running');
  assert.notEqual(secondHost.pid, firstHost.pid, 'upgrade must replace old host PID with new release host');
  assert.ok(path.resolve(secondHost.hostScript).startsWith(path.resolve(join(root, second.release))));

  await stopService({ rootDir: root });
  assert.equal(Boolean(readHostLock(hostLockFile)?.alive), false);
});

const linuxOnly = process.platform === 'win32' ? { skip: 'Linux systemd deploy only' } : {};
test('deployRelease (systemd backend via deploy.sh) installs unit, restarts old service if pointer write fails, and rolls back cleanly', linuxOnly, async t => {
  const dir = makeTempDir(t);
  const root = join(dir, 'my green piweb');
  const bin = join(dir, 'fakebin');
  const state = join(dir, 'state');
  const xdgConfig = join(dir, 'xdg');
  const unitDir = join(xdgConfig, 'systemd', 'user');
  const source = join(dir, 'source');

  for (const p of [root, bin, state, unitDir]) mkdirSync(p, { recursive: true, mode: 0o755 });
  writeConfig(root, { backend: 'systemd' });
  createFakeSource(source, '0.2.0');
  writeFileSync(join(source, 'deploy.sh'), readFileSync(new URL('../deploy.sh', import.meta.url)), { mode: 0o755 });
  writeFileSync(join(source, 'deploy/service-host.mjs'), readFileSync(new URL('../deploy/service-host.mjs', import.meta.url)));

  const mock = `#!/usr/bin/env bash
set -eu
case \${0##*/} in
  systemctl)
    if [[ \${1:-} == --user ]]; then shift; fi
    sub=$1
    target=\${@: -1}
    case $sub in
      show)
        if [[ \${3:-} == Version ]]; then echo 255
        elif [[ -f "$UNIT_DIR/$target" ]]; then echo "$UNIT_DIR/$target"; fi ;;
      is-active) [[ -f "$STATE/active-$target" ]] ;;
      is-enabled) [[ -f "$STATE/enabled-$target" ]] ;;
      stop) rm -f -- "$STATE/active-$target" ;;
      reset-failed) : ;;
      start|restart)
        release=$(node -p 'JSON.parse(require("node:fs").readFileSync(process.argv[1], "utf8")).release' "$ROOT/current.json")
        cat "$ROOT/$release/server.mjs" >"$STATE/active-$target" ;;
      enable) touch "$STATE/enabled-$target" ;;
      disable) rm -f -- "$STATE/enabled-$target" ;;
      daemon-reload) : ;;
      *) exit 2 ;;
    esac ;;
  loginctl) echo yes ;;
  *) exit 2 ;;
esac
`;
  writeFileSync(join(bin, 'mock'), mock, { mode: 0o755 });
  for (const name of ['systemctl', 'loginctl']) symlinkSync('mock', join(bin, name));

  const resolvedRoot = realpathSync(root);
  const unitHash = crypto.createHash('sha256').update(resolvedRoot).digest('hex').slice(0, 8);
  const unitName = `piweb-${unitHash}.service`;
  const env = {
    ...process.env,
    PATH: `${bin}:${process.env.PATH || '/usr/local/bin:/usr/bin:/bin'}`,
    XDG_CONFIG_HOME: xdgConfig,
    ROOT: resolvedRoot,
    UNIT_DIR: unitDir,
    STATE: state,
  };

  let npmCalls = 0;
  const fakeNpmInstaller = async buildDir => {
    npmCalls++;
    mkdirSync(join(buildDir, 'node_modules', 'fixture'), { recursive: true });
    writeFileSync(join(buildDir, 'node_modules', 'fixture', 'package.json'), '{"name":"fixture","version":"1.0.0"}\n');
  };

  const first = await deployRelease({
    sourceDir: source,
    rootDir: resolvedRoot,
    env,
    allowRoot: true,
    skipPortCheck: true,
    npmInstaller: fakeNpmInstaller,
    waitHealthy: async ({ extraCheck }) => (extraCheck ? extraCheck() : true),
    quiet: true,
  });
  assert.equal(npmCalls, 1);

  const service = readFileSync(join(unitDir, unitName), 'utf8');
  assert.match(service, new RegExp(`^WorkingDirectory=${resolvedRoot.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'm'));
  assert.match(service, /^ExecStart=:.*current\.json/m);
  assert.ok(!service.includes(first.release));
  assert.match(service, /^Delegate=memory$/m);
  assert.doesNotMatch(service, /^User=/m);
  assert.equal(statSync(join(resolvedRoot, 'data')).mode & 0o777, 0o700);
  assert.equal(JSON.parse(readFileSync(join(resolvedRoot, 'current.json'), 'utf8')).release, readlinkSync(join(resolvedRoot, 'current')));
  assert.equal(JSON.parse(readFileSync(join(resolvedRoot, 'current.json'), 'utf8')).backend, 'systemd');

  // Verify deploy.sh --check-package works end-to-end.
  const checkRes = spawnSync('bash', [join(source, 'deploy.sh'), '--check-package'], { encoding: 'utf8', env });
  assert.equal(checkRes.status, 0, checkRes.stderr);

  // Regression test: if writeActiveRelease fails AFTER systemctl stop, rollback MUST restart the original service!
  createFakeSource(source, '0.2.5');
  await assert.rejects(() => deployRelease({
    sourceDir: source,
    rootDir: resolvedRoot,
    env,
    allowRoot: true,
    skipPortCheck: true,
    npmInstaller: fakeNpmInstaller,
    writeRelease: () => { throw new Error('Simulated pointer write failure'); },
    waitHealthy: async ({ extraCheck }) => (extraCheck ? extraCheck() : true),
    quiet: true,
  }), /Simulated pointer write failure/);
  assert.equal(readlinkSync(join(resolvedRoot, 'current')), first.release);
  assert.equal(readFileSync(join(state, `active-${unitName}`), 'utf8'), '// 0.2.0\n');

  // Failed upgrade rolls back systemd unit + current pointer cleanly.
  createFakeSource(source, '0.3.0', '2.0.0');
  await assert.rejects(() => deployRelease({
    sourceDir: source,
    rootDir: resolvedRoot,
    env,
    allowRoot: true,
    skipPortCheck: true,
    npmInstaller: fakeNpmInstaller,
    waitHealthy: async () => false,
    quiet: true,
  }), /did not pass its local HTTP check/);

  assert.equal(readlinkSync(join(resolvedRoot, 'current')), first.release);
  assert.equal(JSON.parse(readFileSync(join(resolvedRoot, 'current.json'), 'utf8')).release, first.release);
  assert.equal(readFileSync(join(state, `active-${unitName}`), 'utf8'), '// 0.2.0\n');
});

test('createRollbackStack executes undo handlers in strict LIFO order and continues if one throws', async () => {
  const order = [];
  const stack = createRollbackStack();
  stack.push(() => { order.push('first'); });
  stack.push(() => { order.push('second'); throw new Error('ignore rollback warning'); });
  stack.push(async () => { order.push('third'); });

  const origError = console.error;
  const warnings = [];
  console.error = (...args) => warnings.push(args.join(' '));
  try {
    await stack.run();
  } finally {
    console.error = origError;
  }

  assert.deepEqual(order, ['third', 'second', 'first']);
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /ignore rollback warning/);
});

test('deployment uses only file configuration and locks the installation across data directories', async t => {
  const tmp = makeTempDir(t);
  const root = join(tmp, 'app-root');
  const customData = join(tmp, 'external-data');
  const otherData = join(tmp, 'other-data');
  const source = join(tmp, 'source');
  createFakeSource(source);
  writeConfig(root, { dataDir: customData, backend: 'managed', autostart: false, port: 5601 });
  const env = { ...process.env, PIWEB_DATA_DIR: otherData, PIWEB_DEPLOY_BACKEND: 'systemd', PORT: '5602' };

  let started;
  const entered = new Promise(resolve => { started = resolve; });
  let resume;
  const paused = new Promise(resolve => { resume = resolve; });
  const options = { sourceDir: source, rootDir: root, env, skipPortCheck: true, quiet: true };
  const first = deployRelease({
    ...options,
    npmInstaller: async dir => {
      started();
      await paused;
      mkdirSync(join(dir, 'node_modules'), { recursive: true });
    },
    waitHealthy: async ({ dataDir, port }) => dataDir === customData && port === 5601,
  });
  await Promise.race([entered, first]);
  try {
    writeConfig(root, { dataDir: otherData, backend: 'managed', autostart: false });
    await assert.rejects(deployRelease(options), /deployment is in progress/);
    assert.equal(existsSync(otherData), false);
    writeConfig(root, { dataDir: customData, backend: 'managed', autostart: false, port: 5601 });
  } finally {
    resume();
    await first;
  }
  assert.equal(readActiveRelease(root)?.backend, 'managed');
  assert.equal(existsSync(join(root, 'data')), false);
  for (const sub of WRITABLE_SUBDIRS) assert.ok(existsSync(join(customData, sub)), sub);
});

test('deployment CLI rejects alternate configuration paths and ports', () => {
  for (const option of ['--root=elsewhere', '--data-dir=elsewhere', '--port=4321']) {
    const result = spawnSync(process.execPath, [fileURLToPath(new URL('../deploy.mjs', import.meta.url)), option], { encoding: 'utf8' });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /Configure PiWeb in piweb.config.json/);
  }
});

test('persisted backend in current.json wins over re-probing in statusService and resolveInstalledBackend', async t => {
  const tmp = makeTempDir(t);
  const root = join(tmp, 'persisted-backend');
  const source = join(tmp, 'source');
  const xdgConfig = join(tmp, 'xdg');
  writeConfig(root, { backend: 'systemd' });
  createFakeSource(source, '0.2.0');

  const fakeNpmInstaller = async buildDir => {
    mkdirSync(join(buildDir, 'node_modules', 'fixture'), { recursive: true });
    writeFileSync(join(buildDir, 'node_modules', 'fixture', 'package.json'), '{"name":"fixture","version":"1.0.0"}\n');
  };

  let active = false;
  const systemctlCalls = [];
  const fakeSystemctl = args => {
    systemctlCalls.push(args[0]);
    if (args[0] === 'show') return { status: 0, stdout: '', stderr: '' };
    if (args[0] === 'is-active') return { status: active ? 0 : 3, stdout: '', stderr: '' };
    if (args[0] === 'is-enabled') return { status: 1, stdout: '', stderr: '' };
    if (args[0] === 'start') { active = true; return { status: 0, stdout: '', stderr: '' }; }
    if (args[0] === 'stop') { active = false; return { status: 0, stdout: '', stderr: '' }; }
    return { status: 0, stdout: '', stderr: '' };
  };

  const env = { ...process.env, XDG_CONFIG_HOME: xdgConfig };
  await deployRelease({
    sourceDir: source,
    rootDir: root,
    env,
    allowRoot: true,
    skipPortCheck: true,
    npmInstaller: fakeNpmInstaller,
    systemctlRunner: fakeSystemctl,
    waitHealthy: async () => active,
    quiet: true,
  });

  // Even without explicit backend or PIWEB_DEPLOY_BACKEND (and even on non-systemd environments!),
  // resolveInstalledBackend and statusService must honor the persisted 'systemd' backend from current.json.
  assert.equal(resolveInstalledBackend(root, { platform: 'win32', env: {} }), 'systemd');
  systemctlCalls.length = 0;
  const status = statusService({ rootDir: root, env: {}, systemctlRunner: fakeSystemctl });
  assert.equal(status.mode, 'systemd');
  assert.equal(status.running, true);
  assert.ok(systemctlCalls.includes('is-active'));
});
