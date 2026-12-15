import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { createStaticFileHandler } from '../core/static-files.mjs';
import { createAppearanceStore } from '../features/settings/appearance-store.mjs';
import { createAccountStore } from '../features/settings/account-store.mjs';
import { advancedFields } from '../features/settings/settings-schema.mjs';

const origin = 'http://piweb.test';
const publicDir = new URL('../public/', import.meta.url);
const katexModule = new URL(import.meta.resolve('katex'));
function scriptFile(path) {
  if (path === '/vendor/katex/katex.mjs') return katexModule;
  if (/^\/shared\/[\w-]+\.js$/.test(path)) return new URL('..' + path, import.meta.url);
  if (/^\/(?:core|chat|settings)\/[\w-]+\.js$/.test(path)) return new URL(path.slice(1), publicDir);
}
function fulfillAsset(route, pathname) {
  const script = scriptFile(pathname);
  if (script) return route.fulfill({ contentType: 'text/javascript', path: fileURLToPath(script) });
  if (/^\/css\/[\w-]+\.css$/.test(pathname)) {
    return route.fulfill({ contentType: 'text/css', path: fileURLToPath(new URL(pathname.slice(1), publicDir)) });
  }
  if (pathname === '/icon.svg') return route.fulfill({ path: fileURLToPath(new URL('icon.svg', publicDir)) });
  return route.fulfill({ status: 404 });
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
    return fulfillAsset(route, pathname);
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
    let workspaceName = 'PiWeb';
    let trustOverride = null;
    let currentSession = 'recent';
    let parentOverride = null;
    let promptReads = 0;
    let promptRevision = 'fixture-prompt-initial';
    let promptContent = '已有项目说明';
    window.workspaceWrites = [];
    Object.defineProperty(navigator, 'clipboard', {value:{
      async writeText(value) { window.copiedWorkspacePath = value; },
    }});
    const workspace = PiWorkspaceUI.create({
      ui: PiUI,
      listDrafts:() => [],
      currentSession:() => currentSession,
      currentWorkspaceId:() => workspaceId,
      request:async (path, options) => {
        const {pathname, searchParams} = new URL(path, location.origin);
        const payload = options?.body && JSON.parse(options.body);
        if (options?.method === 'POST') window.workspaceWrites.push({pathname, queryWorkspace:searchParams.get('workspace'), payload});
        if (pathname === '/api/dirs/rename') {
          workspaceName = payload.name;
          return Response.json({ok:true});
        }
        if (pathname === '/api/workspace/pi-resources') {
          if (options?.method === 'POST') {
            trustOverride = payload.value;
            return Response.json({ok:true});
          }
          return Response.json({trusted:trustOverride === true, trustOverride, trustSource:trustOverride === null ? 'pi' : 'web',
            inheritedOverrides:true});
        }
        if (pathname === '/api/workspace/resources') {
          if (searchParams.get('workspace') !== workspaceId) return Response.json({error:'Wrong workspace'}, {status:409});
          return Response.json({trusted:trustOverride === true, tools:[], extensions:[], skills:[{
            name:'项目示例技能', path:cwd + '/.pi/skills/fixture/SKILL.md', scope:'project', enabled:true, loaded:null,
          }]});
        }
        if (pathname === '/api/session') {
          currentSession = payload.id;
          return Response.json({ok:true, id:currentSession, workspaceId});
        }
        if (pathname === '/api/session/archive') {
          const row = sessions.find(item => item.id === payload.id);
          if (row) row.archived = payload.archived;
          return Response.json({ok:true});
        }
        if (pathname === '/api/session/archive-batch') {
          return options?.method === 'POST'
            ? Response.json({ok:true, archived:2, skipped:1})
            : Response.json({total:2, skipped:1, revision:'fixture-revision'});
        }
        if (pathname === '/api/workspace/project-prompt') {
          if (options?.method === 'POST') {
            if (payload.action === 'preview') return Response.json({ok:true, enabled:true, append:'',
              content:promptContent, editPath:'/fixture/config/prompts.json', revision:promptRevision, exists:true, sources:[],
              preview:{base:null, append:[{scope:'project', content:payload.content}], contextFiles:[]}});
            if (payload.content === '我的冲突编辑') {
              promptRevision = 'fixture-prompt-external';
              promptContent = '磁盘最新说明';
              return Response.json({error:'提示词设置在编辑期间已修改。请重新读取后再保存。'}, {status:409});
            }
            if (payload.revision !== promptRevision) return Response.json({error:'Unexpected project revision'}, {status:409});
            promptContent = payload.content;
            promptRevision = 'fixture-prompt-saved';
          } else if (++promptReads === 1) {
            return Response.json({error:'临时读取失败'}, {status:503});
          }
          const editPath = '/fixture/config/prompts.json';
          const sources = [
            {path:'/fixture/AGENTS.md', scope:'parent', type:'context', content:'上级说明',
              preference:null, defaultEnabled:parentOverride !== false},
            {path:cwd + '/CLAUDE.md', scope:'project', type:'context', content:'原生说明', preference:null, defaultEnabled:true},
          ];
          return Response.json({ok:true, content:promptContent, editPath, revision:promptRevision, exists:true, sources, enabled:true, append:''});
        }
        if (pathname === '/api/workspace/settings') {
          if (options?.method === 'POST') parentOverride = payload.readParentAgents;
          else if (!window.promptPreferenceReadStarted) {
            window.promptPreferenceReadStarted = true;
            await new Promise(resolve => options.signal.addEventListener('abort', () => {
              window.promptPreferenceReadAborted = true;
              resolve(undefined);
            }, {once:true}));
          }
          return Response.json({ok:true, readParentAgents:parentOverride !== false,
            readParentAgentsDefault:true, readParentAgentsOverride:parentOverride});
        }
        return Response.json({error:'Unexpected workspace request'}, {status:404});
      },
      onArchive() {},
      onTrustChange() {},
      capabilities: { workspaces: true },
      data: {
        read: async (_, options) => {
          const params = new URL(options?.url || '/api/dirs', location.origin).searchParams;
          const archived = params.get('archived') === '1';
          const offset = Number(params.get('offset') ?? 0);
          const limit = Number(params.get('limit') ?? 1);
          const rows = archived ? sessions.filter(session => session.archived) :
            [...sessions.filter(session => !session.archived), {...sessions[0], id:'recent', title:'最近会话', archived:false, starred}];
          return {current:workspaceId, dirs:[{
            id:workspaceId, dir:cwd, label:workspaceName, current:true,
            sessions:(archived ? rows.slice(offset, offset + limit) : rows).map(session => ({...session, current:session.id === currentSession})),
            nextOffset:archived && offset + limit < rows.length ? offset + limit : null,
          }]};
        },
        run: async (_, __, render) => render(),
        invalidate() {},
      },
      status() {},
    });
    await workspace.refresh();
    document.body.classList.remove('app-booting', 'chat-loading');
  }, { cwd, workspaceId, archivedTitles, theme, starred });
}

async function assertFits(locator, width) {
  const box = await locator.boundingBox();
  assert.ok(box && box.x >= -1 && box.x + box.width <= width + 1, JSON.stringify(box));
  assert.ok(await locator.evaluate(el => el.scrollWidth <= el.clientWidth + 1), 'content stays within its scroll container');
}

test('setup keeps installation guidance in the shared guided input and leaves the field empty', {timeout:15000}, async t => {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({viewport:{width:320,height:640}});
  await page.route(`${origin}/**`, route => {
    const {pathname} = new URL(route.request().url());
    if (pathname === '/setup.html') {
      return route.fulfill({contentType:'text/html', path:fileURLToPath(new URL('setup.html', publicDir))});
    }
    if (pathname === '/signet/style.css') {
      const stylesheet = new URL('public/style.css', import.meta.resolve('node-signet'));
      return route.fulfill({contentType:'text/css', path:fileURLToPath(stylesheet)});
    }
    if (pathname === '/api/me') return route.fulfill({json:{setupRequired:true}});
    return fulfillAsset(route, pathname);
  });
  await page.goto(`${origin}/setup.html`);
  const code = page.getByRole('textbox', {name:'安装码', exact:true});
  await code.waitFor();
  const hint = page.locator('#site-hint');
  assert.equal(await hint.textContent(), '请在服务端终端查看安装码。');
  const guide = page.locator('#install-code-hint');
  assert.equal(await guide.textContent(), '安装码 15 分钟内有效。');
  assert.equal(await code.inputValue(), '');
  assert.equal(await code.getAttribute('placeholder'), null);
  assert.equal(await code.getAttribute('aria-describedby'), 'install-code-hint');
  const label = page.locator('label[for="install-code"]');
  const [hintBox, labelBox, guideBox, inputBox] = await Promise.all([hint, label, guide, code].map(element => element.boundingBox()));
  assert.ok(hintBox && labelBox && guideBox && inputBox);
  assert.ok(hintBox.y + hintBox.height <= labelBox.y);
  assert.ok(labelBox.y + labelBox.height <= guideBox.y);
  assert.equal(guideBox.x, inputBox.x);
  assert.equal(guideBox.width, inputBox.width);
  assert.equal(await code.evaluate(input => input.parentElement.classList.contains('ui-guided-field')), true);
});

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
    for (const selector of ['#sideToggle', '#newChat', '#settings', '#status', '#total', '#input']) {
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
    const input = PiUI.components.input({label:'Input'});
    const code = PiUI.element('code','', 'read()');
    const patterns = PiUI.element('textarea','ta mono');
    patterns.placeholder = '留空显示全部';
    document.body.append(input,code,patterns);
    const font = node => getComputedStyle(node).fontFamily;
    const label = font(document.body);
    return {
      input:font(input) === label,
      placeholder:getComputedStyle(input,'::placeholder').fontFamily === label,
      code:font(code) !== label,
      patterns:font(patterns) === font(code),
      chineseHint:getComputedStyle(patterns,'::placeholder').fontFamily === label,
      sharedCjk:getComputedStyle(document.documentElement).getPropertyValue('--font-cjk').split(',').every(name => [label,font(code)].every(stack => stack.includes(name.trim().replaceAll('"','')))),
    };
  });
  assert.deepEqual(fonts, {input:true, placeholder:true, code:true, patterns:true, chineseHint:true, sharedCjk:true});
});

