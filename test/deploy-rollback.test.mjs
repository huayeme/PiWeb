import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { appendFileSync, chmodSync, mkdtempSync, mkdirSync, readFileSync, readlinkSync, readdirSync, rmSync, existsSync, writeFileSync, symlinkSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

const script = readFileSync(new URL('../deploy.sh', import.meta.url), 'utf8');
const mock = `#!/usr/bin/env bash
set -eu
case \${0##*/} in
  stat) if [[ $1 == -c && $2 == %u ]]; then printf '0\\n'; else exec /usr/bin/stat "$@"; fi ;;
  getent) [[ -f $STATE/home ]] || exit 2; printf 'piweb:x:1000:1000::%s:/bin/false\\n' "$(cat "$STATE/home")" ;;
  id) printf '1000\\n' ;;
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
  node)
    if [[ $1 == - ]]; then exec "$REAL_NODE" "$@"; fi
    if [[ $1 == node_modules/playwright/cli.js ]]; then
      printf 'browser:%s\\n' "$3" >>"$STATE/installs"
      mkdir -p .browsers
      touch .browsers/fixture
    elif [[ $1 == -e && $2 == *chromium.launch* ]]; then
      [[ -f $PLAYWRIGHT_BROWSERS_PATH/fixture ]]
    fi ;;
  systemctl)
    case $1 in
      show) if [[ $3 == Version ]]; then echo 255; elif [[ -f $UNIT ]]; then echo "$UNIT"; fi ;;
      is-active) [[ -f $STATE/active ]] ;;
      is-enabled) [[ -f $STATE/enabled ]] ;;
      stop) rm -f -- "$STATE/active" ;;
      reset-failed) rm -f -- "$STATE/rate-limited" ;;
      start)
        [[ ! -e $STATE/rate-limited ]] || exit 1
        if grep -q /current/server.mjs "$UNIT"; then file=$ROOT/current/server.mjs; else file=$ROOT/server.mjs; fi
        cat "$file" >"$STATE/active"
        cat "$STATE/active" >>"$STATE/starts"
        ;;
      enable) touch "$STATE/enabled" ;;
      disable) rm -f -- "$STATE/enabled" ;;
      daemon-reload) : ;;
      *) exit 2 ;;
    esac ;;
  curl)
    if [[ $(cat "$STATE/active") == "$FAIL_VERSION" ]]; then touch "$STATE/rate-limited"; exit 22; fi
    while (($#)); do
      if [[ $1 == -D ]]; then printf 'HTTP/1.1 401 Unauthorized\\r\\nx-pi-site-entry: login\\r\\n' >"$2"; exit; fi
      shift
    done ;;
  useradd) while [[ $1 != --home-dir ]]; do shift; done; printf '%s\\n' "$2" >"$STATE/home" ;;
  usermod)
    [[ $1 == --home && $3 == piweb && ! -e $STATE/active && ! -e $STATE/busy ]] || exit 8
    printf '%s\\n' "$2" >"$STATE/home"
    printf '%s\\n' "$2" >>"$STATE/home-changes" ;;
  journalctl|ss|sleep|nologin) : ;;
  *) exit 2 ;;
esac
`;

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'piweb-deploy-test-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const root = join(dir, 'installed'), runtime = join(dir, 'runtime');
  const bin = join(runtime, 'node-v22.22.0-linux-x64/bin'), sbin = join(dir, 'sbin'), state = join(dir, 'state');
  const unit = join(dir, 'piweb.service'), source = join(dir, 'source');
  for (const path of [bin, sbin, state, ...['core', 'features/updates', 'public', 'routes', 'shared', 'vendor', 'deploy', 'agent/extensions/browser', 'agent/extensions/schedule'].map(name => join(source, name))]) {
    mkdirSync(path, { recursive: true, mode: 0o755 });
  }
  chmodSync(runtime, 0o755);
  writeFileSync(join(bin, 'mock'), mock, { mode: 0o755 });
  for (const name of ['stat', 'getent', 'id', 'install', 'rsync', 'find', 'npm', 'node', 'systemctl', 'curl', 'journalctl', 'ss', 'sleep']) symlinkSync('mock', join(bin, name));
  for (const name of ['runuser', 'nologin', 'useradd', 'usermod']) symlinkSync(join(bin, 'mock'), join(sbin, name));
  for (const name of ['package.json', 'package-lock.json', 'deploy/nginx.conf', 'deploy/update.mjs', 'deploy/piweb-update.socket', 'deploy/piweb-update@.service', 'features/updates/releases.mjs', 'features/updates/service.mjs', 'vendor/node-signet-1.0.0.tgz', 'agent/extensions/browser/package.json', 'agent/extensions/schedule/package.json']) writeFileSync(join(source, name), '{}\n');
  for (const file of ['enable-updates.sh', 'start-managed.sh']) writeFileSync(join(source, 'deploy', file), ':\n');
  const writeJson = (file, value) => writeFileSync(join(source, file), JSON.stringify(value));
  const npmInputs = (version, transitive = '1.0.0') => {
    const manifest = {name:'test', version, dependencies:{fixture:'1.0.0'}};
    writeJson('package.json', manifest);
    writeJson('package-lock.json', {...manifest, lockfileVersion:3, packages:{'':manifest, 'node_modules/fixture':{version:'1.0.0'}, 'node_modules/transitive':{version:transitive}}});
  };
  const browserInputs = (version, playwright = '1.0.0') => writeJson('agent/extensions/browser/package.json', {name:'browser', version, dependencies:{playwright}});
  npmInputs('1.0.0');
  browserInputs('1.0.0');
  let staged = script;
  for (const [before, after] of [
    ['root=/opt/piweb\n', `root='${root}'\n`], ['runtime=/opt/piweb-runtime', `runtime='${dir}/runtime'`],
    ['unit_file=/etc/systemd/system/$unit', `unit_file='${unit}'`],
    ["[[ $EUID == 0 ]] || fail 'Run sudo bash deploy.sh.'", ':'],
    ["[[ $(uname -s) == Linux && -d /run/systemd/system ]] || fail 'Linux with systemd is required.'", ':'],
    ['/run/piweb-deploy.lock', `'${dir}/deploy.lock'`], ['/opt/.piweb-deploy.XXXXXXXX', `'${dir}/stage.XXXXXXXX'`],
    ['node_bin=/usr/bin', `node_bin='${bin}'`],
    ['/usr/local/sbin:/usr/sbin:/sbin', sbin],
  ]) {
    assert.ok(staged.includes(before), before);
    staged = staged.replace(before, after);
  }
  writeFileSync(join(source, 'deploy.sh'), staged);
  const deploy = (version, failVersion = '', baseline = '') => {
    writeFileSync(join(source, 'server.mjs'), version + '\n');
    for (const ext of ['browser', 'schedule']) writeFileSync(join(source, 'agent/extensions', ext, 'index.js'), version + '\n');
    return spawnSync('bash', [join(source, 'deploy.sh')], {
      encoding: 'utf8', timeout: 15000, stdio: ['ignore', 'pipe', 'pipe', 'pipe'],
      // Match the old updater environment, where sbin is not inherited.
      env: { ...process.env, PATH: `${bin}:/usr/local/bin:/usr/bin:/bin`, ROOT: root, UNIT: unit, STATE: state, FAIL_VERSION: failVersion,
        REAL_NODE: process.execPath, PIWEB_OTA_BASE: baseline, PIWEB_OTA_RESTART_REPORT: baseline ? '1' : '' },
    });
  };
  const check = () => spawnSync('bash', [join(source, 'deploy.sh'), '--check-package'], { encoding: 'utf8', timeout: 5000 });
  const installs = () => readFileSync(join(state, 'installs'), 'utf8').trim().split('\n');
  return { root, state, unit, deploy, source, check, npmInputs, browserInputs, installs, node:join(bin, 'mock') };
}

