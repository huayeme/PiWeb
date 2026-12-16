import fs from 'node:fs';
import { readInstanceLock } from '../core/instance-config.mjs';
import { connectHostFor } from './health.mjs';

export const HOST_SERVER_LOG_PREFIX = '[PiWeb host] Starting server PID ';
const CODE_LINE = /^Signet one-time setup code \(valid for 15 minutes\): ([\w-]{43})\r?$/m;
const CODE_LIFETIME_MS = 15 * 60_000;

export function setupCodeFromLog(log) {
  return CODE_LINE.exec(log)?.[1] ?? null;
}

export function setupCodeFromHostLog(logFile, pid) {
  const read = file => {
    try { return fs.readFileSync(file, 'utf8'); }
    catch { return ''; }
  };
  let lines = read(logFile).split(/\r?\n/);
  let start = lines.findLastIndex(line => line.startsWith(HOST_SERVER_LOG_PREFIX));
  if (start < 0) {
    lines = [...read(`${logFile}.1`).split(/\r?\n/), ...lines];
    start = lines.findLastIndex(line => line.startsWith(HOST_SERVER_LOG_PREFIX));
  }
  if (start < 0 || lines[start] !== `${HOST_SERVER_LOG_PREFIX}${pid}`) return null;
  return setupCodeFromLog(lines.slice(start + 1).join('\n'));
}

export async function deploymentSetupLine({host, port, dataDir, readCode, fetcher = fetch}) {
  const instance = readInstanceLock(dataDir);
  if (!instance?.alive) return null;
  try {
    const response = await fetcher(`http://${connectHostFor(host)}:${port}/api/me`, {
      signal:AbortSignal.timeout(2000),
      redirect:'error',
    });
    if (!response.ok) {
      await response.body?.cancel();
      return null;
    }
    if ((await response.json())?.setupRequired !== true) return null;
  } catch {
    return null;
  }

  const expired = Date.now() - Date.parse(instance.startedAt) >= CODE_LIFETIME_MS;
  let code;
  if (!expired) {
    try { code = readCode(instance.pid); } catch {}
  }
  const current = readInstanceLock(dataDir);
  if (!current?.alive || current.pid !== instance.pid || current.startedAt !== instance.startedAt) return null;
  if (expired) return 'Site password setup is required. Run node deploy.mjs --restart to generate a new installation code.';
  return code && /^[\w-]{43}$/.test(code)
    ? `Signet one-time setup code (valid for 15 minutes): ${code}`
    : 'Site password setup is required. See the service log for the installation code.';
}