test('deployed fonts render chat, input and settings while chat style survives a reload', {timeout:30000}, async t => {
  const temporary = await mkdtemp(join(tmpdir(), 'piweb-appearance-layout-'));
  t.after(() => rm(temporary, {recursive:true,force:true}));
  await writeFile(join(temporary, 'appearance.json'), JSON.stringify({theme:'light', style:'bare', sidebarCollapsed:true}));
  const appearance = createAppearanceStore(temporary);
  const serve = createStaticFileHandler({
    dir:resolve(fileURLToPath(new URL('../', import.meta.url))), publicDir:resolve(fileURLToPath(publicDir)),
  });
  const server = createServer((req, res) => {
    void serve(req, res, new URL(req.url, 'http://localhost'), {getUser:() => ({id:'fixture'}),complete:true});
  });
  await new Promise(resolveListen => server.listen(0,'127.0.0.1',resolveListen));
  t.after(() => {
    server.closeAllConnections();
    return new Promise(resolveClose => server.close(resolveClose));
  });
  const site = `http://127.0.0.1:${server.address().port}`;
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({viewport:{width:1280,height:820}, reducedMotion:'reduce'});
  page.setDefaultTimeout(5000);
  await installChatEvents(page);
  const fontResponses = new Map();
  page.on('response', response => {
    const {pathname} = new URL(response.url());
    if (pathname.startsWith('/vendor/fonts/')) fontResponses.set(pathname.split('/').at(-1), response);
  });
  const messages = [
    ['user','这是一条中文消息'],
    ['assistant',[
      '中文回复和 Latin 字符', '**中文粗体**', '`codeSample`',
      '# 一级标题', '## 二级标题', '### 三级标题',
    ].join('\n\n')],
  ].map(([role,text],i) => ({
    role, entryId:String(i), timestamp:Date.now(), content:[{type:'text',text}],
  }));
  const snapshot = {sessionId:'fonts',workspaceId,streaming:false,serverEpoch:'fixture',sequence:1,messages,history:{hasMore:false}};
  await page.route(`${site}/api/**`, route => {
    const {pathname} = new URL(route.request().url());
    if (pathname === '/api/appearance') {
      const data = route.request().method() === 'POST' ? appearance.update(route.request().postDataJSON()) : appearance.read();
      return route.fulfill({json:data});
    }
    const responses = {
      '/api/state':snapshot,
      '/api/dirs':{dirs:[{id:workspaceId,dir:cwd,label:'PiWeb',current:true,sessions:[]}],current:workspaceId},
      '/api/models':{models:[]},
      '/api/commands':{commands:[]},
      '/api/account':{name:'测试用户'},
      '/api/auth':{providers:[]},
      '/api/custom-providers':{providers:[]},
      '/api/settings/default-model':{models:[],current:null},
      '/api/updates':{version:'0.2.1',canInstall:true},
    };
    return route.fulfill({json:responses[pathname] || {}});
  });
  await page.goto(site);
  await page.getByText('中文回复和 Latin 字符',{exact:true}).waitFor();
  await page.waitForFunction(() => document.documentElement.dataset.style === 'bare');
  const message = page.locator('.msg.assistant .body');
  assert.equal(await page.locator('.msg.assistant .who').isVisible(), false);
  assert.equal(await message.evaluate(el => getComputedStyle(el).backgroundColor), 'rgba(0, 0, 0, 0)');
  const input = page.locator('#input');
  await input.fill('中文输入 Latin');
  await page.evaluate(() => document.fonts.ready);
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('DOM.enable');
  await cdp.send('CSS.enable');
  const fontsFor = async selector => {
    const {root} = await cdp.send('DOM.getDocument');
    const {nodeId} = await cdp.send('DOM.querySelector', {nodeId:root.nodeId,selector});
    if (selector === '#input') {
      const value = await input.inputValue();
      const {node} = await cdp.send('DOM.describeNode', {nodeId,depth:2,pierce:true});
      const editor = node.shadowRoots?.flatMap(root => root.children ?? [])
        .find(child => child.children?.some(text => text.nodeType === 3 && text.nodeValue === value));
      assert.ok(editor, JSON.stringify(node.shadowRoots));
      const {nodeIds} = await cdp.send('DOM.pushNodesByBackendIdsToFrontend', {backendNodeIds:[editor.backendNodeId]});
      return (await cdp.send('CSS.getPlatformFontsForNode', {nodeId:nodeIds[0]})).fonts;
    }
    const {fonts} = await cdp.send('CSS.getPlatformFontsForNode', {nodeId});
    return fonts;
  };
  const usingFonts = async (selector, ...families) => {
    const fonts = await fontsFor(selector);
    for (const family of families) {
      assert.ok(fonts.some(font => font.isCustomFont && font.glyphCount > 0 && family.test(font.familyName)),
        `${selector} uses ${family} for rendered text: ${JSON.stringify(fonts)}`);
    }
  };
  const cjk = /^HarmonyOS Sans SC/i, latin = /^Inter/i, mono = /^JetBrains Mono/i;
  await usingFonts('.msg.assistant .part p', cjk, latin);
  await usingFonts('.msg.assistant .part b', cjk);
  await usingFonts('.msg.assistant .part code', mono);
  await usingFonts('#input', cjk, latin);
  await usingFonts('.sidebar-account #sidebarAccountName', cjk);
  const typography = locator => locator.evaluate(el => {
    const style = getComputedStyle(el);
    return {size:style.fontSize,weight:style.fontWeight};
  });
  assert.deepEqual(await typography(message), {size:'15px',weight:'400'});
  assert.deepEqual(await typography(message.locator('b')), {size:'15px',weight:'700'});
  assert.deepEqual(await typography(input), {size:'15px',weight:'400'});
  const headingSizes = ['20px','17px','15px'];
  const checkHeadingSizes = async () => {
    for (const [index, size] of headingSizes.entries()) {
      assert.deepEqual(await typography(message.locator('h' + (index + 1))), {size,weight:'600'});
    }
  };
  await checkHeadingSizes();

  const trigger = page.locator('#settings');
  const settings = page.getByRole('dialog',{name:'设置',exact:true});
  const openAppearance = async () => {
    if (page.viewportSize().width < 761 && await page.locator('#nav').getAttribute('aria-expanded') !== 'true') await page.locator('#nav').click();
    await trigger.click();
    const category = settings.getByRole('button',{name:'常规与外观',exact:true});
    assert.deepEqual(await typography(category), {size:'13px',weight:'400'});
    await category.click();
    return settings.getByRole('radiogroup',{name:'聊天样式',exact:true});
  };
  const style = await openAppearance();
  const basic = style.getByRole('radio',{name:'简约',exact:true});
  const bubble = style.getByRole('radio',{name:'气泡',exact:true});
  assert.equal(await basic.isChecked(), true);
  await page.evaluate(() => document.fonts.ready);
  await usingFonts('.settings-sheet .sheet-title', cjk);
  await usingFonts('.settings-sheet .settings-nav-item[aria-current="page"] .settings-nav-label', cjk);
  assert.ok((await fontsFor('.settings-sheet .settings-nav-item[aria-current="page"] .settings-nav-label'))
    .some(font => font.isCustomFont && font.postScriptName === 'HarmonyOS_Sans_SC'));
  assert.deepEqual(await typography(settings.locator('.sheet-title')), {size:'17px',weight:'600'});
  const sizeSetting = settings.locator('[data-setting-key="textSize"]');
  const sizeButton = sizeSetting.getByRole('button',{name:'聊天文字大小',exact:true});
  await sizeButton.click();
  await page.getByRole('option',{name:'较大',exact:true}).click();
  await page.waitForFunction(() => document.documentElement.dataset.textSize === 'large');
  assert.equal(appearance.read().textSize, 'large');
  assert.deepEqual(await typography(settings.getByRole('button',{name:'常规与外观',exact:true})), {size:'13px',weight:'400'});
  assert.deepEqual(await typography(settings.locator('.sheet-title')), {size:'17px',weight:'600'});
  assert.deepEqual(await typography(sizeSetting.locator('.set-label')), {size:'14px',weight:'400'});
  assert.deepEqual(await typography(page.locator('#sidebarAccountName')), {size:'13px',weight:'500'});
  assert.deepEqual(await typography(message), {size:'16.875px',weight:'400'});
  assert.deepEqual(await typography(message.locator('b')), {size:'16.875px',weight:'700'});
  assert.deepEqual(await typography(input), {size:'16.875px',weight:'400'});
  await checkHeadingSizes();
  await sizeButton.click();
  await page.getByRole('option',{name:'标准',exact:true}).click();
  await page.waitForFunction(() => document.documentElement.dataset.textSize === 'standard');
  for (const file of [
    'inter-latin-wght-normal.woff2', 'jetbrains-mono-latin-wght-normal.woff2',
    'HarmonyOS_Sans_SC_Regular.woff2', 'HarmonyOS_Sans_SC_Medium.woff2', 'HarmonyOS_Sans_SC_Bold.woff2',
  ]) {
    const response = fontResponses.get(file);
    assert.equal(response?.status(), 200, file);
    assert.equal(response.headers()['content-type'], 'font/woff2');
    assert.match(response.headers()['cache-control'], /public.*immutable/);
  }

  await basic.press('ArrowRight');
  await page.waitForFunction(() => document.documentElement.dataset.style === 'bubble');
  assert.equal(await bubble.isChecked(), true);
  assert.equal(appearance.read().style, 'bubble');
  await settings.getByRole('button',{name:'关闭',exact:true}).click();
  assert.notEqual(await message.evaluate(el => getComputedStyle(el).backgroundColor), 'rgba(0, 0, 0, 0)');
  assert.equal(await page.locator('.msg.assistant .who').isVisible(), true);

  await page.setViewportSize({width:390,height:844});
  await page.reload();
  await message.waitFor();
  await page.waitForFunction(() => document.documentElement.dataset.style === 'bubble');
  assert.deepEqual(await typography(input), {size:'16px',weight:'400'});
  await openAppearance();
  assert.equal(await bubble.isChecked(), true);
  await basic.click();
  await page.waitForFunction(() => document.documentElement.dataset.style === 'bare');
  assert.equal(appearance.read().style, 'bare');
  await page.reload();
  await message.waitFor();
  await page.waitForFunction(() => document.documentElement.dataset.style === 'bare');
  assert.equal(await page.locator('.msg.assistant .who').isVisible(), false);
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
  await popup.getByText(/正在录音 0:0\d \/ 10:00/).waitFor();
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

    const switcher = page.getByRole('button', {name:'切换工作区', exact:true});
    const workspaceSettings = page.getByRole('button', {name:'工作区设置', exact:true});
    assert.equal(await switcher.getAttribute('title'), '切换工作区');
    assert.equal(await workspaceSettings.getAttribute('title'), '工作区设置');
    assert.equal(await page.locator('.workspace-identity > .name').textContent(), 'PiWeb');
    assert.equal(await switcher.locator('svg').count(), 1);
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
    const workspaceSettingsBox = await workspaceSettings.boundingBox();
    const toggleBox = await sideToggle.boundingBox();
    assert.ok(switchBox.x + switchBox.width <= workspaceSettingsBox.x);
    assert.ok(workspaceSettingsBox.x + workspaceSettingsBox.width <= toggleBox.x);
    const centers = boxes => boxes.map(box => [box.x + box.width / 2, box.y + box.height / 2]);
    const accountIcons = await iconCenters('.sidebar-account-actions > button');
    const composerIcons = await iconCenters('.composer .bar .tool');
    assert.deepEqual(loadingWorkspaceIcons, centers([switchBox, workspaceSettingsBox]));
    assert.deepEqual(loadingAccountIcons, accountIcons);
    assert.deepEqual(loadingComposerIcons, composerIcons);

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
    const sessionMenu = sidebar.locator('.session-row .session-menu:popover-open');
    await assertMenuAnchor(sessionTrigger, sessionMenu);
    assert.deepEqual(await sessionMenu.locator(':scope > *').allTextContents(), [
      '会话设置', '使用相同设置新建对话', '重命名会话', isMobile && theme === 'dark' ? '取消星标' : '添加星标', '', '压缩上下文',
      '导出当前分支文本（Markdown）', '导出完整会话（JSON，含所有分支）', '下载 HTML · 完整会话记录',
      '下载 JSONL · 当前分支', '导出 PDF', '', '归档',
    ]);
    await page.keyboard.press('Escape');
    await activate(switcher);
    const picker = page.getByRole('dialog', {name:'切换工作区'});
    assert.equal(await picker.isVisible(), true);
    assert.equal(await picker.locator('.workspace-trust, .workspace-rename').count(), 0);
    await activate(picker.locator('.x'));
    await activate(workspaceSettings);
    const workspaceDialog = page.getByRole('dialog', {name:'工作区设置'});
    const workspaceNav = workspaceDialog.getByRole('navigation', {name:'设置类别', exact:true});
    const workspaceBody = workspaceDialog.locator('.sheet-body');
    const generalCategory = workspaceNav.getByRole('button', {name:'常规', exact:true});
    const resourcesCategory = workspaceNav.getByRole('button', {name:'扩展与技能', exact:true});
    assert.deepEqual(await workspaceNav.getByRole('button').allTextContents(), ['常规','项目提示词','扩展与技能']);
    assert.equal(await workspaceBody.isVisible(), !isMobile);
    if (isMobile) {
      await activate(generalCategory);
      await workspaceDialog.locator('.sheet-title').getByText('常规', {exact:true}).waitFor();
    } else {
      const [navBounds, contentBounds, frame] = await Promise.all(
        [workspaceNav, workspaceBody, workspaceDialog].map(locator => locator.boundingBox()));
      assert.ok(navBounds.x + navBounds.width <= contentBounds.x);
      assert.deepEqual([frame.width, frame.height, navBounds.width], [896,736,211]);
      assert.equal(await generalCategory.getAttribute('aria-current'), 'page');
    }
    assert.deepEqual(await workspaceDialog.locator('.sheet-head').evaluate(head => {
      const styles = getComputedStyle(head), heading = getComputedStyle(head.querySelector('.sheet-title'));
      return [styles.padding, styles.gap, heading.fontSize, Number.parseFloat(heading.lineHeight).toFixed(2)];
    }), [isMobile ? '6px 16px 6px 4px' : '6px 16px',isMobile ? '4px' : '10px','17px','24.00']);
    assert.equal(await workspaceBody.evaluate(body => getComputedStyle(body).padding), '20px 24px');
    const general = workspaceDialog.locator('.workspace-general');
    assert.deepEqual(await general.locator('.set-label').allTextContents(), ['名称','目录','会话数量']);
    assert.ok((await general.textContent()).includes(cwd));
    await assertFits(workspaceDialog.locator('.sheet-body'), viewport.width);
    await activate(general.locator('.workspace-copy'));
    assert.equal(await page.evaluate(() => window.copiedWorkspacePath), cwd);

    const rename = general.getByRole('button', {name:'保存名称', exact:true});
    const name = general.getByRole('textbox', {name:'工作区名称', exact:true});
    assert.equal(await name.inputValue(), 'PiWeb');
    assert.equal(await rename.isHidden(), true);
    await name.fill('不保存的工作区名称');
    const closeWorkspace = workspaceDialog.getByRole('button', {name:'关闭', exact:true});
    await activate(closeWorkspace);
    const discard = page.getByRole('dialog', {name:'放弃未保存的修改？', exact:true});
    await discard.getByText('• 名称', {exact:false}).waitFor();
    await activate(discard.getByRole('button', {name:'继续编辑', exact:true}));
    assert.equal(await name.inputValue(), '不保存的工作区名称');
    assert.deepEqual(await page.evaluate(() => window.workspaceWrites), []);
    const newName = 'VeryLongWorkspaceNameWithoutSpaces'.repeat(2);
    await name.fill(newName);
    await name.press('Enter');
    await rename.waitFor({state:'hidden'});
    assert.equal(await name.inputValue(), newName);
    await assertFits(workspaceDialog.locator('.sheet-body'), viewport.width);

    if (isMobile) {
      await page.keyboard.press('Escape');
      assert.equal(await generalCategory.evaluate(el => el === document.activeElement), true);
    }
    await activate(resourcesCategory);
    assert.equal(await general.isVisible(), false);
    const trust = workspaceDialog.locator('.workspace-trust');
    await trust.getByText('当前项目存在资源覆盖，可在工作区设置中的「扩展与技能」查看和恢复继承。', {exact:true}).waitFor();
    const trustButton = trust.locator('[data-trust="true"]');
    await activate(trustButton);
    const confirm = page.getByRole('dialog', {name:'工作区信任', exact:true});
    await activate(confirm.getByRole('button', {name:'取消', exact:true}));
    assert.deepEqual(await page.evaluate(() => window.workspaceWrites), [
      {pathname:'/api/dirs/rename', queryWorkspace:null, payload:{workspaceId, name:newName}},
    ]);
    await activate(trustButton);
    await activate(confirm.getByRole('button', {name:'信任此工作区', exact:true}));
    await trust.getByText('工作区已受信任', {exact:true}).waitFor();
    assert.equal(await trustButton.isHidden(), true);
    await trust.getByRole('button', {name:'跟随 Pi', exact:true}).waitFor();
    assert.deepEqual(await page.evaluate(() => window.workspaceWrites.at(-1)), {
      pathname:'/api/workspace/pi-resources', queryWorkspace:workspaceId, payload:{action:'trust',value:true},
    });
    const resources = workspaceDialog.locator('.settings-page[data-category="resources"]');
    await resources.getByRole('button', {name:'停用 项目示例技能', exact:true}).waitFor();
    assert.deepEqual(await resources.locator('.agent-resource-row .set-label').allTextContents(), [cwd + '/.pi/skills/fixture/SKILL.md']);
    await assertFits(workspaceBody, viewport.width);
    await activate(workspaceDialog.getByRole('button', {name:'关闭', exact:true}));
    assert.equal(await workspaceSettings.evaluate(el => el === document.activeElement), true);
    assert.equal(await page.locator('.workspace-identity > .name').textContent(), newName);
    await assertFits(sidebar.locator('.side-head'), viewport.width);

    const account = sidebar.locator('.sidebar-account');
    await page.evaluate(async () => {
      const { PiUserMember } = await import('/core/member-identity.js');
      PiUserMember.set({name:'测试用户', avatar:`data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="12" height="12"/>')}`, hidden:true});
    });
    await account.locator('img').waitFor();
    assert.equal(await account.locator('#sidebarAccountName').textContent(), '测试用户');
    assert.equal(await sidebar.locator('.sidebar-controls input').count(), 0);
    const recent = sidebar.locator('#recentActions');
    const openArchived = async () => {
      await activate(recent);
      await activate(sidebar.getByRole('button', {name:'历史管理', exact:true}));
    };
    await openArchived();
    const archived = page.getByRole('dialog', {name:'已归档会话', exact:true});
    const rows = archived.locator('.session-row');
    await rows.first().waitFor();
    const archiveBox = await archived.boundingBox();
    assert.deepEqual([archiveBox.width, archiveBox.height], isMobile ? [viewport.width, viewport.height] : [896,736]);
    assert.deepEqual(await rows.locator('.session-title').allTextContents(), archivedTitles.slice(0, 1));
    await activate(archived.getByRole('button', {name:'查看更多归档', exact:true}));
    await rows.nth(1).waitFor();
    assert.deepEqual(await rows.locator('.session-title').allTextContents(), archivedTitles);
    assert.equal(await rows.locator('.session-archive-action').count(), archivedTitles.length);
    await assertFits(archived, viewport.width);
    await activate(rows.first().locator('.session-archive-action'));
    await archived.getByText(archivedTitles[0], {exact:true}).waitFor({state:'hidden'});
    await activate(archived.getByRole('button', {name:'关闭', exact:true}));
    assert.equal(await recent.evaluate(el => el === document.activeElement), true);
    const writesBeforeBatch = await page.evaluate(() => window.workspaceWrites.length);
    const confirmBatch = async action => {
      await activate(recent);
      await activate(sidebar.getByRole('button', {name:'批量归档', exact:true}));
      const prompt = page.locator('.modal').filter({hasText:'保留最近多少个会话'});
      await prompt.locator('input').fill('1');
      await activate(prompt.getByRole('button', {name:'确定', exact:true}));
      const confirm = page.locator('.modal').filter({hasText:'并归档其余 2 个会话'});
      await confirm.getByText(/跳过运行中的 1 个会话/).waitFor();
      await activate(confirm.getByRole('button', {name:action, exact:true}));
    };
    await confirmBatch('取消');
    assert.equal(await page.evaluate(() => window.workspaceWrites.length), writesBeforeBatch);
    await confirmBatch('确定');
    assert.deepEqual(await page.evaluate(() => window.workspaceWrites.at(-1)), {
      pathname:'/api/session/archive-batch', queryWorkspace:workspaceId, payload:{keep:1, revision:'fixture-revision'},
    });
    await openArchived();
    await activate(archived.locator('.sess[data-session-id="archive-1"]'));
    await archived.waitFor({state:'hidden'});
    assert.deepEqual(await page.evaluate(() => window.workspaceWrites.at(-1).payload), {id:'archive-1'});
    assert.deepEqual(errors, []);
  });
}