function success(result) {
  assert.equal(result.status, 0, result.stderr || String(result.error));
}

const linuxOnly = process.platform === 'win32' ? { skip: 'Linux deploy only' } : {};
const linuxTest = (name, fn) => test(name, linuxOnly, fn);

linuxTest('package check fails before deployment if a required updater file is missing', t => {
  const { root, source, check } = fixture(t);
  for (const file of ['server.mjs', 'agent/extensions/browser/index.js', 'agent/extensions/schedule/index.js']) writeFileSync(join(source, file), '');
  success(check());
  for (const file of ['deploy/update.mjs', 'deploy/enable-updates.sh', 'deploy/start-managed.sh', 'deploy/piweb-update.socket', 'deploy/piweb-update@.service', 'features/updates/releases.mjs', 'features/updates/service.mjs']) {
    const path = join(source, file), contents = readFileSync(path);
    rmSync(path);
    const result = check();
    assert.equal(result.status, 1, result.stderr || String(result.error));
    assert.ok(result.stderr.includes(`Incomplete release: ${file} is missing.`), result.stderr);
    writeFileSync(path, contents);
  }
  assert.ok(!existsSync(root));
});

linuxTest('deployment sets a private writable account and service home without opening the install root', t => {
  const { root, unit, state, deploy } = fixture(t);
  success(deploy('one'));
  const home = join(root, 'home');
  assert.equal(readFileSync(join(state, 'home'), 'utf8').trim(), home);
  const service = readFileSync(unit, 'utf8');
  assert.ok(service.split('\n').includes(`Environment=HOME=${home}`));
  assert.match(service, /^Delegate=memory$/m);
  assert.match(service, /^OOMPolicy=stop$/m);
  assert.match(service, /^ExecStart=\/usr\/bin\/bash .*\/current\/deploy\/start-managed\.sh .*\/current\/server\.mjs$/m);
  const mode = path => statSync(join(root, path)).mode & 0o777;
  assert.equal(mode('.'), 0o755);
  assert.equal(mode('home'), 0o700);
  assert.equal(mode('workspace'), 0o700);
  assert.equal(mode('config'), 0o700);
  assert.equal(mode('.cache'), 0o700);
  assert.equal(mode('.tmp'), 0o700);
  const key = 'credential.https://github.com.helper';
  const git = spawnSync('git', ['config', '--global', key, '!gh auth git-credential'], {
    encoding: 'utf8', env: { PATH: process.env.PATH, HOME: home, GIT_CONFIG_NOSYSTEM: '1' },
  });
  success(git);
  assert.ok(!existsSync(join(root, '.gitconfig')));
  assert.match(readFileSync(join(home, '.gitconfig'), 'utf8'), /helper = !gh auth git-credential/);
});

