import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const button = (root, name) => root.getByRole('button', { name, exact: true });

async function openHistory(page) {
  const settings = page.locator('#workspace');
  await settings.evaluate(n => n.scrollIntoView({ block: 'center', behavior: 'instant' }));
  await button(settings, '数据与隐私').click();
  await button(settings, '管理').click();
  const dialog = settings.getByRole('dialog', { name: '已归档对话', exact: true });
  await dialog.waitFor();
  return dialog;
}

// Serve only the static preview, including its actual fonts. No running app or workspace required.
async function openPreview(page, theme) {
  await page.setViewportSize({ width: 1440, height: 920 });
  await page.route('**/*', route => {
    const { pathname } = new URL(route.request().url());
    if (!/^\/(ui-preview[.-]|ui\/|vendor\/fonts\/)/.test(pathname)) return route.abort();
    return route.fulfill({ path: fileURLToPath(new URL('../public' + pathname, import.meta.url)) });
  });
  await page.goto('http://preview.test/ui-preview.html#workspace');
  if (theme === '深色') await page.locator('#themeSwitch').getByRole('radio', { name: theme }).click();
  await page.evaluate(() => document.fonts.ready);
}

async function checkControls(root) {
  const controls = await root.locator(
    ':is(.ui-btn, .ui-icon-btn, .ui-input, input:not([type=checkbox],[type=radio],[type=file]), ' +
    'select, .ui-select-trigger, .ui-nav-item, .ui-segmented, .ui-model-pill > button, .ui-menu-item):visible'
  ).evaluateAll(nodes => nodes.map(node => {
    const { width, height } = node.getBoundingClientRect();
    return {
      name: node.className + ' ' + (node.innerText || node.ariaLabel || node.placeholder || ''),
      width, height,
      action: node.matches('.ui-btn:not(.pv-side-new)'),
      icon: node.matches('.ui-icon-btn'),
      micro: node.matches('.ui-input-action, .ui-search-clear, .pv-code-copy, .pv-sess-acts .ui-icon-btn, .pv-msg-actions .ui-icon-btn'),
      svg: node.querySelector('svg')?.getBoundingClientRect().width,
      overflow: node.scrollWidth - node.clientWidth,
    };
  }));
  assert.ok(controls.length, '应有可见控件');
  for (const c of controls) {
    assert.equal(c.height, c.micro ? 28 : 32, c.name);
    if (c.action) {
      assert.equal(c.width, 124, c.name);
      assert.equal(c.overflow, 0, c.name);
      if (c.svg) assert.equal(c.svg, 16, c.name);
    }
    if (c.icon) {
      assert.equal(c.width, c.height, c.name);
      assert.equal(c.svg, c.micro ? 16 : 18, c.name);
    }
  }
}

// Flex boxes can be centered even when the font baseline puts the visible glyphs too high.
async function checkInk(control, hasIcon = false) {
  const { x, y, width, height } = await control.boundingBox();
  const png = await control.page().screenshot({
    clip: { x: Math.round(x), y: Math.round(y), width, height }, animations: 'disabled',
  });
  const gaps = await control.evaluate(async (node, base64) => {
    const image = new Image();
    image.src = 'data:image/png;base64,' + base64;
    await image.decode();
    const ctx = document.createElement('canvas').getContext('2d');
    ctx.drawImage(image, 0, 0);
    const { width, height } = image;
    const pixels = ctx.getImageData(0, 0, width, height).data;
    const green = (x, y) => pixels[4 * (y * width + x) + 1];
    const bg = green(width / 2, 3);
    const fg = Number(getComputedStyle(node).color.split(',')[1]);
    return [...node.querySelectorAll('.ui-btn-label, svg')].map(part => {
      const rect = part.getBoundingClientRect();
      const left = Math.round(rect.x) - Math.round(node.getBoundingClientRect().x);
      let top = height, bottom = height;
      for (let y = 3; y < height - 3; y++) {
        for (let x = left; x < left + rect.width; x++) {
          if ((green(x, y) - bg) / (fg - bg) > 0.17) {
            top = Math.min(top, y);
            bottom = Math.min(bottom, height - 1 - y);
          }
        }
      }
      return { part: part.tagName, top, bottom };
    });
  }, png.toString('base64'));
  assert.deepEqual(gaps.map(gap => gap.part), hasIcon ? ['svg', 'SPAN'] : ['SPAN']);
  for (const { part, top, bottom } of gaps) {
    assert.ok(top < height && Math.abs(top - bottom) <= 1,
      `${await control.innerText()} ${part} 上下留白 ${top}/${bottom}px`);
  }
}

