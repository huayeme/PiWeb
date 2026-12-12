import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import {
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
import { join } from 'node:path';
import { test } from 'node:test';

const script = readFileSync(new URL('../deploy.sh', import.meta.url), 'utf8');
const mock = `#!/usr/bin/env bash
set -eu
case \${0##*/} in
  rsync) from=\${@: -2:1}; to=\${@: -1}; cp -a -- "$from/." "$to/"; if [[ " $* " == *" --chmod=D755,F644 "* ]]; then chmod -R go-w -- "$to"; fi ;;
  npm)
    printf 'npm:%s\\n' "$1" >>"$STATE/installs"
    mkdir -p node_modules/fixture
    printf '{}\\n' >node_modules/fixture/package.json ;;
  node) exec "$REAL_NODE" "$@" ;;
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
        file="$ROOT/current/server.mjs"
        cat "$file" >"$STATE/active-$target"
        printf '%s:%s\\n' "$target" "$(cat "$file")" >>"$STATE/starts" ;;
      enable) touch "$STATE/enabled-$target" ;;
      disable) rm -f -- "$STATE/enabled-$target" ;;
      daemon-reload) : ;;
      *) exit 2 ;;
    esac ;;
  curl)
    for active in "$STATE"/active-piweb-*.service; do
      [[ -f $active ]] || continue
      if [[ $(cat "$active") == "$FAIL_VERSION" ]]; then exit 22; fi
    done
    while (($#)); do
      if [[ $1 == -D ]]; then printf 'HTTP/1.1 401 Unauthorized\\r\\nx-pi-site-entry: login\\r\\n' >"$2"; exit; fi
      shift
    done ;;
  loginctl) echo yes ;;
  journalctl|ss|sleep) : ;;
  *) exit 2 ;;
esac
`;

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'piweb-deploy-test-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const root = join(dir, 'my-green-piweb');
  const bin = join(dir, 'fakebin');
  const state = join(dir, 'state');
  const xdgConfig = join(dir, 'xdg');
  const unitDir = join(xdgConfig, 'systemd', 'user');
  const source = join(dir, 'source');

  for (const p of [root, bin, state, unitDir, ...['core', 'features', 'public', 'routes', 'shared', 'vendor', 'deploy'].map(name => join(source, name))]) {
    mkdirSync(p, { recursive: true, mode: 0o755 });
  }
  writeFileSync(join(bin, 'mock'), mock, { mode: 0o755 });
  for (const name of ['rsync', 'npm', 'node', 'systemctl', 'curl', 'journalctl', 'ss', 'sleep', 'loginctl']) {
    symlinkSync('mock', join(bin, name));
  }
  for (const name of ['deploy/nginx.conf', 'vendor/node-signet-1.0.0.tgz', 'start.mjs', 'start.cmd', 'start.sh', 'piweb.config.example.json']) {
    writeFileSync(join(source, name), '{}\n');
  }
  writeFileSync(join(source, 'deploy/start-managed.sh'), ':\n');

  const writeJson = (file, value) => writeFileSync(join(source, file), JSON.stringify(value));
  const npmInputs = (version, transitive = '1.0.0') => {
    const manifest = { name: 'PiWeb', version, dependencies: { fixture: '1.0.0' } };
    writeJson('package.json', manifest);
    writeJson('package-lock.json', {
      ...manifest,
      lockfileVersion: 3,
      packages: { '': manifest, 'node_modules/fixture': { version: '1.0.0' }, 'node_modules/transitive': { version: transitive } },
    });
  };
  npmInputs('0.2.0');

  let staged = script;
  for (const [before, after] of [
    ["[[ $EUID != 0 ]] || fail 'Run as a normal user (do not use sudo or root).'", ':'],
    ["[[ $(uname -s) == Linux && -d /run/systemd/system ]] || fail 'Linux with systemd is required.'", ':'],
  ]) {
    assert.ok(staged.includes(before), before);
    staged = staged.replace(before, after);
  }
  writeFileSync(join(source, 'deploy.sh'), staged);

  const resolvedRoot = realpathSync(root);
  const unitHash = crypto.createHash('sha256').update(resolvedRoot).digest('hex').slice(0, 8);
  const unitName = `piweb-${unitHash}.service`;

  const runDeploy = (args = [], { failVersion = '', extraEnv = {} } = {}) => spawnSync('bash', [join(source, 'deploy.sh'), ...args], {
    encoding: 'utf8',
    timeout: 15000,
    env: {
      ...process.env,
      PATH: `${bin}:/usr/local/bin:/usr/bin:/bin`,
      XDG_CONFIG_HOME: xdgConfig,
      PIWEB_ROOT: root,
      ROOT: root,
      UNIT_DIR: unitDir,
      STATE: state,
      FAIL_VERSION: failVersion,
      REAL_NODE: process.execPath,
      ...extraEnv,
    },
  });

  const deploy = (version, options = {}) => {
    writeFileSync(join(source, 'server.mjs'), version + '\n');
    return runDeploy([], options);
  };
  const check = () => runDeploy(['--check-package']);
  const installs = () => readFileSync(join(state, 'installs'), 'utf8').trim().split('\n');
  return { root, state, unitDir, unitName, deploy, runDeploy, source, check, npmInputs, installs };
}

