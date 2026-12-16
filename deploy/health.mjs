import net from 'node:net';
import { readInstanceLock } from '../core/instance-config.mjs';
import { sameFilesystemPath } from '../core/instance-paths.mjs';

export function connectHostFor(host) {
  if (!host || host === '0.0.0.0') return '127.0.0.1';
  if (host === '::' || host === '[::]') return '[::1]';
  return host.includes(':') && !host.startsWith('[') ? `[${host}]` : host;
}

export async function waitServerHealthy({
  host,
  port,
  dataDir,
  expectedVersion = null,
  expectedAppDir = null,
  previousPid = null,
  timeoutMs = 30_000,
  intervalMs = 500,
  fetcher = fetch,
  extraCheck = null,
}) {
  const origin = `http://${connectHostFor(host)}:${port}`;
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      if (extraCheck && !(await extraCheck())) {
        await new Promise(resolve => setTimeout(resolve, intervalMs));
        continue;
      }
      const lock = readInstanceLock(dataDir);
      const pidMatches = !previousPid || (lock?.alive && lock.pid !== previousPid);
      const versionMatches = !expectedVersion || lock?.appVersion === expectedVersion;
      const appMatches = !expectedAppDir || (lock?.alive && lock.appDir && sameFilesystemPath(lock.appDir, expectedAppDir));
      if (pidMatches && versionMatches && appMatches) {
        const setup = await fetcher(`${origin}/setup.html`, { signal: AbortSignal.timeout(2000), redirect: 'manual' });
        await setup.body?.cancel();
        if (setup.status === 200) {
          const accessRes = await fetcher(`${origin}/api/site/access`, { signal: AbortSignal.timeout(2000), redirect: 'manual' });
          await accessRes.body?.cancel();
          if (accessRes.status === 401 && accessRes.headers.get('x-pi-site-entry') === 'login') {
            return true;
          }
        }
      }
    } catch {}
    await new Promise(resolve => setTimeout(resolve, intervalMs));
  }
  return false;
}

export async function checkPortFree(host, port) {
  if (!port) return;
  await new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.unref();
    probe.once('error', /** @param {NodeJS.ErrnoException} error */ error => {
      if (error.code === 'EADDRINUSE') {
        reject(new Error(`TCP port ${host}:${port} is already in use. Configure a free port in piweb.config.json.`));
      } else {
        resolve(undefined);
      }
    });
    probe.listen(port, host, () => probe.close(() => resolve(undefined)));
  });
}

export async function waitProcessGone(checkAlive, timeoutMs = 8_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (!checkAlive()) return true;
    await new Promise(resolve => setTimeout(resolve, 200));
  }
  return !checkAlive();
}
