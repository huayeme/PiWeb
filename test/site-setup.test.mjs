import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { copyFile, mkdir, mkdtemp, readFile, rename, rm, symlink, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { SETTINGS } from '../features/settings/settings-schema.mjs';
import { t as i18n } from '../shared/i18n.js';

const root = fileURLToPath(new URL('..', import.meta.url));
const password = 'PiWebFixture!23';
const newPassword = 'PiWebFixture!45';

async function listen(t, server) {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => { server.closeAllConnections(); server.close(); });
  return `http://127.0.0.1:${server.address().port}`;
}

function browser(origin) {
  const cookies = new Map();
  let csrfCookie = null;
  return async (path, { data, csrf = true, headers = {} } = {}) => {
    const requestHeaders = new Headers(headers);
    requestHeaders.set('cookie', [...cookies].map(([name, value]) => `${name}=${value}`).join('; '));
    if (data !== undefined) requestHeaders.set('content-type', 'application/json');
    if (data !== undefined && csrf && csrfCookie && cookies.has(csrfCookie)) requestHeaders.set('x-csrf-token', cookies.get(csrfCookie));
    const response = await fetch(origin + path, {
      method: data === undefined ? 'GET' : 'POST', headers: requestHeaders,
      body: JSON.stringify(data), redirect: 'manual', signal: AbortSignal.timeout(15000),
    });
    const nextCsrfCookie = response.headers.get('x-pi-csrf-cookie');
    if (nextCsrfCookie) csrfCookie = nextCsrfCookie;
    for (const header of response.headers.getSetCookie()) {
      const eq = header.indexOf('=');
      cookies.set(header.slice(0, eq), header.slice(eq + 1).split(';', 1)[0]);
    }
    return response;
  };
}

function workspaceRequest(path, workspace) {
  const url = new URL(path, 'http://fixture');
  url.searchParams.set('workspace', workspace);
  return url.pathname + url.search;
}

const workspaceIdPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

async function checkWorkspaceRoutes(request, a, b, dir, legacy) {
  const source = { 'x-chat-panel': 'workspace-a' };
  const target = { 'x-chat-panel': 'workspace-b' };
  const state = async (workspace, headers) => {
    const response = await request(workspace == null ? '/api/state' : workspaceRequest('/api/state', workspace), { headers });
    assert.equal(response.status, 200);
    return response.json();
  };
  const initial = await state(null, source);
  const aId = initial.workspaceId;
  assert.match(aId, workspaceIdPattern);
  assert.ok(!JSON.stringify(initial).includes(a), 'state does not expose the working directory');
  assert.equal((await state(a, source)).workspaceId, aId, 'a registered legacy URL resolves to the new ID');
  assert.equal((await state(legacy.path, source)).workspaceId, aId);
  assert.equal((await state(legacy.id, source)).workspaceId, aId);
  assert.equal((await request(workspaceRequest('/api/state', b), { headers:target })).status, 404, 'an unregistered directory never falls back');
  const registered = await request(workspaceRequest('/api/dirs/add', aId), { headers:source, data:{dir:b} });
  assert.equal(registered.status, 200);
  const {workspaceId:bId} = await registered.json();
  assert.match(bId, workspaceIdPattern);
  assert.notEqual(bId, aId);
  assert.deepEqual(await (await request('/api/dirs/add', { data:{dir:b} })).json(), {ok:true,workspaceId:bId,dir:b});
  assert.equal((await state(aId, source)).sessionId, initial.sessionId);
  const events = new URL(workspaceRequest('/api/events', bId), 'http://fixture');
  events.searchParams.set('panel', target['x-chat-panel']);
  const stream = await request(events.pathname + events.search);
  assert.equal(stream.status, 200);
  const reader = stream.body.getReader();
  try {
    const decoder = new TextDecoder();
    let buffer = '';
    while (!buffer.includes('data: ') || !buffer.endsWith('\n\n')) {
      const chunk = await reader.read();
      assert.equal(chunk.done, false);
      buffer += decoder.decode(chunk.value, {stream:true});
    }
    const connection = JSON.parse(buffer.split('\n').find(line => line.startsWith('data: ')).slice(6));
    assert.equal(connection.kind, 'connection-state');
    assert.equal(connection.sessionId, null, 'connecting events does not attach another tab’s session');
  } finally { await reader.cancel(); }
  assert.equal((await state(bId, target)).workspaceId, bId);
  const missing = '00000000-0000-4000-8000-000000000000';
  assert.equal((await request(workspaceRequest('/api/state', missing), { headers:target })).status, 404);
  assert.equal((await request('/api/dir', { headers:source, data:{workspaceId:bId} })).status, 409);
  assert.equal((await request(workspaceRequest('/api/new', aId), { headers:source, data:{workspaceId:bId} })).status, 409);
  assert.equal((await request(workspaceRequest('/api/state', bId), { headers:source })).status, 409, 'a bound panel cannot change workspace by reusing its ID');
  assert.equal((await request(workspaceRequest('/api/state', bId), { headers:{'x-chat-panel':'wrong-session','x-session-id':initial.sessionId} })).status, 409);
  const aScope = { headers:source };
  const bScope = { headers:target };
  assert.equal((await request(workspaceRequest('/api/dirs/rename', bId), {...bScope,data:{workspaceId:bId,name:'Workspace B'}})).status, 200);
  const search = (id, scope) => request(workspaceRequest('/api/sessions?q=scope-needle', id), scope);
  await mkdir(join(dir, 'sessions'), {recursive:true});
  const fixtures = [['search-a', legacy.path], ['search-b', b], ['search-archived', b]];
  for (const [id, cwd] of fixtures) {
    const entries = [
      {type:'session', id, cwd},
      {type:'session_info', name:`scope-needle ${id}`},
      {type:'message', message:{role:'user', content:'scope-needle in a message'}},
    ];
    await writeFile(join(dir, 'sessions', `${id}.jsonl`), entries.map(entry => JSON.stringify(entry)).join('\n') + '\n');
  }
  const bookmarked = await state(legacy.id, {'x-chat-panel':'legacy-reopen','x-session-id':'search-a'});
  assert.equal(bookmarked.sessionId, 'search-a');
  assert.equal(bookmarked.workspaceId, aId);
  assert.equal((await request('/api/session/archive', {...aScope, data:{id:'search-archived', archived:true}})).status, 409);
  assert.equal((await request('/api/session/archive', {...bScope, data:{id:'search-archived', archived:true}})).status, 200);
  for (const [id, scope, expected] of [[aId, aScope, 'search-a'], [bId, bScope, 'search-b']]) {
    const response = await search(id, scope);
    assert.equal(response.status, 200);
    const {titles, messages} = await response.json();
    assert.deepEqual(titles.map(row => row.id), [expected]);
    assert.deepEqual(messages.map(row => row.id), [expected]);
  }
  assert.equal((await search(bId, aScope)).status, 409);
  const prompt = workspaceRequest('/api/prompt-settings?scope=project', bId);
  assert.equal((await request(prompt, aScope)).status, 409);
  const firstPrompt = await (await request(prompt, bScope)).json();
  const savedPrompt = await request(prompt, {...bScope, data:{scope:'project', revision:firstPrompt.revision, action:'save', content:'Fixture rules'}});
  assert.equal(savedPrompt.status, 200, await savedPrompt.text());
  assert.equal(await readFile(join(b, 'AGENTS.md'), 'utf8'), 'Fixture rules');
  const workspaceSettings = workspaceRequest('/api/workspace/settings', bId);
  const setInheritance = (value, options = bScope) => request(workspaceSettings, {...options, data:{readParentAgents:value}});
  const readPrompt = async (id, options) => (await request(workspaceRequest('/api/prompt-settings?scope=project', id), options)).json();
  assert.equal((await setInheritance(false, aScope)).status, 409);
  assert.equal((await setInheritance('false')).status, 400);
  await writeFile(join(dir, 'AGENTS.md'), 'Parent workspace rules');
  const parentSource = data => data.sources.some(source => source.path === join(dir, 'AGENTS.md'));
  assert.equal(parentSource(await readPrompt(bId, bScope)), true);
  assert.equal((await setInheritance(false)).status, 200);
  assert.equal(parentSource(await readPrompt(bId, bScope)), false);
  assert.equal(parentSource(await readPrompt(aId, aScope)), true);
  const storedDirectories = JSON.parse(await readFile(join(dir, 'config', 'directories.json'), 'utf8'));
  assert.deepEqual(storedDirectories.settings, {[b]:{readParentAgents:false}});
  assert.equal((await request('/api/settings', {data:{patch:{readParentAgents:false}}})).status, 200);
  assert.equal((await setInheritance(true)).status, 200);
  assert.equal(parentSource(await readPrompt(aId, aScope)), false);
  assert.equal(parentSource(await readPrompt(bId, bScope)), true);
  assert.equal((await setInheritance(null)).status, 200);
  assert.equal(parentSource(await readPrompt(bId, bScope)), false);
  assert.equal((await request('/api/settings', {data:{remove:['readParentAgents']}})).status, 200);
  assert.equal(parentSource(await readPrompt(bId, bScope)), true);
  assert.equal((await request(workspaceRequest('/api/new', bId), {...bScope, data:{workspaceId:bId}})).status, 200);
  const session = await state(bId, target);
  for (const [id, dir, expected, headers] of [[aId, a, 'Legacy workspace', source], [bId, b, 'Workspace B', target]]) {
    const dirs = await (await request(workspaceRequest('/api/dirs', id), { headers })).json();
    assert.equal(dirs.current, id);
    const chosen = dirs.dirs.filter(dir => dir.current);
    assert.deepEqual(chosen.map(row => [row.id,row.dir,row.label]), [[id,dir,expected]]);
    if (id === bId) {
      assert.equal(chosen[0].sessions.find(row => row.id === session.sessionId), undefined, 'empty new chat is not persisted to sidebar');
      const summary = chosen[0].sessions.find(row => row.id === 'search-b');
      assert.equal(summary.workspaceId, bId);
      assert.equal(summary.path, undefined);
      assert.equal(summary.cwd, undefined);
    }
  }
  assert.equal((await (await request('/api/dirs')).json()).current, aId, 'registration does not change the default');
  return {aId, bId, sessionId:'search-b', emptySessionId:session.sessionId};
}

