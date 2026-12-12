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
import { readActiveRelease } from '../core/instance-config.mjs';
import { WRITABLE_SUBDIRS } from '../core/instance-paths.mjs';
import {
  buildWindowsAutostartCommand,
  checkPackage,
  deployRelease,
  pruneOldReleases,
  RELEASE_DIRS,
  REQUIRED_FILES,
} from '../deploy.mjs';

function makeTempDir(t) {
  const dir = mkdtempSync(join(tmpdir(), 'piweb-deploy-test-'));
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));
  return dir;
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
  writeFileSync(join(dir, 'deploy.mjs'), '// deploy\n');
  writeFileSync(join(dir, 'deploy.cmd'), '@echo off\n');
  writeFileSync(join(dir, 'deploy.sh'), '#!/usr/bin/env bash\n');
  writeFileSync(join(dir, 'piweb.config.example.json'), '{}\n');
  writeFileSync(join(dir, 'vendor/node-signet-1.0.0.tgz'), 'fixture-signet-tarball\n');
  writeFileSync(join(dir, 'deploy/nginx.conf'), '# nginx\n');
  writeFileSync(join(dir, 'deploy/start-managed.sh'), ':\n');
  // Dummy service-host that exits immediately so tests never leave stray processes.
  writeFileSync(join(dir, 'deploy/service-host.mjs'), 'process.exit(0);\n');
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

test('buildWindowsAutostartCommand quotes paths safely for hidden PowerShell launch', () => {
  const cmd = buildWindowsAutostartCommand({
    nodeExec: "C:\\Program Files\\nodejs\\node.exe",
    hostScript: "D:\\My Apps\\Pi'Web\\releases\\release.0.3.0\\deploy\\service-host.mjs",
    rootDir: "D:\\My Apps\\Pi'Web",
  });
  assert.ok(cmd.includes('-WindowStyle Hidden'));
  assert.ok(cmd.includes("'C:\\Program Files\\nodejs\\node.exe'"));
  assert.ok(cmd.includes("'D:\\My Apps\\Pi''Web\\releases\\release.0.3.0\\deploy\\service-host.mjs'"));
  assert.ok(cmd.includes("'D:\\My Apps\\Pi''Web'"));
});