for (const [width, mobile] of [[320, true], [1280, false]]) {
  test(`workspace project prompt retries, preserves conflicts and protects edits at ${width}px`, {timeout:20000}, async t => {
    const browser = await chromium.launch();
    t.after(() => browser.close());
    const page = await browser.newPage({viewport:{width,height:760}, isMobile:mobile, hasTouch:mobile, reducedMotion:'reduce'});
    page.setDefaultTimeout(5000);
    const activate = locator => mobile ? locator.tap() : locator.click();
    await loadWorkspace(page, mobile ? 'dark' : 'light');
    if (mobile) await activate(page.locator('#nav'));
    const trigger = page.getByRole('button', {name:'工作区设置',exact:true});
    const settings = page.getByRole('dialog', {name:'工作区设置',exact:true});
    const category = settings.getByRole('navigation').getByRole('button', {name:'项目提示词',exact:true});
    const close = settings.getByRole('button', {name:'关闭',exact:true});
    const editor = settings.getByRole('textbox', {name:'项目提示词',exact:true});
    const save = settings.getByRole('button', {name:'保存项目提示词',exact:true});
    const discard = page.getByRole('dialog', {name:'放弃提示词修改？',exact:true});

    await activate(trigger);
    await activate(category);
    await page.waitForFunction(() => window.promptPreferenceReadStarted);
    await settings.getByRole('alert').filter({hasText:'临时读取失败'}).waitFor();
    await activate(settings.locator('.workspace-prompt').getByRole('button', {name:'重试',exact:true}));
    await editor.waitFor();
    await activate(close);
    await settings.waitFor({state:'hidden'});
    assert.equal(await page.evaluate(() => window.promptPreferenceReadAborted), true);
    assert.equal(await trigger.evaluate(el => el === document.activeElement), true);

    await activate(trigger);
    await activate(category);
    await editor.waitFor();
    assert.equal(await editor.inputValue(), '已有项目说明');
    assert.equal(await settings.locator('.prompt-sources .set-item').filter({hasText:'PiWeb 保存位置'}).locator('.set-note').textContent(), '/fixture/config/prompts.json');
    assert.deepEqual(await settings.locator('.prompt-editor-head button').allTextContents(), ['重置项目提示词','预览下一轮提示词','保存项目提示词']);
    const [editorBox, actionsBox] = await Promise.all([editor.boundingBox(), settings.locator('.prompt-editor-head').boundingBox()]);
    assert.ok(actionsBox.y + actionsBox.height < editorBox.y);
    await assertFits(settings.locator('.sheet-body'), width);
    await editor.fill('我的冲突编辑');
    const inheritance = settings.locator('.workspace-prompt-inheritance');
    await activate(inheritance.getByRole('button', {name:'读取上级目录说明',exact:true}));
    const inheritanceOptions = page.getByRole('listbox');
    await inheritanceOptions.getByRole('option', {name:'默认（开启）',exact:true}).waitFor();
    await activate(inheritanceOptions.getByRole('option', {name:'关闭',exact:true}));
    await inheritance.locator('select[aria-label="/fixture/AGENTS.md"] option[value="inherit"]').filter({hasText:'默认（关闭）'}).waitFor({state:'attached'});
    assert.equal(await inheritance.locator('select[aria-label="读取上级目录说明"]').inputValue(), 'off');
    assert.doesNotMatch(await settings.textContent(), /仅用于当前工作区|从下一轮任务起生效|全局默认为/);
    assert.equal(await editor.inputValue(), '我的冲突编辑');
    await activate(save);
    await settings.getByRole('alert').filter({hasText:'提示词设置在编辑期间已修改'}).waitFor();
    assert.equal(await editor.inputValue(), '我的冲突编辑');
    await activate(close);
    const closeDiscard = page.getByRole('dialog', {name:'放弃未保存的修改？',exact:true});
    await closeDiscard.getByText('• 项目提示词', {exact:false}).waitFor();
    await activate(closeDiscard.getByRole('button', {name:'继续编辑',exact:true}));
    assert.equal(await editor.inputValue(), '我的冲突编辑');
    await activate(settings.getByRole('button', {name:'重新读取项目提示词',exact:true}));
    await activate(discard.getByRole('button', {name:'放弃修改',exact:true}));
    await page.waitForFunction(() => document.querySelector('.workspace-prompt textarea').value === '磁盘最新说明');
    await editor.fill('解决冲突后保存');
    await activate(settings.getByRole('button', {name:'预览下一轮提示词',exact:true}));
    await settings.locator('.prompt-preview').getByText('解决冲突后保存', {exact:true}).waitFor();
    await settings.getByText('预览包含尚未保存的修改。', {exact:true}).waitFor();
    await activate(save);
    await settings.getByText('项目提示词已保存。', {exact:true}).waitFor();
    assert.deepEqual(await page.evaluate(() => window.workspaceWrites.at(-1)), {
      pathname:'/api/workspace/project-prompt', queryWorkspace:workspaceId,
      payload:{action:'save', revision:'fixture-prompt-external', content:'解决冲突后保存', enabled:true, append:'', selections:[]},
    });

    const general = settings.getByRole('navigation').getByRole('button', {name:'常规',exact:true});
    const back = settings.locator('.settings-back');
    await editor.fill('切换分类后保留的说明');
    if (mobile) await activate(back);
    await activate(general);
    await editor.waitFor({state:'hidden'});
    const name = settings.getByRole('textbox', {name:'工作区名称',exact:true});
    await name.fill('未保存的名称');
    await activate(close);
    await closeDiscard.getByText('• 名称', {exact:false}).waitFor();
    await closeDiscard.getByText('• 项目提示词', {exact:false}).waitFor();
    await activate(closeDiscard.getByRole('button', {name:'继续编辑',exact:true}));
    assert.equal(await name.inputValue(), '未保存的名称');
    if (mobile) await activate(back);
    await activate(category);
    assert.equal(await editor.inputValue(), '切换分类后保留的说明');
    await activate(close);
    await activate(closeDiscard.getByRole('button', {name:'放弃修改',exact:true}));
    await settings.waitFor({state:'hidden'});
  });
}

