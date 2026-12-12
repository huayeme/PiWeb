import { readFile } from 'node:fs/promises';
import { isNewer, isVersion, latestRelease } from './releases.mjs';

const packageFile = new URL('../../package.json', import.meta.url);

export async function createUpdates({
  version,
  findRelease = latestRelease,
  now = Date.now,
} = {}) {
  version ??= JSON.parse(await readFile(packageFile, 'utf8')).version;
  if (!isVersion(version)) throw new Error('Invalid installed version');

  let cached = null;
  let checkedAt = -Infinity;
  let checking = null;

  const latest = () => {
    if (now() - checkedAt < 60000) return cached;
    if (!checking) {
      checking = Promise.resolve()
        .then(findRelease)
        .then(release => {
          cached = release;
          checkedAt = now();
          return release;
        })
        .finally(() => { checking = null; });
    }
    return checking;
  };

  const state = async () => ({ version });

  return {
    state,
    async check() {
      const release = await latest();
      const newer = Boolean(release && isNewer(release.version, version));
      return {
        version,
        latest: release?.version ?? null,
        newer,
        url: release?.url ?? null,
      };
    },
  };
}
