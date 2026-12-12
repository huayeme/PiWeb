import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  appendFileSync,
  chmodSync,
  existsSync,
  mkdtempSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  readlinkSync,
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
  stat) if [[ $1 == -c && $2 == %u ]]; then printf '0\\n'; else exec /usr/bin/stat "$@"; fi ;;
  getent) [[ -f "$STATE/user-$2" ]] || exit 2; printf '%s:x:1000:1000::%s:/bin/false\\n' "$2" "$(cat "$STATE/user-$2")" ;;
  id)
    if [[ $1 == -u ]]; then printf '1000\\n'
    elif [[ $1 == -gn ]]; then printf '%s\\n' "\${2:-piweb}"
    else printf '1000\\n'; fi ;;
  runuser) [[ ! -e /proc/$$/fd/3 ]]; shift 3; exec "$@" ;;
  install) args=(); while (($#)); do case $1 in -o|-g) shift 2;; *) args+=("$1"); shift;; esac; done; exec /usr/bin/install "\${args[@]}" ;;
  rsync) from=\${@: -2:1}; to=\${@: -1}; cp -a -- "$from/." "$to/"; if [[ " $* " == *" --chmod=D755,F644 "* ]]; then chmod -R go-w -- "$to"; fi ;;
  find)
    args=(); previous=''; for arg in "$@"; do
      if [[ $previous == -uid && $arg == 0 ]]; then arg=$(/usr/bin/id -u); fi
      args+=("$arg"); previous=$arg
    done
    exec /usr/bin/find "\${args[@]}" ;;
  npm)
    printf 'npm:%s\\n' "$1" >>"$STATE/installs"
    mkdir -p node_modules/fixture
    printf '{}\\n' >node_modules/fixture/package.json ;;
  node) exec "$REAL_NODE" "$@" ;;
  systemctl)
    sub=$1
    target=\${2:-}
    if [[ $sub == enable && $target == --now ]]; then
      target=\${3:-}
      touch "$STATE/enabled-$target"
      sub=start
    fi
    case $sub in
      show) if [[ $3 == Version ]]; then echo 255; elif [[ -f "$UNIT_DIR/piweb@.service" ]]; then echo "$UNIT_DIR/piweb@.service"; fi ;;
      is-active) [[ -f "$STATE/active-$target" ]] ;;
      is-enabled) [[ -f "$STATE/enabled-$target" ]] ;;
      stop) rm -f -- "$STATE/active-$target" ;;
      reset-failed) : ;;
      start|restart)
        name=\${target#piweb@}; name=\${name%.service}
        dropin="$UNIT_DIR/piweb@\${name}.service.d/release.conf"
        if [[ -f $dropin ]]; then
          rel=$(grep -oE 'releases/[^/]+' "$dropin" | head -n1)
          file="$ROOT/$rel/server.mjs"
        else
          file="$ROOT/current/server.mjs"
        fi
        cat "$file" >"$STATE/active-$target"
        printf '%s:%s\\n' "$name" "$(cat "$file")" >>"$STATE/starts"
        ;;
      enable) touch "$STATE/enabled-$target" ;;
      disable) rm -f -- "$STATE/enabled-$target" ;;
      daemon-reload) : ;;
      *) exit 2 ;;
    esac ;;
  curl)
    url=\${@: -1}
    port=$(printf '%s' "$url" | sed -nE 's|^http://[^:]+:([0-9]+).*|\\1|p')
    for active in "$STATE"/active-piweb@*.service; do
      [[ -f $active ]] || continue
      if [[ $(cat "$active") == "$FAIL_VERSION" ]]; then exit 22; fi
    done
    while (($#)); do
      if [[ $1 == -D ]]; then printf 'HTTP/1.1 401 Unauthorized\\r\\nx-pi-site-entry: login\\r\\n' >"$2"; exit; fi
      shift
    done ;;
  useradd)
    home=''
    while (($#)); do
      case $1 in
        --home-dir) home=$2; shift 2 ;;
        -*) shift ;;
        *) user=$1; shift ;;
      esac
    done
    printf '%s\\n' "$home" >"$STATE/user-$user" ;;
  journalctl|ss|sleep|nologin) : ;;
  *) exit 2 ;;