test('deployRelease (managed backend) installs, reuses deps, guards otaBase, rolls back on failure, and prunes old releases', async t => {
  const tmp = makeTempDir(t);
  const root = join(tmp, 'green-root');
  const source = join(tmp, 'source');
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

  // 1. Fresh deploy (v0.2.0)
  const first = await deployRelease({
    sourceDir: source,
    rootDir: root,
    backend: 'managed',
    skipPortCheck: true,
    keepReleases: 2,
    autostart: true,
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
    { host: '127.0.0.1', port: 5599, workspaceDir: './workspace' }
  );
  if (process.platform === 'win32') {
    assert.ok(savedAutostart && savedAutostart.includes(path.basename(first.release)));
  }

  // 2. Upgrade to v0.3.0 with identical dependencies -> reuses node_modules without npm ci!
  createFakeSource(source, '0.3.0');
  const restarts = [];
  const second = await deployRelease({
    sourceDir: source,
    rootDir: root,
    backend: 'managed',
    otaBase: first.release,
    skipPortCheck: true,
    keepReleases: 2,
    autostart: true,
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

  // 3. Stale otaBase rejects concurrent upgrade.
  await assert.rejects(() => deployRelease({
    sourceDir: source,
    rootDir: root,
    backend: 'managed',
    otaBase: first.release,
    skipPortCheck: true,
    autostartApi,
    npmInstaller: fakeNpmInstaller,
    waitHealthy: async () => true,
    quiet: true,
  }), /Installed release changed/);

  // 4. Failed upgrade (v0.4.0 with changed dep) rolls back current.json and autostart, and deletes broken dir.
  createFakeSource(source, '0.4.0', '2.0.0');
  await assert.rejects(() => deployRelease({
    sourceDir: source,
    rootDir: root,
    backend: 'managed',
    skipPortCheck: true,
    keepReleases: 2,
    autostart: true,
    autostartApi,
    npmInstaller: fakeNpmInstaller,
    waitHealthy: async () => false,
    quiet: true,
  }), /did not pass local HTTP check/);

  assert.equal(npmCalls, 2);
  assert.equal(readActiveRelease(root)?.rel, second.release);
  assert.equal(savedAutostart, autostartAfterSecond);
  assert.equal(fs.readdirSync(join(root, 'releases')).length, 2);

  // 5. Third successful release (v0.5.0) prunes oldest release when keepReleases = 2.
  // Bump mtime of first release slightly older to guarantee deterministic ordering.
  const olderDate = new Date(Date.now() - 60_000);
  fs.utimesSync(join(root, first.release), olderDate, olderDate);
  createFakeSource(source, '0.5.0');
  const third = await deployRelease({
    sourceDir: source,
    rootDir: root,
    backend: 'managed',
    skipPortCheck: true,
    keepReleases: 2,
    autostart: true,
    autostartApi,
    npmInstaller: fakeNpmInstaller,
    waitHealthy: async () => true,
    quiet: true,
  });
  const remaining = fs.readdirSync(join(root, 'releases')).sort();
  assert.equal(remaining.length, 2);
  assert.ok(remaining.includes(path.basename(third.release)));
  assert.ok(!remaining.includes(path.basename(first.release)));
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

const linuxOnly = process.platform === 'win32' ? { skip: 'Linux systemd deploy only' } : {};
test('deployRelease (systemd backend via deploy.sh) installs unit, reuses deps, and rolls back cleanly', linuxOnly, async t => {
  const dir = makeTempDir(t);
  const root = join(dir, 'my-green-piweb');
  const bin = join(dir, 'fakebin');
  const state = join(dir, 'state');
  const xdgConfig = join(dir, 'xdg');
  const unitDir = join(xdgConfig, 'systemd', 'user');
  const source = join(dir, 'source');

  for (const p of [root, bin, state, unitDir]) mkdirSync(p, { recursive: true, mode: 0o755 });
  createFakeSource(source, '0.2.0');
  // Copy real deploy.mjs + deploy.sh + core/ + deploy/service-host.mjs into fake source
  fs.cpSync(new URL('../core', import.meta.url), join(source, 'core'), { recursive: true });
  writeFileSync(join(source, 'deploy.mjs'), readFileSync(new URL('../deploy.mjs', import.meta.url)));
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
        cat "$ROOT/current/server.mjs" >"$STATE/active-$target" ;;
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
    PIWEB_DEPLOY_BACKEND: 'systemd',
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
    backend: 'systemd',
    allowRoot: true,
    skipPortCheck: true,
    npmInstaller: fakeNpmInstaller,
    waitHealthy: async ({ extraCheck }) => (extraCheck ? extraCheck() : true),
    quiet: true,
  });
  assert.equal(npmCalls, 1);

  const service = readFileSync(join(unitDir, unitName), 'utf8');
  assert.match(service, new RegExp(`^WorkingDirectory=${resolvedRoot.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'm'));
  assert.match(service, /^Environment=PIWEB_UPDATE_MODE=systemd$/m);
  assert.match(service, /^Delegate=memory$/m);
  assert.doesNotMatch(service, /^User=/m);
  assert.equal(statSync(join(resolvedRoot, 'data')).mode & 0o777, 0o700);
  assert.equal(JSON.parse(readFileSync(join(resolvedRoot, 'current.json'), 'utf8')).release, readlinkSync(join(resolvedRoot, 'current')));

  // Verify deploy.sh --check-package works end-to-end.
  const checkRes = spawnSync('bash', [join(source, 'deploy.sh'), '--check-package'], { encoding: 'utf8', env });
  assert.equal(checkRes.status, 0, checkRes.stderr);

  // Failed upgrade rolls back systemd unit + current pointer cleanly.
  createFakeSource(source, '0.3.0', '2.0.0');
  await assert.rejects(() => deployRelease({
    sourceDir: source,
    rootDir: resolvedRoot,
    env,
    backend: 'systemd',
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