for (const theme of ['浅色', '深色']) {
  test(`桌面预览 · ${theme} · 控件尺寸、对齐与字形居中`, async t => {
    const browser = await chromium.launch();
    t.after(() => browser.close());
    const page = await browser.newPage({ viewport: { width: 1440, height: 920 } });
    page.setDefaultTimeout(5000);
    await openPreview(page, theme);
    const settings = page.locator('#workspace');
    const click = name => button(settings, name).click();
    const checkHeader = async title => {
      const head = settings.locator('.ui-modal-head');
      assert.equal(await head.innerText(), title);
      assert.equal(await head.locator('.ui-dot, .ui-status').count(), 0);
      assert.equal(await settings.getByRole('dialog', { name: title, exact: true }).count(), 1);
    };
    await checkControls(page);
    assert.equal(await page.getByRole('heading', { name: '七、登录' }).count(), 0);
    const main = page.locator('#mainPreview');
    await main.evaluate(el => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
    await main.getByRole('radio', { name: '生成与异常' }).click();
    assert.equal(await main.locator('.pv-chat-top .ui-dot').count(), 0);
    await main.getByRole('radio', { name: '空态首页' }).click();
    await button(main, '退出站点').click();
    assert.equal(await page.getByRole('alertdialog').getAttribute('aria-label'), '退出站点？');
    await button(page.getByRole('alertdialog'), '退出站点').click();
    assert.match(await page.locator('.ui-toast').innerText(), /已退出站点/);
    assert.equal(await button(main, '切换工作区').count(), 0);
    const idle = main.locator('.pv-sess').first();
    await idle.hover();
    await button(idle, '更多操作').click();
    const menu = page.locator('.ui-menu');
    await menu.getByRole('option').first().waitFor();
    await checkControls(main);
    await checkControls(menu);
    await page.keyboard.press('Escape');
    await main.locator('.ui-model-btn').click();
    await menu.locator('input').fill('DeepSeek');
    await checkControls(menu);
    await page.keyboard.press('Escape');
    await click('编辑');
    await checkHeader('项目提示词');
    await click('返回');
    await click('管理');
    await checkHeader('扩展与技能');
    await settings.evaluate(el => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
    await page.mouse.move(0, 0);
    await checkControls(settings);
    const reload = button(settings, '重新加载');
    const remove = button(settings, '卸载');
    assert.equal((await reload.boundingBox()).x, (await remove.boundingBox()).x);
    await checkInk(reload, true);
    await checkInk(remove);
    await remove.click();
    const dialog = page.getByRole('alertdialog');
    await checkControls(dialog);
    await button(dialog, '取消').click();
    await click('返回');
    await click('账户与常规');
    await click('更换');
    await checkControls(settings);
    for (const name of ['外观', '安全与登录', '高级']) {
      await click(name);
      await checkControls(settings);
    }
    await click('模型与服务商');
    await checkControls(settings);
    await button(settings.locator('.ui-row').filter({ hasText: 'Anthropic' }), '管理').click();
    await checkHeader('Anthropic');
    await click('取消授权');
    assert.equal(await dialog.getAttribute('aria-label'), '取消 Anthropic 的授权？');
    await checkControls(dialog);
    await button(dialog, '保留授权').click();
    await click('重新授权');
    await checkHeader('Anthropic 授权');
    await click('取消');
    await checkHeader('Anthropic');
    const group = settings.locator('.ui-section-actions:visible').filter({ hasText: '刷新模型' });
    assert.equal((await group.boundingBox()).width, 256);
    await click('刷新模型');
    await checkControls(settings);
    await settings.getByRole('radio', { name: 'API Key' }).click();
    await checkControls(settings);
    const rows = settings.locator('.ui-kv-row:visible');
    assert.equal(await rows.count(), 1);
    await click('添加一行');
    assert.equal(await rows.count(), 2);
    await checkControls(settings);
    await settings.getByRole('radio', { name: 'OAuth 账号' }).click();
    await click('取消授权');
    await button(dialog, '取消授权').click();
    assert.equal(await page.locator('.ui-toast').last().innerText(), '已取消 Anthropic 的授权');
    await click('添加服务商');
    await button(settings, '配置 Anthropic').waitFor();
    const providers = settings.locator('.ui-row:visible');
    assert.equal(await providers.locator('.ui-icon-btn svg').count(), await providers.count());
    assert.equal(await providers.locator('.ui-btn').count(), 0);
    await checkControls(settings);
    await click('配置 Custom');
    await checkHeader('自定义兼容接口');
    await click('返回');
    await click('配置 OpenAI');
    await checkHeader('OpenAI');
    await settings.getByRole('radio', { name: 'OAuth 账号' }).click();
    await button(settings, '前往授权').waitFor();
    await checkControls(settings);
  });
}

async function openConversation(t) {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({ colorScheme: 'light' });
  page.setDefaultTimeout(4000);
  await openPreview(page, '浅色');
  const main = page.locator('#mainPreview');
  await main.evaluate(el => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
  await main.getByRole('radio', { name: '对话流' }).click();
  const body = main.locator('.pv-chat-body');
  const draft = main.locator('.pv-composer textarea');
  const rows = main.locator('.pv-side .pv-sess-title');
  return { page, main, body, draft, rows };
}

test('多轮消息各自保留操作按钮，替换和取消引用不影响文字、附件或阅读位置', async t => {
  const { page, main, body, draft, rows } = await openConversation(t);
  const labels = await body.locator('.pv-msg-actions').evaluateAll(groups =>
    groups.map(group => [...group.children].map(button => button.ariaLabel)));
  assert.deepEqual(labels, Array(3).fill([
    ['复制提问', '引用提问', '编辑提问', '从此提问创建分支'],
    ['复制回复', '引用回复', '重置', '分支'],
  ]).flat());
  await checkControls(main);
  const quote = main.getByRole('group', { name: '引用消息' });
  await draft.fill('保留文字');
  await button(body, '引用提问').last().click();
  assert.equal(await quote.innerText(), await body.locator('.pv-msg-user').last().innerText());
  assert.ok(await draft.evaluate(el => el === document.activeElement));
  await draft.evaluate(el => {
    const dataTransfer = new DataTransfer();
    dataTransfer.items.add(new File(['sample'], 'sample.txt'));
    el.dispatchEvent(new DragEvent('drop', { bubbles: true, dataTransfer }));
  });
  await page.waitForFunction(() => {
    const el = document.querySelector('.pv-chat-body');
    return el.scrollHeight - el.scrollTop - el.clientHeight <= 1;
  });
  assert.equal((await quote.boundingBox()).width, (await main.locator('.pv-composer').boundingBox()).width);
  await button(body, '引用回复').first().click();
  assert.match(await quote.innerText(), /^已经更新默认监听配置/);
  assert.ok(await quote.locator('.t-body').evaluate(el => el.scrollWidth > el.clientWidth));
  const position = await body.evaluate(el => el.scrollTop);
  await button(main, '取消引用').click();
  assert.equal(await body.evaluate(el => el.scrollTop), position);
  assert.ok(await quote.isHidden());
  assert.equal(await draft.inputValue(), '保留文字');
  assert.ok(await button(main, '移除 sample.txt').isVisible());
  await button(body, '引用提问').last().click();
  await rows.last().click();
  assert.ok(await quote.isHidden());
  await rows.first().click();
  assert.ok(await quote.isVisible());
});

test('原地编辑提问支持取消、Esc 和多行修改，分支仅带入前文和所选问题', async t => {
  const { page, main, body, draft, rows } = await openConversation(t);
  const original = await rows.first().innerText();
  const questions = body.locator('.pv-msg-user');
  const initial = await questions.allInnerTexts();
  const edit = button(body, '编辑提问');
  const input = body.getByRole('textbox', { name: '编辑提问' });
  const send = button(body, '发送');
  const fork = button(body, '从此提问创建分支');
  await draft.fill('原对话草稿');
  const scroll = await body.evaluate(el => el.scrollTop);
  await edit.nth(1).click();
  assert.equal(await input.inputValue(), initial[1]);
  assert.ok(await send.isDisabled());
  await checkControls(body);
  const area = await input.boundingBox();
  assert.equal((await send.boundingBox()).y - area.y - area.height, 20);
  await input.fill('取消这次修改');
  await input.press('Escape');
  assert.equal(await body.evaluate(el => el.scrollTop), scroll);
  await edit.last().click();
  await input.fill('  ');
  assert.ok(await send.isDisabled());
  await button(body, '取消').click();
  assert.deepEqual(await questions.allInnerTexts(), initial);
  const changed = '能从另一台电脑访问吗？\n暂时不要修改配置。';
  await edit.last().click();
  await input.fill(changed);
  await send.click();
  assert.equal(await rows.count(), 3);
  assert.equal(await questions.last().innerText(), changed);
  await fork.last().click();
  assert.equal(await rows.count(), 4);
  assert.deepEqual(await questions.allInnerTexts(), initial.slice(0, 2));
  assert.equal(await body.locator('.pv-msg-ai').count(), 2);
  assert.equal(await draft.inputValue(), changed);
  assert.ok(await draft.evaluate(el => el === document.activeElement && el.scrollHeight === el.clientHeight));
  await draft.fill('分支草稿');
  await edit.last().click();
  await input.fill('仅改分支');
  await send.click();
  await button(main.locator('.pv-side'), original).click();
  assert.equal(await draft.inputValue(), '原对话草稿');
  assert.equal(await questions.nth(1).innerText(), initial[1]);
  await rows.first().click();
  assert.equal(await draft.inputValue(), '分支草稿');
  await fork.first().click();
  assert.equal(await questions.count(), 0);
  assert.equal(await draft.inputValue(), initial[0]);
  const search = page.locator('#globalSearchPreview');
  await search.locator('input').fill('仅改分支');
  const hit = search.locator('.ui-search-item-title').filter({ hasText: '仅改分支' });
  assert.equal(await hit.count(), 1);
  await hit.click();
  assert.equal(await questions.last().innerText(), '仅改分支');
  assert.equal(await draft.inputValue(), '分支草稿');
});

test('编辑提问后全局搜索不再显示旧提问', async t => {
  const { page, body } = await openConversation(t);
  const old = await body.locator('.pv-msg-user').first().innerText();
  const changed = '把本地端口改成 5610。';
  await button(body, '编辑提问').first().click();
  await body.getByRole('textbox', { name: '编辑提问' }).fill(changed);
  await button(body, '发送').click();
  const search = page.locator('#globalSearchPreview');
  await search.locator('input').fill(old);
  assert.equal(await search.getByText(old, { exact: true }).count(), 0);
  await search.locator('input').fill(changed);
  await search.getByText(changed, { exact: true }).click();
  assert.equal(await body.locator('.pv-msg-user').first().innerText(), changed);
  assert.equal(await body.evaluate(el => el.scrollTop), 0);
});

test('附件预览与输入框共用图片和文件菜单，支持多选、放大和移除', async t => {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1440, height: 920 }, colorScheme: 'light' });
  page.setDefaultTimeout(4000);
  await openPreview(page, '浅色');
  const gallery = page.locator('#componentsPreview');
  const composer = page.locator('#mainPreview .pv-composer');
  const sample = await gallery.locator('.ui-attachment-thumb img').screenshot();
  await composer.evaluate(node => node.scrollIntoView({ block: 'center', behavior: 'instant' }));
  const before = await composer.boundingBox();
  const list = composer.locator('.ui-attachments');
  assert.ok(await list.isHidden());
  const choose = async (name, files) => {
    await button(composer, '添加附件').click();
    const menu = page.locator('.ui-menu');
    assert.deepEqual(await menu.getByRole('option').allInnerTexts(), ['图片', '文件']);
    const [chooser] = await Promise.all([
      page.waitForEvent('filechooser'), menu.getByRole('option', { name }).click(),
    ]);
    assert.ok(chooser.isMultiple());
    assert.equal(await chooser.element().getAttribute('accept'), name === '图片' ? 'image/*' : '');
    await chooser.setFiles(files);
  };
  await choose('图片', [{ name: '样例.png', mimeType: 'image/png', buffer: sample }]);
  assert.ok(await composer.locator('textarea').evaluate(node => node === document.activeElement));
  const thumb = button(list, '放大 样例.png');
  await thumb.click();
  const viewer = page.getByRole('dialog', { name: '样例.png' });
  await viewer.locator('img').evaluate(img => img.decode());
  assert.ok((await viewer.boundingBox()).width > (await thumb.boundingBox()).width);
  await page.keyboard.press('Escape');
  await viewer.waitFor({ state: 'detached' });
  assert.ok(await thumb.evaluate(node => node === document.activeElement));
  await choose('文件', ['说明.md', '很长的文件名仍要显示扩展名.txt'].map(name => ({
    name, mimeType: 'text/plain', buffer: Buffer.alloc(1024),
  })));
  assert.equal(await list.locator('.ui-attachment').count(), 3);
  assert.equal(await list.getByText('1 KB', { exact: true }).count(), 2);
  assert.equal((await list.boundingBox()).height, 56);
  assert.equal((await composer.boundingBox()).x, before.x);
  const right = async locator => locator.evaluate(node => Math.round(node.getBoundingClientRect().right));
  assert.equal(await right(list.locator('.ui-attachment').last()), await right(composer.locator('textarea')));
  for (const name of ['说明.md', '样例.png', '很长的文件名仍要显示扩展名.txt']) {
    await button(list, '移除 ' + name).click();
  }
  assert.ok(await list.isHidden());
  assert.equal((await composer.boundingBox()).height, before.height);
  assert.equal(await gallery.locator('.ui-attachment').count(), 3);
  const add = button(gallery, '添加附件');
  await add.evaluate(n => n.scrollIntoView({ block: 'center', behavior: 'instant' }));
  await add.click();
  const [picker] = await Promise.all([
    page.waitForEvent('filechooser'), page.locator('.ui-menu').getByRole('option', { name: '文件' }).click(),
  ]);
  await picker.setFiles(['一', '二', '三'].map(name => ({
    name: name + '.txt', mimeType: 'text/plain', buffer: Buffer.from(name),
  })));
  const demo = await gallery.locator('.ui-attachments').boundingBox();
  assert.equal(demo.height, 120);
  assert.equal((await add.boundingBox()).x - (demo.x + demo.width), 8);
});

