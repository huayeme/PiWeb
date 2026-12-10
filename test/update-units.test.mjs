import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

const script = readFileSync(new URL('../deploy/enable-updates.sh', import.meta.url), 'utf8');
const socket = 'piweb-update.socket';
const service = 'piweb-update@.service';
const read = path => readFileSync(path, 'utf8');

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'piweb-update-units-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const root = join(dir, 'root'), units = join(dir, 'units'), source = join(dir, 'source'), bin = join(dir, 'bin');
  const active = join(dir, 'active'), enabled = join(dir, 'enabled'), log = join(dir, 'log');
  const receipt = join(root, 'updates/systemd-units.sha256');
  for (const parent of [root, units, source, bin]) mkdirSync(parent);
  const staged = script.replace('[[ $EUID == 0 ]]', ':')
    .replace('root=/opt/piweb', `root='${root}'`).replace('units=/etc/systemd/system', `units='${units}'`)
    .replace('/usr/local/bin/gh', join(bin, 'gh')).replace('== 0 && -z $(find', `== ${process.getuid()} && -z $(find`);
  writeFileSync(join(source, 'enable-updates.sh'), staged);
  writeFileSync(join(bin, 'gh'), '#!/bin/bash\necho --bundle --source-ref --source-digest --signer-workflow --deny-self-hosted-runners\n', { mode: 0o755 });
  writeFileSync(join(bin, 'systemctl'), `#!/bin/bash
set -eu
case $1 in
  show)
    if [[ $3 == LoadState ]]; then
      if [[ $5 == piweb-update@install-check.service && $(cat "$UNITS/piweb-update@.service") == invalid ]]; then echo bad-setting; else echo loaded; fi
    elif [[ $5 == piweb-update.socket && -n $FOREIGN ]]; then echo "$FOREIGN"; fi ;;
  is-active) [[ -f $ACTIVE ]] ;;
  is-enabled) [[ -f $ENABLED ]] ;;
  enable) touch "$ENABLED" ;;
  disable) rm -f -- "$ENABLED" ;;
  stop) rm -f -- "$ACTIVE" ;;
  start|restart)
    rm -f -- "$ACTIVE"
    content=$(cat "$UNITS/piweb-update.socket")
    printf '%s %s\\n' "$1" "$content" >>"$LOG"
    [[ $content != broken ]] || exit 1
    printf '%s' "$content" >"$ACTIVE" ;;
  daemon-reload) echo reload >>"$LOG" ;;
  *) exit 2 ;;
esac
`, { mode: 0o755 });
  const set = (path, socketText, serviceText) => {
    writeFileSync(join(path, socket), socketText, { mode: 0o644 });
    writeFileSync(join(path, service), serviceText, { mode: 0o644 });
  };
  const run = (socketText, serviceText, foreign = '') => {
    set(source, socketText, serviceText);
    return spawnSync('bash', [join(source, 'enable-updates.sh')], {
      encoding: 'utf8', timeout: 5000,
      env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, ACTIVE: active, ENABLED: enabled, UNITS: units, LOG: log, FOREIGN: foreign },
    });
  };
  const legacy = (socketText, serviceText) => {
    const deploy = join(root, 'releases/release.abc12345/deploy');
    mkdirSync(deploy, { recursive: true, mode: 0o755 });
    set(deploy, socketText, serviceText);
    set(units, socketText, serviceText);
    writeFileSync(active, socketText);
    writeFileSync(enabled, '');
  };
  return { units, active, enabled, log, receipt, run, legacy };
}

const ok = result => assert.equal(result.status, 0, result.stderr || String(result.error));
const fails = (result, reason) => {
  assert.equal(result.status, 1, result.stderr || String(result.error));
  if (reason) assert.match(result.stderr, reason);
};

const linuxOnly = process.platform === 'win32' ? { skip: 'Linux systemd only' } : {};
const linuxTest = (name, fn) => test(name, linuxOnly, fn);

linuxTest('legacy units migrate; later changes use the receipt and only restart a changed socket', t => {
  const { units, active, enabled, log, receipt, run, legacy } = fixture(t);
  legacy('socket one', 'service one');
  ok(run('socket two', 'service two'));
  assert.ok(existsSync(receipt));
  assert.ok(existsSync(enabled));
  assert.equal(read(active), 'socket two');
  assert.equal(read(join(units, service)), 'service two');
  assert.equal(read(log), 'reload\nrestart socket two\n');
  const previousReceipt = read(receipt);
  ok(run('socket two', 'service three'));
  assert.notEqual(read(receipt), previousReceipt);
  assert.equal(read(join(units, service)), 'service three');
  ok(run('socket two', 'service three'));
  assert.equal(read(log), 'reload\nrestart socket two\nreload\n');
});

linuxTest('unknown, overridden and locally edited units are never replaced', t => {
  const { units, run, receipt } = fixture(t);
  const path = join(units, socket);
  writeFileSync(path, '# Managed by PiWeb\ncustom', { mode: 0o644 });
  fails(run('socket one', 'service one'), /unrecognized/);
  assert.equal(read(path), '# Managed by PiWeb\ncustom');
  assert.ok(!existsSync(receipt));
  rmSync(path);
  fails(run('socket one', 'service one', '/run/systemd/system/custom.socket'), /unmanaged/);
  ok(run('socket one', 'service one'));
  assert.ok(existsSync(receipt));
  writeFileSync(path, 'local edit');
  fails(run('socket two', 'service two'), /locally modified/);
  assert.equal(read(path), 'local edit');
  assert.equal(read(join(units, service)), 'service one');
});

linuxTest('failed activation restores the previous files, socket and receipt', t => {
  const { units, active, enabled, log, receipt, run } = fixture(t);
  ok(run('socket one', 'service one'));
  const previousReceipt = read(receipt);
  fails(run('broken', 'service two'));
  assert.equal(read(join(units, socket)), 'socket one');
  assert.equal(read(join(units, service)), 'service one');
  assert.equal(read(active), 'socket one');
  assert.ok(existsSync(enabled));
  assert.equal(read(receipt), previousReceipt);
  assert.match(read(log), /restart broken\nreload\nrestart socket one\n$/);
  ok(run('socket two', 'service two'));
  assert.equal(read(active), 'socket two');
});

linuxTest('a template that fails to load is rolled back without restarting the socket', t => {
  const { units, active, log, receipt, run } = fixture(t);
  ok(run('socket one', 'service one'));
  const previousReceipt = read(receipt);
  fails(run('socket one', 'invalid'), /could not load update unit/);
  assert.equal(read(join(units, service)), 'service one');
  assert.equal(read(active), 'socket one');
  assert.equal(read(receipt), previousReceipt);
  assert.equal(read(log), 'reload\nstart socket one\nreload\nreload\n');
});

linuxTest('failed first installation removes the new units and leaves no receipt', t => {
  const { units, active, enabled, receipt, run } = fixture(t);
  fails(run('broken', 'service one'));
  for (const path of [active, enabled, receipt, join(units, socket), join(units, service)]) assert.ok(!existsSync(path));
  ok(run('socket one', 'service one'));
});