linuxTest('the old updater PATH supports upgrading and rolling back without losing data', t => {
  const { root, state, unit, deploy } = fixture(t);
  success(deploy('one'));
  const first = readlinkSync(join(root, 'current'));
  const config = join(root, 'config/keep');
  writeFileSync(config, 'user config');
  const gitConfig = join(root, 'home/.gitconfig');
  writeFileSync(gitConfig, '[user]\n\tname = A User\n');
  const schedule = join(root, 'agent/extensions/schedule/data/keep');
  writeFileSync(schedule, 'task data');
  const upgraded = deploy('two', '', first);
  success(upgraded);
  assert.equal(upgraded.output[3], 'restarting\n');
  const second = readlinkSync(join(root, 'current'));
  assert.notEqual(second, first);
  const stale = deploy('stale', '', first);
  assert.equal(stale.status, 1, stale.stderr || String(stale.error));
  assert.match(stale.stderr, /Installed version changed/);
  assert.equal(stale.output[3], '');
  assert.equal(readlinkSync(join(root, 'current')), second);
  const oldUnit = readFileSync(unit, 'utf8');
  assert.match(oldUnit, /Environment=PIWEB_DATA_DIR=/);
  const failed = deploy('broken', 'broken');
  assert.equal(failed.status, 1, failed.stderr || String(failed.error));
  assert.match(failed.stderr, /previous release restored/);
  assert.equal(readlinkSync(join(root, 'current')), second);
  assert.equal(readFileSync(unit, 'utf8'), oldUnit);
  assert.equal(readFileSync(join(state, 'starts'), 'utf8'), 'one\ntwo\nbroken\ntwo\n');
  assert.equal(readFileSync(join(root, 'agent/extensions/browser/index.js'), 'utf8'), 'two\n');
  assert.equal(readFileSync(join(root, 'current/agent/extensions/schedule/data/keep'), 'utf8'), 'task data');
  assert.equal(readFileSync(config, 'utf8'), 'user config');
  assert.equal(readFileSync(gitConfig, 'utf8'), '[user]\n\tname = A User\n');
  assert.ok(!existsSync(join(state, 'home-changes')));
  assert.deepEqual(readdirSync(join(root, 'releases')).sort(), [first, second].map(path => path.split('/').at(-1)).sort());
});