test('粘贴图片与拖入文件只影响当前对话，普通文字仍可粘贴，归档只读', async t => {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1440, height: 920 }, colorScheme: 'light' });
  page.setDefaultTimeout(4000);
  await openPreview(page, '浅色');
  const main = page.locator('#mainPreview');
  const pane = main.locator('.pv-chat-pane');
  const composer = main.locator('.pv-composer');
  const input = composer.locator('textarea');
  const rows = main.locator('.pv-sess-title');
  const bar = composer.locator('.pv-composer-bar');
  await rows.first().click();
  const initial = await bar.boundingBox();
  await input.fill('草稿');
  const paste = await input.evaluate(node => {
    const clipboardData = new DataTransfer();
    const send = () => node.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData }));
    clipboardData.setData('text/plain', '保留普通粘贴');
    const text = send();
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="120" height="60"/>';
    clipboardData.items.add(new File([svg], '截图.svg', { type: 'image/svg+xml' }));
    return [text, send()];
  });
  assert.deepEqual(paste, [true, false]);
  await button(main, '放大 截图.svg').waitFor();
  assert.equal(await input.inputValue(), '草稿');
  const dataTransfer = await page.evaluateHandle(() => {
    const data = new DataTransfer();
    for (let i = 1; i <= 6; i++) data.items.add(new File(['样例'], i + '.txt'));
    return data;
  });
  await pane.dispatchEvent('dragover', { dataTransfer });
  assert.ok(await composer.evaluate(node => node.classList.contains('dragover')));
  await pane.dispatchEvent('drop', { dataTransfer });
  const list = composer.locator('.ui-attachments');
  assert.equal(await list.locator('.ui-attachment').count(), 7);
  assert.ok(await list.evaluate(node => node.scrollHeight > node.clientHeight && node.scrollWidth === node.clientWidth));
  assert.deepEqual(await bar.boundingBox(), initial);
  await rows.last().click();
  assert.ok(await list.isHidden());
  await rows.first().click();
  assert.equal(await list.locator('.ui-attachment').count(), 7);
  await button(main, '发送').click();
  assert.ok(await list.isHidden());
  await pane.dispatchEvent('drop', { dataTransfer });
  await button(main, '停止').click();
  assert.equal(await list.locator('.ui-attachment').count(), 6);
  const history = await openHistory(page);
  await history.locator('.pv-history-list .pv-sess').first().click();
  await pane.dispatchEvent('drop', { dataTransfer });
  assert.ok(await composer.isHidden());
  assert.equal(await list.locator('.ui-attachment').count(), 0);
});

async function checkPanelSpacing(panel, { fits = false } = {}) {
  const spacing = await panel.evaluate(node => {
    const rect = el => el.getBoundingClientRect();
    const children = el => [...el.children].filter(n => n.getClientRects().length);
    const blocks = children(node);
    const between = (a, b) => rect(b).top - rect(a).bottom;
    const first = blocks[0];
    const result = {
      left: rect(first).left - rect(node).left, right: rect(node).right - rect(first).right,
      top: rect(first).top - rect(node).top + node.scrollTop,
      sections: [], headings: [], actions: [], overflow: node.scrollHeight - node.clientHeight,
    };
    for (const [i, block] of blocks.entries()) {
      if (block.matches('.ui-actions')) result.actions.push(between(blocks[i-1], block));
      if (!block.matches('.ui-section')) continue;
      if (i) result.sections.push(between(blocks[i-1], block));
      const [heading, content] = children(block);
      if (!content || !heading.matches('.ui-section-head,.ui-section-title')) continue;
      const start = content.matches('.ui-row,.ui-kv-row,.ui-empty') ? children(content) : [content];
      result.headings.push(Math.min(...start.map(n => between(heading, n))));
    }
    return result;
  });
  assert.equal(spacing.left, 32);
  assert.equal(spacing.right, 32);
  assert.equal(spacing.top, 24);
  for (const gap of spacing.headings) assert.equal(gap, 16);
  for (const gap of spacing.sections) assert.equal(gap, 24);
  for (const gap of spacing.actions) assert.equal(gap, 20);
  if (fits) assert.equal(spacing.overflow, 0, '默认短表单不应产生无意义的滚动');
}

test('项目与系统提示词保留留白，折叠不留空行，保存后按作用域恢复', async t => {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  page.setDefaultTimeout(4000);
  await openPreview(page, '浅色');
  const settings = page.locator('#workspace');
  const click = name => button(settings, name).click();
  const body = settings.locator('.ui-modal-subpage-body:visible');
  const output = body.getByRole('region', { name: '提示词预览' });
  await click('编辑');
  await checkPanelSpacing(body, { fits: true });
  const bounds = await body.boundingBox();
  const project = body.getByLabel('项目指令', { exact: true });
  await project.fill('<b>测试</b>');
  const parent = body.getByRole('checkbox', { name: /上级目录/ });
  await parent.press('Space');
  await checkPanelSpacing(body);
  assert.deepEqual(await body.boundingBox(), bounds);
  assert.match(await output.innerText(), /<b>测试<\/b>[\s\S]*保留英文标识符/);
  assert.equal(await output.locator('b').count(), 0);
  await parent.press('Space');
  await checkPanelSpacing(body, { fits: true });
  assert.doesNotMatch(await output.innerText(), /保留英文标识符/);
  await click('保存');
  await click('模型与服务商');
  await click('编辑');
  await checkPanelSpacing(body, { fits: true });
  const system = body.getByLabel('系统指令', { exact: true });
  await system.fill('系统示例');
  await click('保存');
  await click('工作区');
  await click('编辑');
  assert.equal(await project.inputValue(), '<b>测试</b>');
  await click('返回');
  await click('切换');
  await body.getByText('Sandbox', { exact: true }).click();
  await click('编辑');
  assert.notEqual(await project.inputValue(), '<b>测试</b>');
  await click('返回');
  await click('模型与服务商');
  await click('编辑');
  assert.equal(await system.inputValue(), '系统示例');
  await click('返回');
  await click('添加服务商');
  await click('配置 Custom');
  await checkPanelSpacing(body, { fits: true });
});

