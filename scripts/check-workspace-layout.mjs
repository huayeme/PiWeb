import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { createSettingsManager } from '../features/settings/settings-manager.mjs';
import { SETTINGS } from '../features/settings/settings-schema.mjs';

const origin = 'http://piweb.test';
const publicDir = new URL('../public/', import.meta.url);
const katexModule = new URL(import.meta.resolve('katex'));
function scriptFile(path) {
  if (path === '/vendor/katex/katex.mjs') return katexModule;
  if (/^\/shared\/[\w-]+\.js$/.test(path)) return new URL('..' + path, import.meta.url);
  if (/^\/(?:core|chat|settings)\/[\w-]+\.js$/.test(path)) return new URL(path.slice(1), publicDir);
}
const html = (await readFile(new URL('index.html', publicDir), 'utf8'))
  .replace('<script type="module" src="/chat/app.js"></script>', '')
  .replace(/<link\b[^>]*href="\/vendor\/[^>]+>\s*/g, '');

const cwd = '/fixture/' + 'long-directory/'.repeat(8) + 'PiWeb';
const workspaceId = 'c5d95800-8f53-4acf-8512-778280227ee5';
const archivedTitles = ['很长的归档会话标题'.repeat(20), '第二条归档会话'];

async function loadWorkspace(page, theme, beforeData, { starred = false } = {}) {
  await page.route(`${origin}/**`, async route => {
    const url = new URL(route.request().url());
    const { pathname } = url;
    if (pathname === '/') return route.fulfill({ contentType: 'text/html', body: html });
    const script = scriptFile(pathname);
    if (script) return route.fulfill({ contentType: 'text/javascript', path: fileURLToPath(script) });
    if (/^\/css\/[\w-]+\.css$/.test(pathname)) {
      return route.fulfill({ contentType: 'text/css', path: fileURLToPath(new URL(pathname.slice(1), publicDir)) });
    }
    if (pathname === '/icon.svg') return route.fulfill({ path: fileURLToPath(new URL('icon.svg', publicDir)) });
    return route.fulfill({ status: 404 });
  });
  await page.goto(origin);
  await beforeData?.();
  await page.evaluate(async ({ cwd, workspaceId, archivedTitles, theme, starred }) => {
    const { PiI18n } = await import('/shared/i18n.js');
    const { PiUI } = await import('/core/ui-common.js');
    const { PiWorkspaceUI } = await import('/chat/workspace-ui.js');
    PiUI.initialize();
    PiI18n.setLocale('zh-CN');
    document.documentElement.dataset.theme = theme;
    const sessions = archivedTitles.map((title, i) => ({
      id: `archive-${i}`, title, archived: true, workspaceId, modified: Date.now() - 3600000 - i * 1000, messageCount: 120,
    }));
    const workspace = PiWorkspaceUI.create({
      ui: PiUI,
      request:async () => Response.json({content:'样例提示词',revision:'test',exists:true,dir:cwd,sources:[]}),
      capabilities: { workspaces: true },
      data: {
        read: async (_, options) => ({ current:workspaceId, dirs: [{ id:workspaceId, dir: cwd, label: 'PiWeb', current: true, sessions: options?.url ? sessions : [{...sessions[0], id:'recent', title:'最近会话', archived:false, current:true, starred}] }] }),
        run: async (_, __, render) => render(),
        invalidate() {},
      },
      status() {},
    });
    await workspace.refresh();
    document.body.classList.remove('app-booting', 'chat-loading');
  }, { cwd, workspaceId, archivedTitles, theme, starred });
}

test('regional feedback and notices stay readable in both themes on a narrow screen', {timeout:15000}, async t => {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({viewport:{width:320,height:560},reducedMotion:'reduce'});
  await loadWorkspace(page, 'light');
  for (const theme of ['light', 'dark']) {
    const result = await page.evaluate(async theme => {
      const { PiUI } = await import('/core/ui-common.js');
      document.documentElement.dataset.theme = theme;
      const chat = document.getElementById('chat');
      const loading = PiUI.element('div','ui-loading','正在加载…');
      const empty = PiUI.element('div','ui-empty','暂无内容');
      const error = PiUI.element('div','ui-error','读取失败。'.repeat(30));
      chat.append(loading,empty,error);
      PiUI.showNotice('读取失败',{level:'error'});
      const toast = document.querySelector('.toast');
      const css = el => getComputedStyle(el);
      const fits = el => {const {left,right,width} = el.getBoundingClientRect(); return width > 0 && left >= 0 && right <= innerWidth;};
      const state = {
        allFit:[loading,empty,error,toast].every(fits),
        sharedMuted:css(loading).color === css(empty).color,
        sharedError:css(error).color === css(toast).color && css(error).color !== css(empty).color,
        color:css(error).color,
      };
      loading.remove(); empty.remove(); error.remove(); toast.click();
      return state;
    }, theme);
    assert.ok(result.allFit && result.sharedMuted && result.sharedError, theme);
    assert.equal(result.color, theme === 'dark' ? 'rgb(255, 69, 58)' : 'rgb(215, 0, 21)');
  }
});

test('the first frame uses skeletons across the shell until it is ready', {timeout:15000}, async t => {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  await loadWorkspace(page, 'light', async () => {
    for (const selector of ['.workspace-loading', '.sidebar-loading', '.account-skeleton', '.new-chat-skeleton', '.chat-skeleton', '.composer-status-skeleton', '.composer-input-skeleton']) {
      await page.locator(selector).waitFor();
    }
    for (const selector of ['#sideToggle', '#globalSearch', '#newChat', '#settings', '#status', '#total', '#input']) {
      assert.equal(await page.locator(selector).isVisible(), false, selector);
    }
    const skeleton = page.locator('.chat-skeleton');
    assert.equal(await skeleton.evaluate(el => getComputedStyle(el).animationName), 'ui-skeleton-pulse');
    await page.emulateMedia({reducedMotion:'reduce'});
    assert.equal(await skeleton.evaluate(el => getComputedStyle(el).animationName), 'none');
  });
  await page.locator('.workspace-loading').waitFor({state:'hidden'});
  await page.locator('.composer-status-skeleton').waitFor({state:'hidden'});
  assert.equal(await page.locator('#status').isVisible(), true);
  assert.equal(await page.locator('#input').isVisible(), true);
});

test('ordinary controls share the text font and code keeps its monospace font', {timeout:15000}, async t => {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  await loadWorkspace(page, 'light');
  const fonts = await page.evaluate(async () => {
    const { PiUI } = await import('/core/ui-common.js');
    const step = PiUI.components.stepper({label:'超时',value:null});
    const chips = PiUI.components.chips({label:'工具',options:['read']});
    const code = PiUI.element('code','', 'read()');
    const patterns = PiUI.element('textarea','ta mono');
    patterns.placeholder = '留空显示全部';
    document.body.append(step,chips,code,patterns);
    const input = step.querySelector('input');
    const font = node => getComputedStyle(node).fontFamily;
    const label = font(document.body);
    return {
      step:font(input) === label,
      placeholder:getComputedStyle(input,'::placeholder').fontFamily === label,
      digits:getComputedStyle(input).fontVariantNumeric,
      chip:font(chips.querySelector('button')) === label,
      code:font(code) !== label,
      patterns:font(patterns) === font(code),
      chineseHint:getComputedStyle(patterns,'::placeholder').fontFamily === label,
      sharedCjk:getComputedStyle(document.documentElement).getPropertyValue('--font-cjk').split(',').every(name => [label,font(code)].every(stack => stack.includes(name.trim().replaceAll('"','')))),
    };
  });
  assert.deepEqual(fonts, {step:true, placeholder:true, digits:'tabular-nums', chip:true, code:true, patterns:true, chineseHint:true, sharedCjk:true});
});

test('settings place format guidance and examples at the top left of the field', {timeout:30000}, async t => {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const examples = new Map([
    ['modelThinkingLevels', 'openai/gpt-6.1-sol=high'],
    ['thinkingBudgets', 'low=2000\nhigh=16000'],
  ]);
  for (const [width, theme] of [[320, 'light'], [320, 'dark'], [1280, 'light'], [1280, 'dark']]) {
    const page = await browser.newPage({viewport:{width,height:720}, isMobile:width < 760, hasTouch:width < 760});
    try {
      await loadWorkspace(page, theme);
      await page.evaluate(async settings => {
        const { PiUI } = await import('/core/ui-common.js');
        const { PiSettingsUI } = await import('/settings/settings-ui.js');

        PiSettingsUI.create({
          ui:PiUI, request:async () => Response.json({providers:[]}),
          data:{read:async () => ({settings, flat:{}, writable:true})},
          accounts:{attachHost() {}, append() {}, close() {}},
          getModels:() => [], updateInputDeviceSetting() {}, updateThinkingVisibility() {},
        }).open({page:'model'});
      }, SETTINGS);
      const dialog = page.getByRole('dialog', {name:'设置', exact:true});
      const title = dialog.locator('.sheet-title');
      const group = dialog.getByRole('heading', {name:'思考设置', exact:true, level:3});
      await group.waitFor();
      assert.equal(await title.evaluate(el => getComputedStyle(el).fontSize), '17px');
      assert.equal(await group.evaluate(el => getComputedStyle(el).fontSize), '15px');
      for (const [key, example] of examples) {
        const row = dialog.locator(`[data-key="${key}"]`);
        const input = row.locator('textarea');
        const guide = row.locator('.ui-guided-field > .ui-field-guide');
        assert.equal(await row.locator('.set-label').evaluate(el => getComputedStyle(el).fontWeight), '400');
        assert.equal(await input.inputValue(), '');
        assert.equal(await input.evaluate(el => el.placeholder), '');
        assert.equal(await input.evaluate(el => getComputedStyle(el).fontSize), width < 760 ? '16px' : '13px');
        assert.ok((await input.getAttribute('aria-describedby')).split(' ').includes(await guide.getAttribute('id')));
        assert.equal(await guide.locator('.ui-field-hint').isVisible(), true);
        assert.equal(await guide.locator('.ui-field-example span').textContent(), '示例：');
        assert.equal(await guide.locator('code').textContent(), example);
        const position = await guide.evaluate(el => {
          const field = el.parentElement;
          const input = field.querySelector('textarea');
          const guide = el.getBoundingClientRect();
          const editor = input.getBoundingClientRect();
          const hint = el.querySelector('.ui-field-hint');
          const text = document.createRange();
          text.selectNodeContents(hint);
          return {
            onTop: Math.abs(guide.top - (field.getBoundingClientRect().top + field.clientTop)) < 1,
            inPlace: Math.abs(guide.top - editor.top) < 1 && Math.abs(guide.left - editor.left) < 1,
            leftAligned: Math.abs(text.getBoundingClientRect().left - editor.left - parseFloat(getComputedStyle(input).paddingLeft)) < 1,
          };
        });
        assert.deepEqual(position, {onTop:true, inPlace:true, leftAligned:true});
        await input.fill(example);
        await input.blur();
        assert.equal(await input.inputValue(), example);
        assert.equal(await guide.isVisible(), false);
        await input.fill('');
        assert.equal(await guide.isVisible(), true);
      }
      const budget = dialog.locator('[data-key="thinkingBudgets"]');
      await budget.locator('textarea').fill('low=invalid');
      await budget.locator('textarea').blur();
      assert.equal(await budget.locator('textarea').getAttribute('aria-invalid'), 'true');
      assert.equal(await budget.getByRole('alert').isVisible(), true);
      assert.equal(await budget.locator('.ui-field-guide').isVisible(), false);
      await budget.locator('textarea').fill('');
      assert.equal(await budget.locator('.ui-field-guide').isVisible(), true);
      assert.equal(await dialog.locator('.sheet-body').evaluate(body => body.scrollWidth <= body.clientWidth), true);
    } finally { await page.close(); }
  }
});

test('voice keeps recording, recognition errors and retry in one compact popup', {timeout:30000}, async t => {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({viewport:{width:320,height:640},isMobile:true});
  await loadWorkspace(page, 'dark');
  await page.evaluate(async () => {
    const {PiVoiceInput} = await import('/chat/voice-input.js');
    const jobId = '12345678-1234-1234-1234-123456789abc';
    let uploads = 0;
    PiVoiceInput.create({
      input:document.querySelector('#input'), session:{id:() => 'fixture', archived:() => false},
      async request(path, options) {
        if (path === '/api/voice') return Response.json({ready:options.method === 'POST'});
        uploads++;
        return Response.json({jobId}, {status:202});
      },
      browser:{
        document, performance, setInterval:window.setInterval.bind(window), clearInterval:window.clearInterval.bind(window),
        addEventListener:window.addEventListener.bind(window),
        setTimeout:window.setTimeout.bind(window), clearTimeout:window.clearTimeout.bind(window),
        EventSource:class extends EventTarget {
          constructor(url) {
            super();
            if (url !== '/api/voice/jobs/' + jobId) throw new Error(url);
            queueMicrotask(() => this.emit(uploads === 1 ? {phase:'running', percent:35} : {phase:'succeeded', text:'重试成功'}));
            window.failRecognition = () => this.emit({phase:'failed', error:'语音识别超时'});
          }
          emit(state) { this.onmessage({data:JSON.stringify(state)}); }
          close() {}
        },
        navigator:{mediaDevices:{getUserMedia:async () => ({getTracks:() => []})}},
        MediaRecorder:class {
          start() { this.state = 'recording'; }
          stop() { this.state = 'inactive'; this.onstop(); }
        },
        AudioContext:class { async decodeAudioData() { return {duration:1}; } async close() {} },
        OfflineAudioContext:class {
          createBufferSource() { return {connect() {}, start() {}}; }
          async startRendering() { return {getChannelData:() => new Float32Array(16000)}; }
        },
      },
    });
  });
  const mic = page.locator('#voice');
  await mic.click();
  const popup = page.getByRole('dialog', {name:'语音输入', exact:true});
  await popup.getByRole('button', {name:'开始下载'}).click();
  await popup.getByText(/正在录音 0:0\d \/ 5:00/).waitFor();
  assert.equal(await popup.evaluate(el => el.clientWidth < innerWidth && el.clientHeight < innerHeight / 2), true);
  await popup.getByRole('button', {name:'停止录音'}).click();
  await popup.getByText('正在识别…已处理 35%', {exact:true}).waitFor();
  await page.evaluate(() => window.failRecognition());
  await popup.getByText('语音识别超时', {exact:true}).waitFor();
  assert.equal(await page.locator('.composer').getByText(/重试识别|语音识别超时/).count(), 0);
  await popup.getByRole('button', {name:'重试识别'}).click();
  await popup.waitFor({state:'hidden'});
  assert.equal(await page.locator('#input').inputValue(), '重试成功');
  assert.equal(await mic.evaluate(button => button === document.activeElement), true);
});

test('system memory limit can be saved without restarting the app', {timeout:15000}, async t => {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({viewport:{width:320,height:640},isMobile:true});
  await loadWorkspace(page, 'light');
  await page.evaluate(async () => {
    const {PiUI} = await import('/core/ui-common.js');
    const {PiSettingsUI} = await import('/settings/settings-ui.js');
    let limitMiB = 0;
    PiSettingsUI.create({
      ui:PiUI,
      async request(path, options) {
        if (path !== '/api/memory-limit') return Response.json({providers:[]});
        if (options.method === 'POST') limitMiB = JSON.parse(options.body).limitMiB;
        return Response.json({available:true, limitMiB, activeMiB:0, minMiB:256, maxMiB:999999});
      },
      data:{read:async () => ({settings:[], flat:{}, writable:true})},
      accounts:{attachHost() {}, append() {}, close() {}},
      getModels:() => [], updateInputDeviceSetting() {}, updateThinkingVisibility() {},
    }).open({page:'advanced'});
  });
  const dialog = page.getByRole('dialog', {name:'设置', exact:true});
  const input = dialog.getByRole('textbox', {name:'内存上限（MiB）'});
  const save = dialog.locator('.set-item').filter({has:page.getByRole('textbox', {name:'内存上限（MiB）'})})
    .getByRole('button', {name:'保存', exact:true});
  await dialog.getByText('当前未设置内存上限。', {exact:true}).waitFor();
  assert.equal(await input.inputValue(), '0');
  await input.fill('512');
  await save.click();
  await dialog.getByText('已保存，下次重启生效。', {exact:true}).waitFor();
  assert.equal(await input.inputValue(), '512');
  assert.equal(await save.isEnabled(), false);
  assert.equal(await dialog.locator('.sheet-body').evaluate(body => body.scrollWidth <= body.clientWidth), true);
});

test('system and workspace settings keep matching navigation rows when only one list scrolls', {timeout:20000}, async t => {
  const browser = await chromium.launch({ignoreDefaultArgs:['--hide-scrollbars']});
  t.after(() => browser.close());
  for (const [viewport, isMobile] of [[{width:1024,height:280},false], [{width:390,height:260},true]]) {
    const page = await browser.newPage({viewport, isMobile, hasTouch:isMobile, reducedMotion:'reduce'});
    try {
      await loadWorkspace(page, isMobile ? 'dark' : 'light');
      if (isMobile) await page.locator('#nav').tap();
      const measure = locator => locator.evaluate(nav => {
        const [first, second] = nav.querySelectorAll('.settings-nav-item');
        const n = nav.getBoundingClientRect(), a = first.getBoundingClientRect(), b = second.getBoundingClientRect();
        return {
          size:[a.width, a.height], borderRadius:getComputedStyle(first).borderRadius,
          insets:[a.left - n.left, n.right - a.right], gap:b.top - a.bottom,
        };
      });
      await page.locator('.workspace-settings-trigger').click();
      const workspace = page.locator('.workspace-settings');
      const workspaceNav = workspace.locator('.settings-nav');
      await workspaceNav.waitFor();
      await workspace.evaluate(el => Promise.all(el.getAnimations().map(animation => animation.finished)));
      assert.equal(await workspaceNav.evaluate(el => el.scrollHeight > el.clientHeight), false);
      const workspaceRow = await measure(workspaceNav);
      await workspace.locator('.x').click();
      await page.mouse.move(viewport.width - 1, viewport.height - 1);

      await page.evaluate(async () => {
        const { PiUI } = await import('/core/ui-common.js');
        const { PiSettingsUI } = await import('/settings/settings-ui.js');

        PiSettingsUI.create({
          ui:PiUI, request:async () => Response.json({providers:[]}), data:{read:async () => ({error:'fixture'})},
          accounts:{attachHost() {}, append() {}, close() {}},
        }).open();
      });
      const system = page.locator('.settings-sheet:not(.workspace-settings)');
      const systemNav = system.locator('.settings-nav');
      await system.evaluate(el => Promise.all(el.getAnimations().map(animation => animation.finished)));
      assert.equal(await systemNav.evaluate(el => el.scrollHeight > el.clientHeight), true);
      assert.deepEqual(await measure(systemNav), workspaceRow);
      assert.equal(workspaceRow.size[1], 36);
      assert.deepEqual(workspaceRow.insets, [16, 16]);
      assert.equal(workspaceRow.gap, 6);
      await systemNav.locator('button').last().scrollIntoViewIfNeeded();
      assert.ok(await systemNav.evaluate(el => el.scrollTop > 0));

      const current = systemNav.locator('[aria-current="page"]');
      const focus = locator => locator.evaluate(el => el === document.activeElement);
      if (isMobile) {
        assert.equal(await current.count(), 0);
        assert.equal(await focus(system.locator('.settings-window-title')), true);
        assert.equal(await system.locator('.sheet-body').isVisible(), false);
        await page.keyboard.press('Shift+Tab');
        assert.equal(await focus(systemNav.locator('button').last()), true);
        await page.keyboard.press('Tab');
        assert.equal(await focus(system.locator('.sheet-head .x')), true);
        const chat = systemNav.getByRole('button', {name:'模型与服务商', exact:true});
        await chat.tap();
        assert.equal(await focus(system.locator('.settings-detail-title')), true);
        assert.equal(await systemNav.isVisible(), false);
        await system.locator('.settings-back').tap();
        assert.equal(await focus(chat), true);
        assert.equal(await current.count(), 0);
      } else {
        assert.equal(await current.textContent(), '常规与外观');
        assert.equal(await focus(current), true);
      }
    } finally {
      await page.close();
    }
  }
});

for (const [mode, viewport, isMobile, theme] of [
  ['phone light', { width: 320, height: 560 }, true, 'light'],
  ['phone dark', { width: 320, height: 560 }, true, 'dark'],
  ['desktop light', { width: 1280, height: 900 }, false, 'light'],
  ['desktop dark', { width: 1280, height: 900 }, false, 'dark'],
]) {
  test(`workspace entrances and dialogs on ${mode}`, { timeout: 20000 }, async t => {
    const browser = await chromium.launch();
    t.after(() => browser.close());
    const page = await browser.newPage({ viewport, isMobile, hasTouch: isMobile, reducedMotion: 'reduce' });
    page.setDefaultTimeout(5000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    const iconCenters = selector => page.locator(selector).evaluateAll(icons => icons.map(icon => {
      const {x, y, width, height} = icon.getBoundingClientRect();
      return [x + width / 2, y + height / 2];
    }));
    let loadingWorkspaceIcons, loadingAccountIcons, loadingComposerIcons;
    await loadWorkspace(page, theme, async () => {
      if (isMobile) await page.evaluate(() => document.body.classList.add('nav'));
      loadingWorkspaceIcons = await iconCenters('.workspace-loading-action');
      loadingAccountIcons = await iconCenters('.account-skeleton .ui-skeleton-bar:nth-child(n+3)');
      loadingComposerIcons = await iconCenters('.composer-input-skeleton .tools > .ui-skeleton-bar');
      if (isMobile) await page.evaluate(() => document.body.classList.remove('nav'));
    }, {starred:isMobile && theme === 'dark'});
    if (isMobile) await page.locator('#nav').tap();

    const summary = page.locator('.workspace-settings-trigger');
    const switcher = page.getByRole('button', {name:'切换工作区', exact:true});
    assert.equal(await switcher.getAttribute('title'), '切换工作区');
    assert.equal(await page.locator('.workspace-identity > .name').textContent(), 'PiWeb');
    assert.equal(await switcher.locator('svg').count(), 1);
    assert.notEqual(await summary.innerHTML(), await page.locator('#settings').innerHTML());
    const activate = locator => isMobile ? locator.tap() : locator.click();
    const sidebar = page.locator('#side');
    const header = page.locator('body > header');
    const sideToggle = page.locator('#sideToggle');
    const openSidebar = page.locator('#nav');
    const sideBox = await sidebar.boundingBox();
    const headerBox = await header.boundingBox();
    assert.equal(sideBox.y, headerBox.y, 'sidebar starts at the top of the header');
    if (!isMobile) assert.equal(sideBox.x + sideBox.width, headerBox.x, 'desktop header starts after sidebar');
    const switchBox = await switcher.boundingBox();
    const menuBox = await summary.boundingBox();
    const toggleBox = await sideToggle.boundingBox();
    assert.ok(switchBox.x + switchBox.width <= menuBox.x && menuBox.x + menuBox.width <= toggleBox.x, 'sidebar header actions appear in order without overlap');
    const centerX = box => box.x + box.width / 2;
    const centerY = box => box.y + box.height / 2;
    assert.equal(centerX(menuBox) - centerX(switchBox), centerX(toggleBox) - centerX(menuBox), 'sidebar header icons have even horizontal spacing');
    for (const box of [switchBox, menuBox, toggleBox]) assert.equal(centerY(box), centerY(headerBox), 'sidebar header actions share the header centerline');
    if (isMobile) {
      const [directory, newChat, titleTop] = await Promise.all([
        sidebar.locator('.workspace-identity .dir-path').boundingBox(),
        sidebar.locator('#newChat').boundingBox(),
        sidebar.locator('#sessions .dir-group:first-child .sidebar-section-title').evaluate(title =>
          title.getBoundingClientRect().top + parseFloat(getComputedStyle(title).paddingBlockStart)),
      ]);
      assert.equal(directory.y - (switchBox.y + switchBox.height), 4, 'the workspace path sits just below the action row');
      assert.equal(newChat.y - (directory.y + directory.height), 18, 'the new chat button clears the path');
      assert.ok(Math.abs(titleTop - (newChat.y + newChat.height) - 18) < 0.1, 'the new chat button has the same space below');
    }
    const [sessionActionBox, recentActionBox, settingsBox, logoutBox, avatarBox] = await Promise.all(
      ['.session-more', '#recentActions', '.sidebar-account #settings', '#siteLogout', '.sidebar-account-avatar'].map(selector => sidebar.locator(selector).boundingBox()),
    );
    for (const box of [sessionActionBox, recentActionBox, logoutBox]) assert.equal(centerX(box), centerX(toggleBox), 'right-column actions align');
    assert.equal(centerX(settingsBox), centerX(menuBox), 'settings aligns with workspace actions');
    const composerIcons = await iconCenters('.composer .bar .tool');
    const composerGaps = composerIcons.slice(1).map(([x], i) => x - composerIcons[i][0]);
    assert.equal(composerGaps.length, 3);
    assert.ok(composerGaps.every(gap => gap === composerGaps[0]), 'composer icons have even horizontal spacing');
    const centers = boxes => boxes.map(box => [centerX(box), centerY(box)]);
    assert.deepEqual({ workspace:loadingWorkspaceIcons, account:loadingAccountIcons, composer:loadingComposerIcons }, {
      workspace:centers([switchBox, menuBox]), account:centers([settingsBox, logoutBox]), composer:composerIcons,
    }, 'icon placeholders align with the loaded controls');
    assert.ok(centerX(settingsBox) < centerX(logoutBox), 'settings is to the left of logout');
    assert.equal(centerY(settingsBox), centerY(logoutBox), 'account actions share a centerline');
    assert.equal(centerY(avatarBox), centerY(logoutBox), 'avatar and account actions share a centerline');
    await activate(sideToggle);
    assert.equal(await openSidebar.getAttribute('aria-expanded'), 'false');
    await activate(openSidebar);
    assert.equal(await openSidebar.getAttribute('aria-expanded'), 'true');
    const assertMenuAnchor = async (trigger, panel) => {
      await panel.waitFor();
      const [a, p] = await Promise.all([trigger.boundingBox(), panel.boundingBox()]);
      const expectedX = Math.max(8, Math.min(a.x, viewport.width - p.width - 8));
      assert.ok(Math.abs(p.x - expectedX) < 1, 'menu opens rightward from the trigger unless clamped by the viewport');
      assert.ok(Math.abs(p.y - a.y - a.height - 6) < 1, 'menu clears the trigger with a shared gap');
    };
    const sessionTrigger = sidebar.locator('.session-more');
    await activate(sessionTrigger);
    await assertMenuAnchor(sessionTrigger, sidebar.locator('.session-row .session-menu:popover-open'));
    await page.keyboard.press('Escape');
    await activate(switcher);
    const picker = page.getByRole('dialog', {name:'切换工作区'});
    assert.equal(await picker.isVisible(), true);
    await activate(picker.locator('.x'));
    await activate(summary);
    const details = page.getByRole('dialog', {name:'工作区设置'});
    const editor = details.getByRole('textbox', {name:'项目提示词'});
    const categories = details.getByRole('navigation', {name:'设置分类'});
    if (isMobile) {
      const general = categories.getByRole('button', {name:'常规'});
      const project = categories.getByRole('button', {name:'项目提示词'});
      assert.equal(await details.locator('.sheet-body').isVisible(), false);
      await activate(project);
      await editor.waitFor();
      assert.equal(await categories.isVisible(), false);
      assert.equal(await details.locator('.sheet-body').evaluate(el => el.scrollWidth <= el.clientWidth), true);
      await activate(details.locator('.settings-back'));
      assert.equal(await project.evaluate(el => el === document.activeElement), true);
      await activate(general);
      assert.equal(await details.locator('.sheet-body').evaluate(el => el.scrollWidth <= el.clientWidth), true);
    } else {
      const general = categories.getByRole('button', {name:'常规'});
      assert.equal(await general.getAttribute('aria-current'), 'page');
      assert.equal(await editor.isVisible(), false);
      const navBox = await categories.boundingBox();
      const bodyBox = await details.locator('.sheet-body').boundingBox();
      assert.ok(navBox.x + navBox.width <= bodyBox.x, 'categories sit to the left of content');
      assert.equal(await details.locator('.settings-layout').evaluate(el => getComputedStyle(el).gridTemplateColumns.split(' ')[0]), '212px');
      await categories.getByRole('button', {name:'项目提示词'}).click();
      await editor.waitFor();
      assert.equal(await details.getByRole('textbox', {name:'工作区名称'}).isVisible(), false);
      await general.click();
    }
    assert.equal(await details.getByRole('textbox', {name:'工作区名称'}).inputValue(), 'PiWeb');
    const path = details.locator('.workspace-directory');
    const copy = details.locator('.workspace-copy');
    assert.equal(await path.textContent(), cwd, 'workspace details still show the path');
    assert.equal(await details.locator('.set-group').first().evaluate(el => getComputedStyle(el).borderTopWidth), '0px');
    const [pathBox, copyBox] = await Promise.all([path.boundingBox(), copy.boundingBox()]);
    assert.equal(copyBox.x - (pathBox.x + pathBox.width), 8,
      'the path and copy button have an 8px gap at the default font size');
    await activate(details.locator('.x'));
    await details.waitFor({ state: 'detached' });

    const recent = sidebar.locator('.sidebar-section-header');
    const recentTrigger = recent.getByRole('button', {name:'最近会话操作'});
    await activate(recentTrigger);
    const recentMenu = recent.locator('.session-menu:popover-open');
    await assertMenuAnchor(recentTrigger, recentMenu);
    await recentMenu.getByRole('button', {name:'批量归档'}).waitFor();
    await activate(recentMenu.getByRole('button', {name:'历史管理'}));
    const account = sidebar.locator('.sidebar-account');
    await page.evaluate(async () => {
      const { PiUserMember } = await import('/core/member-identity.js');
      PiUserMember.set({name:'测试用户', avatar:`data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="12" height="12"/>')}`, hidden:true});
    });
    await account.locator('img').waitFor();
    assert.equal(await account.locator('#sidebarAccountName').textContent(), '测试用户');
    assert.equal(await account.locator('#siteLogout').count(), 1);
    const rows = page.locator('.sheet-back:not([hidden]) .history-dialog[role="dialog"] .session-row');
    await rows.last().waitFor();
    if (!isMobile) await page.mouse.move(viewport.width - 1, viewport.height - 1);
    assert.equal(await rows.count(), archivedTitles.length);
    assert.deepEqual(await rows.locator('.session-title').allTextContents(), archivedTitles);
    for (const row of await rows.all()) {
      assert.doesNotMatch(await row.textContent(), /long-directory/);
      assert.equal(await row.locator('.session-workspace').count(), 0, 'history does not render a path field');
      const [line, info, restore] = await Promise.all([
        row.boundingBox(), row.locator('.sess').boundingBox(), row.locator('.session-archive-action').boundingBox(),
      ]);
      assert.ok(info.x + info.width <= restore.x && restore.x + restore.width <= line.x + line.width,
        'restore button occupies a separate column within the row');
      assert.equal(await row.evaluate(el => getComputedStyle(el).backgroundColor), 'rgba(0, 0, 0, 0)');
      const [title, metadata] = await Promise.all([row.locator('.t').boundingBox(), row.locator('.s').boundingBox()]);
      assert.equal(title.x, metadata.x, 'title and metadata share a leading edge');
      assert.ok(title.x > info.x && title.x + title.width < info.x + info.width,
        'history text is inset from both edges of its hover surface');
    }
    if (!isMobile) {
      const row = rows.first();
      const info = row.locator('.sess');
      await info.hover();
      const highlight = await row.evaluate(el => getComputedStyle(el).backgroundColor);
      assert.notEqual(highlight, 'rgba(0, 0, 0, 0)', 'hover highlights the entire history row');
      assert.equal(await info.evaluate(el => getComputedStyle(el).backgroundColor), 'rgba(0, 0, 0, 0)');
      await row.locator('.session-archive-action').hover();
      assert.equal(await row.evaluate(el => getComputedStyle(el).backgroundColor), highlight,
        'the highlight continues through the restore column');
    }
    const sidebarStyle = await sidebar.locator('.sess').evaluate(el => ({
      radius: getComputedStyle(el).borderRadius,
      gap: getComputedStyle(el.closest('.dir-list')).rowGap,
    }));
    for (const row of await rows.all()) {
      assert.deepEqual(await row.evaluate(el => ({
        radius: getComputedStyle(el).borderRadius,
        gap: getComputedStyle(el.parentElement).rowGap,
      })), sidebarStyle, 'history uses the sidebar radius and row spacing');
      assert.equal(await row.evaluate(el => getComputedStyle(el, '::before').content), 'none');
    }
    assert.deepEqual(errors, []);
  });
}

test('short assistant bubbles fit their content on phones', {timeout:20000}, t => checkBubbleWidth(t, 390, true));
test('short assistant bubbles fit their content on desktops', {timeout:20000}, t => checkBubbleWidth(t, 1280, false));

async function checkBubbleWidth(t, width, mobile) {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({viewport:{width,height:760}, isMobile:mobile, hasTouch:mobile, reducedMotion:'reduce'});
  await loadWorkspace(page, 'dark');
  const sizes = await page.locator('#stream').evaluate(stream => {
    stream.innerHTML = `<div class="msg assistant"><div class="col">
      <div class="line"><div class="who"></div><div class="body"><div class="part"><p>会呀。</p></div></div></div>
      <div class="meta"><button class="copy">C</button><span class="stats">12/2 22:15 · 2秒</span></div>
    </div></div>`;
    const body = stream.querySelector('.body');
    const paragraph = body.querySelector('p');
    const line = stream.querySelector('.line');
    const measure = () => {
      const box = body.getBoundingClientRect();
      const range = document.createRange();
      range.selectNodeContents(paragraph);
      const style = getComputedStyle(body);
      const inset = ['paddingLeft','paddingRight','borderLeftWidth','borderRightWidth']
        .reduce((sum, key) => sum + parseFloat(style[key]), 0);
      return {width:box.width, right:box.right, lineRight:line.getBoundingClientRect().right,
        textWidth:range.getBoundingClientRect().width, rows:range.getClientRects().length, inset};
    };
    const short = measure();
    paragraph.textContent = '这是一条需要折行的较长回复。'.repeat(12);
    const long = measure();
    paragraph.textContent = '会呀。';
    document.documentElement.dataset.style = 'bare';
    return {short, long, bare:measure()};
  });
  assert.ok(Math.abs(sizes.short.width - sizes.short.textWidth - sizes.short.inset) <= 1,
    `short reply should not stretch: ${JSON.stringify(sizes.short)}`);
  assert.ok(sizes.long.rows > 1 && Math.abs(sizes.long.right - sizes.long.lineRight) <= 1,
    'a long reply still uses the available width and wraps');
  assert.ok(Math.abs(sizes.bare.right - sizes.bare.lineRight) <= 1,
    'the bare style still uses the full line width');
}

test('dialog content and select stay in place during the fade', {timeout:20000}, async t => {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({viewport:{width:1280,height:800}, reducedMotion:'no-preference'});
  await loadWorkspace(page, 'light');
  const opening = await page.evaluate(async () => {
    const { PiUI } = await import('/core/ui-common.js');
    const ui = PiUI.components;
    const view = ui.modal({title:'Editor',className:'settings-detail-sheet'});
    view.body.append(ui.select({label:'Modal options',options:[{value:'1',text:'First'},{value:'2',text:'Second'}]}));
    PiUI.enhanceSelects(view.body);
    view.open();
    const animation = view.back.getAnimations().find(a => a.animationName === 'fade');
    animation.pause();
    await animation.ready;
    const button = view.dialog.querySelector('.custom-sel');
    animation.currentTime = 0;
    const start = button.getBoundingClientRect();
    animation.currentTime = animation.effect.getComputedTiming().endTime;
    const end = button.getBoundingClientRect();
    animation.currentTime = 70;
    animation.play();
    button.click();
    const anchor = button.getBoundingClientRect();
    const option = view.dialog.querySelector('[role=listbox]').getBoundingClientRect();
    return {stable:start.x === end.x && start.y === end.y && start.width === end.width,
      dx:option.left-anchor.left, gap:option.top-anchor.bottom, right:option.right};
  });
  assert.ok(opening.stable && Math.abs(opening.dx) < 1 && Math.abs(opening.gap-6) < 1 && opening.right <= 1272, JSON.stringify(opening));
  const dialog = page.getByRole('dialog', {name:'Editor'});
  const button = dialog.getByRole('button', {name:'Modal options'});
  await page.waitForFunction(() => {
    const dialog = document.querySelector('.sheet-back:not([hidden]) > [role="dialog"]');
    const box = dialog.querySelector('.custom-sel').getBoundingClientRect();
    const menu = dialog.querySelector('[role=listbox]').getBoundingClientRect();
    return !dialog.parentElement.getAnimations().length && Math.abs(menu.top-box.bottom-6) < 1;
  });
  await dialog.getByRole('option', {name:'First'}).press('Escape');
  assert.equal(await dialog.getByRole('listbox').count(), 0);
  assert.equal(await button.evaluate(node => node === document.activeElement), true);
  await button.click();
  await dialog.getByRole('option', {name:'Second'}).click();
  assert.equal(await button.textContent(), 'Second');
  await button.click();
  await dialog.evaluate(node => node.close());
  await page.locator('[role="dialog"] .menu.dd').waitFor({state:'detached'});
  assert.equal(await page.locator('[role="dialog"] .custom-sel').getAttribute('aria-expanded'), 'false');
});

test('desktop light overlays share visual treatment and size to their task', {timeout:15000}, async t => {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({viewport:{width:1280,height:900},reducedMotion:'reduce'});
  await loadWorkspace(page, 'light');
  for (const height of [900,480]) {
    await page.setViewportSize({width:1280,height});
    await page.waitForFunction(height => document.documentElement.style.getPropertyValue('--view-height') === `${height}px`, height);
    const frames = await page.evaluate(async () => {
      const { PiUI } = await import('/core/ui-common.js');
      const ui = PiUI.components;
      const inspect = panel => {
        const rect = panel.getBoundingClientRect();
        const style = getComputedStyle(panel);
        const head = getComputedStyle(panel.querySelector('.sheet-head'));
        return {x:rect.x,y:rect.y,width:rect.width,height:rect.height, radius:style.borderRadius,
          surface:style.backgroundColor, shadow:style.boxShadow, headPadding:head.padding};
      };
      const settings = ui.sheet({title:'Settings',className:'settings-sheet'});
      document.body.append(settings.back);
      const reference = inspect(settings.sheet);
      settings.back.remove();
      const panels = [
        ['global-search-dialog ui-dialog',false], ['history-dialog ui-dialog',false],
        ['workspace-picker ui-dialog',true], ['settings-detail-sheet',true],
      ].map(([className,sheet]) => {
        const modal = ui.modal({title:'Content',className,sheet});
        modal.open();
        const frame = inspect(modal.dialog);
        modal.dialog.close();
        modal.back.remove();
        return frame;
      });
      return {reference,panels};
    });
    for (const [index, panel] of frames.panels.entries()) {
      if (index === 1 || index === 3) assert.deepEqual(panel, frames.reference);
      else {
        assert.equal(panel.width, index === 0 ? 704 : 672);
        assert.ok(panel.height < 200 && panel.y >= 12);
        for (const key of ['radius', 'surface', 'shadow', 'headPadding']) assert.equal(panel[key], frames.reference[key]);
      }
    }
    assert.equal(frames.reference.width, 896);
    assert.equal(frames.reference.height, Math.min(height - 24, 736));
  }
  await page.evaluate(async () => {
    const { PiUI } = await import('/core/ui-common.js');
    void PiUI.confirm('Confirm', '', 'OK');
  });
  const confirm = page.locator('.modal-back[role="dialog"] .modal');
  const box = await confirm.boundingBox();
  assert.ok(box.width < 512 && box.height < 240);
});

test('dialogs, notices, and selects stay within the mobile keyboard viewport', {timeout:20000}, async t => {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({viewport:{width:390,height:760}, isMobile:true, hasTouch:true, reducedMotion:'reduce'});
  await loadWorkspace(page, 'light');

  const view = (top, height, event) => page.evaluate(({top,height,event}) => {
    const viewport = window.visualViewport;
    Object.defineProperties(viewport, {
      offsetTop:{value:top,configurable:true}, height:{value:height,configurable:true},
    });
    viewport.dispatchEvent(new Event(event));
  }, {top,height,event});
  const fits = async (locator, top, bottom, label) => {
    const box = await locator.boundingBox();
    assert.ok(box && box.height > 0 && box.y >= top - 1 && box.y + box.height <= bottom + 1,
      `${label}: ${JSON.stringify(box)} must fit between ${top} and ${bottom}`);
    return box;
  };

  for (const className of ['workspace-picker ui-dialog', 'settings-detail-sheet prompt-editor', 'settings-detail-sheet']) {
    await view(0,760,'resize');
    await page.evaluate(async className => {
      const { PiUI } = await import('/core/ui-common.js');
      const ui = PiUI.components;
      const view = ui.modal({title:'Editor',className,footer:true});
      view.body.append(ui.input({label:'Edit',multiline:true}));
      view.foot.append(ui.button('Save'));
      view.open();
    }, className);
    const dialog = page.locator('.sheet-back:not([hidden]) > [role="dialog"]');
    await dialog.getByRole('textbox').fill('draft');
    await view(0,480,'resize');
    await view(230,480,'scroll');
    await fits(dialog.locator('.sheet-head'),230,710,`${className} heading`);
    await fits(dialog.getByRole('button',{name:'Save'}),230,710,`${className} save action`);
    if (className.includes('prompt-editor')) {
      await dialog.evaluate(async node => {
        const { PiToast } = await import('/core/toast.js');
        node.style.transform = 'translateX(30px)';
        PiToast.show('Saved in editor', {duration:0});
      });
      const toast = await fits(dialog.locator('.toast'),230,710,'modal notice after pan');
      assert.ok(Math.abs(toast.x + toast.width / 2 - 195) < 1, 'notice is centered in the viewport, not the dialog');
      await page.evaluate(async () => {
        const { PiToast } = await import('/core/toast.js');
              return PiToast.clear();
            });
    }
    if (className === 'settings-detail-sheet') {
      await dialog.evaluate(async node => {
        const { PiUI } = await import('/core/ui-common.js');
        node.style.transform = 'translateX(30px)';
        const ui = PiUI.components;
        node.querySelector('.sheet-body').prepend(ui.select({label:'Modal options', options:[{value:'1',text:'First'},{value:'2',text:'Second'}]}));
        PiUI.enhanceSelects(node);
      });
      const button = dialog.getByRole('button',{name:'Modal options'});
      await button.click();
      const menu = await fits(dialog.getByRole('listbox'),230,710,'modal select after pan');
      assert.ok(menu.x >= 7 && menu.x + menu.width <= 383, 'menu fits within viewport');
      await dialog.getByRole('option',{name:'Second'}).click();
      assert.equal(await button.textContent(),'Second');
    }
    await view(0,760,'resize');
    assert.equal((await fits(dialog,0,760,className)).height,760);
    assert.equal(await dialog.getByRole('textbox').inputValue(),'draft');
    await dialog.evaluate(node => { node.close(); node.remove(); });
  }

  await view(0,480,'resize');
  await page.evaluate(async () => {
    const { PiUI } = await import('/core/ui-common.js');
    const { PiToast } = await import('/core/toast.js');
    const ui = PiUI.components;
    const sheet = ui.sheet({title:'Settings',search:true,className:'settings-sheet'});
    const spacer = document.createElement('div');
    spacer.style.height = '180px';
    sheet.body.append(spacer,ui.select({label:'Options',options:Array.from({length:20},(_,i)=>({value:String(i),text:`Option ${i}`}))}));
    document.body.append(sheet.back);
    PiUI.enhanceSelects(sheet.body);
    sheet.search.focus();
    PiToast.show('Saved', {duration:0});
  });
  await page.getByRole('button',{name:'Options',exact:true}).click();
  const menu = page.getByRole('listbox');
  await fits(menu,0,480,'select menu after resize');
  await view(230,480,'scroll');
  await fits(menu,230,710,'open select menu after pan');
  await fits(page.locator('.toast'),230,710,'notice after pan');
  await menu.getByRole('option',{name:'Option 19',exact:true}).click();
  assert.equal(await page.getByRole('button',{name:'Options',exact:true}).textContent(),'Option 19');
});

test('global search opens a dialog from the header icon or shortcut', {timeout:20000}, async t => {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({viewport:{width:390,height:800},reducedMotion:'reduce'});
  page.setDefaultTimeout(5000);
  await loadWorkspace(page, 'light');
  await page.evaluate(async () => {
    const { PiGlobalSearch } = await import('/chat/global-search.js');
    PiGlobalSearch.mount({
      request:async () => Response.json({
        titles:[{id:'one', title:'模型会话'}],
        messages:[{id:'two', title:'昨日讨论', snippet:'模型测试'}],
      }),
      readSettings:async () => ({settings:[{key:'defaultModel'}]}),
      openSession:session => { window.searchSelection = session.id; },
      openSetting:setting => { window.searchSelection = setting.key; },
    });
  });
  const trigger = page.locator('header').getByRole('button', {name:'全局搜索'});
  const dialog = page.getByRole('dialog', {name:'全局搜索'});
  const input = dialog.getByRole('combobox', {name:'全局搜索'});
  assert.equal(await page.locator('header input').count(), 0);
  assert.equal(await dialog.isVisible(), false);
  await trigger.click();
  assert.equal(await input.evaluate(el => el === document.activeElement), true);
  await input.fill('模型');
  await page.getByRole('option', {name:'昨日讨论 模型测试'}).waitFor();
  const panel = await page.getByRole('listbox', {name:'全局搜索'}).boundingBox();
  assert.ok(panel.x >= 0 && panel.x + panel.width <= 390);
  await input.press('ArrowDown');
  await input.press('ArrowDown');
  await input.press('Enter');
  assert.equal(await page.evaluate(() => window.searchSelection), 'two');
  await dialog.waitFor({state:'hidden'});
  assert.equal(await trigger.evaluate(el => el === document.activeElement), true);
  await page.keyboard.press('Control+k');
  await input.fill('模型');
  await dialog.getByRole('option', {name:/默认模型/}).click();
  assert.equal(await page.evaluate(() => window.searchSelection), 'defaultModel');
  await dialog.waitFor({state:'hidden'});

  await page.setViewportSize({width:1280,height:900});
  await page.keyboard.press('Control+k');
  const initialField = await input.boundingBox();
  await input.fill('模型');
  await dialog.getByRole('option').first().waitFor();
  const box = await dialog.boundingBox();
  assert.ok(Math.abs(box.x + box.width / 2 - 640) < 1);
  assert.equal((await input.boundingBox()).y, initialField.y, 'results do not shift the search field');
  await input.press('Escape');
  await dialog.waitFor({state:'hidden'});
  assert.equal(await trigger.evaluate(el => el === document.activeElement), true);
});

test('text and search share field states across themes and viewport sizes', async t => {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  for (const theme of ['light', 'dark']) {
    for (const [width, isMobile] of [[1280, false], [390, true]]) {
      const page = await browser.newPage({viewport:{width,height:900},isMobile,hasTouch:isMobile,reducedMotion:'reduce'});
      await loadWorkspace(page, theme);
      await page.evaluate(async () => {
        const { PiUI } = await import('/core/ui-common.js');
        const {modal, input, searchField} = PiUI.components;
        const view = modal({title:'Field colors'});
        view.body.append(input({label:'Text field'}), searchField({label:'Search field'}).root);
        view.open();
      });
      const text = page.getByRole('textbox', {name:'Text field'});
      const search = page.getByRole('searchbox', {name:'Search field'});
      const colors = field => field.evaluate(el => {
        const style = getComputedStyle(el);
        return [style.backgroundColor, style.borderColor, style.boxShadow];
      });
      const idle = await colors(text);
      assert.deepEqual(await colors(search), idle);
      if (!isMobile) {
        await text.hover();
        const hovered = await colors(text);
        await search.hover();
        assert.deepEqual(await colors(search), hovered);
      }
      await text.focus();
      const focused = await colors(text);
      await search.focus();
      assert.deepEqual(await colors(search), focused);
      assert.notDeepEqual(focused, idle);
      await page.close();
    }
  }
});

test('selected rows use a background without changing font weight', async t => {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({viewport:{width:1280,height:900},reducedMotion:'reduce'});
  await loadWorkspace(page, 'light');
  const rows = await page.evaluate(() => {
    const host = document.createElement('section');
    document.body.append(host);
    return [
      ['sess ui-nav-row', 't', 'aria-current', 'true'],
      ['settings-nav-item ui-nav-row', '', 'aria-current', 'page', 'settings-sheet'],
      ['member-item', '', 'aria-pressed', 'true'],
      ['tree-message', 'tree-summary', 'aria-pressed', 'true'],
      ['workspace-picker-open ui-nav-row', 'workspace-picker-name', 'aria-current', 'true', 'workspace-picker-row'],
    ].map(([classes, labelClass, attribute, value, group]) => {
      const row = document.createElement('div');
      row.className = group || '';
      const button = document.createElement('button');
      button.className = classes;
      const label = document.createElement('span');
      label.className = labelClass;
      label.textContent = 'Row';
      button.append(label);
      row.append(button);
      host.append(row);
      const surface = group === 'workspace-picker-row' ? row : button;
      const before = [getComputedStyle(label).fontWeight, getComputedStyle(surface).backgroundColor];
      button.setAttribute(attribute, value);
      const after = [getComputedStyle(label).fontWeight, getComputedStyle(surface).backgroundColor];
      return {classes, before, after};
    });
  });
  for (const {classes, before, after} of rows) {
    assert.equal(after[0], before[0], classes);
    assert.notEqual(after[1], before[1], classes);
  }
});

test('only the top modal is interactive and closing restores a usable focus target', {timeout:15000}, async t => {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({viewport:{width:1280,height:800}});
  await loadWorkspace(page, 'light');
  await page.evaluate(async () => {
    const { PiUI } = await import('/core/ui-common.js');
    const c = PiUI.components;
    const main = document.querySelector('main');
    const trigger = c.button('Open test sheet');
    const preInert = document.createElement('div');
    preInert.inert = true;
    document.body.append(preInert);
    const openMenu = document.createElement('div');
    openMenu.className = 'session-menu';
    openMenu.setAttribute('popover', 'auto');
    document.body.append(openMenu);
    if (typeof openMenu.showPopover === 'function') openMenu.showPopover();
    main.append(trigger);
    trigger.focus();
    const parent = c.sheet({title:'Parent'});
    const heading = parent.sheet.querySelector('h2');
    const childTrigger = c.button('Open child');
    const sheetSelect = c.select({label:'Test select', value:'a', options:[{value:'a',text:'Option A'},{value:'b',text:'Option B'}]});
    parent.body.append(childTrigger, sheetSelect);
    const sheetSelectBtn = PiUI.enhanceSelect(sheetSelect);
    const closeParent = parent.open({focus:childTrigger});
    const popoverClosedOnOverlayOpen = typeof openMenu.showPopover !== 'function' || !openMenu.matches(':popover-open');
    openMenu.remove();
    const child = c.modal({title:'Child'});
    child.open();
    const late = c.button('Late background button');
    document.body.append(late);
    window.overlayFixture = {PiUI, main, trigger, preInert, parent, heading, childTrigger, sheetSelectBtn, closeParent, child, late, popoverClosedOnOverlayOpen};
  });
  const states = await page.evaluate(() => {
    const {PiUI,main,trigger,preInert,parent,heading,childTrigger,sheetSelectBtn,closeParent,child,late,popoverClosedOnOverlayOpen} = window.overlayFixture;
    trigger.focus();
    childTrigger.focus();
    late.focus();
    const topOnly = main.inert && parent.back.inert && late.inert && document.activeElement === child.heading;
    PiUI.showNotice('Saved in child');
    const host = document.querySelector('.toast-host');
    const toastInChild = Boolean(host && child.dialog.contains(host) && host.textContent.includes('Saved in child'));
    child.dialog.close();
    const closesToTrigger = document.activeElement === childTrigger && main.inert && !parent.back.inert;
    const toastRehomedToParent = Boolean(host && parent.sheet.contains(host) && !host.closest('[inert],[hidden]') && host.textContent.includes('Saved in child'));
    child.open();
    childTrigger.remove();
    child.dialog.close();
    const closesToParentHeading = document.activeElement === heading;
    sheetSelectBtn.click();
    const selectOpenedInSheet = sheetSelectBtn.getAttribute('aria-expanded') === 'true' && Boolean(parent.sheet.querySelector('.menu.dd'));
    trigger.hidden = true;
    closeParent(true);
    const closesToPage = main.contains(document.activeElement) && !main.inert && !late.inert && preInert.inert;
    const selectClosedWithSheet = sheetSelectBtn.getAttribute('aria-expanded') === 'false' && !document.querySelector('.menu.dd');
    const toastRehomedToBody = Boolean(host && host.parentNode === document.body && !host.hasAttribute('popover') && host.textContent.includes('Saved in child'));
    return {topOnly,popoverClosedOnOverlayOpen,toastInChild,closesToTrigger,toastRehomedToParent,closesToParentHeading,selectOpenedInSheet,closesToPage,selectClosedWithSheet,toastRehomedToBody};
  });
  assert.deepEqual(states, {topOnly:true,popoverClosedOnOverlayOpen:true,toastInChild:true,closesToTrigger:true,toastRehomedToParent:true,closesToParentHeading:true,selectOpenedInSheet:true,closesToPage:true,selectClosedWithSheet:true,toastRehomedToBody:true});
});

test('tool settings keep field hints separate from the controls', {timeout:15000}, async t => {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  for (const width of [360,1280]) {
    const page = await browser.newPage({viewport:{width,height:800},isMobile:width<760,hasTouch:width<760});
    try {
      await loadWorkspace(page, 'light');
      await page.evaluate(async settings => {
        const { PiUI } = await import('/core/ui-common.js');
        const { PiSettingsUI } = await import('/settings/settings-ui.js');

        PiSettingsUI.create({
          ui:PiUI, request:async () => Response.json({providers:[]}),
          data:{read:async () => ({settings, flat:{}, writable:true, toolChoices:['read','bash','edit'], defaultToolNames:['bash']})},
          accounts:{attachHost() {}, append() {}, close() {}}, getModels:() => [],
          updateInputDeviceSetting() {}, updateThinkingVisibility() {},
        }).open({page:'agent'});
      }, SETTINGS);
      assert.equal(await page.locator('[data-key="codemode.mode"]').count(), 0);
      const tools = page.locator('[data-key="defaultTools"]');
      const chips = tools.locator('.chips');
      await chips.waitFor();
      assert.equal(await chips.locator('button').count(), 3);
      assert.equal(await chips.textContent(), 'readbashedit');
      assert.equal(await tools.locator(':scope > .set-desc').count(), 0);
      const hint = tools.locator('.set-ctl .set-note');
      assert.equal(await hint.isVisible(), true);
      assert.equal(await chips.getAttribute('aria-describedby'), await hint.getAttribute('id'));
      assert.ok(await hint.evaluate(el => el.getBoundingClientRect().bottom <= el.nextElementSibling.getBoundingClientRect().top));
      const inherit = tools.getByRole('button', {name:'使用 Pi 默认组合', exact:true});
      const read = chips.getByRole('button', {name:'read', exact:true});
      const bash = chips.getByRole('button', {name:'bash', exact:true});
      assert.equal(await inherit.isDisabled(), true);
      assert.equal(await bash.getAttribute('aria-pressed'), 'true');
      await read.click();
      assert.equal(await read.getAttribute('aria-pressed'), 'true');
      await inherit.click();
      assert.equal(await read.getAttribute('aria-pressed'), 'false');
      assert.equal(await bash.getAttribute('aria-pressed'), 'true');
      const shell = page.locator('[data-key="shellPath"]');
      const input = shell.getByRole('textbox', {name:'Shell 路径'});
      assert.equal(await shell.locator('.ui-guided-field').count(), 0);
      assert.equal(await input.getAttribute('placeholder'), '/bin/zsh');
      assert.equal(await shell.locator(':scope > .set-desc').count(), 0);
    } finally { await page.close(); }
  }
});

test('settings render all controls and let users repair list values from disk', {timeout:15000}, async t => {
  const dir = await mkdtemp(join(tmpdir(), 'piweb-settings-layout-'));
  t.after(() => rm(dir, {recursive:true, force:true}));
  const piFile = join(dir, 'settings.json');
  const original = {npmCommand:'npm', prompts:['./prompts'], extensions:['./extensions', {toString:null}]};
  await writeFile(piFile, JSON.stringify(original));
  const manager = createSettingsManager({piFile, localFile:join(dir, 'PiWeb.json')});
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  page.setDefaultTimeout(5000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await loadWorkspace(page, 'light');
  const writes = [];
  await page.route(`${origin}/api/settings`, route => {
    if (route.request().method() === 'GET') {
      return route.fulfill({json:manager.payload({tools:{names:['read','bash'], defaults:['read']}})});
    }
    const change = route.request().postDataJSON();
    writes.push(change);
    return route.fulfill({json:{ok:true, ...manager.save(change)}});
  });
  await page.evaluate(async () => {
    const { PiData } = await import('/core/app-data.js');
    const { PiUI } = await import('/core/ui-common.js');
    const { PiSettingsUI } = await import('/settings/settings-ui.js');
    const request = async (path, options) => {
      if (path === '/api/settings') return fetch(path, options);
      if (path === '/api/settings/models') return Response.json({models:[]});
      return Response.json({providers:[]});
    };
    PiSettingsUI.create({
      ui:PiUI, request, data:PiData.create({fetch:request, routes:{settings:'/api/settings'}}),
      accounts:{attachHost() {}, append() {}, close() {}},
      updateInputDeviceSetting() {}, updateThinkingVisibility() {}, reloadModels() {}, reloadCommands() {},
    }).open({page:'agent'});
  });
  const dialog = page.getByRole('dialog', {name:'设置', exact:true});
  await dialog.locator('.settings-loading').waitFor({state:'detached'});
  assert.deepEqual(errors, [], 'opening settings must not throw in the browser');
  const rows = await dialog.locator('[data-key]').evaluateAll(nodes => nodes.map(node => node.dataset.key).sort());
  assert.deepEqual(rows, SETTINGS.map(({key}) => key).filter(key => key !== 'defaultProvider').sort());
  assert.equal(await dialog.locator('[data-key="prompts"] textarea').inputValue(), './prompts');
  assert.equal(await dialog.locator('[data-key="extensions"] textarea').inputValue(), './extensions\n{"toString":null}');
  const command = dialog.getByRole('textbox', {name:'npm 命令', exact:true});
  assert.equal(await command.inputValue(), 'npm');
  assert.deepEqual(writes, []);
  assert.deepEqual(JSON.parse(await readFile(piFile, 'utf8')), original);
  await command.fill('npm\n--silent');
  await command.blur();
  const save = dialog.getByRole('button', {name:'保存 1 项', exact:true});
  await save.click();
  await dialog.waitFor({state:'detached'});
  assert.deepEqual(writes, [{patch:{npmCommand:['npm','--silent']}, remove:[], base:{npmCommand:'npm'}}]);
  assert.deepEqual(JSON.parse(await readFile(piFile, 'utf8')), {...original,npmCommand:['npm','--silent']});
  assert.deepEqual(errors, []);
});

for (const [device, viewport] of [['desktop', {width:1200,height:720}], ['phone', {width:390,height:700}]]) {
  test(`chat entry preserves paging, scroll and live sending on ${device}`, {timeout:90000}, t => checkChatPaging(t, viewport));
}

async function checkChatPaging(t, viewport) {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({viewport});
  page.setDefaultTimeout(12000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.addInitScript(() => {
    window.EventSource = class extends EventTarget {
      constructor() {
        super();
        window.fixtureEvents = this;
        queueMicrotask(() => this.reconnect());
      }
      reconnect() {
        this.readyState = 1;
        const event = new Event('open');
        this.dispatchEvent(event);
        this.onopen?.(event);
      }
      receive(data) {
        const event = new MessageEvent('message', {data:JSON.stringify(data)});
        this.dispatchEvent(event);
        this.onmessage?.(event);
      }
    };
  });
  const shell = (await readFile(new URL('index.html', publicDir), 'utf8'))
    .replace(/<link\b[^>]*href="\/vendor\/[^>]+>\s*/g, '');
  const message = (role, entryId, text) => ({role, entryId, timestamp:Date.now(), content:[{type:'text',text}]});
  const older = message('user','older','Earlier message');
  const first = message('user','first',Array(72).fill('A line of conversation history that can wrap on a narrow screen.').join('\n'));
  const answer = message('assistant','answer','**Saved answer** with $x^2$');
  const base = {sessionId:'chat',workspaceId:'workspace',model:'fixture-model',modelProvider:'fixture',streaming:false,serverEpoch:'fixture'};
  let snapshot = {...base, sequence:2, messages:[first,answer], history:{hasMore:true,before:'first'}};
  const allowPrompt = Promise.withResolvers();
  t.after(() => allowPrompt.resolve());
  await page.route(`${origin}/**`, async route => {
    const url = new URL(route.request().url()), path = url.pathname;
    if (path === '/') return route.fulfill({contentType:'text/html',body:shell});
    if (path === '/api/state') {
      if (url.searchParams.has('before')) return route.fulfill({json:{...base,messages:[older]}});
      if (url.searchParams.get('from') === 'older') return route.fulfill({json:{...snapshot,messages:[older,...snapshot.messages],history:{hasMore:false,before:'older'}}});
      return route.fulfill({json:snapshot});
    }
    if (path === '/api/prompt') {
      await allowPrompt.promise;
      return route.fulfill({json:{ok:true}});
    }
    const api = {
      '/api/dirs':{dirs:[{id:'workspace',dir:'/workspace',label:'Workspace',current:true,sessions:[]}],suggestions:[]},
      '/api/models':{models:[],current:base.model,currentProvider:base.modelProvider},
      '/api/targets':{sessionId:base.sessionId,messages:snapshot.messages},
      '/api/commands':{commands:[]},
    };
    if (path.startsWith('/api/')) return route.fulfill({json:api[path] || {}});
    const script = scriptFile(path);
    if (script) return route.fulfill({contentType:'text/javascript',path:fileURLToPath(script)});
    if (/^\/css\/[\w-]+\.css$/.test(path) || path === '/icon.svg') {
      return route.fulfill({path:fileURLToPath(new URL(path.slice(1), publicDir))});
    }
    return route.fulfill({status:404});
  });
  await page.goto(origin, {waitUntil:'domcontentloaded',timeout:25000});
  const rows = page.locator('#stream .msg');
  await page.locator('#stream .msg b', {hasText:'Saved answer'}).waitFor();
  await page.locator('#stream .msg .katex').waitFor();
  assert.deepEqual(await page.evaluate(() => Object.getOwnPropertyNames(window).filter(name => name === 't' || /^Pi[A-Z]/.test(name))), []);
  await page.locator('.history-more').click();
  await page.getByText('Earlier message', {exact:true}).waitFor();
  assert.deepEqual((await rows.evaluateAll(elements => elements.map(el => el.dataset.entryId))), ['older','first','answer']);
  const anchor = await page.locator('#chat').evaluate(chat => {
    const row = chat.querySelector('[data-entry-id="older"]');
    chat.dispatchEvent(new KeyboardEvent('keydown', {key:'Home'}));
    chat.scrollTop = row.offsetTop + 5;
    chat.dispatchEvent(new Event('scroll'));
    return JSON.parse(sessionStorage.getItem('pi-chat-position:chat'));
  });
  assert.equal(anchor.entryId, 'older');
  assert.equal(anchor.bottom, false);
  const restore = page.waitForRequest(request => new URL(request.url()).searchParams.get('from') === 'older', {timeout:30000});
  await page.reload({waitUntil:'domcontentloaded',timeout:30000});
  await restore;
  await page.waitForFunction(offset => {
    const chat = document.querySelector('#chat'), row = chat?.querySelector('[data-entry-id="older"]');
    return row && Math.abs(chat.scrollTop - row.offsetTop - offset) <= 2;
  }, anchor.offset);
  assert.deepEqual(await rows.evaluateAll(elements => elements.map(el => el.dataset.entryId)), ['older','first','answer']);

  await page.locator('#input').fill('New question');
  const sending = page.waitForRequest(request => new URL(request.url()).pathname === '/api/prompt');
  await page.locator('#send').click();
  const sent = (await sending).postDataJSON();
  assert.equal(sent.message, 'New question');
  assert.equal(sent.sessionId, base.sessionId);
  assert.ok(sent.requestId);
  assert.equal(await page.locator('#stream .msg.user .body').filter({hasText:'New question'}).count(), 1);
  assert.equal(await page.locator('#input').inputValue(), '');
  allowPrompt.resolve();
  const user = message('user','new','New question'), reply = message('assistant','reply','New reply');
  snapshot = {...base,sequence:6,messages:[older,first,answer,user,reply]};
  await page.evaluate(({sessionId, requestId, user, reply}) => {
    for (const event of [
      {kind:'user',sequence:3,message:{content:user.content[0].text,timestamp:user.timestamp,requestId}},
      {kind:'streaming',sequence:4,value:true},
      {kind:'event',sequence:5,event:{type:'message_end',message:reply}},
      {kind:'done',sequence:6},
    ]) window.fixtureEvents.receive({...event,sessionId});
  }, {sessionId:base.sessionId,requestId:sent.requestId,user,reply});
  await page.locator('#stream .assistant .part').filter({hasText:'New reply'}).waitFor();
  assert.equal(await page.locator('#stream .msg.user .body').filter({hasText:'New question'}).count(), 1);
  assert.equal(await rows.count(), 5);
  assert.equal(await page.locator('#send').evaluate(button => button.classList.contains('stop')), false);

  const skipped = page.waitForEvent('console', {predicate:event => event.text().includes('unchanged snapshot')});
  await page.evaluate(() => window.fixtureEvents.reconnect());
  await skipped;
  assert.equal(await rows.count(), 5);
  assert.deepEqual(errors, []);
}
