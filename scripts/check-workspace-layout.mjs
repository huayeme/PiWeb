import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const origin = 'http://piweb.test';
const extension = new URL('../agent/extensions/browser/', import.meta.url);
const extensionBrowsers = fileURLToPath(new URL('.browsers', extension));
if (process.env.PLAYWRIGHT_BROWSERS_PATH === undefined && existsSync(extensionBrowsers)) {
  process.env.PLAYWRIGHT_BROWSERS_PATH = extensionBrowsers;
}
const { chromium } = createRequire(new URL('package.json', extension))('playwright');
const publicDir = new URL('../public/', import.meta.url);
const scripts = new Map([
  ['/i18n.js', new URL('../shared/i18n.js', import.meta.url)],
  ['/core/ui-common.js', new URL('core/ui-common.js', publicDir)],
  ['/chat/workspace-ui.js', new URL('chat/workspace-ui.js', publicDir)],
]);
const html = (await readFile(new URL('index.html', publicDir), 'utf8'))
  .replace(/<script src="([^"]+)"><\/script>/g, (tag, src) => scripts.has(src) ? tag : '')
  .replace(/<link\b[^>]*href="\/vendor\/[^>]+>\s*/g, '');

const cwd = '/fixture/' + 'long-directory/'.repeat(8) + 'PiWeb';
const workspaceId = 'c5d95800-8f53-4acf-8512-778280227ee5';
const archivedTitles = ['很长的归档会话标题'.repeat(20), '第二条归档会话'];

async function loadWorkspace(page, theme) {
  // Use the real shell, styles, and workspace UI, with only the data layer stubbed.
  await page.route(`${origin}/**`, async route => {
    const url = new URL(route.request().url());
    const { pathname } = url;
    if (pathname === '/') return route.fulfill({ contentType: 'text/html', body: html });
    if (scripts.has(pathname)) return route.fulfill({ contentType: 'text/javascript', path: fileURLToPath(scripts.get(pathname)) });
    if (/^\/css\/[\w-]+\.css$/.test(pathname)) {
      return route.fulfill({ contentType: 'text/css', path: fileURLToPath(new URL(pathname.slice(1), publicDir)) });
    }
    if (pathname === '/icon.svg') return route.fulfill({ path: fileURLToPath(new URL('icon.svg', publicDir)) });
    return route.fulfill({ status: 404 });
  });
  await page.goto(origin);
  await page.evaluate(async ({ cwd, workspaceId, archivedTitles, theme }) => {
    PiI18n.setLocale('zh-CN');
    document.documentElement.dataset.theme = theme;
    const sessions = archivedTitles.map((title, i) => ({
      id: `archive-${i}`, title, archived: true, workspaceId, modified: Date.now() - 3600000 - i * 1000, messageCount: 120,
    }));
    const workspace = PiWorkspaceUI.create({
      ui: PiUI,
      capabilities: { workspaces: true },
      data: {
        read: async (_, options) => ({ current:workspaceId, dirs: [{ id:workspaceId, dir: cwd, label: 'PiWeb', current: true, sessions: options?.url ? sessions : [] }] }),
        run: async (_, __, render) => render(),
      },
      status() {},
    });
    await workspace.refresh();
  }, { cwd, workspaceId, archivedTitles, theme });
}

const menuState = summary => summary.evaluate(el => {
  const { color, backgroundColor } = getComputedStyle(el);
  const probe = document.createElement('span');
  probe.style.color = 'var(--fg)';
  probe.style.backgroundColor = 'var(--fill)';
  el.append(probe);
  const expected = getComputedStyle(probe);
  const matches = color === expected.color && backgroundColor === expected.backgroundColor;
  probe.remove();
  return matches;
});

for (const [mode, viewport, isMobile, theme] of [
  ['phone', { width: 320, height: 560 }, true, 'dark'],
  ['desktop', { width: 1280, height: 900 }, false, 'light'],
]) {
  test(`workspace menu and dialogs on ${mode}`, { timeout: 20000 }, async t => {
    const browser = await chromium.launch();
    t.after(() => browser.close());
    const page = await browser.newPage({ viewport, isMobile, hasTouch: isMobile, reducedMotion: 'reduce' });
    page.setDefaultTimeout(5000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await loadWorkspace(page, theme);
    if (isMobile) await page.locator('#nav').tap();

    const menu = page.locator('.workspace-menu');
    const summary = menu.locator('summary');
    const activate = locator => isMobile ? locator.tap() : locator.click();
    assert.equal(await menuState(summary), false, 'closed menu starts unhighlighted');
    if (!isMobile) {
      await summary.hover();
      assert.equal(await menuState(summary), true, 'menu has a visible hover state');
    }
    await activate(summary);
    if (!isMobile) await page.mouse.move(viewport.width - 1, viewport.height - 1);
    assert.equal(await menu.evaluate(el => el.open), true);
    assert.equal(await menuState(summary), true, 'open menu stays highlighted without hover');

    await activate(menu.getByRole('button', { name: '工作区详情' }));
    const details = page.locator('dialog.workspace-details[open]');
    const path = details.locator('.workspace-directory');
    const copy = details.locator('.workspace-copy');
    assert.equal(await path.textContent(), cwd, 'workspace details still show the path');
    const [pathBox, copyBox] = await Promise.all([path.boundingBox(), copy.boundingBox()]);
    assert.equal(copyBox.x - (pathBox.x + pathBox.width), 8,
      'the path and copy button have an 8px gap at the default font size');
    await activate(details.locator('.x'));
    await details.waitFor({ state: 'detached' });

    await activate(page.locator('#historyManage'));
    const rows = page.locator('dialog.history-dialog[open] .session-row');
    await rows.last().waitFor();
    assert.equal(await rows.count(), archivedTitles.length);
    assert.deepEqual(await rows.locator('.session-title').allTextContents(), archivedTitles);
    for (const row of await rows.all()) {
      assert.doesNotMatch(await row.textContent(), /long-directory/);
      assert.equal(await row.locator('.session-workspace').count(), 0, 'history does not render a path field');
      const [card, info, restore] = await Promise.all([
        row.boundingBox(), row.locator('.sess').boundingBox(), row.locator('.session-archive-action').boundingBox(),
      ]);
      assert.ok(info.x + info.width <= restore.x && restore.x + restore.width <= card.x + card.width,
        'restore button occupies a separate column within the card');
    }
    assert.deepEqual(errors, []);
  });
}