test('system settings categories, writes and focus work across viewports and themes', {timeout:60000}, async t => {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const provider = 'LongUnbrokenProviderIdentifier'.repeat(4);
  const modelName = 'LongUnbrokenModelIdentifier'.repeat(4);
  const defaults = [
    {provider:'fixture', id:'first', name:'Fixture One'},
    {provider:'fixture', id:'second', name:modelName},
  ];
  for (const [width, height, theme] of [[1440, 900, 'light'], [1280, 800, 'dark'], [390, 844, 'light'], [390, 844, 'dark'], [320, 680, 'light']]) {
    const mobile = width < 761;
    const page = await browser.newPage({
      viewport:{width,height}, isMobile:mobile, hasTouch:mobile, reducedMotion:'reduce',
    });
    page.setDefaultTimeout(5000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await loadWorkspace(page, theme);
    await page.evaluate(async ({theme, provider, defaults, advancedFields, mobile}) => {
      const {PiUI} = await import('/core/ui-common.js');
      const {PiAccountsUI} = await import('/settings/accounts-ui.js');
      const {PiSettingsUI} = await import('/settings/settings-ui.js');
      let current = defaults[0];
      let appearanceValues = {theme, style:'bubble', textSize:'standard', showVoice:true};
      let preferences = {
        showThinking:true, toolPanelDefault:'collapsed', detectInputDevice:true,
        readParentAgents:true, imageAutoResize:true, defaultThinkingLevel:null,
      };
      let advancedValues = Object.fromEntries(advancedFields.map(field => [field.key, null]));
      advancedValues.extensions = 42;
      const resetGroups = {all:Object.keys(advancedValues)};
      let prompt = {editPath:'/fixture/config/prompts.json', revision:'1', content:'Old prompt', exists:true,
        workspaceDirectory:'/fixture/project', enabled:true, append:'',
        sources:[{path:'/fixture/agent/SYSTEM.md', type:'system', scope:'agent', content:'Native prompt',
          preference:null, defaultEnabled:true}]};
      let limitMiB = 512;
      window.settingsWrites = [];
      window.appliedPreferences = [];
      const request = async (path, options) => {
        if (path === '/api/auth') return Response.json({providers:[
          {id:'fixture',name:provider,apiKey:true,status:{configured:true,stored:true,type:'api_key',source:'stored'}},
          {id:'secondary',name:'Secondary Provider',oauth:true,apiKey:true,status:{configured:false,stored:false}},
        ]});
        if (path === '/api/settings/default-model') {
          if (options?.method === 'POST') {
            current = JSON.parse(options.body);
            window.settingsWrites.push(current);
            return Response.json({ok:true});
          }
          return Response.json({current,models:defaults});
        }
        if (path === '/api/settings') {
          if (options?.method === 'POST') {
            const patch = JSON.parse(options.body);
            if ('showThinking' in patch) await new Promise(resolve => setTimeout(resolve, 100));
            window.settingsWrites.push(patch);
            preferences = {...preferences,...patch};
          }
          return Response.json({values:preferences,effectiveImageAutoResize:preferences.imageAutoResize});
        }
        if (path === '/api/custom-providers') return Response.json({providers:[]});
        if (path === '/api/settings/advanced') {
          if (options?.method === 'POST') {
            const {patch, base, reset} = JSON.parse(options.body);
            if (Object.keys(base).some(key => JSON.stringify(base[key]) !== JSON.stringify(advancedValues[key]))) {
              return Response.json({error:'设置已修改'}, {status:409});
            }
            advancedValues = reset ? Object.fromEntries(resetGroups.all.map(key => [key, null])) : {...advancedValues,...patch};
            window.advancedWrite = JSON.parse(options.body);
          }
          return Response.json({ok:true, fields:advancedFields, values:advancedValues, resetGroups, resetValues:advancedValues});
        }
        if (path === '/api/settings/system-prompt') {
          if (options?.method === 'POST') {
            const {action, content, revision} = JSON.parse(options.body);
            if (revision !== prompt.revision) return Response.json({error:'提示词已修改'}, {status:409});
            prompt = {...prompt, revision:String(Number(revision) + 1), content:content ?? '', exists:action === 'save'};
          }
          return Response.json({ok:true,...prompt});
        }
        if (path === '/api/settings/memory-limit') {
          if (options?.method === 'POST') limitMiB = JSON.parse(options.body).limitMiB;
          return Response.json(mobile ? {available:false} : {ok:true,available:true,activeMiB:512,limitMiB,minMiB:256,maxMiB:999999});
        }
        if (path === '/api/updates') return Response.json({version:'0.2.1',canInstall:true});
        if (path === '/api/updates/check') return Response.json({version:'0.2.1',latest:'0.2.1',newer:false,canInstall:true});
        return Response.json({error:'Unexpected settings request'}, {status:404});
      };
      const appearance = {
        ready:async () => appearanceValues,
        save:async patch => {
          window.settingsWrites.push(patch);
          appearanceValues = {...appearanceValues,...patch};
          document.documentElement.dataset.theme = appearanceValues.theme;
          document.documentElement.dataset.style = appearanceValues.style;
          return appearanceValues;
        },
      };
      const status = () => {};
      const accounts = PiAccountsUI.create({ui:PiUI, request, status});
      const settings = PiSettingsUI.create({ui:PiUI, request, accounts, status, appearance,
        onPreferences:result => window.appliedPreferences.push(result.values)});
      window.openFixtureSettings = settings.open;
    }, {theme, provider, defaults, advancedFields, mobile});
    if (mobile) await page.locator('#nav').tap();

    const trigger = page.getByRole('button', {name:'设置',exact:true});
    await trigger.click();
    const settings = page.getByRole('dialog', {name:'设置',exact:true});
    const nav = settings.getByRole('navigation', {name:'设置类别',exact:true});
    const back = settings.getByRole('button', {name:'返回',exact:true});
    const sheetBody = settings.locator(':scope > .settings-layout > .sheet-body');
    await nav.waitFor();
    await assertFits(settings, width);
    await settings.locator('[data-setting-key="modelThinkingLevels"]').waitFor({state:'attached'});
    assert.doesNotMatch(await settings.textContent(),
      /这些设置用于此实例|Pi(?:Web)? · 全局|工作区可单独覆盖|保存后更新网页|下次发送时读取|等待此实例空闲后应用/);
    assert.deepEqual(await nav.getByRole('button').allTextContents(),
      ['常规与外观','账户','模型与服务商','Agent 能力','站点与安全','运行与维护','高级']);
    assert.deepEqual(await settings.evaluate(el => {
      const {width,height} = el.getBoundingClientRect();
      return {width,height};
    }), mobile ? {width,height} : {width:896,height:736});
    assert.deepEqual(await settings.locator(':scope > .sheet-head').evaluate(el => ({
      height:el.getBoundingClientRect().height,
      font:getComputedStyle(el.querySelector('.sheet-title')).fontSize,
    })), {height:45,font:'17px'});
    assert.equal(await nav.getByRole('button').first().evaluate(el => el.getBoundingClientRect().height), 36);
    assert.equal(await nav.locator('svg').count(), 14);
    assert.equal(await sheetBody.isVisible(), !mobile, 'phones initially show the settings categories');
    if (!mobile) {
      const [listBox, detailBox] = await Promise.all([nav.boundingBox(), sheetBody.boundingBox()]);
      assert.ok(listBox.x + listBox.width <= detailBox.x, 'desktop categories sit to the left of the detail');
    }
    const openCategory = async name => {
      const item = nav.getByRole('button', {name,exact:true});
      await item.click();
      if (mobile) {
        await settings.getByRole('heading', {name,exact:true}).first().waitFor();
        assert.equal(await nav.isVisible(), false);
      } else {
        assert.equal(await item.getAttribute('aria-current'), 'page');
      }
      await assertFits(sheetBody, width);
      assert.equal(await sheetBody.evaluate(el => getComputedStyle(el).padding), '20px 24px');
      return item;
    };
    const rowStacks = key => settings.locator(`[data-setting-key="${key}"]`).evaluate(row => {
      const label = row.querySelector('.settings-row-copy, .set-label').getBoundingClientRect();
      const control = row.querySelector('.set-head > .set-ctl').getBoundingClientRect();
      return control.top >= label.bottom;
    });

    const accounts = await openCategory('模型与服务商');
    assert.equal(await rowStacks('cacheWarming'), mobile, 'cache controls leave room for the label and fee warning');
    await settings.getByText(provider, {exact:true}).waitFor();
    const model = settings.getByRole('button', {name:'默认模型',exact:true});
    await model.click();
    const modelMenu = settings.getByRole('listbox');
    await assertFits(modelMenu, width);
    await modelMenu.getByRole('option', {name:'fixture / ' + modelName,exact:true}).click();
    await model.getByText('fixture / ' + modelName, {exact:true}).waitFor();
    await assertFits(sheetBody, width);
    const thinking = settings.getByRole('button', {name:'默认思考级别',exact:true});
    await thinking.click();
    await settings.getByRole('option', {name:'低',exact:true}).click();
    await thinking.getByText('低', {exact:true}).waitFor();
    await thinking.click();
    await settings.getByRole('option', {name:'未设置',exact:true}).click();

    const add = settings.getByRole('button', {name:'添加账户',exact:true});
    await add.click();
    const providers = page.getByRole('dialog', {name:'添加账户',exact:true});
    const search = providers.locator('.sheet-search').getByRole('searchbox', {name:'搜索服务商',exact:true});
    await search.fill('secondary');
    await providers.getByText('Secondary Provider', {exact:true}).waitFor();
    assert.equal(await providers.getByText(provider, {exact:true}).count(), 0);
    await providers.getByRole('heading', {name:'可连接',exact:true}).waitFor();
    await search.fill('');
    await providers.getByRole('heading', {name:'已连接',exact:true}).waitFor();
    const secondary = providers.getByRole('button', {name:/Secondary Provider/});
    await secondary.click();
    const authMethods = page.getByRole('dialog', {name:'登录 Secondary Provider',exact:true});
    await authMethods.getByRole('button', {name:'订阅',exact:true}).waitFor();
    await authMethods.getByRole('button', {name:'API 密钥',exact:true}).waitFor();
    await authMethods.getByRole('button', {name:'返回',exact:true}).click();
    assert.equal(await secondary.evaluate(el => el === document.activeElement), true);
    await providers.getByRole('button', {name:'关闭',exact:true}).click();
    assert.equal(await add.evaluate(el => el === document.activeElement), true);
    if (mobile) {
      await page.keyboard.press('Escape');
      await nav.waitFor();
      assert.equal(await accounts.evaluate(el => el === document.activeElement), true);
    }

    const appearance = await openCategory('常规与外观');
    assert.equal(await rowStacks('showThinking'), false, 'a short switch stays next to its label');
    const themePicker = settings.getByRole('radiogroup', {name:'主题',exact:true});
    assert.equal(await themePicker.evaluate(el => el.getBoundingClientRect().height), 36);
    const nextTheme = theme === 'light' ? 'dark' : 'light';
    await themePicker.getByRole('radio', {name:nextTheme === 'dark' ? '深色' : '浅色',exact:true}).click();
    await page.waitForFunction(value => document.documentElement.dataset.theme === value, nextTheme);
    const chatStyle = settings.getByRole('radiogroup', {name:'聊天样式',exact:true});
    assert.equal(await chatStyle.getByRole('radio', {name:'气泡',exact:true}).isChecked(), true);
    await chatStyle.getByRole('radio', {name:'简约',exact:true}).click();
    await page.waitForFunction(() => document.documentElement.dataset.style === 'bare');
    const voice = settings.getByRole('switch', {name:'显示语音输入按钮',exact:true});
    assert.equal(await voice.isChecked(), true);
    await voice.click();
    assert.equal(await voice.isChecked(), false);
    await settings.getByRole('switch', {name:'显示思考过程',exact:true}).click();
    await settings.getByRole('switch', {name:'手机和平板上按回车换行',exact:true}).click();
    await settings.getByRole('radiogroup', {name:'工具面板',exact:true}).getByRole('radio', {name:'默认展开',exact:true}).click();
    await settings.getByRole('switch', {name:'自动缩放图片',exact:true}).click();
    await page.waitForFunction(() => window.appliedPreferences.at(-1)?.imageAutoResize === false);
    const applied = await page.evaluate(() => window.appliedPreferences.at(-1));
    assert.deepEqual(applied, {
      showThinking:false, toolPanelDefault:'expanded', detectInputDevice:false,
      readParentAgents:true, imageAutoResize:false, defaultThinkingLevel:null,
    });
    assert.deepEqual(await page.evaluate(() => window.settingsWrites), [
      {provider:'fixture',id:'second'},
      {defaultThinkingLevel:'low'},
      {defaultThinkingLevel:null},
      {theme:nextTheme},
      {style:'bare'},
      {showVoice:false},
      {showThinking:false},
      {detectInputDevice:false},
      {toolPanelDefault:'expanded'},
      {imageAutoResize:false},
    ]);
    if (mobile) {
      await back.click();
      assert.equal(await appearance.evaluate(el => el === document.activeElement), true);
    }

    const settingsSearch = settings.locator('.settings-sidebar').getByRole('searchbox');
    await settingsSearch.fill('extensions');
    await settings.getByText('磁盘中的值格式无效，可改成有效值或恢复默认值。').waitFor();
    assert.equal(await settings.getByRole('textbox', {name:'额外技能路径', exact:true}).count(), 0);
    const extensions = settings.getByRole('textbox', {name:'扩展',exact:true});
    await extensions.fill('extra/example.js');
    await settings.getByRole('button', {name:'保存 Pi 设置（1 项）',exact:true}).click();
    await page.getByText('已保存高级设置。', {exact:true}).waitFor();
    assert.deepEqual(await page.evaluate(() => window.advancedWrite), {patch:{extensions:['extra/example.js']},base:{extensions:42}});
    await settingsSearch.press('Escape');
    await openCategory('高级');
    assert.equal(await rowStacks('httpIdleTimeoutMs'), mobile, 'a wide timeout field can move below its label');
    assert.equal(await rowStacks('websocketConnectTimeoutMs'), mobile, 'the WebSocket timeout label keeps room to read');
    await settings.getByRole('button', {name:'恢复默认设置', exact:true}).click();
    await page.getByRole('dialog', {name:'恢复默认设置', exact:true}).getByRole('button', {name:'恢复默认设置'}).click();
    await page.getByText('已恢复所选设置的默认值。', {exact:true}).waitFor();
    if (mobile) await back.click();
    await settingsSearch.fill('extensions');
    assert.equal(await extensions.inputValue(), '');
    await settingsSearch.press('Escape');
    if (width === 1440) {
      await settingsSearch.fill('modelThinkingLevels');
      const levels = settings.getByRole('textbox', {name:'按模型设置思考级别',exact:true});
      const save = settings.getByRole('button', {name:'保存 Pi 设置（1 项）',exact:true});
      await levels.fill('fixture/model');
      await openCategory('账户');
      await save.waitFor({state:'hidden'});
      await settingsSearch.fill('modelThinkingLevels');
      assert.equal(await levels.inputValue(), 'fixture/model');
      await save.click();
      assert.equal(await levels.getAttribute('aria-invalid'), 'true');
      await levels.fill('fixture/model=high');
      await save.click();
      await page.waitForFunction(() => window.advancedWrite?.patch?.modelThinkingLevels?.['fixture/model'] === 'high');
      await settingsSearch.press('Escape');
    }

    await openCategory('Agent 能力');
    await settings.locator('[data-settings-group="prompts"] .ui-button').first().click();
    const promptEditor = page.getByRole('dialog', {name:'系统提示词', exact:true});
    const prompt = promptEditor.getByRole('textbox', {name:'系统提示词', exact:true});
    await promptEditor.locator('.prompt-sources').waitFor();
    assert.deepEqual(await promptEditor.locator('.prompt-sources .set-note').allTextContents(), [
      '/fixture/project', '/fixture/config/prompts.json',
    ]);
    await prompt.fill('Latest prompt');
    await promptEditor.getByRole('button', {name:'保存提示词', exact:true}).click();
    await page.getByText('系统提示词已保存。', {exact:true}).waitFor();
    await promptEditor.waitFor({state:'hidden'});
    await settings.locator('[data-settings-group="prompts"] .ui-button').first().click();
    await promptEditor.getByRole('button', {name:'重置 PiWeb 系统提示词'}).click();
    await page.getByRole('dialog', {name:'重置 PiWeb 系统提示词', exact:true})
      .getByRole('button', {name:'重置 PiWeb 系统提示词'}).click();
    await page.getByText('系统提示词已重置。', {exact:true}).waitFor();
    assert.equal(await prompt.inputValue(), '');
    await promptEditor.getByRole('button', {name:'关闭',exact:true}).click();
    if (mobile) await back.click();

    await openCategory('站点与安全');
    const password = settings.getByRole('button', {name:'更改站点密码',exact:true});
    await password.click();
    const passwordDialog = page.getByRole('dialog', {name:'更改站点密码',exact:true});
    await passwordDialog.locator('input[autocomplete="current-password"]').waitFor();
    await assertFits(passwordDialog.locator('.sheet-body'), width);
    assert.equal(await passwordDialog.locator('.settings-password-form').evaluate(el => el.getBoundingClientRect().width),
      mobile ? width - 32 : 544);
    assert.equal(await passwordDialog.evaluate(el => el.getBoundingClientRect().height), mobile ? height : 734);
    await passwordDialog.getByRole('button', {name:'关闭',exact:true}).click();
    assert.equal(await password.evaluate(el => el === document.activeElement), true);
    await settings.getByRole('button', {name:'检查更新',exact:true}).click();
    await settings.getByText('已是最新版本。', {exact:true}).waitFor();
    if (mobile) await back.click();
    await openCategory('运行与维护');
    const memory = settings.getByRole('textbox', {name:'服务内存上限'});
    if (!mobile) {
      await memory.fill('768');
      await settings.locator('[data-settings-group="system"]').getByRole('button', {name:'保存上限',exact:true}).click();
      await settings.getByText(/已保存，下次重启后生效/).waitFor();
    } else assert.equal(await memory.count(), 0);
    await settings.getByRole('button', {name:'关闭',exact:true}).click();
    assert.equal(await trigger.evaluate(el => el === document.activeElement), true);
    await page.evaluate(() => window.openFixtureSettings('appearance'));
    await settings.getByRole('radiogroup', {name:'聊天样式',exact:true}).waitFor();
    assert.equal(await nav.isVisible(), !mobile, 'direct opening shows the selected detail on mobile');
    await page.evaluate(() => window.openFixtureSettings('security'));
    await settings.getByRole('button', {name:'更改站点密码',exact:true}).waitFor();
    if (mobile) {
      await back.click();
      assert.equal(await nav.getByRole('button', {name:'站点与安全',exact:true}).evaluate(el => el === document.activeElement), true);
    }
    await settings.getByRole('button', {name:'关闭',exact:true}).click();
    assert.equal(await trigger.evaluate(el => el === document.activeElement), true);
    assert.deepEqual(errors, []);
    await page.close();
  }
});

for (const [width, theme] of [[1280, 'light'], [320, 'dark'], [390, 'light']]) {
  test(`agent settings validate the active workspace and recover from errors at ${width}px`, {timeout:30000}, async t => {
    const browser = await chromium.launch();
    t.after(() => browser.close());
    const mobile = width < 761;
    const page = await browser.newPage({
      viewport:{width,height:mobile ? 680 : 820}, isMobile:mobile, hasTouch:mobile,
      colorScheme:theme, reducedMotion:'reduce',
    });
    page.setDefaultTimeout(5000);
    await installChatEvents(page);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    const siblingId = '6fc2d857-9777-433a-be64-478d8dcc2764';
    const extensionName = 'LongUnbrokenExtensionNameForTruncation'.repeat(3);
    const extension = {
      name:extensionName,path:'/fixture/pi/extensions/notes.mjs',scope:'user',enabled:true,loaded:true,
      removeId:'extension-fixture',
    };
    const skill = {
      name:'实例技能',path:'/fixture/pi/skills/summary/SKILL.md',scope:'user',enabled:false,loaded:null,
    };
    const agentData = {
      tools:['read','bash','edit','write','powershell','grep','find','ls','fixture-tool'].map(name => ({name,enabled:name === 'read'})),
      extensions:[extension],skills:[skill],
      packages:[{source:'git:example/fixture', scope:'user', uninstall:true}],
    };
    const blankWorkspace = {tools:[{name:'ls',enabled:true}],extensions:[],skills:[]};
    const snapshot = {sessionId:'chat',workspaceId,streaming:false,serverEpoch:'fixture',sequence:1,messages:[],history:{hasMore:false}};
    const shell = (await readFile(new URL('index.html', publicDir), 'utf8'))
      .replace(/<link\b[^>]*href="\/vendor\/[^>]+>\s*/g, '');
    const reads = [];
    const writes = [];
    let activeWorkspace = workspaceId, holdRead = false;
    const releaseWrite = Promise.withResolvers();
    const releaseRead = Promise.withResolvers();
    t.after(() => { releaseWrite.resolve(); releaseRead.resolve(); });
    await page.route(`${origin}/**`, async route => {
      const {pathname, searchParams} = new URL(route.request().url());
      if (pathname === '/') return route.fulfill({contentType:'text/html',body:shell});
      if (pathname === '/api/settings/agent') {
        const workspace = searchParams.get('workspace');
        assert.equal(searchParams.get('owner'), 'global');
        if (route.request().method() === 'GET') {
          reads.push(workspace);
          if (reads.length === 1) return route.fulfill({status:500,json:{error:'配置暂时不可读。'}});
          if (holdRead && workspace === workspaceId) await releaseRead.promise;
        } else {
          const body = route.request().postDataJSON();
          writes.push({workspace,body});
          if (body.action === 'remove-package') {
            agentData.packages = [];
            return route.fulfill({json:{ok:true}});
          }
          if (body.action === 'backup-resource') {
            agentData.extensions = [];
            return route.fulfill({json:{ok:true, backup:'/fixture/resource-backups/notes.mjs'}});
          }
          if (writes.length === 1) {
            await releaseWrite.promise;
            return route.fulfill({status:409,json:{error:'配置暂时无法保存。'}});
          }
          const item = agentData[body.kind].find(entry => body.kind === 'tools' ? entry.name === body.name : entry.path === body.path);
          item.enabled = body.enabled;
          if ('loaded' in item) item.loaded = null;
        }
        return route.fulfill({json:workspace === workspaceId ? agentData : blankWorkspace});
      }
      const responses = {
        '/api/state':{...snapshot,workspaceId:activeWorkspace},
        '/api/dirs':{current:activeWorkspace,dirs:[{id:activeWorkspace,dir:cwd,label:'PiWeb',current:true,sessions:[]}]},
        '/api/models':{models:[],current:null,currentProvider:null},
        '/api/commands':{commands:[]},
        '/api/account':{name:'测试用户'},
        '/api/auth':{providers:[]},
        '/api/custom-providers':{providers:[]},
        '/api/settings/default-model':{models:[],current:null},
        '/api/settings':{values:{readParentAgents:true}},
        '/api/updates':{version:'0.2.1',canInstall:true},
      };
      if (pathname.startsWith('/api/')) return route.fulfill({json:responses[pathname] || {}});
      return fulfillAsset(route, pathname);
    });
    const emit = kind => page.evaluate(kind => window.fixtureEvents.receive({kind}), kind);
    const agentResponse = (method, workspace = workspaceId) => page.waitForResponse(response => {
      const url = new URL(response.url());
      return url.pathname === '/api/settings/agent' && url.searchParams.get('workspace') === workspace &&
        response.request().method() === method;
    });
    await page.goto(origin);
    await page.locator('body:not(.app-booting)').waitFor();
    if (mobile) await page.locator('#nav').tap();
    const trigger = page.locator('#settings');
    await trigger.click();
    const settings = page.getByRole('dialog', {name:'设置',exact:true});
    const agent = settings.getByRole('button', {name:'Agent 能力',exact:true});
    await settings.waitFor();
    assert.deepEqual(reads, [], 'the agent endpoint is read when its category opens');
    await agent.click();
    const detail = settings.locator('.settings-page[data-category="agent"]');
    await detail.getByRole('alert').filter({hasText:'加载失败。配置暂时不可读。'}).waitFor();
    await detail.getByRole('button', {name:'重试',exact:true}).click();
    const read = detail.getByRole('switch', {name:'read',exact:true});
    await read.waitFor();
    assert.deepEqual(reads, [workspaceId,workspaceId]);
    assert.equal(await detail.getByRole('switch', {name:'读取上级目录说明',exact:true}).isChecked(), true);
    assert.deepEqual(await detail.locator('.agent-setting-tool code').allTextContents(), agentData.tools.map(item => item.name));
    await detail.getByText('读取文件内容', {exact:true}).waitFor();
    await assertFits(settings.locator('.sheet-body'), width);
    if (!mobile) {
      await detail.locator('.agent-tools-row').evaluate(row => row.scrollIntoView({block:'start'}));
      const toolRows = await detail.locator('.agent-setting-tool').evaluateAll(rows => rows.slice(0,8).map(row => {
        const name = row.querySelector('.agent-setting-name').getBoundingClientRect();
        const description = row.querySelector('.set-desc').getBoundingClientRect();
        const toggle = row.querySelector('.settings-switch').getBoundingClientRect();
        const box = row.getBoundingClientRect();
        return {nameX:name.left,descX:description.left,nameY:name.top,descY:description.top,
          centered:Math.abs(toggle.top + toggle.height / 2 - box.top - box.height / 2) < 1,
          height:box.height,top:box.top,bottom:box.bottom};
      }));
      const detailBox = await settings.locator('.sheet-body').boundingBox();
      assert.ok(toolRows.every(row => row.height >= 42 && row.height <= 46 && row.centered &&
        row.descX > row.nameX && Math.abs(row.nameY - row.descY) < 4));
      assert.ok(toolRows.every(row => row.descX === toolRows[0].descX), 'tool descriptions align');
      assert.ok(toolRows[0].top >= detailBox.y && toolRows.at(-1).bottom <= detailBox.y + detailBox.height,
        'the eight tools fit together after scrolling to their original Agent section');
    } else {
      await page.evaluate(() => { document.documentElement.dataset.textSize = 'large'; });
      await assertFits(settings.locator('.sheet-body'), width);
      await page.evaluate(() => { document.documentElement.dataset.textSize = 'standard'; });
    }

    const failed = agentResponse('POST');
    await read.click();
    await detail.getByRole('switch', {name:'read',exact:true,disabled:true}).waitFor();
    await read.evaluate(input => input.click());
    releaseWrite.resolve();
    await failed;
    await page.getByText('保存失败，已恢复之前的选择。配置暂时无法保存。', {exact:true}).waitFor();
    assert.equal(await read.isChecked(), true);
    assert.equal(await read.isEnabled(), true);
    assert.equal(writes.length, 1);
    await Promise.all([agentResponse('POST'), read.click()]);
    await detail.getByRole('switch', {name:'read',exact:true,checked:false,disabled:false}).waitFor();
    assert.equal(await read.evaluate(input => input === document.activeElement), true);
    const openResources = detail.getByRole('button', {name:'扩展与技能', exact:true});
    const resources = page.getByRole('dialog', {name:'扩展与技能', exact:true});
    await openResources.click();
    await resources.waitFor();
    const resourceBox = await resources.boundingBox();
    assert.deepEqual([resourceBox.width, resourceBox.height], mobile ? [width,680] : [896,736]);
    const extensionRow = resources.locator('.agent-resource-row').filter({hasText:extension.path});
    const skillRow = resources.locator('.agent-resource-row').filter({hasText:skill.path});
    assert.deepEqual(await resources.locator('.agent-resource-row .set-label').allTextContents(), [extension.path,skill.path]);
    await extensionRow.getByText('扩展 · 实例资源 · 已加载', {exact:true}).waitFor();
    await skillRow.getByText('技能 · 实例资源 · 加载状态未确认', {exact:true}).waitFor();
    await assertFits(resources.locator('.sheet-body'), width);
    await Promise.all([agentResponse('POST'), extensionRow.getByRole('button', {name:'停用 ' + extensionName, exact:true}).click()]);
    await extensionRow.getByText('扩展 · 实例资源 · 加载状态未确认', {exact:true}).waitFor();
    extension.loaded = false;
    await Promise.all([agentResponse('GET'), emit('model')]);
    await extensionRow.getByText('扩展 · 实例资源 · 未加载', {exact:true}).waitFor();
    await Promise.all([agentResponse('POST'), skillRow.getByRole('button', {name:'启用 ' + skill.name, exact:true}).click()]);
    await skillRow.getByRole('button', {name:'停用 ' + skill.name, exact:true, disabled:false}).waitFor();
    assert.deepEqual(writes, [
      {workspace:workspaceId,body:{kind:'tools',name:'read',enabled:false}},
      {workspace:workspaceId,body:{kind:'tools',name:'read',enabled:false}},
      {workspace:workspaceId,body:{kind:'extensions',path:extension.path,scope:'user',enabled:false}},
      {workspace:workspaceId,body:{kind:'skills',path:skill.path,scope:'user',enabled:true}},
    ]);
    await resources.getByRole('button', {name:'卸载', exact:true}).click();
    await page.getByRole('dialog', {name:'卸载', exact:true}).getByRole('button', {name:'卸载', exact:true}).click();
    await resources.getByText('git:example/fixture', {exact:true}).waitFor({state:'hidden'});
    await extensionRow.getByRole('button', {name:/移至备份/}).click();
    await page.getByRole('dialog', {name:'移至备份', exact:true}).getByRole('button', {name:'移至备份', exact:true}).click();
    await resources.getByText('/fixture/resource-backups/notes.mjs', {exact:true}).waitFor();
    assert.deepEqual(writes.slice(-2), [
      {workspace:workspaceId,body:{action:'remove-package',scope:'user',source:'git:example/fixture',uninstall:true}},
      {workspace:workspaceId,body:{action:'backup-resource',id:'extension-fixture'}},
    ]);
    await resources.getByRole('button', {name:'关闭', exact:true}).click();
    assert.equal(await openResources.evaluate(button => button === document.activeElement), true);

    if (mobile) {
      await page.keyboard.press('Escape');
      const nav = settings.getByRole('navigation', {name:'设置类别',exact:true});
      await nav.waitFor();
      assert.equal(await agent.evaluate(el => el === document.activeElement), true);
    } else {
      await settings.getByRole('button', {name:'模型与服务商',exact:true}).click();
    }
    const readsBeforeBack = reads.length;
    holdRead = true;
    const oldRequest = page.waitForRequest(request => new URL(request.url()).pathname === '/api/settings/agent');
    await Promise.all([oldRequest, agent.click()]);
    assert.equal(reads.length, readsBeforeBack + 1);
    activeWorkspace = siblingId;
    await Promise.all([agentResponse('GET', siblingId), emit('reset')]);
    releaseRead.resolve();
    await detail.getByRole('switch', {name:'ls', exact:true}).waitFor();
    assert.deepEqual(await detail.locator('.agent-setting-tool code').allTextContents(), ['ls']);
    await openResources.click();
    await resources.getByText('没有发现扩展或技能。', {exact:true}).waitFor();
    await resources.getByRole('button', {name:'关闭', exact:true}).click();
    const doneReading = reads.length;
    await settings.getByRole('button', {name:'关闭',exact:true}).click();
    assert.equal(await trigger.evaluate(el => el === document.activeElement), true);
    await Promise.all([page.waitForResponse(response => new URL(response.url()).pathname === '/api/commands'), emit('model')]);
    assert.equal(reads.length, doneReading);
    assert.deepEqual(errors, []);
  });
}

for (const [width, theme] of [[1280, 'light'], [320, 'dark']]) {
  test(`the account profile saves names and avatars and handles failures at ${width}px`, {timeout:30000}, async t => {
    const temporary = await mkdtemp(join(tmpdir(), 'piweb-account-layout-'));
    t.after(() => rm(temporary, {recursive:true,force:true}));
    await writeFile(join(temporary, 'account.json'), JSON.stringify({name:'旧名称'}));
    const store = createAccountStore(temporary);
    const browser = await chromium.launch();
    t.after(() => browser.close());
    const mobile = width < 761;
    const page = await browser.newPage({
      viewport:{width,height:mobile ? 680 : 820}, isMobile:mobile, hasTouch:mobile,
      colorScheme:theme, reducedMotion:'reduce',
    });
    page.setDefaultTimeout(5000);
    await installChatEvents(page);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    const shell = (await readFile(new URL('index.html', publicDir), 'utf8'))
      .replace(/<link\b[^>]*href="\/vendor\/[^>]+>\s*/g, '');
    const snapshot = {sessionId:'profile',workspaceId,streaming:false,serverEpoch:'fixture',sequence:1,history:{hasMore:false},
      messages:[{role:'user',entryId:'question',timestamp:Date.now(),content:[{type:'text',text:'查看聊天头像'}]}]};
    const allowAvatar = Promise.withResolvers();
    t.after(() => allowAvatar.resolve());
    let holdAvatar = true;
    await page.route(`${origin}/**`, async route => {
      const {pathname} = new URL(route.request().url());
      if (pathname === '/') return route.fulfill({contentType:'text/html',body:shell});
      if (pathname === '/api/account') {
        if (route.request().method() === 'GET') return route.fulfill({json:store.read()});
        const profile = route.request().postDataJSON();
        if (profile.name === '保存失败的名称') {
          return route.fulfill({status:409,json:{error:'个人资料暂时无法保存。'}});
        }
        if (holdAvatar && profile.avatar) {
          holdAvatar = false;
          await allowAvatar.promise;
        }
        return route.fulfill({json:store.write(profile)});
      }
      const responses = {
        '/api/state':snapshot,
        '/api/settings':{values:{showThinking:true,toolPanelDefault:'collapsed',detectInputDevice:true,
          defaultThinkingLevel:null,imageAutoResize:true,readParentAgents:true}},
        '/api/sessions':{titles:[],messages:[]},
        '/api/dirs':{dirs:[{id:workspaceId,dir:cwd,label:'PiWeb',current:true,sessions:[]}],current:workspaceId},
        '/api/models':{models:[]},
        '/api/commands':{commands:[]},
        '/api/auth':{providers:[]},
        '/api/custom-providers':{providers:[]},
        '/api/settings/default-model':{models:[],current:null},
        '/api/updates':{version:'0.2.1',canInstall:true},
      };
      if (pathname.startsWith('/api/')) return route.fulfill({json:responses[pathname] || {}});
      return fulfillAsset(route, pathname);
    });
    const sidebarName = page.locator('#sidebarAccountName');
    const sidebarAvatar = page.locator('.sidebar-account-avatar .ui-avatar-image');
    const sender = page.locator('.msg.user .who');
    const settings = page.getByRole('dialog',{name:'设置',exact:true});
    const openAccount = async () => {
      if (mobile && await page.locator('#nav').getAttribute('aria-expanded') === 'false') await page.locator('#nav').tap();
      await page.locator('#settings').click();
      await settings.getByRole('button',{name:'账户',exact:true}).click();
      return settings.locator('.set-sec').filter({has:page.getByRole('heading',{name:'个人资料',exact:true})});
    };
    await page.goto(origin);
    await page.locator('body:not(.app-booting)').waitFor();
    assert.equal(await sidebarName.textContent(), '旧名称');
    const profile = await openAccount();
    const name = profile.getByRole('textbox',{name:'名称',exact:true});
    const showAvatar = profile.getByRole('switch',{name:'在对话中显示头像',exact:true});
    const picker = profile.locator('input[type="file"]');
    const preview = profile.locator('.account-avatar-preview .ui-avatar-image');
    const clear = profile.getByRole('button',{name:'移除头像',exact:true});
    assert.equal(await name.inputValue(), '旧名称');
    assert.equal(await showAvatar.isChecked(), true);
    assert.equal(await clear.isDisabled(), true);
    await assertFits(settings.locator('.sheet-body'), width);
    if (mobile) {
      await page.evaluate(() => { document.documentElement.dataset.textSize = 'large'; });
      await assertFits(settings.locator('.sheet-body'), width);
      await page.evaluate(() => { document.documentElement.dataset.textSize = 'standard'; });
    }

    await name.fill('保存失败的名称');
    await name.press('Enter');
    await page.getByText('个人资料暂时无法保存。',{exact:true}).waitFor();
    assert.equal(await name.inputValue(), '旧名称');
    assert.equal(await sidebarName.textContent(), '旧名称');
    assert.equal(await name.evaluate(el => el === document.activeElement), true);
    await name.fill(' 新名称林夏 ');
    await name.press('Enter');
    await sidebarName.filter({hasText:'新名称林夏'}).waitFor();
    assert.equal(await sender.getAttribute('title'), '新名称林夏');
    assert.equal(store.read().name, '新名称林夏');

    await picker.setInputFiles({name:'wrong.txt',mimeType:'text/plain',buffer:Buffer.from('fixture')});
    await page.getByText(/请选择 10 MiB 以内/).waitFor();
    assert.equal(store.read().avatar, '');
    const image = await page.evaluate(() => {
      const canvas = document.createElement('canvas');
      canvas.width = 180;
      canvas.height = 140;
      const context = canvas.getContext('2d');
      context.fillStyle = '#0071e3';
      context.fillRect(0,0,180,140);
      return canvas.toDataURL('image/png').split(',')[1];
    });
    await picker.setInputFiles({name:'fixture.png',mimeType:'image/png',buffer:Buffer.from(image,'base64')});
    await preview.waitFor();
    assert.equal(await preview.evaluate(el => el.naturalWidth), 128);
    assert.equal(await sidebarAvatar.isVisible(), false, 'draft preview does not alter a saved avatar');
    allowAvatar.resolve();
    await sidebarAvatar.waitFor();
    await sender.locator('img[data-member-avatar]').waitFor();
    assert.equal(await sender.locator('img').getAttribute('alt'), '新名称林夏');
    const savedAvatar = store.read().avatar;
    assert.match(savedAvatar, /^data:image\/png;base64,/);

    await showAvatar.click();
    await sender.waitFor({state:'hidden'});
    assert.equal(await sidebarAvatar.isVisible(), true);
    assert.equal(store.read().hidden, true);
    await page.reload();
    await page.locator('body:not(.app-booting)').waitFor();
    assert.equal(await sender.isVisible(), false);
    await page.locator('#globalSearch').click();
    const search = page.getByRole('dialog',{name:'全局搜索',exact:true});
    await search.getByRole('combobox').fill('显示名称');
    await search.getByRole('option',{name:/名称.*账户/}).click();
    await profile.waitFor();
    assert.equal(await showAvatar.isChecked(), false);
    assert.equal(await preview.getAttribute('src'), savedAvatar);
    await Promise.all([
      page.waitForResponse(response => new URL(response.url()).pathname === '/api/account' && response.request().method() === 'POST'),
      clear.click(),
    ]);
    await sidebarAvatar.waitFor({state:'hidden'});
    assert.deepEqual(store.read(), {name:'新名称林夏', avatar:'', hidden:true});
    assert.equal(await sidebarAvatar.isVisible(), false);
    assert.equal(await profile.getByRole('button',{name:'选择头像',exact:true}).evaluate(el => el === document.activeElement), true);
    await showAvatar.click();
    await sender.waitFor();
    assert.equal(await sender.locator('img').count(), 0);
    assert.deepEqual(errors, []);
  });

  test(`custom provider editor and model refresh work at ${width}px`, {timeout:30000}, async t => {
    const browser = await chromium.launch();
    t.after(() => browser.close());
    const mobile = width === 320;
    const page = await browser.newPage({
      viewport:{width,height:mobile ? 680 : 820}, isMobile:mobile, hasTouch:mobile,
      colorScheme:theme, reducedMotion:'reduce',
    });
    page.setDefaultTimeout(5000);
    await installChatEvents(page);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    const builtin = {provider:'fixture',providerName:'Fixture Built-in',id:'base',name:'Fixture base'};
    const customId = 'piweb-custom-e24bc1b6-c3fe-4111-a1db-9321094f6cd2';
    const customName = '自定义测试服务商';
    const primaryModel = {id:'fixture-chat',name:'Fixture Chat',input:['text','image'],reasoning:true,contextWindow:64000,maxTokens:4096};
    const secondaryModel = {id:'fixture-fast',name:'Fixture Fast',input:['text'],reasoning:false,contextWindow:null,maxTokens:null};
    const endpoint = 'https://fixture.invalid/v1';
    const shell = (await readFile(new URL('index.html', publicDir), 'utf8'))
      .replace(/<link\b[^>]*href="\/vendor\/[^>]+>\s*/g, '');
    const snapshot = {sessionId:'chat', workspaceId, model:builtin.id, modelProvider:builtin.provider,
      streaming:false, serverEpoch:'fixture', sequence:1, messages:[], history:{hasMore:false}};
    let providers = [], current = builtin;
    const writes = [];
    const modelWrites = [];
    const refreshes = [];
    await page.route(`${origin}/**`, route => {
      const {pathname} = new URL(route.request().url());
      const method = route.request().method();
      if (pathname === '/') return route.fulfill({contentType:'text/html', body:shell});
      if (pathname === '/api/custom-providers') {
        if (method === 'GET') return route.fulfill({json:{providers}});
        const body = route.request().postDataJSON();
        writes.push({method, body});
        if (method === 'DELETE') {
          providers = [];
          return route.fulfill({json:{providers,deleted:customId,pending:false}});
        }
        if (body.baseUrl !== endpoint) {
          return route.fulfill({status:400,json:{error:'请输入有效的基础 URL。',field:'baseUrl'}});
        }
        const {name, api, baseUrl, models} = body;
        providers = [{id:customId,revision:body.revision ? 'second' : 'first',name,api,baseUrl,hasKey:true,models}];
        return route.fulfill({json:{providers,id:customId,pending:false}});
      }
      const models = [builtin, ...providers.flatMap(provider => provider.models.map(model => ({
        ...model, provider:provider.id, providerName:provider.name,
      })))];
      if (pathname === '/api/settings/default-model') {
        if (method === 'POST') {
          const choice = route.request().postDataJSON();
          modelWrites.push(choice);
          current = choice.id ? choice : null;
          return route.fulfill({json:{ok:true}});
        }
        refreshes.push(pathname);
        return route.fulfill({json:{models,current:models.find(m => m.provider === current?.provider && m.id === current?.id) || current}});
      }
      if (pathname === '/api/auth' || pathname === '/api/models') refreshes.push(pathname);
      const responses = {
        '/api/state':snapshot,
        '/api/dirs':{current:workspaceId,dirs:[{id:workspaceId,dir:cwd,label:'PiWeb',current:true,sessions:[]}]},
        '/api/models':{models,current:builtin.id,currentProvider:builtin.provider},
        '/api/commands':{commands:[]},
        '/api/account':{name:'测试用户'},
        '/api/settings':{values:{showThinking:true,toolPanelDefault:'collapsed',detectInputDevice:true,
          defaultThinkingLevel:null,imageAutoResize:true,readParentAgents:true}},
        '/api/auth':{providers:[{id:builtin.provider,name:builtin.providerName,apiKey:true,
          status:{configured:true,stored:true,type:'api_key',source:'stored'}}]},
        '/api/appearance':{theme:'system',style:'bubble',textSize:'standard',showVoice:true},
        '/api/updates':{version:'0.2.1',canInstall:true},
      };
      if (pathname.startsWith('/api/')) return route.fulfill({json:responses[pathname] || {}});
      return fulfillAsset(route, pathname);
    });
    await page.goto(origin);
    await page.locator('body:not(.app-booting)').waitFor();
    const openAccounts = async () => {
      if (mobile && await page.locator('#nav').getAttribute('aria-expanded') === 'false') await page.locator('#nav').tap();
      await page.locator('#settings').click();
      const settings = page.getByRole('dialog', {name:'设置',exact:true});
      await settings.getByRole('button', {name:'模型与服务商',exact:true}).click();
      return settings;
    };
    const settings = await openAccounts();
    const block = settings.locator('.custom-provider-block');
    const add = block.getByRole('button', {name:'添加服务商',exact:true});
    const defaultModel = settings.getByRole('button', {name:'默认模型',exact:true});
    await settings.getByText('Fixture Built-in', {exact:true}).waitFor();
    await defaultModel.getByText('Fixture Built-in / Fixture base', {exact:true}).waitFor();
    await block.getByText('尚未配置自定义服务商。', {exact:true}).waitFor();
    await add.click();
    const editor = page.getByRole('dialog', {name:'添加服务商',exact:true});
    await assertFits(editor.locator('.sheet-body'), width);
    const save = editor.getByRole('button', {name:'保存',exact:true});
    assert.equal(await save.isDisabled(), true);
    await editor.getByLabel('服务商名称', {exact:true}).fill(customName);
    const protocol = editor.getByRole('button', {name:'接口类型',exact:true});
    await protocol.click();
    const protocols = editor.getByRole('listbox');
    assert.deepEqual(await protocols.getByRole('option').allTextContents(),
      ['OpenAI Chat Completions','OpenAI Responses','Anthropic Messages','Google Gemini']);
    await protocols.getByRole('option', {name:'OpenAI Responses',exact:true}).click();
    const baseUrl = editor.getByLabel('基础 URL', {exact:true});
    await baseUrl.fill('invalid');
    const secret = editor.getByLabel('API 密钥（选填）', {exact:true});
    assert.equal(await secret.getAttribute('type'), 'password');
    await secret.fill('fixture-key');
    const models = editor.locator('.custom-provider-model-card');
    const fillModel = async (card, model) => {
      await card.getByLabel('模型 ID', {exact:true}).fill(model.id);
      await card.getByLabel('显示名称（选填）', {exact:true}).fill(model.name);
    };
    await fillModel(models.first(), primaryModel);
    await models.first().getByRole('button', {name:'图片输入',exact:true}).click();
    await models.first().getByRole('button', {name:'深度思考',exact:true}).click();
    await models.first().getByLabel('上下文窗口（选填）', {exact:true}).fill('64000');
    await models.first().getByLabel('最大输出 Token（选填）', {exact:true}).fill('4096');
    await editor.getByRole('button', {name:'添加模型',exact:true}).click();
    await fillModel(models.last(), secondaryModel);
    await assertFits(editor.locator('.sheet-body'), width);

    await save.click();
    await editor.getByText('请输入有效的基础 URL。', {exact:true}).waitFor();
    assert.equal(await baseUrl.getAttribute('aria-invalid'), 'true');
    assert.equal(await baseUrl.evaluate(el => el === document.activeElement), true);
    await baseUrl.fill(endpoint);
    const refreshFrom = refreshes.length;
    await save.click();
    const row = block.getByRole('button', {name:/自定义测试服务商/});
    await row.waitFor();
    assert.deepEqual(writes.at(-1), {method:'POST',body:{
      name:customName,api:'openai-responses',baseUrl:endpoint,apiKey:'fixture-key',
      models:[primaryModel,secondaryModel],
    }});
    assert.equal(await row.evaluate(el => el === document.activeElement), true);
    await defaultModel.click();
    const customOption = settings.getByRole('option', {name:customName + ' / Fixture Chat',exact:true});
    await customOption.click();
    await defaultModel.getByText(customName + ' / Fixture Chat', {exact:true}).waitFor();
    assert.ok(refreshes.slice(refreshFrom).includes('/api/models'));
    assert.ok(refreshes.slice(refreshFrom).includes('/api/auth'));

    await settings.getByRole('button', {name:'关闭',exact:true}).click();
    if (mobile && await page.locator('#nav').getAttribute('aria-expanded') === 'true') await page.locator('#sideToggle').tap();
    await page.locator('#model').click();
    await page.getByRole('option', {name:/Fixture Fast/}).waitFor();
    await page.keyboard.press('Escape');

    await openAccounts();
    await row.click();
    const edit = page.getByRole('dialog', {name:'编辑自定义服务商',exact:true});
    assert.equal(await edit.getByLabel('API 密钥', {exact:true}).inputValue(), '');
    await edit.getByText('留空则保留现有密钥。', {exact:true}).waitFor();
    const cards = edit.locator('.custom-provider-model-card');
    assert.equal(await cards.first().getByLabel('模型 ID', {exact:true}).isEditable(), false);
    assert.equal(await cards.first().getByRole('button', {name:'图片输入',exact:true}).getAttribute('aria-pressed'), 'true');
    await cards.last().getByRole('button', {name:'移除模型',exact:true}).click();
    await edit.getByRole('button', {name:'关闭',exact:true}).click();
    const discard = page.getByRole('dialog', {name:'放弃未保存的修改？',exact:true});
    await discard.getByRole('button', {name:'继续编辑',exact:true}).click();
    assert.equal(await cards.count(), 1);
    await edit.getByRole('button', {name:'保存',exact:true}).click();
    await row.getByText(/1 个模型/).waitFor();
    assert.deepEqual(writes.at(-1), {method:'POST',body:{
      id:customId,revision:'first', name:customName,api:'openai-responses',baseUrl:endpoint,apiKey:'',
      models:[primaryModel],
    }});

    await row.click();
    await edit.getByRole('button', {name:'删除服务商',exact:true}).click();
    const deletion = page.getByRole('dialog', {name:'删除服务商',exact:true});
    await deletion.getByRole('button', {name:'取消',exact:true}).click();
    assert.equal(await edit.isVisible(), true);
    await edit.getByRole('button', {name:'删除服务商',exact:true}).click();
    await deletion.getByRole('button', {name:'删除服务商',exact:true}).click();
    await block.getByText('尚未配置自定义服务商。', {exact:true}).waitFor();
    assert.deepEqual(writes.at(-1), {method:'DELETE',body:{id:customId,revision:'second'}});
    await defaultModel.getByText('当前默认模型不可用（fixture-chat）', {exact:true}).waitFor();
    assert.doesNotMatch(await defaultModel.textContent(), /piweb-custom-/);
    assert.equal(await add.evaluate(el => el === document.activeElement), true);
    await defaultModel.click();
    const savedAuto = page.waitForResponse(response => new URL(response.url()).pathname === '/api/settings/default-model' &&
      response.request().method() === 'POST' && response.ok());
    await settings.getByRole('option', {name:'自动选择可用模型',exact:true}).click();
    await savedAuto;
    await defaultModel.getByText('自动选择可用模型', {exact:true}).waitFor();
    assert.deepEqual(modelWrites, [{provider:customId,id:primaryModel.id},{provider:null,id:null}]);
    assert.deepEqual(errors, []);
  });
}

test('image attachments keep their bytes when resizing is off and retain transparency when resized', {timeout:15000}, async t => {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({viewport:{width:320,height:680},isMobile:true,hasTouch:true,userAgent:'Mozilla/5.0 (iPhone)'});
  await loadWorkspace(page, 'light');
  const image = await page.evaluate(async () => {
    const {prepareImageAttachment} = await import('/chat/composer-attachments.js');
    const {PiInputKeyboard} = await import('/core/input-keyboard.js');
    const input = document.createElement('textarea');
    const keyboard = PiInputKeyboard.create(input);
    const enterDefault = keyboard.enterCreatesNewline();
    keyboard.update(false);
    const keyboardAfter = [keyboard.enterCreatesNewline(),input.enterKeyHint];
    const canvas = document.createElement('canvas');
    canvas.width = 1800;
    canvas.height = 40;
    const context = canvas.getContext('2d');
    context.fillStyle = 'red';
    context.fillRect(400, 0, 1000, 40);
    const file = new File([await new Promise(resolve => canvas.toBlob(resolve,'image/png'))], 'transparent.png', {type:'image/png'});
    const signal = new AbortController().signal;
    const resized = await prepareImageAttachment(file, true, signal);
    const original = await prepareImageAttachment(file, false, signal);
    const decode = async ({mimeType,data}) => {
      const preview = new Image();
      preview.src = `data:${mimeType};base64,${data}`;
      await preview.decode();
      const view = document.createElement('canvas');
      view.width = preview.width; view.height = preview.height;
      const target = view.getContext('2d');
      target.drawImage(preview,0,0);
      return {width:preview.width, alpha:target.getImageData(0,0,1,1).data[3], mimeType};
    };
    const originalBytes = new Uint8Array(await file.arrayBuffer());
    const sameFile = Uint8Array.from(atob(original.data), byte => byte.charCodeAt(0));
    return {
      enterDefault, keyboardAfter,
      original:await decode(original), resized:await decode(resized),
      originalBytes:sameFile.length === originalBytes.length && sameFile.every((byte,index) => byte === originalBytes[index]),
    };
  });
  assert.deepEqual(image, {
    enterDefault:true, keyboardAfter:[false,'send'],
    original:{width:1800,alpha:0,mimeType:'image/png'},
    resized:{width:1568,alpha:0,mimeType:'image/png'},
    originalBytes:true,
  });
});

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
    const view = ui.modal({title:'Editor',className:'site-settings-dialog'});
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
      const settings = ui.sheet({title:'Settings',className:'site-settings-dialog'});
      document.body.append(settings.back);
      const reference = inspect(settings.sheet);
      settings.back.remove();
      const panels = [
        ['workspace-picker ui-dialog',true], ['site-settings-dialog',true],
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
    for (const panel of frames.panels) {
      assert.ok(panel.y >= 0 && panel.height <= height);
      for (const key of ['radius', 'surface', 'shadow', 'headPadding']) assert.equal(panel[key], frames.reference[key]);
    }
    assert.equal(frames.reference.width, 608);
    assert.equal(frames.reference.height, Math.min(height - 24, 640));
    assert.deepEqual(frames.panels.map(panel => panel.width), [672, 608]);
    assert.ok(frames.panels.every(panel => Math.abs(2 * panel.x + panel.width - 1280) <= 1));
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

  for (const className of ['workspace-picker ui-dialog', 'site-settings-dialog']) {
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
    if (className === 'site-settings-dialog') {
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
      await dialog.evaluate(async node => {
        const { PiUI } = await import('/core/ui-common.js');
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
    const sheet = ui.sheet({title:'Settings',className:'site-settings-dialog'});
    const spacer = document.createElement('div');
    spacer.style.height = '180px';
    sheet.body.append(spacer,ui.select({label:'Options',options:Array.from({length:20},(_,i)=>({value:String(i),text:`Option ${i}`}))}));
    document.body.append(sheet.back);
    PiUI.enhanceSelects(sheet.body);
    sheet.sheet.querySelector('.x').focus();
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

for (const [device, viewport] of [['desktop', {width:1200,height:720}], ['phone', {width:390,height:700}]]) {
  test(`chat entry preserves paging, scroll and live sending on ${device}`, {timeout:90000}, t => checkChatPaging(t, viewport));
}

async function installChatEvents(page) {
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
}

test('sidebar, conversation tools and branch nodes keep their original positions and controls', {timeout:15000}, async t => {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const sessionId = 'layout-session';
  const sessions = [{id:sessionId, title:'位置检查', workspaceId, modified:Date.now(), current:true, starred:true, messageCount:2}];
  const nodes = [
    {id:'question', role:'user', parent:null, active:true, text:'测试提问'},
    {id:'answer', role:'assistant', parent:'question', active:true, text:'测试回复'},
  ];
  const snapshot = {sessionId, workspaceId, treeLeafId:'answer', serverEpoch:'fixture', sequence:1, streaming:false,
    messages:nodes.map(({id, role, text}) => ({entryId:id, role, timestamp:Date.now(), content:[{type:'text',text}]})), history:{hasMore:false}};
  for (const [width, mobile] of [[1440,false], [390,true]]) {
    const page = await browser.newPage({viewport:{width,height:900}, isMobile:mobile, hasTouch:mobile,
      colorScheme:mobile ? 'dark' : 'light', reducedMotion:'reduce'});
    await installChatEvents(page);
    await page.route(`${origin}/**`, route => {
      const {pathname} = new URL(route.request().url());
      if (pathname === '/') return route.fulfill({contentType:'text/html', path:fileURLToPath(new URL('index.html', publicDir))});
      if (pathname.startsWith('/vendor/fonts/')) {
        return route.fulfill({contentType:'font/woff2', path:fileURLToPath(new URL(pathname.slice(1), publicDir))});
      }
      const responses = {
        '/api/state':snapshot,
        '/api/dirs':{current:workspaceId, dirs:[{id:workspaceId, dir:cwd, label:'PiWeb', current:true, sessions}]},
        '/api/appearance':{theme:'system',style:'bubble'},
        '/api/tree':{sessionId, leafId:'answer', currentId:'answer', serverEpoch:'fixture', nodes},
      };
      return pathname.startsWith('/api/') ? route.fulfill({json:responses[pathname] ?? {}}) : fulfillAsset(route, pathname);
    });
    await page.goto(origin);
    await page.locator('body:not(.app-booting)').waitFor();
    const search = page.locator('header #globalSearch');
    const searchBox = await search.boundingBox();
    assert.equal(searchBox.width, 32);
    assert.equal(width - searchBox.x - searchBox.width, mobile ? 10 : 16);
    assert.equal(await page.locator('header #treePreviewToggle').count(), 0);
    if (mobile) await page.locator('#nav').tap();
    const sidebar = page.locator('#side');
    const newChat = sidebar.locator('#newChat');
    const newBox = await newChat.boundingBox();
    const heading = sidebar.locator('.sidebar-section-title').first();
    const headingBox = await heading.boundingBox();
    const recentBox = await sidebar.locator('.sidebar-section-header').boundingBox();
    assert.equal(newBox.x, 14);
    assert.equal(newBox.height, mobile ? 44 : 36);
    assert.equal(headingBox.y - newBox.y - newBox.height, mobile ? 14 : 8);
    assert.equal(headingBox.height, 32);
    assert.equal(recentBox.height, mobile ? 44 : 32);
    assert.equal(await heading.evaluate(el => getComputedStyle(el).color), mobile ? 'rgb(245, 245, 247)' : 'rgb(29, 29, 31)');
    if (mobile) await page.locator('#sideToggle').tap();

    const button = page.locator('#statusbar #treePreviewToggle');
    const buttonBox = await button.boundingBox();
    const usageBox = await page.locator('#total').boundingBox();
    assert.equal(buttonBox.width, 26);
    assert.equal(buttonBox.height, 26);
    assert.equal(usageBox.x - buttonBox.x - buttonBox.width, 8);
    assert.equal(await button.locator('svg').evaluate(el => getComputedStyle(el).width), '16px');
    await button.click();
    const panel = page.getByRole('complementary',{name:'会话分支'});
    const tree = panel.locator('.tree-nodes');
    await tree.locator('.tree-message').first().waitFor();
    const panelBox = await panel.boundingBox();
    assert.equal(Math.round(panelBox.width * 10) / 10, mobile ? 312 : 316.8);
    assert.equal(panelBox.y, 50);
    assert.equal((await panel.locator('.tree-head').boundingBox()).height, 54);
    assert.equal(await panel.getByRole('heading').evaluate(el => getComputedStyle(el).fontSize), '17px');
    assert.equal(await tree.locator('.tree-role-user svg').count(), 1);
    assert.equal(await tree.locator('.tree-role-ai svg').count(), 1);
    if (!mobile) {
      const separator = panel.getByRole('separator');
      await separator.press('Home');
      assert.equal((await panel.boundingBox()).width, 288);
      await separator.press('End');
      assert.equal(Math.round((await panel.boundingBox()).width * 10) / 10, 449.3);
      await separator.dblclick();
      assert.equal(Math.round((await panel.boundingBox()).width * 10) / 10, 316.8);
    }
    const fold = tree.locator('.tree-initial-disclosure');
    await fold.click();
    assert.equal(await tree.locator('.tree-message').count(), 1);
    assert.match(await tree.locator('.tree-fold-hint').textContent(), /已收起 1 条 · 含当前位置/);
    await fold.click();
    assert.equal(await tree.locator('.tree-message').count(), 2);
    await fold.click();
    await page.keyboard.press('Escape');
    assert.equal(await panel.isVisible(), false);
    assert.equal(await button.evaluate(el => el === document.activeElement), true);
    await button.click();
    await tree.locator('.tree-fold-hint').waitFor();
    assert.equal(await tree.locator('.tree-message').count(), 1);
    await panel.getByRole('button',{name:'关闭会话分支'}).click();
    await page.close();
  }
});

for (const [width, mobile] of [[320, true], [1280, false]]) {
  test(`global search handles shortcuts, IME, paged results and settings at ${width}px`, {timeout:20000}, async t => {
    const browser = await chromium.launch();
    t.after(() => browser.close());
    const page = await browser.newPage({
      viewport:{width,height:740}, isMobile:mobile, hasTouch:mobile, reducedMotion:'reduce',
    });
    page.setDefaultTimeout(5000);
    await installChatEvents(page);
    const activate = locator => mobile ? locator.tap() : locator.click();
    const firstId = 'recent', targetId = 'other-session', hitId = 'old-answer';
    const model = {id:'fixture-model', provider:'fixture'};
    let selected = firstId;
    const searchQueries = [];
    const positionRequests = [];
    const row = {id:targetId, workspaceId, title:'搜索命中的会话', modified:Date.now(), messageCount:3};
    const message = (role, entryId, text) => ({
      role, entryId, timestamp:Date.now(), content:[{type:'text', text}],
    });
    await page.route(`${origin}/**`, route => {
      const url = new URL(route.request().url());
      const {pathname} = url;
      if (pathname === '/') return route.fulfill({contentType:'text/html', path:fileURLToPath(new URL('index.html', publicDir))});
      if (pathname === '/api/sessions') {
        searchQueries.push({q:url.searchParams.get('q'), workspace:url.searchParams.get('workspace')});
        return route.fulfill({json:url.searchParams.get('q') === '预算' ? {
          titles:[row],messages:[{...row, entryId:hitId, snippet:'命中的较早预算正文'}],
        } : {titles:[],messages:[]}});
      }
      if (pathname === '/api/session') {
        selected = route.request().postDataJSON().id;
        return route.fulfill({json:{ok:true, id:selected, workspaceId}});
      }
      if (pathname === '/api/state') {
        const entryId = url.searchParams.get('entryId');
        if (entryId) positionRequests.push({entryId, sessionId:url.searchParams.get('sessionId')});
        const latest = Array.from({length:12}, (_,i) => message('user', 'later-' + i, '较新的消息段落 ' + i));
        return route.fulfill({json:{
          sessionId:selected, workspaceId, model:model.id, modelProvider:model.provider, thinkingLevel:'medium',
          history:{hasMore:false}, streaming:false, serverEpoch:'fixture', sequence:1,
          ...(entryId === hitId ? {preview:true, viewLeafId:'other-answer', previewAnchorId:hitId} : {}),
          messages:selected === firstId ? [message('user', 'draft-original', '原会话正文')] : entryId === hitId ? [
            message('user', 'older-question', '命中前的问题'),
            message('assistant', hitId, '命中的较早预算正文'),
            message('assistant', 'other-answer', '同一气泡中的后续回答'),
          ] : latest,
        }});
      }
      if (pathname.startsWith('/api/')) return route.fulfill({json:({
        '/api/dirs':{dirs:[{id:workspaceId,dir:cwd,label:'PiWeb',current:true,sessions:[{...row,current:selected === targetId}]}]},
        '/api/models':{models:[model],current:model.id,currentProvider:model.provider},
        '/api/commands':{commands:[]},
      })[pathname] || {}});
      return fulfillAsset(route, pathname);
    });
    await page.goto(origin);
    const trigger = page.getByRole('button', {name:'全局搜索', exact:true});
    const dialog = page.getByRole('dialog', {name:'全局搜索', exact:true});
    const input = dialog.getByRole('combobox', {name:'全局搜索'});
    const draft = page.locator('#input');
    await trigger.waitFor();
    await draft.fill('保留在原会话中的草稿');
    await page.keyboard.press('Control+k');
    assert.equal(await input.evaluate(el => el === document.activeElement), true);
    await page.keyboard.press('Escape');
    await dialog.waitFor({state:'hidden'});
    assert.equal(await draft.evaluate(el => el === document.activeElement), true);
    assert.equal(await draft.inputValue(), '保留在原会话中的草稿');

    await activate(trigger);
    await input.evaluate(el => {
      el.dispatchEvent(new CompositionEvent('compositionstart'));
      el.value = '预算';
      el.dispatchEvent(new InputEvent('input', {bubbles:true,isComposing:true}));
      el.dispatchEvent(new KeyboardEvent('keydown', {key:'Enter',bubbles:true,isComposing:true}));
    });
    assert.equal(await dialog.getByRole('option').count(), 0);
    await input.evaluate(el => el.dispatchEvent(new CompositionEvent('compositionend')));
    const snippet = dialog.getByRole('option', {name:/命中的较早预算正文/});
    await snippet.waitFor();
    assert.deepEqual(await snippet.evaluate(row => {
      const styles = getComputedStyle(row);
      return [styles.padding, styles.gap, styles.fontSize, Number.parseFloat(styles.lineHeight).toFixed(2)];
    }), ['6px 8px','10px','13px','20.80']);
    assert.deepEqual(searchQueries, [{q:'预算', workspace:workspaceId}]);
    await assertFits(dialog, width);
    await input.press('ArrowDown');
    await input.press('ArrowDown');
    assert.equal(await snippet.getAttribute('aria-selected'), 'true');
    await input.press('Enter');
    await dialog.waitFor({state:'hidden'});
    const match = page.locator(`[data-search-entry-id="${hitId}"]`);
    await match.waitFor();
    assert.ok(positionRequests.some(entry => entry.entryId === hitId && entry.sessionId === targetId));
    assert.equal(await match.evaluate(el => el === document.activeElement), true);
    assert.equal(await match.evaluate(el => el.closest('.msg').dataset.entryId), 'other-answer');
    assert.equal(await draft.inputValue(), '');
    assert.equal(await page.evaluate(() => Object.values(sessionStorage).some(value => value.includes('保留在原会话中的草稿'))), true);
    await activate(page.getByRole('button', {name:'返回当前',exact:true}));
    await match.waitFor({state:'detached'});
    await page.locator('[data-entry-id=later-0]').waitFor();

    await activate(trigger);
    await input.fill('简约');
    await activate(dialog.getByRole('option', {name:/聊天样式/}));
    await page.locator('.settings-page[data-category=appearance]').waitFor();
    await dialog.waitFor({state:'hidden'});
  });
}

for (const [width, isMobile] of [[320, true], [390, true], [1280, false]]) {
test(`composer controls, usage and search stay usable at ${width}px`, {timeout:20000}, async t => {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({viewport:{width,height:isMobile ? 640 : 860}, isMobile, hasTouch:isMobile, reducedMotion:'reduce'});
  page.setDefaultTimeout(5000);
  await installChatEvents(page);
  const activate = locator => isMobile ? locator.tap() : locator.click();
  const levels = ['off','minimal','low','medium','high','xhigh'];
  const model = {provider:'fixture',id:'model-with-a-name-long-enough-to-require-ellipsis'.repeat(3)};
  const cost = width === 390 ? null : width === 320 ? 0 : 0.0123;
  const snapshot = {
    sessionId:'chat', workspaceId, model:model.id, modelProvider:model.provider, thinkingLevel:'medium',
    contextPercent:24, streaming:false, serverEpoch:'fixture', sequence:1, history:{hasMore:false},
    messages:[{role:'assistant',entryId:'reply',timestamp:Date.now(),content:[{type:'text',text:'Fixture answer'}],
      usage:{input:2800,output:1600,cacheRead:21,cacheWrite:12,...(cost === null ? {} : {cost:{total:cost}})}}],
  };
  const commandTexts = [];
  await page.route(`${origin}/**`, route => {
    const {pathname} = new URL(route.request().url());
    if (pathname === '/') return route.fulfill({contentType:'text/html', path:fileURLToPath(new URL('index.html', publicDir))});
    if (pathname === '/api/command') {
      const {text} = route.request().postDataJSON();
      commandTexts.push(text);
      const response = text === '/thinking' ? {open:'thinking'} : {text:'思考级别：high'};
      return route.fulfill({json:{command:'thinking', levels, ...response}});
    }
    const data = {
      '/api/state': snapshot,
      '/api/dirs': {current:workspaceId,dirs:[{id:workspaceId,dir:cwd,label:'PiWeb',current:true,sessions:[]}]},
      '/api/models': {models:[model],current:model.id,currentProvider:model.provider},
      '/api/commands': {commands:[]},
    };
    if (pathname.startsWith('/api/')) return route.fulfill({json:data[pathname] || {}});
    return fulfillAsset(route, pathname);
  });
  await page.goto(origin);
  const header = page.locator('body > header');
  const toolbar = page.locator('.composer .bar');
  const thinking = toolbar.locator('#thinkingLevel');
  const modelButton = toolbar.locator('#model');
  const modelLabel = modelButton.locator('#modelName');
  const send = toolbar.locator('#send');
  await thinking.waitFor();
  await modelLabel.filter({hasText:model.id}).waitFor();
  assert.match((await thinking.innerText()).trim(), isMobile ? /^medium$/ : /^思考\s*·\s*medium$/);
  assert.equal(await thinking.getAttribute('aria-label'), '设置思考级别');
  const centerY = box => box.y + box.height / 2;
  async function assertComposerRow() {
    const [tools, level, model, submit] = await Promise.all(
      [toolbar.locator('.tools'), thinking, modelButton, send].map(element => element.boundingBox()),
    );
    if (isMobile) {
      const inputBox = await page.locator('#input').boundingBox();
      assert.equal(level.width, 30);
      assert.ok(level.y >= inputBox.y - 1 && level.y < tools.y && level.x + level.width <= inputBox.x + inputBox.width + 1);
      assert.ok(tools.x + tools.width <= model.x);
    } else {
      assert.ok(tools.x + tools.width <= level.x);
      assert.ok(level.x + level.width <= model.x);
      assert.ok(Math.abs(centerY(level) - centerY(submit)) < 1);
    }
    assert.ok(model.x + model.width <= submit.x, JSON.stringify({tools, level, model, submit}));
    assert.ok([tools, model].every(box => Math.abs(centerY(box) - centerY(submit)) < 1));
    assert.ok(await modelLabel.evaluate(el => el.clientWidth >= 16 && el.scrollWidth > el.clientWidth));
    await assertFits(toolbar, width);
  }
  await assertComposerRow();
  assert.equal(await header.locator('#model,#thinkingLevel').count(), 0);
  await assertFits(header, width);
  await activate(header.getByRole('button', {name:'全局搜索', exact:true}));
  const search = page.getByRole('dialog', {name:'全局搜索', exact:true});
  assert.equal(await search.getByRole('combobox', {name:'全局搜索'}).evaluate(el => el === document.activeElement), true);
  await page.keyboard.press('Escape');
  await search.waitFor({state:'hidden'});
  await activate(modelButton);
  const modelMenu = page.locator('#modelMenu');
  await modelMenu.getByRole('option').first().waitFor();
  const modelBox = await modelButton.boundingBox();
  const modelMenuBox = await modelMenu.boundingBox();
  assert.ok(Math.abs(modelBox.y - modelMenuBox.y - modelMenuBox.height - 6) < 1);
  assert.equal(modelMenuBox.width, Math.min(width - 16, Math.max(280, modelBox.width)));
  assert.ok(Math.abs(modelMenuBox.x - Math.max(8, Math.min(modelBox.x, width - modelMenuBox.width - 8))) < 1);
  await assertFits(modelMenu, width);
  await page.keyboard.press('Escape');

  const statusBar = page.locator('#statusbar');
  const status = statusBar.locator('#status');
  const usage = statusBar.locator('#total');
  const summary = '输入 2.8k · 输出 1.6k' + (cost === null ? '' : ' · 费用 $' + cost.toFixed(2));
  await usage.getByText(summary, {exact:true}).or(usage.filter({hasText:summary})).waitFor();
  assert.equal(await usage.textContent(), summary);
  assert.equal(await statusBar.locator('#contextUsage').count(), 0);
  const [statusBox, usageBox] = await Promise.all([status.boundingBox(), usage.boundingBox()]);
  assert.ok(statusBox.x + statusBox.width <= usageBox.x);
  assert.ok(Math.abs(centerY(statusBox) - centerY(usageBox)) < 1);
  await assertFits(statusBar, width);
  await activate(usage);
  const details = page.getByRole('region', {name:'当前分支用量',exact:true});
  assert.deepEqual(await details.locator('.pop-r > span').allTextContents(), [
    '输入', '输出', '缓存读取', '缓存写入', '合计', ...(cost === null ? [] : ['费用']), '模型调用次数',
  ]);
  assert.deepEqual(await details.locator('.pop-r > b').allTextContents(), [
    '2800', '1600', '21', '12', '4433', ...(cost === null ? [] : ['$' + cost.toFixed(4)]), '1 次',
  ]);
  await assertFits(details, width);
  await page.keyboard.press('Escape');
  await details.waitFor({state:'hidden'});

  const input = page.locator('#input');
  const draft = '还没有发出的草稿';
  if (width === 320) {
    await input.fill('测试表情入稿');
    await input.evaluate(element => element.setSelectionRange(2, 4));
    const emoji = toolbar.getByRole('button', {name:'插入表情'});
    await activate(emoji);
    const emojiMenu = toolbar.getByRole('group', {name:'插入表情'});
    await assertFits(emojiMenu, width);
    await activate(emojiMenu.getByRole('button', {name:'👍', exact:true}));
    assert.equal(await input.inputValue(), '测试👍入稿');
    assert.equal(await emoji.getAttribute('aria-expanded'), 'false');
  }
  await input.fill(draft);
  await activate(thinking);
  const choices = page.locator('#thinkingMenu');
  await choices.getByRole('option', {name:'medium',exact:true}).waitFor();
  assert.equal(await choices.getByRole('option', {name:'medium',exact:true}).getAttribute('aria-selected'), 'true');
  await assertFits(choices, width);
  const thinkingBox = await thinking.boundingBox();
  const menuBox = await choices.boundingBox();
  assert.ok(Math.abs(thinkingBox.y - menuBox.y - menuBox.height - 6) < 1);
  assert.ok(menuBox.x < thinkingBox.x + thinkingBox.width && menuBox.x + menuBox.width > thinkingBox.x);
  await page.keyboard.press('Escape');
  await choices.waitFor({state:'hidden'});
  assert.equal(await thinking.evaluate(el => el === document.activeElement), true);
  assert.equal(await input.inputValue(), draft);

  await page.evaluate(() => { document.documentElement.dataset.textSize = 'large'; });
  await assertComposerRow();
  await thinking.press('Enter');
  await choices.getByRole('option', {name:'medium',exact:true}).waitFor();
  await assertFits(header, width);
  await assertFits(choices, width);
  await assertFits(statusBar, width);
  await page.keyboard.press('ArrowDown');
  assert.equal(await choices.getByRole('option', {name:'high',exact:true}).evaluate(el => el === document.activeElement), true);
  await Promise.all([
    page.waitForResponse(response => new URL(response.url()).pathname === '/api/command'),
    page.keyboard.press('Enter'),
  ]);
  await choices.waitFor({state:'hidden'});
  assert.deepEqual(commandTexts, ['/thinking','/thinking','/thinking high']);
  await page.evaluate(() => window.fixtureEvents.receive({
    kind:'thinking', sequence:2, sessionId:'chat', thinkingLevel:'high', contextPercent:24,
  }));
  await thinking.filter({hasText:/high/}).waitFor();
  assert.equal(await input.inputValue(), draft);

  await page.evaluate(() => window.fixtureEvents.receive({
    kind:'streaming', sequence:3, sessionId:'chat', value:true, runId:'fixture-run', canSteer:true,
  }));
  const steer = page.locator('#steer');
  const stop = page.locator('#stopReply');
  await steer.waitFor();
  const [steerBox, stopBox] = await Promise.all([steer.boundingBox(), stop.boundingBox()]);
  assert.ok(steerBox.x + steerBox.width <= stopBox.x && stopBox.x + stopBox.width <= width);
  assert.equal(centerY(steerBox), centerY(stopBox));
  assert.equal(await steer.isEnabled(), true);
  assert.equal(await input.inputValue(), draft);
  await assertFits(toolbar, width);
  await page.evaluate(() => window.fixtureEvents.receive({kind:'streaming',sequence:4,sessionId:'chat',value:false}));
  await stop.waitFor({state:'hidden'});
  await input.fill('/thinking');
  await activate(send);
  await choices.getByRole('option', {name:'high',exact:true}).waitFor();
  await page.keyboard.press('Escape');
  assert.equal(await input.evaluate(el => el === document.activeElement), true);
  if (width === 320) {
    await activate(page.locator('#nav'));
    const sidebarLogout = page.locator('.sidebar-account').getByRole('button', {name:'退出站点', exact:true});
    await activate(sidebarLogout);
    const confirm = page.getByRole('dialog', {name:'退出站点？', exact:true});
    await activate(confirm.getByRole('button', {name:'取消', exact:true}));
    await confirm.waitFor({state:'hidden'});
    assert.equal(await sidebarLogout.evaluate(button => button === document.activeElement), true);
  }
});
}

async function checkChatPaging(t, viewport) {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({viewport});
  page.setDefaultTimeout(12000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await installChatEvents(page);
  const shell = (await readFile(new URL('index.html', publicDir), 'utf8'))
    .replace(/<link\b[^>]*href="\/vendor\/[^>]+>\s*/g, '');
  const message = (role, entryId, text) => ({role, entryId, timestamp:Date.now(), content:[{type:'text',text}]});
  const older = message('user','older','Earlier message');
  const olderAnswer = message('assistant','older-answer',Array(72).fill('An earlier line of conversation history.').join('\n'));
  const first = message('user','first',Array(72).fill('A line of conversation history that can wrap on a narrow screen.').join('\n'));
  const answer = message('assistant','answer','**Saved answer** with $x^2$');
  const base = {sessionId:'chat',workspaceId:'workspace',model:'fixture-model',modelProvider:'fixture',streaming:false,serverEpoch:'fixture'};
  let snapshot = {...base, sequence:2, messages:[first,answer], history:{hasMore:true,before:'first'}};
  let archiveAfterLatest = false;
  const allowPrompt = Promise.withResolvers();
  t.after(() => allowPrompt.resolve());
  await page.route(`${origin}/**`, async route => {
    const url = new URL(route.request().url()), path = url.pathname;
    if (path === '/') return route.fulfill({contentType:'text/html',body:shell});
    if (path === '/api/state') {
      if (url.searchParams.has('readingIndex')) {
        return route.fulfill({json:{sessionId:base.sessionId, reading:{count:3, first:older.entryId,
          entries:[older, first, snapshot.messages.find(item => item.entryId === 'new')].map(item => ({id:item.entryId, text:item.content[0].text.split('\n')[0]})),
        }}});
      }
      if (url.searchParams.get('readingTarget') === older.entryId || url.searchParams.get('from') === older.entryId) {
        return route.fulfill({json:{...snapshot, messages:[older,olderAnswer],
          history:{hasMore:false, before:older.entryId, after:first.entryId}}});
      }
      if (url.searchParams.has('before')) return route.fulfill({json:{...base,messages:[older,olderAnswer]}});
      if (archiveAfterLatest && url.searchParams.get('readingTarget') === 'latest') {
        const latest = snapshot;
        snapshot = {...snapshot, archived:true};
        return route.fulfill({json:latest});
      }
      return route.fulfill({json:snapshot});
    }
    if (path === '/api/prompt') {
      await allowPrompt.promise;
      return route.fulfill({json:{ok:true, status:'received'}});
    }
    const api = {
      '/api/dirs':{dirs:[{id:'workspace',dir:'/workspace',label:'Workspace',current:true,sessions:[]}],suggestions:[]},
      '/api/models':{models:[],current:base.model,currentProvider:base.modelProvider},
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
  await page.getByRole('button', {name:'加载更早的消息',exact:true}).click();
  await page.getByText('Earlier message', {exact:true}).waitFor();
  assert.deepEqual(await rows.evaluateAll(elements => elements.map(el => el.dataset.entryId)), ['older','older-answer','first','answer']);
  const anchor = await page.locator('#chat').evaluate(chat => {
    const row = chat.querySelector('[data-entry-id="older"]');
    chat.dispatchEvent(new KeyboardEvent('keydown', {key:'Home'}));
    chat.scrollTop = row.offsetTop + 5;
    chat.dispatchEvent(new Event('scroll'));
    return JSON.parse(sessionStorage.getItem('pi-chat-position:chat'));
  });
  assert.equal(anchor.entryId, 'older');
  assert.equal(anchor.bottom, false);
  const stateRequests = [];
  const trackState = request => {
    const url = new URL(request.url());
    if (url.pathname === '/api/state') stateRequests.push(url.searchParams);
  };
  page.on('request', trackState);
  await page.reload({waitUntil:'domcontentloaded',timeout:30000});
  await page.waitForFunction(offset => {
    const chat = document.querySelector('#chat'), row = chat?.querySelector('[data-entry-id="older"]');
    return row && Math.abs(chat.scrollTop - row.offsetTop - offset) <= 2;
  }, anchor.offset);
  page.off('request', trackState);
  assert.deepEqual(stateRequests.map(params => params.get('from')), ['older']);
  assert.deepEqual(await rows.evaluateAll(elements => elements.map(el => el.dataset.entryId)), ['older','older-answer']);
  await page.getByRole('button', {name:'加载较新的消息',exact:true}).click();
  await page.locator('.msg[data-entry-id=answer]').waitFor();
  assert.deepEqual(await rows.evaluateAll(elements => elements.map(el => el.dataset.entryId)), ['older','older-answer','first','answer']);
  await page.locator('#chat').evaluate(chat => {
    chat.dispatchEvent(new KeyboardEvent('keydown', {key:'ArrowDown'}));
    chat.scrollTop = chat.querySelector('[data-entry-id="first"]').offsetTop + 5;
    chat.dispatchEvent(new Event('scroll'));
  });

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
  const user = {...message('user','new','New question'), requestId:sent.requestId};
  const reply = message('assistant','reply','New reply');
  snapshot = {...base,sequence:7,messages:[first,answer,user,reply]};
  await page.evaluate(({sessionId, requestId, user, reply}) => {
    for (const event of [
      {kind:'streaming',sequence:3,value:true,runId:'fixture-run'},
      {kind:'user',sequence:4,message:{content:user.content[0].text,timestamp:user.timestamp,entryId:user.entryId,requestId}},
      {kind:'event',sequence:5,event:{type:'message_end',entryId:reply.entryId,message:reply}},
      {kind:'streaming',sequence:6,value:false,runId:null},
      {kind:'done',sequence:7},
    ]) window.fixtureEvents.receive({...event,sessionId});
  }, {sessionId:base.sessionId,requestId:sent.requestId,user,reply});
  await page.locator('#stream .assistant .part').filter({hasText:'New reply'}).waitFor();
  for (const entryId of ['new', 'reply']) {
    const branch = page.locator(`#stream .msg[data-entry-id="${entryId}"] .fork`);
    assert.equal(await branch.count(), 1);
    assert.equal(await branch.isEnabled(), true);
  }
  assert.equal(await page.locator('#stream .msg.user .body').filter({hasText:'New question'}).count(), 1);
  assert.equal(await rows.count(), 6);
  assert.equal(await page.locator('#send').evaluate(button => button.classList.contains('stop')), false);

  const refresh = () => page.waitForResponse(response => new URL(response.url()).pathname === '/api/state');
  await page.locator('.msg[data-entry-id=first]').evaluate(row => { row.dataset.firstReconnectProbe = 'replace'; });
  let response = refresh();
  await page.evaluate(() => window.fixtureEvents.reconnect());
  await response;
  await page.waitForFunction(() => !document.querySelector('[data-first-reconnect-probe]'));
  await page.locator('.msg[data-entry-id=reply]').waitFor();
  await page.locator('.msg[data-entry-id=reply]').evaluate(row => { row.dataset.unchangedProbe = 'keep'; });
  response = refresh();
  await page.evaluate(() => window.fixtureEvents.reconnect());
  await response;
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  assert.equal(await page.locator('.msg[data-entry-id=reply]').getAttribute('data-unchanged-probe'), 'keep');
  assert.equal(await rows.count(), 4);

  snapshot = {...snapshot, reading:{count:3, first:older.entryId}};
  await page.evaluate(() => window.fixtureEvents.reconnect());
  await page.locator('#input').fill('Keep this draft while reading');
  await page.getByRole('button', {name:'3 次提问', exact:true}).click();
  await page.getByRole('dialog', {name:'提问目录'}).getByRole('button', {name:'Earlier message', exact:true}).click();
  await page.locator('.msg[data-entry-id=answer]').waitFor({state:'detached'});
  assert.equal(await page.locator('#input').inputValue(), 'Keep this draft while reading');
  const savedUsage = await page.locator('#total').textContent();
  const stopped = {...message('assistant','stopped',''), content:[], stopReason:'aborted',
    usage:{input:120,output:0,totalTokens:120,cost:{total:0}}};
  snapshot = {...snapshot, sequence:8, messages:[...snapshot.messages, message('user','last-user','Another question'), stopped],
    historyUsage:{input:120,output:0,cacheRead:0,cacheWrite:0,total:120,cost:0,calls:1,priced:1}};
  await page.evaluate(stopped => window.fixtureEvents.receive({sessionId:'chat', sequence:8, kind:'event',
    event:{type:'message_end', entryId:stopped.entryId, message:stopped}}), stopped);
  assert.notEqual(await page.locator('#total').textContent(), savedUsage);
  assert.equal(await page.locator('.msg[data-entry-id=stopped]').count(), 0);
  archiveAfterLatest = true;
  await page.evaluate(() => {
    // Reconnect as soon as the latest page renders, before its next animation frame.
    const observer = new MutationObserver(() => {
      if (!document.querySelector('.msg[data-entry-id=stopped]')) return;
      observer.disconnect();
      window.fixtureEvents.reconnect();
    });
    observer.observe(document.querySelector('#stream'), {subtree:true, childList:true});
  });
  await page.getByRole('button', {name:'回到底部', exact:true}).click();
  const stoppedReply = page.locator('.msg[data-entry-id=stopped]');
  await stoppedReply.waitFor();
  assert.match(await stoppedReply.locator('.body').textContent(), /已中止|已停止/);
  assert.equal(await page.locator('#input').inputValue(), 'Keep this draft while reading');

  await page.locator('.composer').waitFor({state:'hidden'});
  const archivedIds = await rows.evaluateAll(elements => elements.map(element => element.dataset.entryId));
  assert.deepEqual(archivedIds, ['first','answer','new','reply','last-user','stopped']);
  assert.deepEqual(errors, []);
}

for (const wide of [false, true]) test(`session tree previews in the main chat on ${wide ? 'desktop' : 'mobile'}`, {timeout:20000}, async t => {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const viewport = wide ? {width:1250,height:820} : {width:320,height:640};
  const page = await browser.newPage({viewport, isMobile:!wide, hasTouch:!wide, reducedMotion:'reduce'});
  page.setDefaultTimeout(5000);
  await installChatEvents(page);
  const sessionId = 'tree-chat', model = {id:'tree-model', provider:'fixture'};
  const question = {id:'question-id', parent:null, role:'user', text:'问题'};
  const original = {id:'original-id', parent:question.id, role:'assistant', text:'旧回复'};
  const next = {id:'other-id', parent:question.id, role:'assistant', text:'另一条回复'};
  const entries = [question, original, next];
  let current = original, archived = false, sequence = 1;
  const writes = [];
  const image = {type:'image', mimeType:'image/png', data:'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAOjtW2sAAAAASUVORK5CYII='};
  const decorate = entry => ({...entry, entryId:entry.id, content:[{type:'text', text:entry.text},
    ...(entry === question ? [image] : []), ...(entry === next ? [{type:'toolCall', id:'preview-tool', name:'read', arguments:{path:'notes.txt'}}] : [])], timestamp:Date.now()});
  await page.route(`${origin}/**`, async route => {
    const {pathname, searchParams} = new URL(route.request().url());
    if (pathname === '/') return route.fulfill({contentType:'text/html', path:fileURLToPath(new URL('index.html', publicDir))});
    if (pathname === '/api/tree' && route.request().method() === 'GET') {
      const base = {sessionId, leafId:current.id, currentId:current.id, serverEpoch:'tree-epoch', busy:false, archived};
      return route.fulfill({json:{...base,
        nodes:entries.map(entry => ({...entry, active:entry === question || entry === current})),
      }});
    }
    if (pathname === '/api/tree' || pathname === '/api/retry') {
      const payload = route.request().postDataJSON();
      writes.push({pathname, payload});
      if (payload.sessionId !== sessionId || payload.leafId !== current.id || payload.serverEpoch !== 'tree-epoch') {
        return route.fulfill({status:409,json:{error:'Expired branch'}});
      }
      if (pathname === '/api/tree') current = entries.find(entry => entry.id === payload.entryId);
      else {
        current = {id:'new-answer', parent:question.id, role:'assistant', text:'重新生成的回复'};
        entries.push(current);
      }
      sequence++;
      return route.fulfill({json:{ok:true}});
    }
    if (pathname === '/api/command') {
      const payload = route.request().postDataJSON();
      writes.push({pathname, payload});
      return route.fulfill({json:{command:'tree', open:'tree'}});
    }
    if (pathname === '/api/prompt') {
      const payload = route.request().postDataJSON();
      writes.push({pathname, payload});
      const parent = entries.find(entry => entry.id === payload.branchLeafId);
      if (!parent || payload.serverEpoch !== 'tree-epoch') return route.fulfill({status:409,json:{error:'Expired branch'}});
      current = {id:'continued', parent:parent.id, role:'user', text:payload.message};
      entries.push(current);
      sequence++;
      return route.fulfill({json:{ok:true, requestId:payload.requestId, status:'accepted'}});
    }
    if (pathname === '/api/sessions' && searchParams.has('q')) {
      return route.fulfill({json:{titles:[], messages:[{id:sessionId, workspaceId, entryId:next.id, title:'会话', snippet:next.text}]}});
    }
    const selected = entries.find(entry => entry.id === (searchParams.get('viewLeafId') || searchParams.get('entryId')));
    const path = [];
    for (let node = selected || current; node; node = entries.find(entry => entry.id === node.parent)) path.unshift(node);
    const data = {
      '/api/state': {sessionId, workspaceId, archived, model:model.id, modelProvider:model.provider, treeLeafId:current.id,
        streaming:false, serverEpoch:'tree-epoch', sequence, history:{hasMore:false}, messages:path.map(decorate),
        ...(selected ? {preview:true, viewLeafId:selected.id} : {}),
        toolResults:path.includes(next) ? [{entryId:'preview-tool-result', toolCallId:'preview-tool', content:[{type:'text',text:'The tool result'}]}] : []},
      '/api/dirs': {current:workspaceId, dirs:[{id:workspaceId,dir:cwd,label:'PiWeb',current:true,sessions:[]}]},
      '/api/models': {models:[model],current:model.id,currentProvider:model.provider},
      '/api/commands': {commands:[{name:'tree', source:'builtin', description:'查看分支树'}]},
    };
    if (pathname.startsWith('/api/')) return route.fulfill({json:data[pathname] || {}});
    return fulfillAsset(route, pathname);
  });
  await page.goto(origin);
  const input = page.locator('#input');
  await page.locator('#stream .msg[data-entry-id=original-id]').waitFor();
  await input.fill('现有草稿');
  const trigger = page.getByRole('button', {name:'会话分支',exact:true});
  const dialog = page.getByRole('complementary', {name:'会话分支',exact:true});
  const close = dialog.getByRole('button', {name:'关闭会话分支',exact:true});
  await trigger.click();
  await dialog.getByText('当前', {exact:true}).waitFor();
  await assertFits(dialog, viewport.width);
  if (wide) {
    const separator = dialog.getByRole('separator');
    const previous = Number(await separator.getAttribute('aria-valuenow'));
    await separator.press('ArrowLeft');
    assert.ok(Number(await separator.getAttribute('aria-valuenow')) > previous);
    await dialog.getByRole('button', {name:/旧回复/}).press('ArrowDown');
  } else await dialog.getByRole('button', {name:/另一条回复/}).click();
  await page.locator('#stream .msg[data-entry-id=other-id]').waitFor();
  assert.equal(await page.locator('#stream .msg[data-entry-id=original-id]').count(), 0);
  assert.equal(await page.locator('#stream .msg[data-entry-id=question-id] img').count(), 1);
  assert.equal(await page.locator('#stream .tool-call code').filter({hasText:'The tool result'}).count(), 1);
  assert.equal(writes.length, 0);
  assert.equal(await input.inputValue(), '现有草稿');
  assert.equal(await dialog.isVisible(), true);
  await close.click();
  await page.getByRole('button', {name:'返回当前',exact:true}).click();
  await page.locator('#stream .msg[data-entry-id=original-id]').waitFor();
  assert.equal(await input.inputValue(), '现有草稿');
  await page.locator('#stream').getByRole('button', {name:'重新生成回复',exact:true}).click();
  await page.locator('#stream .msg[data-entry-id=new-answer]').waitFor();
  assert.equal(await input.inputValue(), '现有草稿');
  assert.deepEqual(writes.map(({pathname,payload}) => [pathname,payload.entryId]), [['/api/retry',original.id]]);
  if (wide) {
    await trigger.click();
    await dialog.getByRole('button', {name:/重新生成的回复/, pressed:true}).waitFor();
  }
  await page.locator('#globalSearch').click();
  const search = page.getByRole('combobox', {name:'全局搜索'});
  await search.fill(next.text);
  await page.getByRole('option', {name:/另一条回复/}).click();
  await page.locator('#stream .msg[data-entry-id=other-id]').waitFor();
  if (wide) await dialog.getByRole('button', {name:/另一条回复/, pressed:true}).waitFor();
  assert.equal(writes.length, 1);
  await page.locator('#send').click();
  await page.locator('#stream .msg[data-entry-id=continued]').waitFor();
  assert.equal(writes.at(-1).payload.branchLeafId, next.id);
  assert.equal(writes.at(-1).payload.message, '现有草稿');
  if (wide) await close.click();
  await input.fill('/tree');
  await page.locator('#send').click();
  await dialog.getByText('当前', {exact:true}).waitFor();
  await page.keyboard.press('Escape');
  await dialog.waitFor({state:'hidden'});
  archived = true;
  sequence++;
  await page.evaluate(() => window.fixtureEvents.reconnect());
  await input.waitFor({state:'hidden'});
  await trigger.click();
  await dialog.getByText('已归档 · 只读').waitFor();
  const continueButton = dialog.locator('.tree-continue');
  assert.equal(await continueButton.textContent(), '从此继续');
  assert.equal(await continueButton.isDisabled(), true);
  assert.equal(await continueButton.isVisible(), false);
  assert.equal(await dialog.getByRole('button', {name:'重新生成回复',exact:true}).count(), 0);
  assert.equal(await page.locator('#stream').getByRole('button', {name:'重新生成回复',exact:true}).count(), 0);
});
