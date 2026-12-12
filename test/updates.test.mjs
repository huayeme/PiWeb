import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isNewer, isVersion, parseRelease, REPOSITORY } from '../features/updates/releases.mjs';
import { createUpdates } from '../features/updates/service.mjs';

const tag = 'v0.3.0';
const metadata = () => ({
  tag_name: tag,
  draft: false,
  prerelease: false,
  html_url: `https://github.com/${REPOSITORY}/releases/tag/${tag}`,
});

test('only newer stable versions and published releases are recognized', () => {
  assert.equal(isNewer('0.2.0', '0.1.20'), true);
  for (const version of ['0.1.1', '0.1.0', '01.1.2', '0.1.2-rc.1', '0.1.2\n', '../0.1.2']) {
    assert.equal(isNewer(version, '0.1.1'), false);
  }
  assert.equal(isVersion('0.1.2\r'), false);
  assert.equal(isVersion('0.3.0'), true);

  assert.deepEqual(parseRelease(metadata()), {
    tag,
    version: '0.3.0',
    url: `https://github.com/${REPOSITORY}/releases/tag/${tag}`,
  });
  assert.equal(parseRelease({ ...metadata(), prerelease: true }), null);
  assert.equal(parseRelease({ ...metadata(), draft: true }), null);
  assert.equal(parseRelease({ ...metadata(), tag_name: '0.3.0' }), null);
  assert.equal(
    parseRelease({ ...metadata(), html_url: 'https://other.example/evil' }).url,
    `https://github.com/${REPOSITORY}/releases/tag/${tag}`
  );
});

test('update service is read-only, explicit, cached for 60s, and deduplicates concurrent checks', async () => {
  let checks = 0;
  let now = 100000;
  const updates = await createUpdates({
    version: '0.2.0',
    now: () => now,
    findRelease: async () => {
      checks++;
      return parseRelease(metadata());
    },
  });

  assert.deepEqual(await updates.state(), { version: '0.2.0' });
  assert.equal(checks, 0);

  const [first, second] = await Promise.all([updates.check(), updates.check()]);
  assert.equal(checks, 1);
  assert.deepEqual(first, {
    version: '0.2.0',
    latest: '0.3.0',
    newer: true,
    url: `https://github.com/${REPOSITORY}/releases/tag/${tag}`,
  });
  assert.deepEqual(second, first);

  now += 61000;
  await updates.check();
  assert.equal(checks, 2);
});
