export const REPOSITORY = 'huayeme/PiWeb';
const API = 'https://api.github.com/repositories/1476766848';
const VERSION_SOURCE = '(?:0|[1-9][0-9]{0,8})\\.(?:0|[1-9][0-9]{0,8})\\.(?:0|[1-9][0-9]{0,8})';
const VERSION = new RegExp(`^${VERSION_SOURCE}$`);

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
  return { tag, version, url };
}

async function github(path, fetcher) {
  const response = await fetcher(`${API}${path}`, {
    signal: AbortSignal.timeout(12000),
    redirect: 'error',
    headers: {
      accept: 'application/vnd.github+json',
      'x-github-api-version': '2022-11-28',
      'user-agent': 'PiWeb-VersionCheck',
    },
  });
  if (response.status === 404 && path === '/releases/latest') return null;
  if (!response.ok) throw new Error(`GitHub responded with HTTP ${response.status}`);
  return response.json();
}

export async function latestRelease(fetcher = fetch) {
  return parseRelease(await github('/releases/latest', fetcher));
}