linuxTest('upgrades reuse unchanged dependencies from a legacy release and rebuild each changed dependency set independently', t => {
  const { root, deploy, source, npmInputs, browserInputs, installs } = fixture(t);
  success(deploy('one'));
  const old = join(root, readlinkSync(join(root, 'current')));
  rmSync(join(old, '.dependency-runtime')); // Releases predating the reuse receipt.
  const fresh = ['npm:ci', 'npm:install', 'browser:chromium'];
  assert.deepEqual(installs(), fresh);

  npmInputs('1.0.1');
  browserInputs('1.0.1');
  const reuse = deploy('two');
  success(reuse);
  assert.match(reuse.stdout, /reusing unchanged npm dependencies/);
  assert.match(reuse.stdout, /reusing unchanged Playwright and Chromium/);
  assert.deepEqual(installs(), fresh);
  const path = 'node_modules/fixture/package.json';
  assert.notEqual(statSync(join(old, path)).ino, statSync(join(root, 'current', path)).ino);

  npmInputs('1.0.2', '2.0.0');
  success(deploy('three'));
  assert.deepEqual(installs(), [...fresh, 'npm:ci']);

  browserInputs('1.0.2', '2.0.0');
  success(deploy('four'));
  assert.deepEqual(installs(), [...fresh, 'npm:ci', 'npm:install', 'browser:chromium']);

  writeFileSync(join(source, 'vendor/node-signet-1.0.0.tgz'), 'different vendored package');
  success(deploy('five'));
  assert.deepEqual(installs(), [...fresh, 'npm:ci', 'npm:install', 'browser:chromium', 'npm:ci']);
});

linuxTest('does not reuse writable dependencies, a failed Chromium smoke test, or an obsolete Node receipt', t => {
  const { root, deploy, installs, node } = fixture(t);
  success(deploy('one'));
  const fresh = ['npm:ci', 'npm:install', 'browser:chromium'];
  chmodSync(join(root, 'current/node_modules/fixture/package.json'), 0o666);
  rmSync(join(root, 'current/agent/extensions/browser/.browsers/fixture'));
  success(deploy('two'));
  assert.deepEqual(installs(), [...fresh, ...fresh]);
  appendFileSync(node, '\n# in-place runtime update\n');
  success(deploy('three'));
  assert.deepEqual(installs(), [...fresh, ...fresh, ...fresh]);
});

function legacyHome({ root, state, unit }) {
  writeFileSync(join(state, 'home'), root + '\n');
  writeFileSync(unit, readFileSync(unit, 'utf8').replace(`Environment=HOME=${root}/home\n`, `Environment=HOME=${root}\n`));
}

linuxTest('upgrade switches home without copying old configuration or moving projects', t => {
  const setup = fixture(t);
  const { root, unit, state, deploy } = setup;
  success(deploy('one'));
  legacyHome(setup);
  mkdirSync(join(root, '.config/gh'), { recursive: true, mode: 0o700 });
  writeFileSync(join(root, '.config/gh/hosts.yml'), 'fixture config', { mode: 0o600 });
  writeFileSync(join(root, '.gitconfig'), 'old git config');
  writeFileSync(join(root, 'home/.gitconfig'), 'new git config');
  writeFileSync(join(root, 'workspace/keep'), 'project');
  success(deploy('two'));
  const home = join(root, 'home');
  assert.equal(readFileSync(join(state, 'home'), 'utf8').trim(), home);
  assert.equal(readFileSync(join(state, 'home-changes'), 'utf8'), home + '\n');
  assert.ok(readFileSync(unit, 'utf8').split('\n').includes(`Environment=HOME=${home}`));
  assert.ok(!existsSync(join(home, '.config')));
  assert.equal(readFileSync(join(root, '.config/gh/hosts.yml'), 'utf8'), 'fixture config');
  assert.equal(readFileSync(join(root, '.gitconfig'), 'utf8'), 'old git config');
  assert.equal(readFileSync(join(home, '.gitconfig'), 'utf8'), 'new git config');
  assert.equal(readFileSync(join(root, 'workspace/keep'), 'utf8'), 'project');
  assert.ok(!existsSync(join(home, 'workspace')));
  assert.ok(!existsSync(join(home, '.cache')));
});