function workspaceChromium() {
  try {
    const { chromium } = createRequire(import.meta.url)('playwright');
    return existsSync(chromium.executablePath()) ? chromium : null;
  } catch (error) { if (error.code === 'MODULE_NOT_FOUND') return null; throw error; }
}

async function checkWorkspaceTabs(t, chromium, origin, a, aId, b) {
  const engine = await chromium.launch();
  t.after(() => engine.close());
  const context = await engine.newContext({reducedMotion:'reduce'});
  context.setDefaultTimeout(10000);
  const left = await context.newPage();
  await left.clock.install();
  const input = page => page.locator('#input');
  const assertSourceInsets = async dialog => {
    const rows = dialog.locator('.prompt-sources .set-item');
    await rows.first().waitFor();
    const insets = await rows.evaluateAll(items => items.map(row => {
      const style = getComputedStyle(row);
      return [style.paddingInlineStart, style.paddingInlineEnd];
    }));
    for (const inset of insets) assert.deepEqual(inset, ['16px', '16px']);
  };
  const openWorkspacePicker = async page => {
    await page.locator('.workspace-switch').click();
    return page.locator('.sheet-back:not([hidden]) .workspace-picker[role="dialog"]');
  };
  const openWorkspace = async (page, dir) => {
    const picker = await openWorkspacePicker(page);
    await picker.getByRole('textbox', {name:'工作区路径'}).fill(dir);
    const [other, response] = await Promise.all([
      context.waitForEvent('page'),
      page.waitForResponse(res => new URL(res.url()).pathname === '/api/dirs/add' && res.ok()),
      page.getByRole('button', {name:'打开', exact:true}).click(),
    ]);
    return {other, workspaceId:(await response.json()).workspaceId};
  };
  const ready = async (page, dir, workspaceId) => {
    await page.bringToFront();
    await page.waitForFunction(({dir, workspaceId}) => new URL(location.href).searchParams.get('workspace') === workspaceId && !!window.chatSessionId &&
      document.querySelector('#workspace-info .dir-path')?.title === dir && !document.querySelector('#send').disabled, {dir,workspaceId});
    assert.ok(!decodeURIComponent(page.url()).includes(dir));
    return page.evaluate(() => window.chatSessionId);
  };
  const send = async (page, text, workspace, sessionId) => {
    await page.bringToFront();
    assert.equal(await input(page).inputValue(), text);
    const [response] = await Promise.all([
      page.waitForResponse(res => new URL(res.url()).pathname === '/api/prompt' && res.request().method() === 'POST'),
      page.locator('#send').click(),
    ]);
    assert.equal(response.status(), 200, await response.text());
    assert.equal(new URL(response.url()).searchParams.get('workspace'), workspace);
    assert.deepEqual(response.request().postDataJSON().sessionId, sessionId);
    await page.locator('.assistant .part').getByText('OK', {exact:true}).waitFor();
    await page.waitForFunction(() => document.querySelector('#status').dataset.state === 'idle');
  };
  await left.goto(origin + workspaceRequest('/', aId));
  assert.equal(new URL(left.url()).pathname, '/setup.html');
  assert.equal(new URL(left.url()).searchParams.get('workspace'), aId);
  await left.locator('#login-password').fill(password);
  await left.locator('#site-login .ui-primary').click();
  const leftId = await ready(left, a, aId);
  // Old authenticated bookmarks convert in place without losing the selected chat.
  await left.goto(origin + workspaceRequest('/?session=' + leftId, a));
  assert.equal(await ready(left, a, aId), leftId);
  await t.test('refresh reveals the shell together after the sidebar finishes', async () => {
    const dirsUrl = /\/api\/dirs(?:\?|$)/;
    let releaseDirs;
    const holdDirs = new Promise(resolve => { releaseDirs = resolve; });
    const delayDirs = async route => { await holdDirs; await route.continue(); };
    await left.route(dirsUrl, delayDirs);
    try {
      await left.reload({waitUntil:'domcontentloaded'});
      await left.locator('body.app-booting:not(.chat-loading) .chat-skeleton').waitFor();
      assert.equal(await left.locator('.sidebar-loading').isVisible(), true);
      assert.equal(await left.locator('.composer-input-skeleton').isVisible(), true);
      assert.equal(await left.locator('#input').isVisible(), false);
      assert.equal(await left.locator('#stream').isVisible(), false);
    } finally {
      releaseDirs();
      await left.locator('body:not(.app-booting)').waitFor();
      await left.unroute(dirsUrl, delayDirs);
    }
    assert.equal(await ready(left, a, aId), leftId);
    assert.equal(await left.locator('#input').isVisible(), true);
    assert.equal(await left.locator('#sessions').isVisible(), true);
  });
  await t.test('a directory mention highlights the full row including its browse action', async () => {
    const matcher = /\/api\/workspace-files(?:\?|$)/;
    const entries = [{name:'目录',relative:'folder',path:`${a}/folder`,directory:true}];
    const composer = input(left);
    await left.route(matcher, route => route.fulfill({json:{entries}}));
    try {
      await composer.fill('@');
      const selected = left.locator('#mentionMenu .mention-row:has([aria-selected="true"])');
      await selected.waitFor();
      const styles = await selected.evaluate(row => ({
        row:getComputedStyle(row).backgroundColor,
        option:getComputedStyle(row.querySelector('.item')).backgroundColor,
        hasBrowse:!!row.querySelector('.mention-browse'),
      }));
      assert.equal(styles.hasBrowse, true);
      assert.notEqual(styles.row, 'rgba(0, 0, 0, 0)');
      assert.equal(styles.option, 'rgba(0, 0, 0, 0)');
    } finally {
      await composer.fill('');
      await left.unroute(matcher);
    }
  });
  await t.test('phone header and composer follow the keyboard viewport', async () => {
    const viewport = left.viewportSize();
    const composer = input(left);
    const draft = '键盘弹起后\n继续输入';
    // Headless Chromium has no onscreen keyboard. Reproduce its viewport resize and pan separately.
    const checkViewport = async (height, top, event) => {
      const layout = await left.evaluate(({height, top, event}) => {
        const view = window.visualViewport;
        Object.defineProperties(view, {
          height: {value:height, configurable:true},
          offsetTop: {value:top, configurable:true},
        });
        view.dispatchEvent(new Event(event));
        const box = selector => document.querySelector(selector).getBoundingClientRect();
        return {headerTop:box('body > header').top, footerBottom:box('footer').bottom, chatHeight:box('#chat').height};
      }, {height, top, event});
      assert.equal(Math.round(layout.headerTop), top, 'header starts at the visible top');
      assert.equal(Math.round(layout.footerBottom), top + height, 'footer ends at the visible bottom');
      assert.ok(layout.chatHeight > 0, 'chat still has room to scroll');
    };
    await left.setViewportSize({width:390, height:760});
    try {
      await composer.fill(draft);
      await checkViewport(480, 0, 'resize');
      await checkViewport(480, 230, 'scroll');
      await checkViewport(760, 0, 'resize');
      assert.equal(await composer.inputValue(), draft);
      assert.equal(await composer.evaluate(el => el === document.activeElement), true);
    } finally {
      await left.evaluate(() => {
        delete window.visualViewport.height;
        delete window.visualViewport.offsetTop;
      });
      await composer.clear();
      await composer.blur();
      await left.setViewportSize(viewport);
    }
  });
  await t.test('workspace picker marks the current row and keeps the open action with its path', async () => {
    const picker = await openWorkspacePicker(left);
    const current = picker.locator('.workspace-picker-open[aria-current="true"]');
    await current.waitFor();
    const stateMark = picker.locator('.workspace-picker-current');
    assert.equal(await stateMark.locator('svg[aria-hidden="true"]').count(), 1);
    assert.equal(await stateMark.textContent(), '');
    const styles = await current.evaluate(button => {
      const row = button.closest('.workspace-picker-row');
      const list = row.parentElement;
      return {button:getComputedStyle(button).backgroundColor, row:getComputedStyle(row).backgroundColor,
        divider:getComputedStyle(list.lastElementChild, '::before').content, border:getComputedStyle(list).borderTopWidth,
        containsMark:row.contains(row.querySelector('.workspace-picker-current'))};
    });
    assert.equal(styles.button, 'rgba(0, 0, 0, 0)');
    assert.notEqual(styles.row, 'rgba(0, 0, 0, 0)');
    assert.equal(styles.containsMark, true);
    assert.equal(styles.divider, 'none');
    assert.equal(styles.border, '0px');
    assert.equal(await picker.locator('.sheet-foot').count(), 0);
    assert.equal(await picker.getByText('输入完整目录路径，在新标签页打开。', {exact:true}).count(), 0);
    const form = picker.getByRole('form', {name:'打开其他工作区'});
    const input = form.getByRole('textbox', {name:'工作区路径'});
    const open = form.getByRole('button', {name:'打开', exact:true});
    assert.equal(await input.getAttribute('placeholder'), '输入或选择目录路径');
    assert.equal(await form.textContent(), '打开');
    const checkAlignment = async () => {
      const field = await input.boundingBox(), button = await open.boundingBox();
      assert.ok(field && button);
      assert.equal(field.y, button.y);
      assert.equal(field.height, button.height);
    };
    await checkAlignment();
    const viewport = left.viewportSize();
    await left.setViewportSize({width:360, height:740});
    await left.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    assert.ok(await picker.locator('.sheet-body').evaluate(body => body.scrollWidth <= body.clientWidth));
    await checkAlignment();
    await left.setViewportSize(viewport);
    await picker.getByRole('button', {name:'关闭', exact:true}).click();
  });

  await t.test('workspace picker validates before opening and toasts errors without a blank tab', async () => {
    const picker = await openWorkspacePicker(left);
    const field = picker.getByRole('textbox', {name:'工作区路径'});
    const missing = join(b, 'does-not-exist');
    const attempts = [];
    await left.exposeFunction('recordWorkspaceOpen', url => attempts.push(url));
    await left.evaluate(() => {
      const original = window.open;
      window.open = (url, ...args) => {
        void window.recordWorkspaceOpen(url);
        if (window.blockWorkspacePopup) { window.blockWorkspacePopup = false; return null; }
        return original.call(window, url, ...args);
      };
    });
    const open = picker.getByRole('button', {name:'打开', exact:true});
    const notice = left.locator('.toast-host .toast[data-level="error"]');
    await open.click();
    await notice.getByText('请输入工作区路径', {exact:true}).waitFor();
    await field.fill(missing);
    await field.press('Enter');
    const confirm = left.getByRole('dialog', {name:'新建目录'});
    await confirm.waitFor();
    await confirm.getByRole('button', {name:'取消', exact:true}).click();
    await confirm.waitFor({state:'detached'});
    assert.deepEqual(attempts, []);
    assert.equal(await field.inputValue(), missing);
    assert.equal(await field.evaluate(node => node === document.activeElement), true);
    assert.ok(await picker.isVisible());

    await left.evaluate(() => { window.blockWorkspacePopup = true; });
    await field.fill(b);
    await open.click();
    const fallback = picker.getByRole('button', {name:'在新标签页打开', exact:true});
    await fallback.waitFor();
    await notice.getByText(i18n('workspace.popupRetry'), {exact:true}).waitFor();
    const [tab] = await Promise.all([context.waitForEvent('page'), fallback.click()]);
    await tab.waitForURL(url => url.searchParams.has('workspace'));
    assert.deepEqual(attempts, [tab.url(), tab.url()]);
    assert.ok(!await picker.isVisible());
    await tab.close();

    const historyPicker = await openWorkspacePicker(left);
    const historyRow = historyPicker.locator('.workspace-picker-open').filter({has:left.getByText(b.split(/[\\/]/).at(-1), {exact:true})});
    await left.evaluate(() => { window.blockWorkspacePopup = true; });
    await historyRow.click();
    await notice.getByText(i18n('workspace.popupRetryHistory'), {exact:true}).waitFor();
    assert.ok(await historyPicker.getByRole('form').getByRole('button', {name:'打开', exact:true}).isVisible());
    const [historyTab] = await Promise.all([context.waitForEvent('page'), historyRow.click()]);
    await historyTab.waitForURL(url => url.searchParams.has('workspace'));
    assert.deepEqual(attempts.slice(2), [historyTab.url(), historyTab.url()]);
    await historyTab.close();
  });

  const leftDraft = '草稿：只给工作区 A';
  const rightDraft = '消息：只给工作区 B';
  await input(left).fill(leftDraft);
  const {other:right, workspaceId:bId} = await openWorkspace(left, b);
  assert.match(bId, workspaceIdPattern);
  const rightId = await ready(right, b, bId);
  assert.notEqual(leftId, rightId);
  assert.equal(await ready(left, a, aId), leftId);
  assert.equal(await input(left).inputValue(), leftDraft);
  assert.equal(await input(right).inputValue(), '');
  await input(right).fill(rightDraft);
  await send(right, rightDraft, bId, rightId);
  await send(left, leftDraft, aId, leftId);
  for (const [page, dir, workspace, id, own, foreign] of [[left,a,aId,leftId,leftDraft,rightDraft], [right,b,bId,rightId,rightDraft,leftDraft]]) {
    await page.reload();
    assert.equal(await ready(page, dir, workspace), id);
    await page.locator('.msg.user').getByText(own, {exact:true}).waitFor();
    assert.equal(await page.locator('.msg.user').getByText(foreign, {exact:true}).count(), 0);
  }

  await t.test('sidebar and hidden workspace rows stay in the current tab until reload', async () => {
    const defaultWorkspaceRow = picker => picker.locator('.workspace-picker-row:has(.workspace-picker-name:text-is("Legacy workspace"))');

    await left.bringToFront();
    await left.locator('#sideToggle').click();
    await left.locator('body.rail').waitFor();
    assert.equal(await right.locator('body.rail').count(), 0);
    await left.locator('#nav').click();

    let picker = await openWorkspacePicker(left);
    await defaultWorkspaceRow(picker).getByRole('button', {name:'隐藏', exact:true}).click();
    await left.getByRole('dialog', {name:'隐藏', exact:true}).getByRole('button', {name:'隐藏', exact:true}).click();
    await defaultWorkspaceRow(picker).waitFor({state:'detached'});
    await picker.getByRole('button', {name:'关闭', exact:true}).click();
    picker = await openWorkspacePicker(left);
    await picker.locator('.workspace-picker-current').waitFor();
    assert.equal(await defaultWorkspaceRow(picker).count(), 0);
    await picker.getByRole('button', {name:'关闭', exact:true}).click();

    await right.bringToFront();
    picker = await openWorkspacePicker(right);
    await defaultWorkspaceRow(picker).waitFor();
    await picker.getByRole('button', {name:'关闭', exact:true}).click();

    await left.bringToFront();
    await left.locator('#sideToggle').click();
    await left.locator('body.rail').waitFor();
    await left.reload();
    await ready(left, a, aId);
    assert.equal(await left.locator('body.rail').count(), 0);
    picker = await openWorkspacePicker(left);
    await defaultWorkspaceRow(picker).waitFor();
    await picker.getByRole('button', {name:'关闭', exact:true}).click();
  });

  await t.test('creating a session on a phone reveals the new chat and closes the sidebar', async t => {
    const phone = await engine.newContext({
      storageState: await context.storageState(), viewport:{width:390,height:760},
      isMobile:true, hasTouch:true, reducedMotion:'reduce',
    });
    t.after(() => phone.close());
    const page = await phone.newPage();
    page.setDefaultTimeout(5000);
    await page.goto(origin + workspaceRequest('/?session=' + leftId, aId));
    assert.equal(await ready(page, a, aId), leftId);
    await page.locator('.msg.user').getByText(leftDraft, {exact:true}).waitFor();
    await page.locator('#nav').tap();
    assert.equal(await page.locator('body.nav').count(), 1);
    await page.locator('#newChat').tap();
    await page.waitForFunction(oldId => window.chatSessionId && window.chatSessionId !== oldId, leftId);
    const emptyChat = page.locator('#chat .empty');
    await emptyChat.getByText('从你的想象，到世界现象。', {exact:true}).waitFor();
    const composer = page.getByRole('textbox', {name:'消息输入', exact:true});
    assert.equal(await composer.getAttribute('placeholder'), '今天想做点什么？');
    await page.locator('body.nav').waitFor({state:'detached'});
    assert.equal(await page.locator('#backdrop').evaluate(el => getComputedStyle(el).pointerEvents), 'none');

    await t.test('an empty branch panel stays empty after returning to the app', async () => {
      const branchResponse = () => page.waitForResponse(res => new URL(res.url()).pathname === '/api/tree' && res.ok());
      const [initial] = await Promise.all([branchResponse(), page.locator('#treePreviewToggle').tap()]);
      const empty = page.locator('#treePreview').getByText(i18n('tree.empty'), {exact:true});
      await empty.waitFor();
      const [resumed] = await Promise.all([branchResponse(), page.evaluate(() => {
        Object.defineProperty(document, 'hidden', {configurable:true, value:true});
        document.dispatchEvent(new Event('visibilitychange'));
        delete document.hidden;
        document.dispatchEvent(new Event('visibilitychange'));
      })]);
      const snapshot = await initial.json();
      assert.deepEqual(snapshot.nodes, []);
      assert.deepEqual(await resumed.json(), snapshot);
      await empty.waitFor();
    });
  });

  await rename(b, b + '-moved');
  await right.reload();
  await right.locator('.empty').getByText(/此标签页的工作区不可用/).waitFor();
  assert.equal(new URL(right.url()).searchParams.get('workspace'), bId);
  assert.equal(await right.locator('#send').isDisabled(), true);
  assert.equal(await ready(left, a, aId), leftId);

  await t.test('a missing history directory is validated and shown in a toast', async () => {
    const picker = await openWorkspacePicker(left);
    const name = b.split(/[\\/]/).at(-1);
    const pages = context.pages().length;
    await picker.locator('.workspace-picker-open').filter({has:left.getByText(name, {exact:true})}).click({timeout:5000});
    await left.locator('.toast-host .toast[data-level="error"]').getByText(i18n('workspace.missingPath', {path:b}), {exact:true}).waitFor();
    assert.equal(context.pages().length, pages);
    await picker.getByRole('button', {name:'关闭', exact:true}).click();
  });

  await t.test('workspace settings navigates between sections on a phone', async () => {
    const viewport = left.viewportSize();
    await left.setViewportSize({width:320, height:640});
    try {
      await left.locator('body:not(.nav) #nav').click();
      await left.locator('.workspace-settings-trigger').click();
      const prompt = left.getByRole('dialog', {name:'工作区设置', exact:true});
      const editor = prompt.getByRole('textbox', {name:'项目提示词', exact:true});
      const nav = prompt.getByRole('navigation', {name:'设置分类'});
      assert.equal(await nav.locator('[aria-current]').count(), 0);
      await nav.getByRole('button', {name:'项目提示词'}).click();
      await editor.waitFor();
      assert.equal(await prompt.locator('.sheet-body').evaluate(el => el.scrollWidth <= el.clientWidth), true);
      await prompt.locator('.prompt-sources').getByText('工作区', {exact:true}).waitFor();
      await prompt.locator('.settings-back').click();
      assert.equal(await nav.locator('[aria-current]').count(), 0);
      await nav.getByRole('button', {name:'常规'}).click();
      assert.equal(await prompt.getByRole('textbox', {name:'工作区名称'}).isVisible(), true);
      await prompt.getByRole('button', {name:'关闭', exact:true}).click();
      await prompt.waitFor({state:'detached'});
    } finally { await left.setViewportSize(viewport); }
  });

  await t.test('workspace rename and project prompt save independently', async () => {
    const settingsButton = left.locator('.workspace-settings-trigger');
    const workspaceName = left.locator('.workspace-identity > .name');
    const originalName = await workspaceName.textContent();
    await settingsButton.click();
    const dialog = left.getByRole('dialog', {name:'工作区设置', exact:true});
    const name = dialog.getByRole('textbox', {name:'工作区名称'});
    const editor = dialog.getByRole('textbox', {name:'项目提示词'});
    const savePrompt = dialog.getByRole('button', {name:'保存提示词'});
    const category = label => dialog.getByRole('navigation').getByRole('button', {name:label, exact:true});
    const saveName = dialog.getByRole('button', {name:'保存名称'});
    await name.waitFor();
    assert.equal(await dialog.locator('.sheet-foot').count(), 0);
    const close = dialog.getByRole('button', {name:'关闭', exact:true});
    await name.fill('测试工作区名称');
    await close.click();
    const discard = left.locator('.modal-back');
    await discard.getByText('工作区名称尚未保存。关闭后会丢失这些修改。', {exact:true}).waitFor();
    await discard.getByRole('button', {name:'继续编辑'}).click();
    assert.equal(await name.inputValue(), '测试工作区名称');
    await category('项目提示词').click();
    await editor.waitFor();
    assert.equal(await dialog.locator('.prompt-editor-head').getByRole('button', {name:'保存提示词'}).count(), 1);
    await assertSourceInsets(dialog);
    await editor.fill('未保存的提示词');
    const inheritance = dialog.getByRole('combobox', {name:'读取上级目录提示词'});
    assert.equal(await inheritance.inputValue(), 'inherit');
    await inheritance.selectOption('off');
    await dialog.getByText(i18n('workspace.promptInheritanceEffective', {value:i18n('common.off')}), {exact:true}).waitFor();
    assert.equal(await editor.inputValue(), '未保存的提示词');
    await inheritance.selectOption('inherit');
    await dialog.getByText(i18n('workspace.promptInheritanceEffective', {value:i18n('common.on')}), {exact:true}).waitFor();
    await close.click();
    await discard.getByText('工作区名称、项目提示词尚未保存。关闭后会丢失这些修改。', {exact:true}).waitFor();
    await discard.getByRole('button', {name:'放弃修改'}).click();
    await dialog.waitFor({state:'detached'});
    assert.equal(await workspaceName.textContent(), originalName);
    await settingsButton.click();
    await name.waitFor();
    await name.fill('测试工作区名称');
    await saveName.click();
    await dialog.getByText('名称已保存', {exact:true}).waitFor();
    assert.equal(await workspaceName.textContent(), '测试工作区名称');
    await category('项目提示词').click();
    assert.equal(await savePrompt.isEnabled(), false);
    await editor.fill('工作区独立提示词');
    await savePrompt.click();
    await left.locator('.toast[data-level="success"]', {hasText:i18n('prompt.saved')}).waitFor();
    assert.equal(await readFile(join(a, 'AGENTS.md'), 'utf8'), '工作区独立提示词');
    await left.locator('.toast[data-level="success"]', {hasText:i18n('prompt.saved')}).click();
    await dialog.getByRole('button', {name:'重置项目提示词'}).click();
    await left.locator('.modal-back').getByRole('button', {name:'重置项目提示词'}).click();
    await left.locator('.toast[data-level="success"]', {hasText:i18n('workspace.resetPromptDone')}).waitFor();
    assert.equal(await editor.inputValue(), '');
    assert.equal(await savePrompt.isEnabled(), false);
    assert.equal(await readFile(join(a, 'AGENTS.md'), 'utf8'), '');
    await category('常规').click();
    await name.fill(originalName);
    await saveName.click();
    await left.locator('.toast[data-level="success"]', {hasText:'名称已保存'}).waitFor();
    await dialog.getByRole('button', {name:'关闭',exact:true}).click();
    assert.equal(await settingsButton.evaluate(el => el === document.activeElement), true);
  });

  await t.test('settings navigation groups related controls and searches across categories', async () => {
    const trigger = left.locator('.sidebar-account').getByRole('button', {name:'设置', exact:true});
    const settings = left.getByRole('dialog', {name:'设置', exact:true});
    const settingsUrl = /\/api\/settings(?:\?|$)/;
    let releaseSettings;
    const holdSettings = new Promise(resolve => { releaseSettings = resolve; });
    const delaySettings = async route => { await holdSettings; await route.continue(); };
    await left.route(settingsUrl, delaySettings);
    try {
      await trigger.click();
      const skeleton = settings.locator('.settings-loading .ui-skeleton');
      await skeleton.waitFor();
      assert.equal(await skeleton.evaluate(el => getComputedStyle(el).animationName), 'none', 'reduced motion keeps the skeleton static');
      assert.equal(await skeleton.locator('.settings-skeleton-row').count(), 4);
      assert.equal(await settings.getByRole('navigation', {name:'设置分类'}).isVisible(), true);
    } finally {
      releaseSettings();
      await settings.locator('.settings-loading').waitFor({state:'detached'});
      await left.unroute(settingsUrl, delaySettings);
    }
    const nav = settings.getByRole('navigation', {name:'设置分类'});
    const category = name => nav.getByRole('button', {name, exact:true});
    const content = settings.locator('.settings-content');
    const heading = name => content.getByRole('heading', {name, exact:true});
    const search = settings.getByRole('searchbox', {name:'搜索设置', exact:true});
    assert.equal(await search.getAttribute('placeholder'), '搜索');
    const add = settings.getByRole('button', {name:'添加账户', exact:true});
    const edit = settings.getByRole('button', {name:'编辑系统提示词', exact:true});
    const password = settings.getByRole('button', {name:'更改站点密码', exact:true});
    const check = settings.getByRole('button', {name:'检查更新', exact:true});
    const defaults = settings.getByText('默认服务商', {exact:true});
    const enter = settings.getByRole('switch', {name:'手机和平板上按回车换行', exact:true});
    assert.deepEqual(await nav.getByRole('button').allTextContents(), ['常规与外观', '账户', '模型与服务商', 'Agent 能力', '站点与安全', '高级']);
    assert.equal(await category('常规与外观').getAttribute('aria-current'), 'page');
    assert.deepEqual(await content.getByRole('heading', {level:3}).allTextContents(), ['外观', '消息输入', '图片', '上下文']);
    assert.equal(await enter.isVisible(), true);
    assert.equal(await left.locator('header > .header-actions').getByRole('button', {name:/主题/}).count(), 0);
    const dark = settings.getByRole('radiogroup', {name:'主题', exact:true}).getByRole('radio', {name:'深色', exact:true});
    await dark.waitFor();
    assert.equal(await nav.locator('.settings-nav-divider').count(), 1);
    const appearance = await dark.evaluate(button => {
      const style = node => getComputedStyle(node);
      const shell = button.closest('.settings-sheet');
      const sidebar = shell.querySelector('.settings-sidebar');
      const body = shell.querySelector('.settings-layout > .sheet-body');
      const group = button.closest('.set-group');
      const separator = getComputedStyle(group.querySelector('.set-item + .set-item'), '::before');
      return [style(sidebar).backgroundColor === style(body).backgroundColor, style(group).borderTopWidth,
        getComputedStyle(body, '::-webkit-scrollbar').display, separator.content];
    });
    assert.deepEqual(appearance, [true, '0px', 'none', 'none']);
    const [themeSaved] = await Promise.all([
      left.waitForResponse(response => new URL(response.url()).pathname === '/api/appearance' && response.request().method() === 'POST'),
      dark.click(),
    ]);
    assert.equal(themeSaved.ok(), true);
    assert.equal((await themeSaved.json()).theme, 'dark');
    assert.equal(await dark.getAttribute('aria-checked'), 'true');
    assert.equal(await left.locator('html').getAttribute('data-theme'), 'dark');
    const thinking = settings.getByRole('switch', {name:'显示思考过程', exact:true});
    await thinking.waitFor();
    assert.equal(await content.getByText('不影响思考级别和费用。', {exact:true}).count(), 0);
    const fields = await content.locator('[data-key]').evaluateAll(rows => rows.map(row => row.dataset.key).sort());
    assert.deepEqual(fields, SETTINGS.map(field => field.key).sort());
    const original = await thinking.getAttribute('aria-checked');
    await thinking.click();
    const save = settings.getByRole('button', {name:'保存 1 项', exact:true});
    await save.waitFor();
    const closeSystem = settings.locator(':scope > .sheet-head').getByRole('button', {name:'关闭', exact:true});
    await closeSystem.click();
    const unsaved = left.locator('.modal-back');
    await unsaved.locator('.tip').getByText('• 显示思考过程', {exact:false}).waitFor();
    await unsaved.getByRole('button', {name:'继续编辑'}).click();
    await save.waitFor();
    assert.equal(await category('常规与外观').getAttribute('aria-current'), 'page');
    assert.equal(await content.locator('[data-key="images.blockImages"]').evaluate(row => getComputedStyle(row, '::before').content), 'none');
    await category('模型与服务商').click();
    await add.waitFor();
    await defaults.waitFor();
    assert.equal(await category('模型与服务商').getAttribute('aria-current'), 'page');
    assert.equal(await thinking.isVisible(), false);
    const levels = settings.getByRole('textbox', {name:'按模型设置思考级别', exact:true});
    assert.equal(await levels.getAttribute('aria-describedby'), 'setting-modelThinkingLevels-hint setting-modelThinkingLevels-error');
    const modelGuide = settings.locator('.ui-guided-field > #setting-modelThinkingLevels-hint');
    assert.equal(await modelGuide.locator('.ui-field-hint').textContent(), '每行一项，格式为「模型=思考级别」。');
    assert.equal(await modelGuide.locator('code').textContent(), 'openai/gpt-6.1-sol=high');
    assert.equal(await content.getByRole('heading', {name:'思考设置', exact:true, level:3}).isVisible(), true);
    assert.equal(await content.getByText('较高的思考级别会增加响应时间和费用。', {exact:true}).count(), 0);
    await add.click();
    const providers = settings.getByRole('dialog', {name:'添加账户', exact:true});
    const provider = providers.locator('.dlg-provider').first();
    await provider.waitFor();
    await providers.getByText('可连接', {exact:true}).waitFor();
    const providerSearch = providers.getByRole('searchbox');
    await providerSearch.fill('no-matching-provider-fixture');
    await providers.locator('.set-group > .set-note').waitFor();
    assert.equal(await provider.count(), 0);
    await providerSearch.fill('');
    await provider.waitFor();
    await providers.getByRole('button', {name:'返回', exact:true}).click();
    await providers.waitFor({state:'detached'});
    assert.equal(await edit.isVisible(), false);
    await category('Agent 能力').click();
    await edit.waitFor();
    await edit.click();
    const prompt = left.getByRole('dialog', {name:'系统提示词', exact:true});
    const editor = prompt.getByRole('textbox', {name:'系统提示词', exact:true});
    await editor.waitFor();
    assert.equal(await prompt.getByRole('navigation').count(), 0);
    assert.equal(await prompt.locator('.sheet-foot').count(), 0);
    const sources = prompt.locator('.prompt-sources');
    await sources.getByRole('heading', {name:'加载来源'}).waitFor();
    assert.equal(await sources.locator('summary').count(), 0);
    await sources.getByText('工作区', {exact:true}).waitFor();
    await assertSourceInsets(prompt);
    assert.equal(await editor.isVisible(), true);
    assert.equal(await sources.getByRole('button').count(), 0);
    await editor.fill('Fixture system prompt');
    const [promptSaved] = await Promise.all([
      left.waitForResponse(response => new URL(response.url()).pathname === '/api/prompt-settings' && response.request().method() === 'POST'),
      prompt.locator('.prompt-editor-head').getByRole('button', {name:'保存提示词', exact:true}).click(),
    ]);
    assert.equal(promptSaved.ok(), true);
    assert.equal((await promptSaved.json()).content, 'Fixture system prompt');
    const savedNote = i18n('prompt.saved');
    await prompt.waitFor({state:'detached'});
    const toast = left.locator('.toast', { hasText: savedNote });
    await toast.waitFor();
    const toastPosition = await toast.evaluate(node => {
      const box = node.getBoundingClientRect(), {offsetLeft,width} = visualViewport;
      return Math.abs(box.left + box.width / 2 - offsetLeft - width / 2);
    });
    assert.ok(toastPosition < 1, `prompt toast is ${toastPosition}px off center`);
    assert.equal(await add.isVisible(), false);
    await category('站点与安全').click();
    await password.waitFor();
    await check.waitFor();
    assert.equal(await settings.getByRole('button', {name:'退出站点', exact:true}).count(), 0);
    await password.click();
    const change = settings.getByRole('dialog', {name:'更改站点密码'});
    await change.getByRole('textbox', {name:'当前密码', exact:true}).fill('fixture-current');
    await change.getByRole('textbox', {name:'新密码', exact:true}).fill('fixture-new');
    const confirmationInput = change.getByRole('textbox', {name:'确认密码', exact:true});
    await confirmationInput.fill('fixture-mismatch');
    await change.getByRole('button', {name:'保存', exact:true}).click();
    await change.getByText('两次输入的密码不一致。', {exact:true}).waitFor();
    assert.equal(await confirmationInput.getAttribute('aria-invalid'), 'true');
    await change.getByRole('button', {name:'返回', exact:true}).click();
    await change.waitFor({state:'detached'});
    await password.waitFor();
    assert.equal(await category('站点与安全').getAttribute('aria-current'), 'page');
    assert.deepEqual(await content.getByRole('heading', {level:3}).allTextContents(), ['站点安全', '软件更新']);
    await save.waitFor();
    await category('常规与外观').click();
    assert.notEqual(await thinking.getAttribute('aria-checked'), original);
    await category('站点与安全').click();
    await search.fill('显示思考过程');
    await heading('搜索结果').waitFor();
    await content.locator('.set-sec-head:visible').getByText(/常规与外观/).waitFor();
    assert.equal(await password.isVisible(), false);
    await search.fill('没有这个设置');
    await settings.getByText('未找到匹配的设置项').waitFor();
    await search.press('Escape');
    await password.waitFor();
    assert.equal(await category('站点与安全').getAttribute('aria-current'), 'page');
    const viewport = left.viewportSize();
    await left.setViewportSize({width:320, height:640});
    await password.waitFor();
    const header = settings.locator(':scope > .sheet-head');
    await header.getByText('站点与安全', {exact:true}).waitFor();
    const scroll = settings.locator('.settings-layout > .sheet-body');
    assert.equal(await scroll.evaluate(body => body.scrollWidth <= body.clientWidth), true);
    await settings.getByRole('button', {name:'返回', exact:true}).click();
    await nav.waitFor();
    assert.equal(await password.isVisible(), false);
    await search.fill('系统提示词');
    await edit.waitFor();
    assert.equal(await nav.isVisible(), false);
    assert.equal(await add.isVisible(), false);
    await search.fill('');
    await category('模型与服务商').click();
    await defaults.waitFor();
    await header.getByText('模型与服务商', {exact:true}).waitFor();
    assert.equal(await nav.isVisible(), false);
    assert.equal(await scroll.evaluate(body => body.scrollWidth <= body.clientWidth), true);
    await save.click();
    await settings.waitFor({state:'detached'});
    assert.equal(await left.locator('#nav').evaluate(button => button === document.activeElement), true);
    const persisted = await (await context.request.get(origin + '/api/settings')).json();
    assert.equal(persisted.flat.showThinking, original !== 'true');
    await left.setViewportSize(viewport);
    await trigger.click();
    await category('高级').click();
    const reset = content.getByRole('button', {name:'恢复默认', exact:true});
    const affected = content.locator('.settings-reset-list');
    await affected.getByText('常规与外观 › 显示思考过程', {exact:true}).waitFor();
    assert.equal(await affected.getByText('常规与外观 › 主题', {exact:true}).count(), 0);
    await reset.click();
    const confirmation = left.getByRole('dialog', {name:'恢复默认', exact:true});
    assert.equal(await confirmation.getByText(/会话和文件不受影响/).isVisible(), true);
    await confirmation.getByRole('button', {name:'取消', exact:true}).click();
    assert.equal(await save.isVisible(), false);

    // Check the exact save request without resetting the shared browser fixture.
    const matcher = /\/api\/settings(?:\?|$)/;
    const pending = [];
    await left.route(matcher, route => {
      if (route.request().method() !== 'POST') return route.fallback();
      pending.push(route.request().postDataJSON());
      return route.fulfill({json:{ok:true, values:persisted.values}});
    });
    try {
      await reset.click();
      await confirmation.getByRole('button', {name:'恢复默认', exact:true}).click();
      await left.locator('.toast[data-level="success"]', {hasText:i18n('settings.resetDone')}).waitFor();
      assert.equal(await reset.isDisabled(), true);
      assert.equal(await save.isVisible(), false);
      const customized = SETTINGS.map(({key}) => key).filter(key => {
        const value = persisted.flat[key];
        return value != null && value !== '' && (!Array.isArray(value) || value.length);
      });
      assert.equal(pending.length, 1);
      assert.deepEqual(pending[0].patch, {});
      assert.deepEqual(pending[0].remove.sort(), customized.sort());
      assert.equal(await left.locator('html').getAttribute('data-theme'), 'dark');
      await settings.getByRole('button', {name:'关闭', exact:true}).click();
      await settings.waitFor({state:'detached'});
    } finally {
      await left.unroute(matcher);
    }
  });

  await t.test('custom providers can be added and extended on mobile without disclosing the key', async () => {
    const viewport = left.viewportSize();
    await left.setViewportSize({width:320, height:640});
    try {
      await left.locator('body:not(.nav) #nav').click();
      await left.locator('.sidebar-account').getByRole('button', {name:'设置', exact:true}).click();
      const settings = left.getByRole('dialog', {name:'设置', exact:true});
      await settings.getByRole('button', {name:'模型与服务商', exact:true}).click();
      await settings.getByRole('button', {name:'添加服务商', exact:true}).click();
      const dialog = left.locator('.sheet-back:not([hidden]) .settings-detail-sheet[role="dialog"]');
      const save = dialog.getByRole('button', {name:'保存', exact:true});
      assert.equal(await dialog.getByRole('button', {name:'关闭', exact:true}).count(), 1);
      await dialog.getByLabel('服务商名称').fill('测试模型服务商');
      await dialog.getByLabel('模型 ID', {exact:true}).fill('fixture-model');
      await save.click();
      await dialog.getByText('请检查标记的字段。').waitFor();
      assert.equal(await dialog.getByLabel('基础 URL').getAttribute('aria-invalid'), 'true');
      assert.equal(await dialog.getByLabel('服务商名称').inputValue(), '测试模型服务商');
      await dialog.getByLabel('基础 URL').fill('http://127.0.0.1:1/v1');
      assert.equal(await dialog.getByLabel('基础 URL').getAttribute('placeholder'), 'https://example.com/v1');
      assert.equal(await dialog.locator('#custom-provider-baseUrl-hint').count(), 0);
      await dialog.getByLabel('API 密钥（选填）', {exact:true}).fill('custom-fixture-secret');
      assert.equal(await dialog.locator('#custom-provider-apiKey-hint').count(), 0);
      const body = dialog.locator('.sheet-body');
      assert.equal(await body.evaluate(el => el.scrollWidth <= el.clientWidth), true);
      await save.click();
      await dialog.waitFor({state:'detached'});
      await left.locator('.toast').getByText(i18n('custom.saved'), {exact:true}).waitFor();
      const row = settings.getByRole('button', {name:/测试模型服务商.*1 个模型/});
      await row.click();
      assert.equal(await dialog.getByLabel('API 密钥', {exact:true}).inputValue(), '');
      await dialog.getByRole('button', {name:'添加模型', exact:true}).click();
      await dialog.getByLabel('模型 ID', {exact:true}).last().fill('org/second-model');
      await dialog.getByLabel('显示名称（选填）').last().fill('第二个模型');
      await save.click();
      await dialog.waitFor({state:'detached'});
      await settings.getByRole('button', {name:/测试模型服务商.*2 个模型/}).waitFor();
      const response = await context.request.get(origin + '/api/custom-providers');
      assert.equal((await response.text()).includes('custom-fixture-secret'), false);
      await settings.locator(':scope > .sheet-head .x').click();
      await left.locator('#sideToggle').click();
      await left.locator('#model').click();
      const menu = left.locator('#modelMenu');
      await menu.getByText('测试模型服务商', {exact:true}).waitFor();
      const chosen = menu.getByText('测试模型服务商', {exact:true}).locator('xpath=following-sibling::button[1]');
      const [selection] = await Promise.all([
        left.waitForResponse(response => new URL(response.url()).pathname === '/api/model' && response.request().method() === 'POST'),
        chosen.click(),
      ]);
      assert.equal(selection.ok(), true);
      const selected = await selection.json();
      assert.equal(selected.model, 'fixture-model');
      assert.match(selected.provider, /^piweb-custom-/);
    } finally { await left.setViewportSize(viewport); }
  });

  await t.test('conversation settings expose AI and model controls and session menu exports JSON on mobile', async () => {
    const viewport = left.viewportSize();
    await left.setViewportSize({width:320, height:640});
    try {
      const sidebar = left.locator('#side');
      const current = sidebar.locator('.session-row:has(.sess[aria-current="true"])');
      const trigger = current.getByRole('button', {name:/^会话操作：/});
      const dialog = left.getByRole('dialog', {name:'会话设置', exact:true});
      await left.locator('#nav').click();
      await trigger.click();
      await current.getByRole('button', {name:'会话设置', exact:true}).click();
      await dialog.waitFor();
      assert.equal(await dialog.getByRole('navigation').count(), 0);
      assert.equal(await dialog.locator('.sheet-title').evaluate(el => el === document.activeElement), true);
      assert.ok(await dialog.locator('.set-group').evaluateAll(groups =>
        groups.length > 0 && groups.every(group => getComputedStyle(group).borderTopWidth === '0px')));
      assert.deepEqual(await dialog.getByRole('heading', {level:3}).allTextContents(), ['AI 设定', '模型与权限']);
      const name = dialog.getByRole('textbox', {name:'名称', exact:true});
      const prompt = dialog.getByRole('textbox', {name:'角色提示词', exact:true});
      const save = dialog.getByRole('button', {name:'保存设置', exact:true});
      await name.waitFor();
      await prompt.waitFor();
      assert.equal(await save.isVisible(), true);
      assert.equal(await save.isDisabled(), true);
      const body = dialog.locator(':scope > .sheet-body');
      assert.equal(await body.evaluate(node => node.scrollWidth <= node.clientWidth), true);
      await dialog.getByRole('button', {name:'关闭', exact:true}).click();
      await dialog.waitFor({state:'hidden'});
      await left.locator('#nav').click();
      await trigger.click();
      const exportJson = current.getByRole('button', {name:'导出 JSON', exact:true});
      const [download] = await Promise.all([left.waitForEvent('download'), exportJson.click()]);
      assert.match(download.suggestedFilename(), /\.json$/);
    } finally { await left.setViewportSize(viewport); }
  });

  await t.test('software version check supports in-page verified update flow and progress stages', async () => {
    const matcher = /\/api\/updates(?:\/check)?(?:\?|$)/;
    const steps = [
      { version: '0.2.0', canInstall: true, unavailableReason: null, job: { version: '9.0.0', phase: 'updating', step: 'downloading' } },
      { version: '0.2.0', canInstall: true, unavailableReason: null, job: { version: '9.0.0', phase: 'updating', step: 'verifying' } },
      { version: '0.2.0', canInstall: true, unavailableReason: null, job: { version: '9.0.0', phase: 'updating', step: 'installing' } },
      { version: '0.2.0', canInstall: true, unavailableReason: null, job: { version: '9.0.0', phase: 'failed' } },
    ];
    let started = false;
    let pollIndex = 0;
    await left.route(matcher, route => {
      const req = route.request();
      const pathname = new URL(req.url()).pathname;
      if (pathname.endsWith('/check')) {
        return route.fulfill({
          json: {
            version: '0.2.0',
            latest: '9.0.0',
            newer: true,
            canUpdate: true,
            canInstall: true,
            unavailableReason: null,
            url: 'https://github.com/huayeme/PiWeb/releases/tag/v9.0.0',
            job: null,
          },
        });
      }
      if (req.method() === 'POST') {
        started = true;
        return route.fulfill({ status: 202, json: { version: '9.0.0', phase: 'updating', step: 'waiting' } });
      }
      if (started) {
        const next = steps[Math.min(pollIndex++, steps.length - 1)];
        return route.fulfill({ json: next });
      }
      return route.fulfill({ json: { version: '0.2.0', canInstall: true, unavailableReason: null, job: null } });
    });
    const settings = left.getByRole('dialog', {name:'设置', exact:true});
    try {
      await left.locator('.sidebar-account').getByRole('button', {name:'设置', exact:true}).click();
      await settings.getByRole('navigation', {name:'设置分类'}).getByRole('button', {name:'站点与安全', exact:true}).click();
      const checkButton = settings.getByRole('button', {name:'检查更新', exact:true});
      const installButton = settings.getByRole('button', {name:'更新并重启', exact:true});
      await checkButton.waitFor();
      await checkButton.click();
      const panel = settings.locator('.update-status');
      await panel.locator('.update-status-text').getByText('发现新版 v9.0.0。', {exact:true}).waitFor({timeout:5000});
      assert.equal(await panel.locator('.update-status-target').textContent(), 'v9.0.0');
      await installButton.waitFor({state:'visible'});
      await installButton.click();
      const confirm = left.getByRole('dialog', {name:'更新并重启', exact:true});
      await confirm.waitFor();
      await confirm.getByRole('button', {name:'更新并重启', exact:true}).click();
      await panel.locator('.update-status-text').getByText(i18n('update.waiting'), {exact:true}).waitFor({timeout:5000});
      await left.clock.fastForward(1100);
      await panel.locator('.update-status-text').getByText('正在下载更新包…', {exact:true}).waitFor({timeout:5000});
      await left.clock.fastForward(1100);
      await panel.locator('.update-status-text').getByText('正在验证更新签名…', {exact:true}).waitFor({timeout:5000});
      await left.clock.fastForward(1100);
      await panel.locator('.update-status-text').getByText('正在安装更新…', {exact:true}).waitFor({timeout:5000});
      await left.clock.fastForward(1100);
      await panel.locator('.update-status-text').getByText('更新未完成，已自动回滚并保留当前版本。', {exact:true}).waitFor({timeout:5000});
      assert.equal(await checkButton.isEnabled(), true);
    } finally {
      if (await settings.isVisible()) await settings.getByRole('button', {name:'关闭', exact:true}).click();
      await left.unroute(matcher);
    }
  });

  await t.test('sidebar logout confirms and preserves the workspace link on sign-in', async () => {
    const link = new URLSearchParams({workspace:aId, session:leftId});
    await left.goto(`${origin}/?${link}`);
    assert.equal(await ready(left, a, aId), leftId);
    const header = left.locator('header > .header-actions');
    const logout = left.locator('.sidebar-account').getByRole('button', {name:'退出站点', exact:true});
    assert.equal(await header.getByRole('button', {name:'退出站点', exact:true}).count(), 0);
    assert.equal(await logout.locator('svg[aria-hidden="true"]').count(), 1);
    await left.locator('.sidebar-account').getByRole('button', {name:'设置', exact:true}).click();
    const settings = left.getByRole('dialog', {name:'设置', exact:true});
    await settings.getByRole('navigation', {name:'设置分类'}).getByRole('button', {name:'站点与安全', exact:true}).click();
    await settings.getByRole('button', {name:'更改站点密码', exact:true}).waitFor();
    assert.equal(await settings.getByRole('button', {name:'退出站点', exact:true}).count(), 0);
    await settings.getByRole('button', {name:'关闭', exact:true}).click();

    const confirm = left.getByRole('dialog', {name:'退出站点？', exact:true});
    await logout.click();
    await confirm.getByRole('heading', {name:'退出站点？', exact:true}).waitFor();
    assert.equal(await confirm.locator('.modal-content').count(), 0);
    await confirm.getByRole('button', {name:'取消', exact:true}).click();
    assert.equal((await context.request.get(origin + '/api/site/access')).status(), 204);
    await logout.click();
    await confirm.getByRole('button', {name:'退出站点', exact:true}).click();
    // The SSE sign-out check can also redirect. Assert the final URL once the sign-in form is visible.
    await left.locator('#login-password').waitFor();
    assert.equal(left.url(), `${origin}/setup.html?${link}`);
    assert.equal((await context.request.get(origin + '/api/site/access')).status(), 401);
  });
}

