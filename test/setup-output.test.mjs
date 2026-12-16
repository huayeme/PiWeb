import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { acquireInstanceLock, initializeConfigFile, loadInstanceConfig } from '../core/instance-config.mjs';
import { resolveInstancePaths } from '../core/instance-paths.mjs';
import { startServiceHost } from '../deploy/service-host.mjs';
import { deploymentSetupLine, HOST_SERVER_LOG_PREFIX, setupCodeFromHostLog } from '../deploy/setup-output.mjs';

const fixtureCode = 'a'.repeat(43);
const codeLine = `Signet one-time setup code (valid for 15 minutes): ${fixtureCode}`;

function makeRoot() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'piweb-setup-output-'));
}

function removeRoot(root) {
  fs.rmSync(root, {recursive:true, force:true, maxRetries:10, retryDelay:100});
}

test('managed host captures the setup code in the configured service log by default', {timeout:10000}, async t => {
  const root = makeRoot();
  initializeConfigFile(root);
  fs.writeFileSync(path.join(root, 'server.mjs'), `
    console.error(${JSON.stringify(codeLine)});
    process.on('message', message => { if (message.type === 'piweb:shutdown') process.exit(0); });
  `);
  let finish;
  const exited = new Promise(resolve => { finish = resolve; });
  const host = startServiceHost({rootDir:root, onExit:finish});
  t.after(async () => {
    host.shutdown();
    await exited;
    removeRoot(root);
  });

  const {paths} = loadInstanceConfig(root);
  const deadline = Date.now() + 4000;
  const pid = host.getChild().pid;
  while (Date.now() < deadline) {
    if (setupCodeFromHostLog(paths.serviceLogFile, pid) === fixtureCode) return;
    await delay(30);
  }
  assert.fail('Managed host did not capture its startup setup code.');
});

test('managed setup lookup handles rotation and refuses codes from earlier processes', t => {
  const root = makeRoot();
  t.after(() => removeRoot(root));
  const file = path.join(root, 'piweb.log');
  fs.writeFileSync(`${file}.1`, `${HOST_SERVER_LOG_PREFIX}41\n`);
  fs.writeFileSync(file, `${codeLine}\n`);
  assert.equal(setupCodeFromHostLog(file, 41), fixtureCode);
  assert.equal(setupCodeFromHostLog(file, 42), null);

  fs.appendFileSync(file, `${HOST_SERVER_LOG_PREFIX}42\n[PiWeb] Ready\n`);
  assert.equal(setupCodeFromHostLog(file, 42), null);
});

test('deployment prints a code only while the active site needs a password', async t => {
  const dataDir = makeRoot();
  const release = acquireInstanceLock(dataDir);
  t.after(() => { release(); removeRoot(dataDir); });
  let setupRequired = true;
  let reads = 0;
  const options = {
    host:'127.0.0.1', port:5599, dataDir,
    fetcher:async () => Response.json({setupRequired}),
    readCode(pid) {
      assert.equal(pid, process.pid);
      reads++;
      return fixtureCode;
    },
  };
  assert.equal(await deploymentSetupLine(options), codeLine);
  setupRequired = false;
  assert.equal(await deploymentSetupLine(options), null);
  setupRequired = true;
  const {lockFile} = resolveInstancePaths(dataDir);
  const lock = JSON.parse(fs.readFileSync(lockFile, 'utf8'));
  lock.startedAt = new Date(Date.now() - 16 * 60_000).toISOString();
  fs.writeFileSync(lockFile, JSON.stringify(lock));
  assert.match(await deploymentSetupLine(options), /--restart to generate a new installation code/);
  assert.equal(reads, 1);
});