linuxTest('a busy service account prevents the home switch and the previous release restarts', t => {
  const setup = fixture(t);
  const { root, unit, state, deploy } = setup;
  success(deploy('one'));
  legacyHome(setup);
  const current = readlinkSync(join(root, 'current'));
  const oldUnit = readFileSync(unit, 'utf8');
  writeFileSync(join(state, 'busy'), 'external shell');
  const result = deploy('two');
  assert.equal(result.status, 1, result.stderr || String(result.error));
  assert.match(result.stderr, /Close other piweb sessions/);
  assert.match(result.stderr, /previous release restored/);
  assert.equal(readFileSync(join(state, 'home'), 'utf8').trim(), root);
  assert.equal(readlinkSync(join(root, 'current')), current);
  assert.equal(readFileSync(unit, 'utf8'), oldUnit);
  assert.equal(readFileSync(join(state, 'starts'), 'utf8'), 'one\none\n');
});

linuxTest('deployment rejects a symlinked home without touching the running release', t => {
  const { root, state, deploy } = fixture(t);
  success(deploy('one'));
  const current = readlinkSync(join(root, 'current'));
  const home = join(root, 'home');
  rmSync(home, { recursive: true });
  symlinkSync(state, home);
  const result = deploy('two');
  assert.equal(result.status, 1, result.stderr || String(result.error));
  assert.match(result.stderr, /Unsafe home directory/);
  assert.equal(readlinkSync(home), state);
  assert.equal(readlinkSync(join(root, 'current')), current);
  assert.equal(readFileSync(join(state, 'starts'), 'utf8'), 'one\n');
});

linuxTest('failed migration restores the flat installation', t => {
  const { root, state, unit, deploy } = fixture(t);
  mkdirSync(root, { mode: 0o755 });
  mkdirSync(join(root, 'deploy'), { mode: 0o755 });
  mkdirSync(join(root, 'agent/extensions/browser/node_modules'), { recursive: true });
  const oldUnit = `# Managed by PiWeb deploy.sh\nEnvironment=HOME=${root}\nExecStart=/usr/bin/node ${join(root, 'server.mjs')}\n`;
  writeFileSync(unit, oldUnit);
  writeFileSync(join(state, 'active'), 'legacy\n');
  writeFileSync(join(state, 'home'), root + '\n');
  writeFileSync(join(root, '.gitconfig'), 'legacy git config');
  writeFileSync(join(root, 'server.mjs'), 'legacy\n');
  writeFileSync(join(root, 'deploy.sh'), 'legacy deploy');
  writeFileSync(join(root, 'deploy/nginx.conf'), 'legacy nginx');
  writeFileSync(join(root, 'agent/extensions/browser/index.js'), 'legacy browser');
  writeFileSync(join(root, 'agent/extensions/browser/node_modules/keep'), 'legacy dependency');
  const failed = deploy('broken', 'broken');
  assert.equal(failed.status, 1, failed.stderr || String(failed.error));
  assert.match(failed.stderr, /previous release restored/);
  assert.ok(!existsSync(join(root, 'current')));
  assert.equal(readFileSync(unit, 'utf8'), oldUnit);
  assert.equal(readFileSync(join(state, 'active'), 'utf8'), 'legacy\n');
  assert.equal(readFileSync(join(state, 'home'), 'utf8').trim(), root);
  assert.equal(readFileSync(join(state, 'home-changes'), 'utf8'), `${join(root, 'home')}\n${root}\n`);
  assert.equal(readFileSync(join(root, '.gitconfig'), 'utf8'), 'legacy git config');
  assert.equal(readFileSync(join(root, 'deploy.sh'), 'utf8'), 'legacy deploy');
  assert.equal(readFileSync(join(root, 'deploy/nginx.conf'), 'utf8'), 'legacy nginx');
  assert.equal(readFileSync(join(root, 'agent/extensions/browser/index.js'), 'utf8'), 'legacy browser');
  assert.equal(readFileSync(join(root, 'agent/extensions/browser/node_modules/keep'), 'utf8'), 'legacy dependency');
});

linuxTest('failed first install removes the failed service and selector', t => {
  const { root, state, unit, deploy } = fixture(t);
  const failed = deploy('broken', 'broken');
  assert.equal(failed.status, 1, failed.stderr || String(failed.error));
  assert.match(failed.stderr, /New release did not pass/);
  assert.ok(!existsSync(unit));
  assert.ok(!existsSync(join(state, 'active')));
  assert.ok(!existsSync(join(root, 'current')));
  assert.deepEqual(readdirSync(join(root, 'releases')), []);
});