function success(result) {
  assert.equal(result.status, 0, result.stderr || String(result.error));
}

const linuxOnly = process.platform === 'win32' ? { skip: 'Linux deploy only' } : {};
const linuxTest = (name, fn) => test(name, linuxOnly, fn);

linuxTest('package check verifies required core files including cross-platform green launchers', t => {
  const { source, check } = fixture(t);
  writeFileSync(join(source, 'server.mjs'), '');
  success(check());
  for (const file of ['start.mjs', 'start.cmd', 'start.sh', 'piweb.config.example.json', 'deploy/nginx.conf', 'deploy/start-managed.sh']) {
    const filePath = join(source, file);
    const contents = readFileSync(filePath);
    rmSync(filePath);
    const result = check();
    assert.equal(result.status, 1);
    assert.ok(result.stderr.includes(`Incomplete release: ${file} is missing.`), result.stderr);
    writeFileSync(filePath, contents);
  }
});

linuxTest('fresh deployment creates rootless user systemd unit scoped to the green root directory', t => {
  const { root, unitDir, unitName, deploy } = fixture(t);
  success(deploy('one'));
  const service = readFileSync(join(unitDir, unitName), 'utf8');
  assert.match(service, new RegExp(`^WorkingDirectory=${root.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'm'));
  assert.match(service, /^Environment=PIWEB_UPDATE_MODE=systemd$/m);
  assert.match(service, /^Delegate=memory$/m);
  assert.match(service, /^WantedBy=default\.target$/m);
  assert.doesNotMatch(service, /^User=/m);
  assert.doesNotMatch(service, /\/opt\/piweb/);

  const mode = p => statSync(join(root, p)).mode & 0o777;
  assert.equal(mode('data'), 0o700);
  assert.equal(mode('data/config'), 0o700);
  assert.equal(mode('data/agent'), 0o700);
  const cfg = JSON.parse(readFileSync(join(root, 'piweb.config.json'), 'utf8'));
  assert.deepEqual(cfg, { host: '127.0.0.1', port: 5599, workspaceDir: './workspace' });
  const currentJson = JSON.parse(readFileSync(join(root, 'current.json'), 'utf8'));
  assert.equal(currentJson.release, readlinkSync(join(root, 'current')));
});

linuxTest('reuses unchanged dependencies, guards PIWEB_OTA_BASE, and rolls back on health check failure', t => {
  const { root, state, unitName, deploy, npmInputs, installs } = fixture(t);
  success(deploy('one'));
  assert.equal(installs().length, 1);
  const firstTarget = readlinkSync(join(root, 'current'));

  // Same dependencies with bumped version -> reuses node_modules.
  npmInputs('0.3.0');
  const second = deploy('two', { extraEnv: { PIWEB_OTA_BASE: firstTarget } });
  success(second);
  assert.equal(installs().length, 1);
  const secondTarget = readlinkSync(join(root, 'current'));
  assert.notEqual(secondTarget, firstTarget);
  assert.equal(readFileSync(join(state, `active-${unitName}`), 'utf8'), 'two\n');

  // Stale PIWEB_OTA_BASE rejects concurrent upgrade.
  const stale = deploy('stale', { extraEnv: { PIWEB_OTA_BASE: firstTarget } });
  assert.equal(stale.status, 1);
  assert.match(stale.stderr, /Installed release changed/);

  // Failed upgrade rolls back cleanly to 'two'.
  npmInputs('0.4.0', '2.0.0');
  const failed = deploy('broken', { failVersion: 'broken' });
  assert.equal(failed.status, 1);
  assert.match(failed.stderr, /previous release restored/);
  assert.equal(readlinkSync(join(root, 'current')), secondTarget);
  assert.equal(JSON.parse(readFileSync(join(root, 'current.json'), 'utf8')).release, secondTarget);
  assert.equal(readFileSync(join(state, `active-${unitName}`), 'utf8'), 'two\n');
});