esac
`;

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'piweb-deploy-test-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const root = join(dir, 'installed');
  const bin = join(dir, 'fakebin');
  const sbin = join(dir, 'sbin');
  const state = join(dir, 'state');
  const unitDir = join(dir, 'systemd');
  const source = join(dir, 'source');

  for (const p of [bin, sbin, state, unitDir, ...['core', 'features', 'public', 'routes', 'shared', 'vendor', 'deploy'].map(name => join(source, name))]) {
    mkdirSync(p, { recursive: true, mode: 0o755 });
  }
  writeFileSync(join(bin, 'mock'), mock, { mode: 0o755 });
  for (const name of ['stat', 'getent', 'id', 'install', 'rsync', 'find', 'npm', 'node', 'systemctl', 'curl', 'journalctl', 'ss', 'sleep']) {
    symlinkSync('mock', join(bin, name));
  }
  for (const name of ['runuser', 'nologin', 'useradd']) symlinkSync(join(bin, 'mock'), join(sbin, name));
  for (const name of ['deploy/nginx.conf', 'vendor/node-signet-1.0.0.tgz', 'cli.mjs', 'piweb.config.example.json']) {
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
    ['root=${PIWEB_ROOT:-/opt/piweb}\n', `root='${root}'\n`],
    ['unit_dir=/etc/systemd/system\n', `unit_dir='${unitDir}'\n`],
    ["[[ $EUID == 0 ]] || fail 'Run with sudo.'", ':'],
    ["[[ $(uname -s) == Linux && -d /run/systemd/system ]] || fail 'Linux with systemd is required.'", ':'],
    ['/run/piweb-deploy.lock', `'${dir}/deploy.lock'`],
    ['/opt/.piweb-deploy.XXXXXXXX', `'${dir}/stage.XXXXXXXX'`],
    ['node_bin=/usr/bin', `node_bin='${bin}'`],
    ['/usr/local/sbin:/usr/sbin:/sbin', sbin],
  ]) {
    assert.ok(staged.includes(before), before);
    staged = staged.replace(before, after);
  }
  writeFileSync(join(source, 'deploy.sh'), staged);

  const runDeploy = (args = [], { failVersion = '' } = {}) => spawnSync('bash', [join(source, 'deploy.sh'), ...args], {
    encoding: 'utf8',
    timeout: 15000,
    env: {
      ...process.env,
      PATH: `${bin}:/usr/local/bin:/usr/bin:/bin`,
      ROOT: root,
      UNIT_DIR: unitDir,
      STATE: state,
      FAIL_VERSION: failVersion,
      REAL_NODE: process.execPath,
    },
  });

  const deploy = (version, { failVersion = '' } = {}) => {
    writeFileSync(join(source, 'server.mjs'), version + '\n');
    return runDeploy([], { failVersion });
  };
  const check = () => runDeploy(['--check-package']);
  const installs = () => readFileSync(join(state, 'installs'), 'utf8').trim().split('\n');
  return { root, state, unitDir, deploy, runDeploy, source, check, npmInputs, installs, node: join(bin, 'mock') };
}

function success(result) {
  assert.equal(result.status, 0, result.stderr || String(result.error));
}

const linuxOnly = process.platform === 'win32' ? { skip: 'Linux deploy only' } : {};
const linuxTest = (name, fn) => test(name, linuxOnly, fn);

linuxTest('package check verifies required core files without bundled extensions or OTA units', t => {
  const { root, source, check } = fixture(t);
  writeFileSync(join(source, 'server.mjs'), '');
  success(check());
  for (const file of ['cli.mjs', 'piweb.config.example.json', 'deploy/nginx.conf', 'deploy/start-managed.sh']) {
    const filePath = join(source, file);
    const contents = readFileSync(filePath);
    rmSync(filePath);
    const result = check();
    assert.equal(result.status, 1);
    assert.ok(result.stderr.includes(`Incomplete release: ${file} is missing.`), result.stderr);
    writeFileSync(filePath, contents);
  }
  assert.ok(!existsSync(root));
});

linuxTest('fresh deployment creates template unit piweb@.service and isolated default instance', t => {
  const { root, unitDir, deploy } = fixture(t);
  success(deploy('one'));
  const service = readFileSync(join(unitDir, 'piweb@.service'), 'utf8');
  assert.match(service, /^WorkingDirectory=.*\/instances\/%i$/m);
  assert.match(service, /^Environment=HOME=.*\/instances\/%i\/home$/m);
  assert.match(service, /^Delegate=memory$/m);
  assert.match(service, /^OOMPolicy=stop$/m);
  assert.match(service, /^ExecStart=\/usr\/bin\/bash .*\/current\/deploy\/start-managed\.sh .*\/current\/node .*\/current\/server\.mjs --instance .*\/instances\/%i$/m);

  const mode = p => statSync(join(root, p)).mode & 0o777;
  assert.equal(mode('.'), 0o755);
  assert.equal(mode('instances'), 0o755);
  assert.equal(mode('instances/default'), 0o700);
  assert.equal(mode('instances/default/home'), 0o700);
  assert.equal(mode('instances/default/data'), 0o700);
  assert.equal(mode('instances/default/data/config'), 0o700);
  assert.equal(mode('instances/default/data/agent'), 0o700);
  const cfg = JSON.parse(readFileSync(join(root, 'instances/default/piweb.config.json'), 'utf8'));
  assert.deepEqual(cfg, { host: '127.0.0.1', port: 5599, workspaceDir: './workspace' });
});

linuxTest('supports creating multiple independent instances, pinning releases, and safe rollback', t => {
  const { root, state, unitDir, deploy, runDeploy, npmInputs } = fixture(t);
  success(deploy('one'));
  const firstRel = readlinkSync(join(root, 'current')).replace(/^releases\//, '');

  // Create a second instance with its own port and dedicated system user.
  success(runDeploy(['instance', 'create', 'work', '--port', '5600', '--user', 'piweb-work']));
  const workCfg = JSON.parse(readFileSync(join(root, 'instances/work/piweb.config.json'), 'utf8'));
  assert.equal(workCfg.port, 5600);
  const userDropin = readFileSync(join(unitDir, 'piweb@work.service.d/user.conf'), 'utf8');
  assert.match(userDropin, /^User=piweb-work$/m);

  // Pin work instance to the first release.
  success(runDeploy(['instance', 'pin', 'work', firstRel]));
  const pinDropin = readFileSync(join(unitDir, 'piweb@work.service.d/release.conf'), 'utf8');
  assert.ok(pinDropin.includes(firstRel));

  // Upgrade current: only unpinned default instance restarts on 'two'; pinned work stays on 'one'.
  npmInputs('0.3.0');
  success(deploy('two'));
  const secondTarget = readlinkSync(join(root, 'current'));
  assert.notEqual(secondTarget, `releases/${firstRel}`);
  assert.equal(readFileSync(join(state, 'active-piweb@default.service'), 'utf8'), 'two\n');
  assert.equal(readFileSync(join(state, 'active-piweb@work.service'), 'utf8'), 'one\n');

  // Failed upgrade rolls back default instance to 'two' cleanly.
  const failed = deploy('broken', { failVersion: 'broken' });
  assert.equal(failed.status, 1);
  assert.match(failed.stderr, /previous release restored/);
  assert.equal(readlinkSync(join(root, 'current')), secondTarget);
  assert.equal(readFileSync(join(state, 'active-piweb@default.service'), 'utf8'), 'two\n');
  assert.deepEqual(readdirSync(join(root, 'releases')).sort(), [firstRel, secondTarget.replace(/^releases\//, '')].sort());
});

linuxTest('upgrades reuse unchanged npm dependencies and rebuild on changes or writable files', t => {
  const { root, deploy, source, npmInputs, installs, node } = fixture(t);
  success(deploy('one'));
  assert.deepEqual(installs(), ['npm:ci']);

  npmInputs('0.2.1');
  const reuse = deploy('two');
  success(reuse);
  assert.match(reuse.stdout, /reusing unchanged npm dependencies/);
  assert.deepEqual(installs(), ['npm:ci']);

  npmInputs('0.2.2', '2.0.0');
  success(deploy('three'));
  assert.deepEqual(installs(), ['npm:ci', 'npm:ci']);

  chmodSync(join(root, 'current/node_modules/fixture/package.json'), 0o666);
  success(deploy('four'));
  assert.deepEqual(installs(), ['npm:ci', 'npm:ci', 'npm:ci']);

  writeFileSync(join(source, 'vendor/node-signet-1.0.0.tgz'), 'different vendored package');
  success(deploy('five'));
  assert.deepEqual(installs(), ['npm:ci', 'npm:ci', 'npm:ci', 'npm:ci']);

  appendFileSync(node, '\n# runtime changed\n');
  success(deploy('six'));
  assert.deepEqual(installs(), ['npm:ci', 'npm:ci', 'npm:ci', 'npm:ci', 'npm:ci']);
});

linuxTest('failed first install removes the template unit and selector cleanly', t => {
  const { root, state, unitDir, deploy } = fixture(t);
  const failed = deploy('broken', { failVersion: 'broken' });
  assert.equal(failed.status, 1);
  assert.match(failed.stderr, /did not pass its local HTTP check/);
  assert.ok(!existsSync(join(unitDir, 'piweb@.service')));
  assert.ok(!existsSync(join(state, 'active-piweb@default.service')));
  assert.ok(!existsSync(join(root, 'current')));
  assert.deepEqual(readdirSync(join(root, 'releases')), []);
});
