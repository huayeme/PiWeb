export const REPOSITORY = 'huayeme/PiWeb';
const API = 'https://api.github.com/repositories/1476766848';
const VERSION_SOURCE = '(?:0|[1-9][0-9]{0,8})\\.(?:0|[1-9][0-9]{0,8})\\.(?:0|[1-9][0-9]{0,8})';
const VERSION = new RegExp(`^${VERSION_SOURCE}$`);
export const SIGNER_WORKFLOW = `${REPOSITORY}/.github/workflows/release.yml`;
export const MAX_ARCHIVE = 64 * 1024 * 1024;
export const MAX_BUNDLE = 512 * 1024;

export function isVersion(value) {
  return typeof value === 'string' && value.trim() === value && VERSION.test(value);
}

export function isNewer(candidate, current) {
  if (!isVersion(candidate) || !isVersion(current)) return false;
  const before = current.split('.').map(Number);
  for (const [index, part] of candidate.split('.').entries()) {
    const diff = Number(part) - before[index];
    if (diff) return diff > 0;
  }
  return false;
}

export function parseRelease(data) {
  if (data?.draft !== false || data?.prerelease !== false || typeof data.tag_name !== 'string') return null;
  const tag = data.tag_name;
  const version = tag.slice(1);
  if (!tag.startsWith('v') || !isVersion(version)) return null;
  const expectedUrl = `https://github.com/${REPOSITORY}/releases/tag/${tag}`;
  const url = typeof data.html_url === 'string' && data.html_url === expectedUrl ? data.html_url : expectedUrl;
  const base = `https://github.com/${REPOSITORY}/releases/download/${tag}/`;
  const archiveName = new RegExp(`^PiWeb-v${version.replaceAll('.', '\\.')}-[0-9]{8}-src\\.tar\\.gz$`);
  const assets = Array.isArray(data.assets) ? data.assets.filter(asset => asset && typeof asset.name === 'string') : [];
  const permitted = (asset, limit) => asset.state === 'uploaded'
    && Number.isSafeInteger(asset.size)
    && asset.size > 0
    && asset.size <= limit
    && asset.browser_download_url === base + asset.name;

  const pairs = [];
  for (const archive of assets) {
    if (!archiveName.test(archive.name) || !permitted(archive, MAX_ARCHIVE)) continue;
    const bundles = assets.filter(asset => asset.name === `${archive.name}.sigstore.json` && permitted(asset, MAX_BUNDLE));
    if (bundles.length === 1) {
      pairs.push({
        archive: { name: archive.name, url: archive.browser_download_url, size: archive.size },
        bundle: { name: bundles[0].name, url: bundles[0].browser_download_url, size: bundles[0].size },
      });
    }
  }
  return { tag, version, url, files: pairs.length === 1 ? pairs[0] : null };
}

async function github(path, fetcher) {
  const response = await fetcher(`${API}${path}`, {
    signal: AbortSignal.timeout(12000),
    redirect: 'error',
    headers: {
      accept: 'application/vnd.github+json',
      'x-github-api-version': '2022-11-28',
      'user-agent': 'PiWeb-Updater',
    },
  });
  if (response.status === 404 && path === '/releases/latest') return null;
  if (!response.ok) throw new Error(`GitHub responded with HTTP ${response.status}`);
  return response.json();
}

export async function latestRelease(fetcher = fetch) {
  return parseRelease(await github('/releases/latest', fetcher));
}

export async function releaseCommit(tag, fetcher = fetch) {
  if (typeof tag !== 'string' || !tag.startsWith('v') || !isVersion(tag.slice(1))) {
    throw new Error('Invalid release tag');
  }
  const sha = (await github(`/commits/${tag}`, fetcher))?.sha;
  if (typeof sha !== 'string' || !/^[0-9a-f]{40}$/.test(sha)) {
    throw new Error('GitHub returned no release commit');
  }
  return sha;
}