test('会话设置不重复标题，工具和提示词独立保存，取消离开不丢草稿', async t => {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  page.setDefaultTimeout(4000);
  await openPreview(page, '浅色');
  const main = page.locator('#mainPreview');
  const rows = main.locator('.pv-sess');
  const dialog = page.getByRole('dialog', { name: '会话设置' });
  const prompt = dialog.getByLabel('会话提示词', { exact: true });
  const tool = dialog.getByRole('checkbox', { name: 'grep', exact: true });
  const open = async row => {
    await row.hover();
    await button(row, '更多操作').click();
    await page.getByRole('option', { name: '会话设置', exact: true }).click();
  };
  await main.evaluate(el => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
  await open(rows.first());
  assert.equal(await dialog.locator('.ui-modal-head').innerText(), '会话设置');
  assert.equal(await dialog.locator('.ui-row-desc').count(), 10);
  assert.equal(await dialog.locator('.ui-row-switch :checked').count(), 4);
  await checkPanelSpacing(dialog.locator('.ui-modal-subpage-body'));
  await checkControls(dialog);
  await prompt.fill('只核对当前对话');
  await tool.press('Space');
  await page.keyboard.press('Escape');
  const discard = page.getByRole('alertdialog');
  await button(discard, '继续编辑').click();
  assert.equal(await prompt.inputValue(), '只核对当前对话');
  assert.ok(await tool.isChecked());
  await button(dialog, '保存').click();
  await open(rows.last());
  assert.equal(await prompt.inputValue(), '');
  assert.ok(!await tool.isChecked());
  await button(dialog, '取消').click();
  await open(rows.first());
  assert.equal(await prompt.inputValue(), '只核对当前对话');
  assert.ok(await tool.isChecked());
  await tool.press('Space');
  await button(dialog, '关闭会话设置').click();
  await button(discard, '放弃更改').click();
  await open(rows.first());
  assert.ok(await tool.isChecked());
  await page.keyboard.press('Escape');
  assert.equal(await dialog.count(), 0);
});

test('压缩只显示全局提示，菜单与指令共用停止按钮，切换对话保留各自状态', async t => {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  page.setDefaultTimeout(4000);
  await openPreview(page, '浅色');
  const main = page.locator('#mainPreview');
  const rows = main.locator('.pv-sess');
  const composer = main.locator('.pv-composer');
  const input = composer.locator('textarea');
  const toast = page.locator('.ui-toast').last();
  await main.evaluate(el => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
  await rows.first().hover();
  await button(rows.first(), '更多操作').click();
  await page.getByRole('option', { name: '压缩上下文', exact: true }).click();
  assert.equal(await toast.innerText(), '正在压缩上下文');
  assert.doesNotMatch(await composer.innerText(), /压缩/);
  assert.equal(await rows.first().getByRole('img', { name: '压缩中' }).count(), 1);
  await rows.last().locator('.pv-sess-title').click();
  assert.ok(await button(main, '发送').isVisible());
  await input.fill('/compact 只保留结论');
  await input.press('Enter');
  assert.equal(await input.inputValue(), '');
  assert.equal(await main.getByRole('img', { name: '压缩中' }).count(), 2);
  await button(main, '停止压缩').click();
  assert.equal(await toast.innerText(), '已停止压缩');
  await rows.first().locator('.pv-sess-title').click();
  assert.ok(await button(main, '停止压缩').isVisible());
  await page.locator('.ui-toast').getByText('上下文已压缩', { exact: true }).waitFor({ timeout: 7500 });
  assert.ok(await button(main, '发送').isVisible());
  assert.equal(await main.getByRole('img', { name: '压缩中' }).count(), 0);
});

test('从搜索到数据与隐私，导入只用文件名且仅在当前工作区出现', async t => {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  page.setDefaultTimeout(4000);
  await openPreview(page, '浅色');
  await page.keyboard.press('Control+k');
  const search = page.locator('.ui-backdrop input');
  await search.fill('导入对话');
  await search.press('Enter');
  const settings = page.locator('#workspace');
  const choose = button(settings, '选择文件');
  const [picker] = await Promise.all([page.waitForEvent('filechooser'), choose.click()]);
  await picker.setFiles({ name: '一条对话.jsonl', mimeType: 'application/x-ndjson', buffer: Buffer.from('不应展示的正文') });
  const main = page.locator('#mainPreview');
  const imported = button(main, '一条对话');
  await imported.click();
  assert.equal(await main.locator('.pv-chat-top-left').innerText(), '一条对话');
  assert.doesNotMatch(await main.innerText(), /不应展示的正文/);
  await button(settings, '工作区').click();
  await button(settings, '切换').click();
  await settings.getByText('Sandbox', { exact: true }).click();
  assert.equal(await imported.count(), 0);
});

test('侧栏固定显示当前工作区，头像和用户名与设置同步', async t => {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  page.setDefaultTimeout(4000);
  await openPreview(page, '浅色');
  const side = page.locator('.pv-side');
  const settings = page.locator('#workspace');
  const head = side.locator('.pv-side-head');
  const foot = side.locator('.pv-side-foot');
  assert.equal(await head.innerText(), 'Studio');
  assert.equal(await head.locator('button').count(), 1);
  assert.deepEqual(await foot.locator('button').evaluateAll(nodes => nodes.map(n => [n.ariaLabel, n.innerText])),
    [['系统设置', ''], ['退出站点', '']]);
  const workspace = settings.getByLabel('工作区名称');
  const longName = '工作区名称'.repeat(10);
  await workspace.fill(longName);
  await workspace.press('Enter');
  assert.equal(await head.innerText(), longName);
  await button(side, '系统设置').click();
  await button(settings, '账户与常规').click();
  const display = settings.locator('.ui-row').filter({ hasText: '显示名称' }).locator('input');
  await display.fill('花叶');
  await display.blur();
  assert.equal(await foot.locator('.pv-avatar').innerText(), '花');
  assert.match(await foot.innerText(), /花叶/);
  await button(settings, '更换').click();
  assert.equal(await foot.locator('.pv-avatar.photo').count(), 1);
  await button(settings, '清除').click();
  assert.equal(await foot.locator('.pv-avatar.photo').count(), 0);
  await button(side, '收起侧栏').click();
  await button(page.locator('#mainPreview'), '展开侧栏').click();
  assert.equal(await head.innerText(), longName);
});

test('路径输入框完整显示 p、g、j 等字母的下伸笔画', async t => {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  await openPreview(page, '浅色');
  const settings = page.locator('#workspace');
  await button(settings, '切换').click();
  const input = settings.getByLabel('工作区路径');
  await input.fill('D:/Projects/PpGgJj');
  const png = await input.screenshot({ animations: 'disabled', caret: 'hide' });
  const { visible, expected } = await input.evaluate(async (el, base64) => {
    const img = new Image();
    img.src = 'data:image/png;base64,' + base64;
    await img.decode();
    const canvas = document.createElement('canvas');
    canvas.width = img.width;
    canvas.height = img.height;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(img, 0, 0);
    const style = getComputedStyle(el);
    ctx.font = style.font;
    const text = ctx.measureText(el.value);
    // 只取文字区域，排除边框。用同一字体的完整字形作参照。
    const x = parseFloat(style.borderLeftWidth) + parseFloat(style.paddingLeft);
    const { data, width, height } = ctx.getImageData(x, 3, Math.ceil(text.width), img.height - 6);
    const rows = [];
    for (let y = 0; y < height; y++) {
      for (let i = 0; i < width; i++) {
        if (data[(y * width + i) * 4 + 1] < 220) {
          rows.push(y);
          break;
        }
      }
    }
    return {
      visible: rows.at(-1) - rows[0] + 1,
      expected: text.actualBoundingBoxAscent + text.actualBoundingBoxDescent,
    };
  }, png.toString('base64'));
  assert.ok(visible >= expected, `字形应高 ${expected}px，输入框内只显示了 ${visible}px`);
});

test('工作区切换使用整窗子页，输入路径不写入收藏，切换后同步侧栏、会话和搜索', async t => {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  page.setDefaultTimeout(4000);
  await openPreview(page, '浅色');
  const settings = page.locator('#workspace');
  const side = page.locator('.pv-side');
  const section = settings.locator('.ui-section-head').filter({ hasText: '当前工作区' });
  const open = () => button(section, '切换').click();
  const sub = settings.getByRole('dialog', { name: '切换工作区' });
  const path = sub.getByRole('textbox', { name: '工作区路径' });
  const go = button(sub, '切换');
  const current = sub.locator('.ui-search-item[aria-current="true"]');
  const query = page.locator('#globalSearchPreview input');
  const hits = page.locator('#globalSearchPreview .ui-search-item-title');
  await query.fill('梳理登录');
  assert.ok(await hits.count());
  await open();
  assert.ok(await sub.isVisible());
  assert.equal(await settings.locator('.ui-modal-rail:visible').count(), 0);
  assert.ok(await go.isDisabled());
  assert.equal(await current.count(), 1);
  assert.equal(await current.innerText(), 'Studio\nD:/Projects/Studio');
  assert.ok(await current.locator('.ui-icon:last-child svg').isVisible());
  await checkControls(sub);
  await path.fill('D:/临时目录/草稿');
  assert.ok(await go.evaluate(el => el.classList.contains('danger')));
  await button(sub, '返回').click();
  assert.equal(await settings.getByLabel('工作区名称').inputValue(), 'Studio');
  await open();
  await path.fill('D:/临时目录/草稿');
  await go.click();
  assert.equal(await settings.getByLabel('工作区目录').innerText(), 'D:/临时目录/草稿');
  assert.equal(await side.locator('.pv-side-name').innerText(), '草稿');
  assert.equal(await side.locator('.pv-sess').count(), 0);
  assert.equal(await hits.count(), 0);
  await open();
  assert.equal(await current.count(), 0);
  assert.equal(await sub.locator('.ui-modal-subpage-body').getByText('D:/临时目录/草稿', { exact: true }).count(), 0);
  await sub.getByText('D:/Projects/Sandbox', { exact: true }).click();
  assert.equal(await side.locator('.pv-side-name').innerText(), 'Sandbox');
  assert.equal(await side.locator('.pv-sess').count(), 2);
  await open();
  assert.equal(await current.locator('.ui-search-item-title').innerText(), 'Sandbox');
  await sub.getByText('Studio', { exact: true }).click();
  assert.equal(await side.locator('.pv-sess').count(), 3);
  assert.ok(await hits.count());
});

test('常用工作区支持单独收藏、去重、一键切换和取消收藏', async t => {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  page.setDefaultTimeout(4000);
  await openPreview(page, '浅色');
  const settings = page.locator('#workspace');
  const sub = settings.getByRole('dialog', { name: '切换工作区' });
  const path = sub.getByLabel('工作区路径');
  const open = () => button(settings, '切换').click();
  const dir = 'D:\\Projects\\项目 A';
  await page.keyboard.press('Control+k');
  const search = page.locator('.ui-backdrop input');
  await search.fill('常用工作区');
  await search.press('Enter');
  await path.fill(dir);
  await button(sub, '收藏').click();
  assert.equal(await page.locator('.pv-side-name').innerText(), 'Studio');
  await path.fill('D:/Projects/项目 A/');
  assert.ok(await button(sub, '已收藏').isDisabled());
  await button(sub, '返回').click();
  await open();
  await sub.getByText(dir, { exact: true }).click();
  assert.equal(await settings.getByLabel('工作区目录').innerText(), dir);
  const name = settings.getByLabel('工作区名称');
  await name.fill('新名称');
  await name.press('Enter');
  await open();
  assert.ok(await sub.getByText('新名称', { exact: true }).isVisible());
  await button(sub, '取消收藏 新名称').click();
  assert.equal(await sub.locator('.ui-modal-subpage-body').getByText(dir, { exact: true }).count(), 0);
  await button(sub, '取消收藏 Studio').click();
  await button(sub, '取消收藏 Sandbox').click();
  assert.ok(await sub.getByText('暂无常用工作区').isVisible());
  const longDir = 'D:/Projects/' + 'long-directory/'.repeat(12) + '长路径';
  await path.fill(longDir);
  await button(sub, '收藏').click();
  const body = sub.locator('.ui-modal-subpage-body');
  assert.equal(await body.evaluate(el => el.scrollWidth - el.clientWidth), 0);
  await button(sub, '取消收藏 长路径').click();
  await path.fill('/tmp/新目录');
  await path.press('Enter');
  assert.equal(await name.inputValue(), '新目录');
  await open();
  assert.ok(await sub.getByText('暂无常用工作区').isVisible());
});

test('未读点对齐标题，转圈和更多操作整行居中，打开对话才清除未读', async t => {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  page.setDefaultTimeout(4000);
  await openPreview(page, '浅色');
  const side = page.locator('.pv-side');
  const first = side.locator('.pv-sess').first();
  const dot = first.locator('.ui-dot.accent');
  const more = button(first, '更多操作');
  const title = first.locator('.pv-sess-title');
  await side.scrollIntoViewIfNeeded();
  const before = await title.boundingBox();
  const center = node => node.evaluate(n => {
    const b = n.getBoundingClientRect();
    return [b.x + b.width / 2, b.y + b.height / 2];
  });
  const position = await center(dot);
  assert.ok(Math.abs(position[1] - (await center(title))[1]) < 0.1, '未读点应与标题行居中对齐');
  const running = side.locator('.pv-sess').filter({ has: page.locator('.ui-spinner') });
  const spinnerCenter = await center(running.locator('.ui-spinner'));
  assert.ok(Math.abs(spinnerCenter[1] - (await center(running))[1]) < 0.1, '转圈应在整行居中');
  assert.ok(Math.abs(spinnerCenter[0] - position[0]) < 0.1, '转圈和未读点应在同一列');
  await first.hover();
  const moreCenter = await center(more);
  assert.equal(moreCenter[0], position[0]);
  assert.ok(Math.abs(moreCenter[1] - (await center(first))[1]) < 0.1, '更多操作应在整行居中');
  assert.equal(await dot.isVisible(), false);
  assert.deepEqual(await title.boundingBox(), before);
  await more.click();
  await page.keyboard.press('Escape');
  await page.mouse.move(0, 0);
  assert.ok(await dot.isVisible());
  await first.hover();
  await more.click();
  const menu = page.locator('.ui-menu');
  await menu.getByRole('option').first().hover();
  await page.keyboard.press('Escape');
  assert.ok(await dot.isVisible());
  await first.hover();
  await more.click();
  const choose = name => menu.getByRole('option', { name, exact: true }).click();
  await choose('收藏');
  assert.equal(await side.locator('.pv-side-group').first().innerText(), '收藏');
  await first.hover();
  await more.click();
  await choose('取消收藏');
  await page.mouse.move(0, 0);
  assert.ok(await dot.isVisible());
  await first.hover();
  await more.click();
  await choose('重命名');
  const input = side.getByLabel('对话名称');
  await input.fill('登录配置检查');
  await input.press('Enter');
  assert.equal(await title.innerText(), '登录配置检查');
  await page.mouse.move(0, 0);
  assert.ok(await dot.isVisible());
  await page.keyboard.press('Control+k');
  const search = page.locator('.ui-backdrop input');
  await search.fill('登录配置检查');
  await search.press('Enter');
  assert.equal(await dot.count(), 0);
  assert.equal(await page.locator('.pv-chat-top').innerText(), '登录配置检查');
});

test('收藏和最近只保留分组名，已归档对话从数据与隐私或搜索进入', async t => {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  page.setDefaultTimeout(4000);
  await openPreview(page, '浅色');
  const side = page.locator('.pv-side');
  await side.scrollIntoViewIfNeeded();
  const headers = side.locator('.pv-side-group');
  const row = side.locator('.pv-sess').filter({ hasText: '整理极简组件库' });
  const change = async name => {
    await row.hover();
    await button(row, '更多操作').click();
    await page.getByRole('option', { name, exact: true }).click();
  };
  async function checkHeader(labels) {
    assert.deepEqual(await headers.allInnerTexts(), labels);
    assert.equal(await headers.getByRole('button').count(), 0);
    await checkControls(side);
  }
  await checkHeader(['最近']);
  await change('收藏');
  await checkHeader(['收藏', '最近']);
  await change('取消收藏');
  await checkHeader(['最近']);

  await button(side, '系统设置').click();
  const settings = page.locator('#workspace');
  await button(settings, '数据与隐私').click();
  const content = settings.locator('.ui-settings-content');
  assert.equal(await content.innerText(), '已归档对话\n管理\n导入对话\n选择文件');
  const manage = button(content, '管理');
  assert.equal((await manage.boundingBox()).y - (await content.boundingBox()).y, 24);
  await page.keyboard.press('Control+k');
  const search = page.locator('.ui-backdrop .ui-search-modal');
  await search.locator('input').fill('已归档对话');
  await search.getByText('已归档对话', { exact: true }).click();
  const history = settings.getByRole('dialog', { name: '已归档对话' });
  await history.waitFor();
  assert.deepEqual(await history.locator('.ui-modal-head button').evaluateAll(nodes => nodes.map(n => n.ariaLabel)),
    ['返回', '关闭系统设置']);
  await button(history, '返回').click();
  assert.ok(await manage.isVisible());
});

test('重命名只编辑原位标题，时间、未读点和相邻对话不移动', async t => {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  page.setDefaultTimeout(4000);
  await openPreview(page, '浅色');
  const side = page.locator('.pv-side');
  const rows = side.locator('.pv-sess');
  const row = rows.first();
  const title = row.locator('.pv-sess-title');
  const editor = row.getByLabel('对话名称');
  const rename = async () => {
    await row.hover();
    await button(row, '更多操作').click();
    await page.getByRole('option', { name: '重命名' }).click();
    await page.mouse.move(0, 0);
  };
  const layout = () => Promise.all([row, row.locator('.pv-sess-time'), row.locator('.ui-dot'), rows.nth(1)]
    .map(node => node.boundingBox()));
  const appearance = node => node.evaluate(n => {
    const style = getComputedStyle(n);
    return [style.font, style.color, style.padding, style.backgroundColor, style.borderWidth, style.boxShadow];
  });
  await side.scrollIntoViewIfNeeded();
  const original = await title.innerText();
  const titleBox = await title.boundingBox();
  const titleStyle = await appearance(title);
  const before = await layout();
  await rename();
  assert.deepEqual(await editor.boundingBox(), titleBox);
  assert.deepEqual(await appearance(editor), titleStyle);
  assert.deepEqual(await layout(), before);
  assert.equal(await editor.evaluate(n => n.value.slice(n.selectionStart, n.selectionEnd)), original);
  await editor.fill('');
  assert.deepEqual(await layout(), before);
  await editor.fill('临时名称');
  await editor.press('Escape');
  assert.equal(await title.innerText(), original);
  await row.click();
  await rename();
  const longTitle = '这是一条非常长的对话标题'.repeat(4);
  await editor.fill(longTitle);
  assert.deepEqual(await editor.boundingBox(), titleBox);
  await editor.blur();
  assert.equal(await title.innerText(), longTitle);
  assert.equal(await page.locator('.pv-chat-top').innerText(), longTitle);
});

test('对话菜单分组平铺，每项有图标，五种格式均可直接导出预览', async t => {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  page.setDefaultTimeout(4000);
  await openPreview(page, '浅色');
  const row = page.locator('.pv-side .pv-sess').filter({ hasText: '梳理登录与配置文件设计' });
  const menu = page.locator('.ui-menu');
  const open = async () => {
    await row.hover();
    await button(row, '更多操作').click();
  };
  const choose = name => menu.getByRole('option', { name, exact: true }).click();
  const formats = ['Markdown', 'JSON', 'HTML', 'JSONL', 'PDF'];
  const exports = formats.map(format => '导出 ' + format);
  async function checkItems(expected) {
    const items = await menu.locator('.ui-menu-list > *').evaluateAll(nodes => nodes.map(node => {
      if (node.classList.contains('ui-divider')) return node.offsetHeight === 1 ? '—' : '分隔线高度异常';
      const icon = node.querySelector('.ui-icon');
      const svg = icon?.querySelector('svg');
      return svg?.childElementCount && svg.getBoundingClientRect().width === 16 &&
        getComputedStyle(icon).opacity === '1' ? node.innerText : '缺少图标';
    }));
    assert.deepEqual(items, expected);
    assert.ok(await menu.locator('.ui-menu-list').evaluate(n => n.scrollHeight === n.clientHeight));
  }
  await open();
  await checkItems(['重命名', '收藏', '会话设置', '压缩上下文', '—', ...exports, '—', '归档', '删除对话']);
  for (const format of formats) {
    await choose('导出 ' + format);
    assert.equal(await menu.count(), 0);
    assert.equal(await page.locator('.ui-toast').innerText(), '导出预览 · ' + format);
    await open();
  }
  await choose('归档');
  assert.equal(await row.count(), 0);
  const history = await openHistory(page);
  const archived = history.locator('.pv-history-list .pv-sess').filter({ hasText: '梳理登录与配置文件设计' });
  await button(history, '选择').click();
  await archived.click();
  await button(history, '导出').click();
  await checkItems(exports);
  await page.keyboard.press('Escape');
  assert.ok(await archived.getByRole('checkbox').isChecked());
  await button(history, '取消归档').click();
  assert.equal(await archived.count(), 0);
  await page.keyboard.press('Escape');
  await open();
  await choose('删除对话');
  await button(page.getByRole('alertdialog'), '取消').click();
  assert.equal(await row.count(), 1);
});

test('历史管理只列出当前工作区的归档对话，查看只读，恢复后保留收藏', async t => {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  page.setDefaultTimeout(4000);
  await openPreview(page, '浅色');
  const side = page.locator('.pv-side');
  const main = page.locator('#mainPreview');
  const settings = page.locator('#workspace');
  const name = '梳理登录与配置文件设计';
  const row = side.locator('.pv-sess').filter({ hasText: name });
  for (const action of ['收藏', '归档']) {
    await row.hover();
    await button(row, '更多操作').click();
    await page.getByRole('option', { name: action, exact: true }).click();
  }
  assert.deepEqual(await side.locator('.pv-side-group').allInnerTexts(), ['最近']);
  const dialog = await openHistory(page);
  assert.equal(await dialog.locator('.ui-modal-rail:visible').count(), 0);
  const archived = dialog.locator('.pv-history-list .pv-sess').filter({ hasText: name });
  await archived.getByText(name).click();
  assert.equal(await dialog.count(), 0);
  assert.equal(await main.locator('.pv-chat-top').innerText(), name);
  assert.ok(await main.locator('.pv-composer').isHidden());
  assert.equal(await button(main, '重置').count(), 0);
  assert.deepEqual(await main.locator('.pv-msg-actions button:visible').evaluateAll(nodes => nodes.map(n => n.ariaLabel)),
    Array(3).fill(['复制提问', '复制回复']).flat());
  await openHistory(page);
  await button(dialog, '选择').click();
  await archived.click();
  await button(dialog, '取消归档').click();
  assert.equal(await archived.count(), 0);
  await button(dialog, '返回').click();
  assert.ok(await button(settings, '管理').evaluate(n => n === document.activeElement));
  assert.deepEqual(await side.locator('.pv-side-group').allInnerTexts(), ['收藏', '最近']);
  assert.equal(await row.locator('.pv-sess-title').getAttribute('aria-current'), 'true');
  assert.ok(await main.locator('.pv-composer').isVisible());
  assert.equal(await button(main, '重置').count(), 3);
  assert.equal(await button(main, '从此提问创建分支').count(), 3);

  await button(settings, '工作区').click();
  await button(settings, '切换').click();
  await settings.getByText('Sandbox', { exact: true }).click();
  await openHistory(page);
  assert.ok(await dialog.getByText('暂无已归档对话').isVisible());
  assert.equal(await dialog.getByRole('checkbox').count(), 0);
  assert.ok(await button(dialog, '选择').isHidden());
  assert.ok(await dialog.getByRole('searchbox').evaluate(n => n === document.activeElement));
  await page.keyboard.press('Escape');
  assert.equal(await dialog.count(), 0);
  await side.locator('.pv-sess').last().click();
  await button(main, '停止').click();
  for (let i = 0; i < 2; i++) {
    const first = side.locator('.pv-sess').first();
    await first.hover();
    await button(first, '更多操作').click();
    await page.getByRole('option', { name: '归档', exact: true }).click();
  }
  assert.equal(await side.locator('.pv-sess').count(), 0);
  assert.deepEqual(await side.locator('.pv-side-group').allInnerTexts(), ['最近']);
  await openHistory(page);
  assert.equal(await dialog.locator('.pv-history-list .pv-sess').count(), 2);
});

test('归档行与侧栏对话的高度、文字、留白和各状态外观一致', async t => {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  page.setDefaultTimeout(4000);
  await openPreview(page, '浅色');

  async function appearance(row) {
    return row.evaluate(async n => {
      const style = getComputedStyle(n);
      const box = n.getBoundingClientRect();
      await Promise.all(n.getAnimations().map(a => a.finished));
      const text = [...n.querySelector('.pv-sess-main').children].map(child => {
        const css = getComputedStyle(child);
        const rect = child.getBoundingClientRect();
        return [rect.top - box.top, rect.height, css.font, css.color];
      });
      return [box.height, style.padding, style.borderRadius, style.backgroundColor, text];
    });
  }
  const side = page.locator('.pv-side .pv-sess').first();
  await page.mouse.move(0, 0);
  const normal = await appearance(side);
  await side.hover();
  const hover = await appearance(side);
  await side.click();
  await page.mouse.move(0, 0);
  const active = await appearance(side);
  assert.notDeepEqual(active, normal);
  assert.notDeepEqual(hover, normal);

  const dialog = await openHistory(page);
  const row = dialog.locator('.pv-history-list .pv-sess').first();
  const mode = await button(dialog, '选择').boundingBox();
  const insets = () => row.evaluate(n => {
    const box = n.getBoundingClientRect();
    const title = n.querySelector('.pv-sess-title').getBoundingClientRect();
    return [title.left - box.left, box.right - title.right];
  });
  assert.deepEqual(await appearance(row), normal);
  assert.deepEqual(await insets(), [12, 12]);
  await row.hover();
  assert.deepEqual(await appearance(row), hover);
  await button(dialog, '选择').click();
  assert.deepEqual(await button(dialog, '取消选择').boundingBox(), mode);
  assert.deepEqual(await appearance(row), normal);
  assert.deepEqual(await insets(), [12 + 16 + 8, 12]);
  await row.locator('.pv-sess-time').click();
  assert.deepEqual(await appearance(row), active);
  await row.click({ position: { x: 4, y: 4 } });
  assert.deepEqual(await appearance(row), hover);
  assert.ok(!await row.getByRole('checkbox').isChecked());

  const gaps = await dialog.locator('.pv-history').evaluate(body => {
    const rect = selector => body.querySelector(selector).getBoundingClientRect();
    const panel = body.getBoundingClientRect();
    const search = rect('.ui-search');
    const list = rect('.pv-history-list');
    const first = rect('.pv-sess');
    const second = rect('.pv-sess + .pv-sess');
    const bar = rect('.ui-actions');
    const check = rect('.pv-sess input');
    const buttons = [...body.querySelectorAll('.ui-actions-group:last-child button')].map(n => n.getBoundingClientRect());
    return {
      panel: [search.top - panel.top, search.left - panel.left, panel.right - search.right, panel.bottom - bar.bottom],
      list: [list.top - search.bottom, first.top - list.top, second.top - first.bottom, bar.top - list.bottom],
      checkbox: [check.left - first.left, rect('.pv-sess-main').left - check.right],
      actions: [buttons[1].left - buttons[0].right, buttons[2].left - buttons[1].right, bar.right - buttons[2].right],
    };
  });
  assert.deepEqual(gaps, {
    panel: [24, 32, 32, 24], list: [12, 0, 4, 20], checkbox: [12, 8], actions: [8, 8, 0],
  });
});

test('归档浏览高亮跟随当前对话，切换对话不改动勾选', async t => {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  page.setDefaultTimeout(4000);
  await openPreview(page, '浅色');
  const dialog = await openHistory(page);
  const rows = dialog.locator('.pv-history-list .pv-sess');
  const active = dialog.locator('.pv-sess.active .pv-sess-title');
  const title = await rows.first().locator('.pv-sess-title').innerText();
  const side = page.locator('.pv-side .pv-sess').first();
  const openFromSearch = async () => {
    await page.keyboard.press('Control+k');
    const search = page.locator('.ui-backdrop .ui-search-modal input');
    await search.fill(title);
    await search.press('Enter');
    assert.equal(await page.locator('.pv-chat-top').innerText(), title);
  };

  await openFromSearch();
  assert.deepEqual(await active.allInnerTexts(), [title]);
  assert.equal(await rows.first().getAttribute('aria-current'), 'true');
  await side.click();
  assert.equal(await active.count(), 0);
  assert.equal(await rows.first().getAttribute('aria-current'), 'false');

  await button(dialog, '选择').click();
  await rows.nth(1).click();
  await openFromSearch();
  assert.equal(await rows.locator('input:checked').count(), 1);
  assert.ok(await rows.nth(1).getByRole('checkbox').isChecked());
  await button(dialog, '取消选择').click();
  assert.deepEqual(await active.allInnerTexts(), [title]);
});

test('归档全选只影响筛选结果，隐藏计数不挤动底栏，退出选择保留搜索', async t => {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  page.setDefaultTimeout(4000);
  await openPreview(page, '浅色');
  const dialog = await openHistory(page);
  const field = dialog.getByRole('searchbox');
  const all = dialog.getByRole('checkbox', { name: '全选当前列表' });
  const bar = dialog.locator('.ui-actions:visible');
  const rows = dialog.locator('.pv-history-list .pv-sess');
  const title = await rows.first().locator('.pv-sess-title').innerText();
  const total = await rows.count();
  await button(dialog, '选择').click();
  await all.check();
  await field.fill(title);
  assert.equal(await rows.filter({ visible: true }).count(), 1);
  assert.ok(await field.evaluate(n => n === document.activeElement));
  const checkBar = async () => {
    assert.equal((await bar.boundingBox()).height, 32, '底栏应保持单行，视口宽度 ' + page.viewportSize().width);
    assert.equal(await bar.evaluate(n => n.scrollWidth - n.clientWidth), 0);
  };
  await checkBar();
  await t.test('窄桌面归档底栏', async () => {
    for (const width of [1024, 900, 861]) {
      await page.setViewportSize({ width, height: 920 });
      await checkBar();
    }
    await page.setViewportSize({ width: 1440, height: 920 });
  });
  await all.uncheck();
  assert.equal(await rows.locator('input:checked').count(), total - 1);
  assert.equal(await bar.locator('.t-caption').innerText(), `已选 ${total - 1}（隐藏 ${total - 1}）`);
  await page.keyboard.press('Escape');
  assert.equal(await field.inputValue(), title);
  await button(dialog, '选择').click();
  assert.equal(await rows.locator('input:checked').count(), 0);
  await button(dialog, '取消选择').click();
  assert.equal(await field.inputValue(), title);
  await button(dialog, '清空').click();
  assert.equal(await rows.count(), total);
});

test('历史管理可多选、全选、取消归档，删除需确认且取消保留选择', async t => {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  page.setDefaultTimeout(4000);
  await openPreview(page, '浅色');
  const history = await openHistory(page);
  const rows = history.locator('.pv-history-list .pv-sess');
  const titles = await rows.locator('.pv-sess-title').allInnerTexts();
  assert.ok(titles.length >= 4);
  const all = history.getByRole('checkbox', { name: '全选当前列表' });
  const confirm = page.getByRole('alertdialog');
  await checkControls(history);
  assert.equal(await history.getByRole('checkbox').count(), 0);
  await button(history, '选择').click();
  for (const label of ['导出', '取消归档', '删除']) assert.ok(await button(history, label).isDisabled());
  await rows.first().getByRole('checkbox').check();
  assert.ok(await all.evaluate(n => n.indeterminate));
  await rows.nth(1).locator('.pv-sess-title').click();
  assert.equal(await history.locator('.ui-actions .t-caption').innerText(), '已选 2 项');
  assert.equal(await rows.getByRole('button').count(), 0);
  await button(history, '导出').click();
  await page.getByRole('option', { name: '导出 JSON', exact: true }).click();
  assert.equal(await page.locator('.ui-toast').innerText(), '导出预览 · JSON · 2 条对话');
  await checkControls(history);
  await button(history, '删除').click();
  assert.equal(await confirm.getAttribute('aria-label'), '删除 2 条对话？');
  await page.keyboard.press('Escape');
  assert.equal(await rows.locator('input:checked').count(), 2);
  assert.equal(await rows.count(), titles.length);
  await button(history, '删除').click();
  await button(confirm, '删除').click();
  assert.deepEqual(await rows.locator('.pv-sess-title').allInnerTexts(), titles.slice(2));
  await button(history, '选择').click();
  await all.check();
  assert.equal(await rows.locator('input:checked').count(), titles.length - 2);
  await all.uncheck();
  assert.equal(await rows.locator('input:checked').count(), 0);
  await all.check();
  await button(history, '取消归档').click();
  assert.ok(await history.getByText('暂无已归档对话').isVisible());
  await page.keyboard.press('Escape');
  const restored = await page.locator('.pv-side .pv-sess-title').allInnerTexts();
  for (const title of titles.slice(2)) assert.ok(restored.includes(title));
  for (const title of titles.slice(0, 2)) assert.ok(!restored.includes(title));
  await openHistory(page);
  assert.equal(await rows.count(), 0);
});

test('删除正在查看的归档对话会同步主页面、工作区数量和搜索结果', async t => {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  page.setDefaultTimeout(4000);
  await openPreview(page, '浅色');
  const settings = page.locator('#workspace');
  const totals = settings.locator('.ui-row').filter({ hasText: '会话数量' }).locator('.t-body');
  const count = Number(await totals.innerText());
  const history = await openHistory(page);
  const first = history.locator('.pv-history-list .pv-sess').first();
  const title = await first.locator('.pv-sess-title').innerText();
  await first.getByText(title).click();
  const search = page.locator('#globalSearchPreview');
  await search.locator('input').fill(title);
  await openHistory(page);
  await button(history, '选择').click();
  await first.click();
  await button(history, '删除').click();
  const confirm = page.getByRole('alertdialog');
  assert.ok((await confirm.innerText()).includes(title));
  await button(confirm, '取消').click();
  assert.ok(await button(history, '删除').evaluate(n => n === document.activeElement));
  await button(history, '删除').click();
  await button(confirm, '删除').click();
  assert.equal(await history.getByText(title).count(), 0);
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('.pv-chat-top').innerText(), '新对话');
  await button(settings, '工作区').click();
  assert.equal(Number(await totals.innerText()), count - 1);
  assert.equal(await search.getByText(title, { exact: true }).count(), 0);
});

test('并行回复互不影响，后台完成出现蓝点，前台完成或停止不标未读', async t => {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  page.setDefaultTimeout(4000);
  await page.clock.install();
  await openPreview(page, '浅色');
  const main = page.locator('#mainPreview');
  const rows = main.locator('.pv-sess');
  const busy = rows.nth(1);
  const other = rows.last();
  const spinners = rows.locator('.ui-spinner:visible');
  await busy.hover();
  assert.equal(await spinners.count(), 1);
  const stroke = await spinners.evaluate(n => getComputedStyle(n).borderTopColor);
  assert.match(stroke, /^rgb\((\d+), \1, \1\)$/, '运行中转圈使用灰色');
  assert.equal(await busy.locator('button[aria-label="更多操作"]:visible').count(), 0);
  await busy.click();
  await other.click();
  await button(main, '发送').click();
  assert.equal(await spinners.count(), 2);
  await page.clock.fastForward(15000);
  assert.equal(await spinners.count(), 0);
  assert.ok(await busy.locator('.ui-dot').isVisible());
  assert.equal(await other.locator('.ui-dot').count(), 0);
  await busy.click();
  assert.equal(await busy.locator('.ui-dot').count(), 0);
  await button(main, '发送').click();
  await button(main, '停止').click();
  await other.click();
  await page.clock.fastForward(15000);
  assert.equal(await busy.locator('.ui-dot, .ui-spinner').count(), 0);
});

test('搜索无匹配时只显示文字，保留输入框中的搜索图标和焦点', async t => {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  page.setDefaultTimeout(5000);
  await openPreview(page, '浅色');

  async function checkEmpty(root, message, expectedGap) {
    const field = root.locator('.ui-search:visible');
    const input = field.locator('input');
    await input.fill('不存在的关键词');
    const empty = root.locator('.ui-empty:visible');
    assert.equal(await empty.innerText(), message);
    assert.equal(await empty.locator('.ui-icon, svg').count(), 0);
    const gap = await empty.evaluate(n => {
      let previous = n.previousElementSibling;
      while (previous?.hidden) previous = previous.previousElementSibling;
      const edge = previous ? previous.getBoundingClientRect().bottom : n.parentElement.getBoundingClientRect().top;
      return n.firstElementChild.getBoundingClientRect().top - edge;
    });
    assert.equal(gap, expectedGap, message);
    assert.equal(await field.locator('.ui-search-icon svg').count(), 1);
    assert.ok(await input.evaluate(node => document.activeElement === node));
    await button(field, '清空').click();
    assert.equal(await empty.count(), 0);
  }

  await checkEmpty(await openHistory(page), '没有找到匹配结果', 12);
  await page.keyboard.press('Escape');
  await checkEmpty(page.locator('#globalSearchPreview'), '没有找到匹配结果', 24);
  await page.keyboard.press('Control+k');
  await checkEmpty(page.locator('.ui-backdrop .ui-search-modal'), '没有找到匹配结果', 24);
  await page.keyboard.press('Escape');
  const settings = page.locator('#workspace');
  await button(settings, '模型与服务商').click();
  await button(settings, '添加服务商').click();
  const names = settings.locator('.ui-modal-subpage-body:visible .ui-row-label');
  const providerSearch = settings.locator('.ui-modal-subpage-body:visible .ui-search input');
  assert.equal(await names.count(), 42);
  await providerSearch.fill('oPeNaI');
  assert.deepEqual(await names.allInnerTexts(), ['Custom', 'OpenAI', 'Azure OpenAI', 'OpenAI Codex']);
  await button(settings, '配置 OpenAI').click();
  await button(settings, '返回').click();
  assert.equal(await providerSearch.inputValue(), 'oPeNaI');
  await providerSearch.fill('无关关键词');
  assert.deepEqual(await names.allInnerTexts(), ['Custom']);
  await checkEmpty(settings, '未找到匹配服务商', 12);
  assert.equal(await names.count(), 42);
  await button(settings, '配置 OpenAI').click();
  await checkEmpty(settings, '无匹配模型', 16);
});

test('已添加的服务商统一显示启用的模型数，包含全部停用和放弃修改', async t => {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  page.setDefaultTimeout(5000);
  await openPreview(page, '浅色');
  const settings = page.locator('#workspace');
  const click = name => button(settings, name).click();
  const row = name => settings.locator('.ui-row:visible').filter({ hasText: name });
  const manage = name => button(row(name), '管理').click();
  const count = async (name, expected) => {
    assert.equal(await row(name).locator('.ui-row-desc').innerText(), `${expected} 个模型`);
  };

  await click('模型与服务商');
  await count('Anthropic', 2);
  await count('DeepSeek', 2);
  await manage('Anthropic');
  await row('Claude Haiku').locator('.ui-switch').click();
  await click('返回');
  await count('Anthropic', 3);

  await manage('DeepSeek');
  await row('DeepSeek R1').locator('.ui-switch').click();
  await click('返回');
  await button(page.getByRole('alertdialog'), '放弃更改').click();
  await count('DeepSeek', 2);
  await manage('DeepSeek');
  await row('DeepSeek R1').locator('.ui-switch').click();
  await click('保存配置');
  await count('DeepSeek', 1);
  await manage('DeepSeek');
  await row('DeepSeek V4.1 Flash').locator('.ui-switch').click();
  await click('保存配置');
  await count('DeepSeek', 0);
  await count('Anthropic', 3);
});

test('模型数值改回原值直接返回，跨页丢弃多层草稿只确认一次', async t => {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  page.setDefaultTimeout(4000);
  await openPreview(page, '浅色');
  const settings = page.locator('#workspace');
  const click = name => button(settings, name).click();
  const dialog = page.getByRole('alertdialog');
  const editor = settings.locator('.ui-modal-subpage-body:visible');
  await click('模型与服务商');
  await button(settings.locator('.ui-row:visible').filter({ hasText: 'DeepSeek' }), '管理').click();
  const configure = button(settings, '配置模型').first();
  await configure.click();
  await checkPanelSpacing(editor);
  for (const label of ['上下文窗口', '最大输出', '输入单价', '输出单价', '缓存读取', '缓存写入']) {
    const field = editor.getByLabel(label, { exact: true });
    const initial = await field.inputValue();
    await field.fill('15');
    await field.fill(initial);
  }
  await click('返回');
  assert.equal(await dialog.count(), 0);
  assert.equal(await settings.locator('.ui-modal-head').innerText(), 'DeepSeek');
  const header = editor.getByLabel('请求头值', { exact: true });
  await header.fill('保留草稿');
  await configure.click();
  const context = editor.getByLabel('上下文窗口', { exact: true });
  await context.fill('4096');
  await click('关闭系统设置');
  await button(dialog, '继续编辑').click();
  assert.equal(await context.inputValue(), '4096');
  await page.keyboard.press('Control+k');
  const query = page.locator('.ui-backdrop input');
  await query.fill('切换工作区');
  await query.press('Enter');
  await button(dialog, '放弃更改').click();
  await settings.getByRole('dialog', { name: '切换工作区' }).waitFor();
  assert.equal(await dialog.count(), 0);
});

test('自定义请求头随服务商编辑、校验和保存，模型编辑返回保留草稿', async t => {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  page.setDefaultTimeout(5000);
  await openPreview(page, '浅色');
  const settings = page.locator('#workspace');
  const click = name => button(settings, name).click();
  const manage = name => button(settings.locator('.ui-row:visible').filter({ hasText: name }), '管理').click();
  const keys = settings.getByLabel('请求头名称', { exact: true });
  const values = settings.getByLabel('请求头值', { exact: true });
  const pages = settings.locator('.ui-modal-subpage');
  const dialog = page.getByRole('alertdialog');

  await click('模型与服务商');
  await manage('DeepSeek');
  assert.deepEqual(await pages.locator('h4').allTextContents(), ['基础信息', '自定义请求头', '模型列表']);
  assert.equal(await keys.inputValue(), 'X-Title');
  await click('添加一行');
  assert.equal(await pages.count(), 1);
  await keys.last().fill(' X-Test ');
  await click('保存配置');
  assert.equal(await values.last().getAttribute('aria-invalid'), 'true');
  await values.last().fill(' example ');
  await click('添加模型');
  assert.equal(await pages.count(), 2);
  await click('返回');
  assert.equal(await values.last().inputValue(), ' example ');
  await click('返回');
  await button(dialog, '继续编辑').click();
  await click('保存配置');
  await manage('DeepSeek');
  assert.equal(await keys.last().inputValue(), 'X-Test');
  assert.equal(await values.last().inputValue(), 'example');
  await button(settings, '移除请求头').last().click();
  await click('移除请求头');
  assert.equal(await keys.inputValue(), '');
  await click('保存配置');
  await manage('DeepSeek');
  assert.equal(await keys.inputValue(), '');
  await click('添加一行');
  await click('返回');
  assert.equal(await dialog.count(), 0);

  await manage('Anthropic');
  await settings.getByRole('radio', { name: 'API Key' }).click();
  await values.fill('demo');
  await click('保存配置');
  assert.equal(await keys.getAttribute('aria-invalid'), 'true');
  await keys.fill('X-Client');
  await click('保存配置');
  await click('返回');
  await manage('Anthropic');
  assert.equal(await keys.inputValue(), 'X-Client');
  assert.equal(await values.inputValue(), 'demo');
  await click('断开连接');
  assert.equal(await dialog.getAttribute('aria-label'), '断开与 Anthropic 的连接？');
  await button(dialog, '取消').click();
  await settings.getByRole('radio', { name: 'OAuth 账号' }).click();
  await button(settings, '前往授权').waitFor();
  assert.equal(await button(settings, '取消授权').count(), 0);
});