for (const skip of [false, true]) {
  test(`first-run wizard ${skip ? 'skips' : 'tests and saves'} model configuration`, { timeout: skip ? 45000 : 60000 }, async t => {
    const dir = await mkdtemp(join(tmpdir(), 'piweb-first-run-'));
    let child;
    t.after(async () => {
      if (child && child.exitCode === null && child.signalCode === null) {
        const exited = once(child, 'exit');
        child.kill('SIGTERM');
        await exited;
      }
      await rm(dir, { recursive: true, force: true });
    });
    await copyFile(join(root, 'server.mjs'), join(dir, 'server.mjs'));
    await copyFile(join(root, 'package.json'), join(dir, 'package.json'));
    for (const name of ['node_modules', 'shared', 'public', 'features', 'routes', 'core']) {
      await symlink(join(root, name), join(dir, name), process.platform === 'win32' ? 'junction' : 'dir');
    }
    const agent = join(dir, 'agent');
    await mkdir(agent, { recursive: true });
    let probes = 0;
    const provider = await listen(t, http.createServer(async (req, res) => {
      if (req.url !== '/v1/chat/completions') return res.writeHead(404).end();
      probes++;
      for await (const _ of req) { /* drain */ }
      if (req.headers.authorization !== 'Bearer fixture-key') {
        return res.writeHead(401, { 'content-type': 'application/json' }).end('{"error":{"message":"invalid key"}}');
      }
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      const chunk = (delta, finish_reason) => `data: ${JSON.stringify({ id: 'test', object: 'chat.completion.chunk', created: 1, model: 'fixture-model', choices: [{ index: 0, delta, finish_reason }] })}\n\n`;
      res.end(chunk({ role: 'assistant', content: 'OK' }, null) + chunk({}, 'stop') + 'data: [DONE]\n\n');
    }));
    const legacy = { path:join(dir, 'Workspace link'), id:randomUUID(), canonicalId:randomUUID() };
    if (!skip) {
      const dirA = join(dir, 'workspace');
      await mkdir(dirA);
      await symlink(dirA, legacy.path, process.platform === 'win32' ? 'junction' : 'dir');
      await mkdir(join(dir, 'config'));
      await writeFile(join(dir, 'config', 'directories.json'), JSON.stringify({
        dirs:[dirA, legacy.path], ids:{[dirA]:legacy.canonicalId, [legacy.path]:legacy.id},
        labels:{[dirA]:'Legacy workspace'}, current:dirA,
      }));
    }
    const modelsPath = join(agent, 'models.json');
    await writeFile(modelsPath, JSON.stringify({ providers: { fixture: {
      baseUrl: `${provider}/v1`, api: 'openai-completions', authHeader: true, models: [{ id: 'fixture-model' }],
    } } }));

    async function start({ secure = false, expectSetupCode = false } = {}) {
      await writeFile(join(dir, 'piweb.config.json'), JSON.stringify({
        port: 0, dataDir: '.', secureCookies: secure,
      }));
      child = spawn(process.execPath, [join(dir, 'server.mjs')], {
        cwd: dir, stdio: ['ignore', 'pipe', 'pipe'],
        env: { ...process.env, PORT: '65536', HOST: '', PIWEB_DATA_DIR: join(dir, 'ignored-data'),
          PIWEB_ROOT: join(dir, 'ignored-root'), PI_CODING_AGENT_DIR: join(dir, 'ignored-agent'),
          SIGNET_COOKIE_SECURE: secure ? '0' : '1' },
      });
      let code, backend;
      let output = '';
      return await new Promise((resolve, reject) => {
        const timeout = setTimeout(() => reject(new Error(`PiWeb did not start: ${output}`)), 10000);
        const finish = () => {
          if (!backend || (expectSetupCode && !code)) return;
          clearTimeout(timeout);
          resolve({ code, backend });
        };
        child.once('error', error => { clearTimeout(timeout); reject(error); });
        child.once('exit', status => { clearTimeout(timeout); reject(new Error(`PiWeb exited: ${status} ${output}`)); });
        createInterface({input:child.stderr}).on('line', text => {
          code ||= text.match(/one-time setup code .*: ([\w-]{43})/)?.[1];
          output += text.replace(/one-time setup code .*: [\w-]{43}/g, 'one-time code printed') + '\n';
          finish();
        });
        createInterface({input:child.stdout}).on('line', text => {
          output += text + '\n';
          backend ||= text.match(/\[PiWeb\] (http:\/\/127\.0\.0\.1:\d+)/)?.[1];
          finish();
        });
      });
    }
    const { code, backend } = await start({expectSetupCode:true});
    assert.ok(code);
    const origin = backend;
    const request = browser(origin);
    const other = browser(origin);
    const first = await request('/');
    assert.equal(first.status, 303);
    assert.equal(first.headers.get('location'), '/setup.html');
    if (!skip) {
      await rm(legacy.path, {force:true});
      const bookmarked = await request(workspaceRequest('/?session=search-a', legacy.path));
      const query = new URLSearchParams({workspace:legacy.canonicalId, session:'search-a'});
      assert.equal(bookmarked.headers.get('location'), `/setup.html?${query}`);
    }
    assert.match(await (await request('/setup.html')).text(), /site-install/);
    for (const path of ['/api/state', '/api/settings', '/api/modules', '/api/runtime', '/api/events', '/api/workspace-files', '/api/custom-providers', '/api/memory-limit', '/api/updates', '/api/updates/check']) {
      assert.equal((await request(path)).status, 401);
      assert.equal((await fetch(backend + path)).status, 401);
    }
    const me = await (await request('/api/me')).json();
    assert.equal(me.setupRequired, true);
    assert.equal((await request('/api/setup', { data: { code: 'wrong', password } })).status, 401);
    assert.equal((await request('/api/setup', { data: { code, password } })).status, 201);
    assert.equal((await request('/api/setup', { data: { code, password } })).status, 409);
    assert.equal((await request('/api/settings')).status, 428);
    assert.equal((await request('/index.html')).status, 303);
    const catalog = await (await request('/api/site/setup')).json();
    assert.equal(catalog.complete, false);
    assert.ok(catalog.providers.some(p => p.id === 'fixture' && p.models.some(m => m.id === 'fixture-model')));
    assert.equal((await request('/api/site/setup', { data: { skip: true }, csrf: false })).status, 403);
    if (skip) {
      assert.equal((await request('/api/site/setup', { data: { skip: true } })).status, 200);
      assert.equal(probes, 0);
    } else {
      const selection = { provider: 'fixture', model: 'fixture-model' };
      const bad = await request('/api/site/setup', { data: { ...selection, apiKey: 'bad-key' } });
      assert.equal(bad.status, 422, await bad.text());
      assert.equal((await request('/api/site/access')).status, 428);
      const good = await request('/api/site/setup', { data: { ...selection, apiKey: 'fixture-key' } });
      assert.equal(good.status, 200, await good.text());
      assert.equal(probes, 2);
      assert.equal(JSON.parse(await readFile(join(agent, 'settings.json'), 'utf8')).defaultModel, 'fixture-model');
      assert.equal(JSON.parse(await readFile(join(agent, 'auth.json'), 'utf8')).fixture.key, 'fixture-key');
    }
    assert.equal((await request('/api/site/access')).status, 204);
    const configured = await (await request('/api/site/setup')).json();
    assert.equal(configured.complete, true);
    if (!skip) assert.equal(configured.hasModels, true);
    assert.match(await (await request('/')).text(), /id="chat"/);
    const settingsResponse = await request('/api/settings');
    assert.equal(settingsResponse.status, 200);
    const { settings } = await settingsResponse.json();
    assert.equal(settings.find(field => field.key === 'cacheWarming')?.default, 'idle');
    assert.equal(settings.some(field => field.key === 'enableInstallTelemetry'), false);
    assert.equal(settings.some(field => field.key === 'branchSummary.skipPrompt'), false);
    assert.equal((await request('/api/custom-providers', {data:{}, csrf:false})).status, 403);
    const memory = (options) => request('/api/memory-limit', options);
    assert.equal((await (await memory()).json()).available, false);
    assert.equal((await memory({data:{limitMiB:512}, csrf:false})).status, 403);
    assert.equal((await memory({data:{limitMiB:512}})).status, 409);
    const updates = await request('/api/updates');
    assert.equal(updates.status, 200);
    assert.equal(updates.headers.get('cache-control'), 'no-store');
    const { version } = await updates.json();
    assert.match(version, /^\d+\.\d+\.\d+$/);
    assert.equal((await request('/api/updates', { data: {version}, csrf: false })).status, 403);
    assert.equal((await request('/api/updates', { data: {version} })).status, 409);
    const cross = await request('/api/settings', { headers: { 'sec-fetch-site': 'same-site', origin: 'http://other.local' } });
    assert.equal(cross.status, 403);
    assert.equal(cross.headers.get('access-control-allow-origin'), null);
    let workspaces;
    if (!skip) {
      const a = join(dir, 'workspace'), b = join(dir, '工作区 B + &');
      await mkdir(b);
      await t.test('workspace requests agree on the tab scope and reject a different workspace', async () => { workspaces = await checkWorkspaceRoutes(request, a, b, dir, legacy); });
      // Use a fresh directory so the browser also exercises first-time registration.
      const fresh = join(dir, '新工作区 B + &');
      await mkdir(fresh);
      const chromium = workspaceChromium();
      await t.test('opening and reloading two real tabs keeps their drafts, messages and sidebars separate', {skip:!chromium},
        t => checkWorkspaceTabs(t, chromium, origin, b, workspaces.bId, fresh));
    }
    await other('/api/me');
    // A TLS-terminating proxy reports the browser scheme; the cookie then needs the Secure mark
    // even though the socket here is plain HTTP, and must stay usable without it.
    const proxied = await other('/api/login', { data: { password }, headers: { 'x-forwarded-proto': 'https' } });
    assert.equal(proxied.status, 200);
    assert.ok(proxied.headers.getSetCookie().length && proxied.headers.getSetCookie().every(cookie => /;\s*secure/i.test(cookie)));
    const plain = await request('/api/login', { data: { password } });
    assert.equal(plain.status, 200);
    assert.ok(plain.headers.getSetCookie().every(cookie => !/;\s*secure/i.test(cookie)));
    assert.equal((await request('/api/password', { data: { currentPassword: password, newPassword } })).status, 200);
    assert.equal((await request('/api/site/access')).status, 204);
    assert.equal((await other('/api/site/access')).status, 401);
    const exited = once(child, 'exit');
    child.kill('SIGTERM');
    await exited;
    const restarted = await start({ secure: true });
    assert.equal(restarted.code, undefined);
    const afterRestart = browser(restarted.backend);
    await afterRestart('/api/me');
    const secureLogin = await afterRestart('/api/login', { data: { password: newPassword } });
    assert.equal(secureLogin.status, 200);
    assert.ok(secureLogin.headers.getSetCookie().length && secureLogin.headers.getSetCookie().every(cookie => /;\s*secure/i.test(cookie)));
    assert.equal((await afterRestart('/api/site/access')).status, 204);
    if (workspaces) {
      const {aId,bId,sessionId,emptySessionId} = workspaces;
      const registry = JSON.parse(await readFile(join(dir, 'config', 'directories.json'), 'utf8'));
      assert.equal(registry.ids[join(dir, 'workspace')], aId);
      assert.equal(registry.ids[join(dir, '工作区 B + &')], bId);
      const emptyAfterRestart = await afterRestart(workspaceRequest('/api/state', bId), {headers:{'x-chat-panel':'empty-bookmark','x-session-id':emptySessionId}});
      assert.equal(emptyAfterRestart.status, 409, 'abandoned empty chat is not persisted across restart');
      const state = await (await afterRestart(workspaceRequest('/api/state', bId), {headers:{'x-chat-panel':'bookmark','x-session-id':sessionId}})).json();
      assert.equal(state.workspaceId, bId);
      assert.equal(state.sessionId, sessionId);
    }
  });
}
