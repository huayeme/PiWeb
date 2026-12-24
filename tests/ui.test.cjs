// Node 20+，安装 playwright 和 Chromium 后运行：node --test tests/ui.test.cjs
// 已有 Chromium 可用 CHROMIUM_PATH 指定可执行文件。
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { chromium } = require('playwright');

let browser;
before(async () => { browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH }); });
after(async () => { await browser?.close(); });

// 用真实排版结果检查层级，而非只检查选择器或样式表内容。
async function typography(page, selector) {
  return page.locator(selector).first().evaluate(node => {
    const s = getComputedStyle(node);
    return { size: parseFloat(s.fontSize), weight: Number(s.fontWeight), color: s.color };
  });
}

async function checkHeading(page, selector, size) {
  const heading = await typography(page, selector);
  assert.equal(heading.size, size, selector);
  assert.equal(heading.weight, 600, selector);
}

// 测量实际图标和按钮的中心，避免分隔线或外层留白造成半像素偏移。
async function checkTopbar(page, selector, expectedButtons) {
  const bar = page.locator(selector);
  const rect = await bar.boundingBox();
  assert.equal(rect.height, 56, selector);
  const buttons = bar.locator('.ui-icon-btn:visible');
  assert.equal(await buttons.count(), expectedButtons, selector);
  for (const button of await buttons.all()) {
    const box = await button.boundingBox();
    const icon = await button.locator('svg').boundingBox();
    assert.deepEqual([box.width, box.height, icon.width, icon.height], [40, 40, 22, 22], selector);
    assert.equal(box.y + box.height / 2, rect.y + 28, selector);
    assert.equal(icon.y + icon.height / 2, rect.y + 28, selector);
    assert.equal(icon.x + icon.width / 2, box.x + box.width / 2, selector);
  }
}

async function checkGroup(page, heading, item) {
  const group = await typography(page, heading);
  const row = await typography(page, item);
  assert.ok(group.size < row.size, `${heading} ${group.size}px 应小于 ${item} ${row.size}px`);
  assert.notEqual(group.color, row.color, `${heading} 与选项颜色相同`);
}

// 按相邻底板的实际边界测量，避免内部 padding 被当成行间留白。
async function checkItemGaps(root, selector, horizontal = false) {
  const gaps = await root.locator(`${selector} + ${selector}`).evaluateAll((items, horizontal) =>
    items.map(item => {
      const prev = item.previousElementSibling.getBoundingClientRect();
      const next = item.getBoundingClientRect();
      return horizontal ? next.left - prev.right : next.top - prev.bottom;
    }), horizontal);
  assert.deepEqual([...new Set(gaps)], [horizontal ? 8 : 4], selector);
}

async function checkNumberRows(page, count) {
  const rows = await page.locator('.ui-row input:is([inputmode="numeric"], [inputmode="decimal"]):visible').evaluateAll(inputs => inputs.map(input => {
    const row = input.closest('.ui-row');
    const label = row.querySelector('.ui-row-label').getBoundingClientRect();
    const box = input.getBoundingClientRect();
    return { width: box.width, right: row.getBoundingClientRect().right - box.right,
      inline: label.right < box.left && Math.abs(label.top + label.height / 2 - box.top - box.height / 2) < 1 };
  }));
  assert.deepEqual(rows, Array(count).fill({ width: 134, right: 0, inline: true }));
}

async function openProviderPicker(modal) {
  await modal.getByRole('button', { name: '添加服务商' }).click();
  const search = modal.getByPlaceholder('搜索服务商…');
  const first = modal.getByRole('button', { name: '配置 Custom', exact: true });
  await checkItemGaps(modal, '.ui-row-link');
  for (const query of ['Google', 'Custom', '']) {
    await search.fill(query);
    const field = await search.boundingBox();
    const row = await first.boundingBox();
    assert.equal(row.y - field.y - field.height, 12, '搜索框与服务商首行间距');
    const insets = await modal.locator('.ui-row-link').evaluateAll(items => items.map(item => {
      const box = item.getBoundingClientRect();
      const text = item.querySelector('.ui-row-text').getBoundingClientRect();
      const label = item.querySelector('.ui-row-label').getBoundingClientRect();
      const arrow = item.querySelector('.ui-row-control svg').getBoundingClientRect();
      const bottom = box.bottom - parseFloat(getComputedStyle(item).borderBottomWidth);
      return [label.left - box.left, box.right - arrow.right, text.top - box.top, bottom - text.bottom];
    }));
    if (query === 'Custom') assert.equal(insets.length, 1);
    for (const inset of insets) assert.deepEqual(inset, [12, 12, 12, 12], '服务商行左、右、上、下内边距');
  }
  return first;
}

async function checkMenu(page, trigger) {
  const menu = page.locator('.ui-menu');
  const rect = await menu.boundingBox();
  const { width, height } = page.viewportSize();
  const anchor = await trigger.boundingBox();
  const icon = await trigger.evaluate(node => node.classList.contains('ui-icon-btn'));
  const limit = Math.min(icon ? Infinity : anchor.width * 1.6, width - 16);
  assert.ok(rect.width >= Math.min(anchor.width, limit) && rect.width <= limit, '菜单宽度超出约束');
  const center = anchor.x + (anchor.width - rect.width) / 2;
  const left = Math.max(8, Math.min(center, width - 8 - rect.width));
  assert.ok(Math.abs(rect.x - left) < 0.5, `菜单未居中或未避让边缘：${rect.x}，预期 ${left}`);
  assert.ok(rect.y >= 0 && rect.y + rect.height <= height, '菜单超出视口');
  const items = menu.locator('.ui-menu-item');
  assert.ok(await items.count() > 0);
  assert.deepEqual(await items.evaluateAll(nodes => nodes.filter(n => {
    const s = getComputedStyle(n);
    return s.paddingLeft !== '8px' || s.paddingRight !== '8px';
  }).map(n => n.textContent)), [], '菜单项左右留白不统一');
}

async function checkTouch(page, selector) {
  const buttons = page.locator(selector);
  assert.ok(await buttons.count() > 0, selector);
  const errors = await buttons.evaluateAll(nodes => nodes.flatMap(node => {
    if (getComputedStyle(node).webkitTapHighlightColor !== 'rgba(0, 0, 0, 0)') {
      return [`${node.ariaLabel}: 浏览器原生触摸高亮未关闭`];
    }
    const hit = getComputedStyle(node, '::after');
    const width = node.offsetWidth - parseFloat(hit.left) - parseFloat(hit.right);
    const height = node.offsetHeight - parseFloat(hit.top) - parseFloat(hit.bottom);
    if (hit.content === 'none' || width !== height || width < 36) return [`${node.ariaLabel}: ${width}×${height}`];
    const next = node.nextElementSibling;
    if (next?.matches('.ui-icon-btn, .ui-model-pill')) {
      const gap = next.getBoundingClientRect().left - node.getBoundingClientRect().right;
      const extra = next.matches('.ui-icon-btn') ? -parseFloat(getComputedStyle(next, '::after').left) : 0;
      if (gap < extra - parseFloat(hit.right)) return [`${node.ariaLabel}: 触摸区域重叠`];
    }
    return [];
  }));
  assert.deepEqual(errors, [], '图标触摸区域异常');
}

async function checkFixedActions(modal, labels) {
  const actions = modal.locator('.ui-form-actions:visible');
  const buttons = actions.getByRole('button');
  assert.deepEqual(await buttons.allTextContents(), labels);
  const pane = modal.locator('.ui-settings-content:visible, .ui-modal-subpage-body:visible').last();
  const box = await actions.boundingBox();
  const content = await pane.boundingBox();
  const { width, height } = modal.page().viewportSize();
  assert.equal(box.y + box.height, height);
  assert.equal(content.y + content.height, box.y);
  const last = await buttons.last().boundingBox();
  assert.equal(last.x + last.width, width - 16);
  await pane.evaluate(n => { n.scrollTop = n.scrollHeight; });
  assert.deepEqual(await actions.boundingBox(), box);
  await pane.evaluate(n => { n.scrollTop = 0; });
  const first = await buttons.first().boundingBox();
  if (labels.length === 2) assert.equal(last.x - first.x - first.width, 8);
  for (const button of await buttons.all()) {
    const rect = await button.boundingBox();
    assert.equal(await button.evaluate(n => getComputedStyle(n).borderRadius), '8px');
    assert.equal(rect.width, Math.min(134, (width - 32 - 8 * (labels.length - 1)) / labels.length));
    assert.equal(rect.height, 32);
    assert.equal(rect.y, first.y);
    assert.ok(await button.evaluate(n => n.scrollWidth <= n.clientWidth));
    assert.equal(await button.evaluate(n => n.classList.contains('primary')), rect.x === last.x);
  }
}

async function checkModelSearch(modal) {
  assert.equal(await modal.getByRole('button', { name: '刷新模型' }).count(), 0);
  const heading = await modal.getByRole('heading', { name: '可用模型' }).boundingBox();
  const search = await modal.getByPlaceholder('搜索模型…').boundingBox();
  assert.ok(heading.x + heading.width < search.x);
  assert.ok(Math.abs(heading.y + heading.height / 2 - search.y - search.height / 2) < 1);
}

async function checkModelRows(modal) {
  const rows = modal.locator('.ui-row-text:visible').filter({ has: modal.page().locator('.ui-badge') });
  assert.ok(await rows.count() >= 2);
  for (const row of await rows.all()) {
    const label = await row.locator('.ui-row-label').boundingBox();
    const id = await row.locator('.ui-row-desc').boundingBox();
    const badge = await row.locator('.ui-badge').first().boundingBox();
    assert.ok(label.y + label.height <= id.y && id.y + id.height <= badge.y);
    assert.equal(label.x, id.x);
    assert.equal(id.x, badge.x);
    assert.ok(await row.evaluate(n => n.scrollWidth <= n.clientWidth));
  }
}

async function checkHeaderEditor(modal, back) {
  const custom = await openProviderPicker(modal);
  // 从行顶点进 2px，验证搜索框扩展的触控区没有盖住首行。
  const row = await custom.boundingBox();
  await modal.page().touchscreen.tap(row.x + 80, row.y + 2);
  assert.equal(await modal.locator('.ui-modal-head h3').innerText(), '自定义兼容接口');
  for (const input of await modal.locator('.ui-input:visible').all()) {
    assert.deepEqual(await input.evaluate(node => [getComputedStyle(node).fontSize,
      getComputedStyle(node, '::placeholder').fontSize]), ['13px', '13px']);
  }
  const add = modal.getByRole('button', { name: '添加一行' });
  const save = modal.getByRole('button', { name: '保存', exact: true });
  assert.deepEqual(await add.evaluate(n => [n.offsetWidth, n.offsetHeight, n.textContent]), [32, 32, '']);
  const addModel = modal.getByRole('button', { name: '添加模型' });
  const modelsCard = modal.locator('.ui-section:visible').filter({ hasText: '模型列表' });
  async function checkModelHeader() {
    assert.equal(await modal.getByRole('button', { name: '刷新模型' }).count(), 0);
    const title = await modelsCard.locator('.ui-section-title').boundingBox();
    const btn = await addModel.boundingBox();
    assert.ok(Math.abs(title.y + title.height / 2 - btn.y - btn.height / 2) < 1);
    assert.equal(btn.width, 134);
    assert.equal(btn.x + btn.width, modal.page().viewportSize().width - 32);
  }
  await checkModelHeader();
  const radius = node => getComputedStyle(node).borderRadius;
  assert.equal(await save.evaluate(radius), '8px');
  assert.equal(await addModel.evaluate(radius), '8px');
  await checkFixedActions(modal, ['保存']);
  const surface = node => {
    const css = getComputedStyle(node);
    return [css.backgroundColor, css.fontWeight, css.opacity, css.color, css.padding, css.borderColor, css.boxShadow];
  };
  const disabled = await save.evaluate(surface);
  assert.equal(disabled[2], '1');
  for (const color of [disabled[0], disabled[3]]) assert.match(color, /^rgb\(/);
  const input = modal.getByLabel('请求头值').first();
  await input.fill('test');
  assert.ok(await save.isEnabled());
  await save.evaluate(node => Promise.all(node.getAnimations().map(animation => animation.finished)));
  assert.equal(await save.evaluate(radius), '8px');
  const primary = await save.evaluate(surface);
  const enabled = await addModel.evaluate(surface);
  const themeColor = token => modal.evaluate((node, key) => {
    const probe = document.createElement('span');
    probe.style.color = `var(${key})`;
    node.append(probe);
    const color = getComputedStyle(probe).color;
    probe.remove();
    return color;
  }, token);
  assert.equal(enabled[3], await themeColor('--fg'));
  assert.equal(disabled[3], await themeColor('--fg-button-disabled'));
  assert.notEqual(primary[0], enabled[0]);
  assert.notEqual(primary[3], enabled[3]);
  // 普通按钮与未聚焦输入框共用底色，不叠加描边或投影。
  const field = await modal.getByLabel('请求头名称').first().evaluate(surface);
  assert.equal(enabled[0], field[0]);
  assert.equal(enabled[5], 'rgba(0, 0, 0, 0)');
  assert.equal(enabled[6], 'none');
  assert.equal(disabled[6], 'none');
  assert.notEqual(enabled[0], await modelsCard.evaluate(n => getComputedStyle(n).backgroundColor));
  const lightness = rgb => {
    const [r, g, b] = rgb.match(/\d+/g).map(Number);
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const textGap = state => Math.abs(lightness(state[3]) - lightness(state[0]));
  assert.ok(textGap(disabled) < textGap(enabled));
  await input.fill('');
  assert.deepEqual(await addModel.evaluate(node => [node.offsetHeight, getComputedStyle(node).fontSize]), [32, '13px']);
  await add.click();
  await checkFixedActions(modal, ['保存']);
  const rows = modal.locator('.ui-kv-row:visible');
  assert.equal(await rows.count(), 2);
  for (const row of await rows.all()) {
    const name = await row.getByLabel('请求头名称').boundingBox();
    const value = await row.getByLabel('请求头值').boundingBox();
    const remove = await row.getByLabel('移除请求头').boundingBox();
    assert.equal(name.height, 32);
    assert.equal(value.height, 32);
    assert.equal(remove.y + remove.height / 2, (name.y + value.y + value.height) / 2);
  }
  await rows.last().getByLabel('移除请求头').click();
  assert.equal(await rows.count(), 1);
  await back.click();
  await modal.getByLabel('配置 Google Gemini', { exact: true }).click();
  await checkModelSearch(modal);
  await checkModelRows(modal);
  await checkFixedActions(modal, ['保存']);
  assert.equal(await add.textContent(), '');
  await back.click();
  await back.click();
  await modal.locator('.ui-row').filter({ hasText: 'DeepSeek' }).getByText('管理').click();
  await checkFixedActions(modal, ['删除服务商', '保存']);
  await checkModelRows(modal);
  assert.equal(await add.textContent(), '');
  await checkModelHeader();
  await addModel.click();
  await checkFixedActions(modal, ['保存']);
  await back.click();
  await modal.getByLabel('配置模型：DeepSeek R1').click();
  await checkFixedActions(modal, ['移除模型', '保存']);
  await back.click();
  await back.click();
}

async function checkSelectTypography(modal) {
  const selects = modal.locator('.ui-select-trigger:visible');
  assert.ok(await selects.count());
  for (const select of await selects.all()) {
    assert.deepEqual(await select.locator('.ui-select-label').evaluate(node => {
      const s = getComputedStyle(node);
      return [s.fontSize, s.fontWeight, s.lineHeight];
    }), ['13px', '400', '18px']);
  }
}

async function checkFullButtonPair(reference, buttons) {
  const field = await reference.boundingBox();
  assert.equal(await buttons.count(), 2);
  const [left, right] = await Promise.all([buttons.first().boundingBox(), buttons.last().boundingBox()]);
  assert.equal(left.x, field.x);
  assert.equal(right.x + right.width, field.x + field.width);
  assert.equal(left.y, right.y);
  assert.equal(left.width, right.width);
  assert.equal(right.x - left.x - left.width, 8);
}

async function checkMobileSettings(page) {
  await page.getByRole('button', { name: '系统设置', exact: true }).click();
  const modal = page.locator('.pv-mobile-settings .ui-modal');
  const title = modal.locator('.ui-modal-head h3');
  const back = modal.getByRole('button', { name: '返回', exact: true });
  const nav = modal.locator('.ui-settings-nav');
  const seams = await nav.locator('.ui-nav-item + .ui-nav-item').evaluateAll(rows => rows.map(row => [
    row.getBoundingClientRect().top - row.previousElementSibling.getBoundingClientRect().bottom,
    getComputedStyle(row, '::before').height,
  ]));
  assert.deepEqual(seams, Array(4).fill([0, '1px']), '外观至安全与登录共用一块面板');
  const size = page.viewportSize();
  assert.deepEqual(await modal.boundingBox(), { x: 0, y: 0, ...size });
  await checkTopbar(page, '.ui-modal-head', 1);
  await checkTouch(page, '.ui-modal-head .ui-icon-btn');
  const search = modal.locator('.ui-modal-rail .ui-input');
  assert.ok(await search.evaluate(n => getComputedStyle(n, '::placeholder').fontSize === getComputedStyle(n).fontSize));
  const rect = await search.boundingBox();
  assert.equal(rect.height, 32);
  await page.touchscreen.tap(rect.x + 40, rect.y - 3);
  assert.ok(await search.evaluate(n => n === document.activeElement));
  const categories = ['账户与常规', '外观', '模型与服务商', '工作区', '数据与隐私', '安全与登录', '高级'];
  for (const name of categories) {
    await nav.getByText(name, { exact: true }).click();
    assert.equal(await title.innerText(), name);
    await checkTopbar(page, '.ui-modal-head', 1);
    assert.equal(await nav.isVisible(), false);
    assert.ok(await modal.locator('.ui-settings-content').evaluate(n => n.scrollWidth <= n.clientWidth), name);
    const controls = modal.locator('.ui-settings-content :is(.ui-input, .ui-select-trigger, .ui-segmented, .ui-btn:not(.sm)):visible');
    assert.deepEqual(await controls.evaluateAll(nodes => nodes.filter(n => n.offsetHeight !== 32).map(n => n.outerHTML)), []);
    if (name === '工作区') {
      const section = modal.locator('.pv-workspace-section');
      const styles = await section.locator('.ui-btn, .ui-segmented > button').evaluateAll(nodes =>
        nodes.map(node => {
          const s = getComputedStyle(node);
          return [s.fontSize, s.fontWeight, s.lineHeight];
        }));
      assert.deepEqual(styles, Array(5).fill(['13px', '400', '18px']));
      assert.equal((await typography(page, '.pv-workspace-section .ui-row-label')).weight, 500);
      const inset = await section.locator('input').evaluate(node => {
        const s = getComputedStyle(node);
        return [s.textAlign, parseFloat(s.paddingLeft) + parseFloat(s.borderLeftWidth)];
      });
      assert.ok(['left', 'start'].includes(inset[0]));
      assert.equal(await section.locator('.pv-workspace-count').evaluate(node => parseFloat(getComputedStyle(node).paddingRight)), inset[1]);
      await section.getByRole('button', { name: '切换', exact: true }).click();
      await checkFullButtonPair(modal.getByLabel('工作区路径'), modal.locator('form .ui-section-actions > .ui-btn'));
      await back.click();
    }
    if (name === '高级') await checkNumberRows(page, 7);
    if (name === '模型与服务商') {
      await checkSelectTypography(modal);
      await checkNumberRows(page, 2);
      const edit = modal.getByRole('button', { name: '编辑', exact: true });
      assert.ok(await edit.isEnabled());
      assert.equal(await edit.evaluate(n => getComputedStyle(n).color),
        (await typography(page, '.ui-settings-content .ui-row-label')).color);
      await edit.scrollIntoViewIfNeeded();
      const box = await edit.boundingBox();
      await page.touchscreen.tap(box.x + 20, box.y - 3);
      assert.equal(await title.innerText(), '系统提示词');
      await checkFixedActions(modal, ['保存']);
      await page.goBack();
      await title.filter({ hasText: name }).waitFor();
      await modal.locator('.ui-row').filter({ hasText: 'Anthropic' }).getByText('管理').click();
      const card = modal.locator('.ui-section:visible').first();
      const auth = card.getByRole('button', { name: '重新授权' });
      await checkFullButtonPair(card.locator('.ui-segmented'), card.locator('.ui-row-control > .ui-btn'));
      await auth.click();
      await checkFixedActions(modal, ['取消', '完成授权']);
      await back.click();
      await modal.getByLabel('Claude Haiku 4.5').check({ force: true });
      await back.click();
      const dialog = page.getByRole('alertdialog');
      await dialog.waitFor();
      const edges = node => {
        const { left, right } = node.getBoundingClientRect();
        const padding = parseFloat(getComputedStyle(node).paddingLeft);
        return [left, right, padding];
      };
      assert.deepEqual(await dialog.evaluate(edges), await card.evaluate(edges));
      const discard = dialog.getByRole('button', { name: '放弃更改' });
      const right = node => node.getBoundingClientRect().right;
      assert.equal(await discard.evaluate(right), await auth.evaluate(right));
      const colors = node => [getComputedStyle(node).backgroundColor, getComputedStyle(node).color];
      assert.deepEqual(await discard.evaluate(colors), await card.getByRole('button', { name: '取消授权' }).evaluate(colors));
      assert.equal((await discard.evaluate(colors))[1], 'rgb(255, 255, 255)');
      if (size.width === 390) {
        await page.setViewportSize({ width: size.height, height: size.width });
        for (const button of [auth, discard]) assert.equal((await button.boundingBox()).width, 134);
        assert.equal(await discard.evaluate(right), await auth.evaluate(right));
        await page.setViewportSize(size);
      }
      await discard.click();
      await checkHeaderEditor(modal, back);
    }
    if (name === '数据与隐私') {
      await modal.getByRole('button', { name: '管理', exact: true }).click();
      await checkItemGaps(modal.locator('.pv-history-list'), '.pv-sess');
      await back.click();
    }
    if (name === '安全与登录') await checkFixedActions(modal, ['更新密码']);
    if (name === '高级') {
      await checkFixedActions(modal, ['恢复默认', '保存']);
      if (size.width === 390) {
        await page.setViewportSize({ width: size.height, height: size.width });
        await page.waitForFunction(() => document.querySelector('.pv-mobile-settings .ui-modal').offsetHeight === innerHeight);
        await checkFixedActions(modal, ['恢复默认', '保存']);
        await page.setViewportSize(size);
      }
      await modal.getByLabel('空闲超时 (ms)').fill('8888');
      await page.goBack();
      const dialog = page.getByRole('alertdialog');
      await dialog.waitFor();
      assert.deepEqual(await dialog.getByRole('button').evaluateAll(buttons => buttons.map(b => b.offsetHeight)), [32, 32]);
      await dialog.getByRole('button', { name: '继续编辑' }).click();
      assert.equal(await modal.getByLabel('空闲超时 (ms)').inputValue(), '8888');
      await back.click();
      await page.getByRole('button', { name: '放弃更改' }).click();
    } else await back.click();
    await nav.waitFor();
  }
  await page.goBack();
  await modal.waitFor({ state: 'detached' });
  await page.waitForFunction(() => !history.state?.settings);
  assert.ok(await page.locator('.pv-side').isVisible());
}

// 挂在子路径，确保整个 public 目录可以独立部署。
async function loadApp(page) {
  const base = 'http://piweb.test/piweb/';
  await page.route('**/*', route => {
    const url = route.request().url();
    if (!url.startsWith(base)) return route.abort();
    return route.fulfill({ path: path.join(__dirname, '../public', url.slice(base.length) || 'index.html') });
  });
  await page.goto(base);
  await page.locator('.pv-greeting').waitFor();
}

test('同一地址切换手机与桌面模式，两端均保留实际发送的提问', { timeout: 20000 }, async t => {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  t.after(() => page.close());
  page.setDefaultTimeout(5000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await loadApp(page);
  const url = page.url();
  for (const width of [390, 980, 390]) {
    if (width !== page.viewportSize().width) {
      await page.setViewportSize({ width, height: 844 });
      await page.reload();
      await page.locator('.pv-greeting').waitFor();
    }
    assert.equal(page.url(), url);
    assert.equal(await page.title(), 'PiWeb');
    assert.equal(await page.locator('.pv-app-frame').count(), 1);
    assert.equal(await page.locator('html[data-mobile]').count(), Number(width === 390));
    assert.equal(await page.locator('.pv-side').isVisible(), width === 980);
    const message = `来自 ${width} 的消息`;
    await page.locator('.pv-composer textarea').fill(message);
    await page.getByRole('button', { name: '发送', exact: true }).click();
    await page.locator('.pv-msg-user').getByText(message, { exact: true }).waitFor();
  }
  assert.deepEqual(errors, []);
});

for (const [width, height] of [[320, 568], [390, 844], [1280, 720]]) {
  for (const colorScheme of ['light', 'dark']) {
    test(`${width}×${height} ${colorScheme}`, { timeout: 30000 }, async t => {
      const mobile = width < 600;
      const page = await browser.newPage({ viewport: { width, height }, hasTouch: mobile, isMobile: mobile, colorScheme, reducedMotion: 'reduce' });
      t.after(() => page.close());
      page.setDefaultTimeout(10000);
      await loadApp(page);
      await checkHeading(page, '.pv-greeting', 20);
      await checkHeading(page, '.pv-chat-top .t-heading', 16);
      await checkTopbar(page, '.pv-chat-top', mobile ? 2 : 1);
      if (!mobile) {
        await page.locator('button[aria-label="系统设置"]').click();
        await checkItemGaps(page, '.ui-nav-item');
        await checkTopbar(page, '.ui-modal-head', 1);
        await page.locator('.ui-settings-nav').getByText('安全与登录').click();
        const login = page.locator('.ui-modal');
        for (const label of ['登录保持时长', '退出站点', '更新密码']) {
          assert.equal((await login.getByRole('button', { name: label, exact: true }).boundingBox()).width, 134);
        }
        assert.equal((await login.locator('input[type=password]').first().boundingBox()).width, 276);
        await page.locator('.ui-settings-nav').getByText('模型与服务商').click();
        await checkNumberRows(page, 2);
        await checkSelectTypography(login);
        const custom = await openProviderPicker(login);
        await custom.click();
        for (const label of ['接口地址', 'API Key']) {
          assert.equal((await login.getByLabel(label, { exact: true }).boundingBox()).width, 560);
        }
        await page.locator('.ui-modal-head [aria-label="返回"]').click();
        await login.getByLabel('配置 OpenAI', { exact: true }).click();
        await checkModelSearch(login);
        await page.locator('.ui-modal-head [aria-label="返回"]').click();
        await page.locator('.ui-modal-head [aria-label="返回"]').click();
        await page.locator('.ui-settings-nav').getByText('外观').click();
        for (const group of await login.locator('.ui-segmented:visible').all()) {
          assert.equal((await group.boundingBox()).width, 276);
          const widths = await group.locator('button').evaluateAll(nodes => nodes.map(n => n.offsetWidth));
          assert.ok(Math.max(...widths) - Math.min(...widths) <= 1);
        }
        const theme = page.locator('.ui-segmented').first();
        await theme.getByText('浅色', { exact: true }).click();
        for (const [key, expected] of [['ArrowRight', 'dark'], ['ArrowLeft', 'light']]) {
          await page.keyboard.press(key);
          assert.equal(await page.locator('html').getAttribute('data-theme'), expected);
          assert.equal(await theme.locator('[aria-checked=true]:focus').count(), 1);
          assert.equal(await theme.locator('[tabindex="0"]').count(), 1);
        }
        if (colorScheme === 'dark') await page.keyboard.press('ArrowRight');
        await checkHeading(page, '.ui-modal-head-left h3', 16);
        await checkHeading(page, '.ui-section-title', 15);
        const labelType = await typography(page, '.ui-row-label');
        assert.equal(labelType.size, 14);
        assert.equal(labelType.weight, 500);
        const optionType = await typography(page, '.ui-segmented > button');
        assert.equal(optionType.size, 13);
        assert.equal(optionType.weight, 400);
        await page.locator('.ui-settings-nav').getByText('高级').click();
        await checkNumberRows(page, 7);
        const actions = page.locator('.ui-form-actions:visible');
        assert.deepEqual(await actions.getByRole('button').allTextContents(), ['恢复默认', '保存']);
        const [reset, save] = await actions.getByRole('button').evaluateAll(nodes => nodes.map(n => n.getBoundingClientRect()));
        const bar = await actions.boundingBox();
        const padding = await actions.evaluate(n => parseFloat(getComputedStyle(n).paddingRight));
        assert.equal(save.left - reset.right, 8);
        assert.equal(save.right, bar.x + bar.width - padding);
        await page.getByLabel('空闲超时 (ms)').press('Tab');
        assert.equal(await page.evaluate(() => document.activeElement.ariaLabel), '关闭系统设置');
        await page.keyboard.press('Shift+Tab');
        assert.equal(await page.evaluate(() => document.activeElement.ariaLabel), '空闲超时 (ms)');
        await page.keyboard.press('Escape');
      } else {
        await page.locator('.pv-composer textarea').fill('测试');
        await checkTouch(page, '.pv-chat-top .ui-icon-btn, .pv-composer-bar .ui-icon-btn');
        await page.locator('.pv-composer textarea').fill('');
      }
      assert.equal(await page.locator('html').getAttribute('data-theme'), colorScheme);
      await page.evaluate(() => document.fonts.ready);
      if (colorScheme === 'dark') assert.equal((await typography(page, '.pv-greeting')).color, 'rgb(231, 232, 234)');
      const model = page.locator('.ui-model-btn');
      const attach = await page.locator('.pv-composer-left .ui-icon-btn').boundingBox();
      assert.equal((await model.boundingBox()).x - attach.x - attach.width, 8, '附件与模型按钮间距');
      await checkItemGaps(page.locator('.ui-model-pill'), 'button', true);
      await model.click();
      await checkItemGaps(page, '.ui-menu-item');
      assert.deepEqual(await model.evaluate(n => [getComputedStyle(n).paddingLeft, getComputedStyle(n).paddingRight]), ['8px', '8px']);
      await checkMenu(page, model);
      await checkGroup(page, '.ui-menu-group.t-menu-group', '.ui-menu-label');
      assert.equal((await typography(page, '.ui-menu-group.t-menu-group')).size, 11);
      assert.equal((await typography(page, '.ui-menu-label')).size, 12);
      await page.keyboard.press('Escape');
      for (const selector of ['.ui-thinking-btn', '.pv-composer-left .ui-icon-btn']) {
        const trigger = page.locator(selector);
        await trigger.click();
        await checkMenu(page, trigger);
        assert.ok(await page.locator('.ui-menu-label').evaluateAll(labels => labels.every(n => n.scrollWidth <= n.clientWidth)));
        await page.keyboard.press('Escape');
      }
      if (!mobile) {
        for (const [key, target] of [['Tab', '[aria-label="语音输入"]'], ['Shift+Tab', '.ui-model-btn']]) {
          await page.locator('.ui-thinking-btn').press('Enter');
          await page.locator('.ui-menu').waitFor();
          await page.keyboard.press(key);
          assert.equal(await page.locator('.ui-menu').count(), 0);
          assert.equal(await page.locator(`${target}:focus`).count(), 1);
        }
      }
      // 用同一公共菜单覆盖短内容、超长名称和左右两个临界位置。
      const anchor = page.locator('#test-anchor');
      await page.evaluate(() => {
        const button = document.createElement('button');
        button.id = 'test-anchor';
        button.style.cssText = 'position:fixed;top:100px;height:32px';
        document.body.append(button);
      });
      for (const [x, triggerWidth, long] of [[width / 2 - 60, 120, false], [0, 120, true], [width - 120, 120, true], [0, 240, true]]) {
        await anchor.evaluate((node, w) => { node.style.width = `${w}px`; }, triggerWidth);
        await anchor.evaluate(async (trigger, { x, long }) => {
          const { openPopoverMenu } = await import('./components/index.js');
          trigger.style.left = `${x}px`;
          const label = long ? '长名称'.repeat(30) : '短名称';
          openPopoverMenu({ trigger, groups: [{ items: [{ value: 'test', label }] }] });
        }, { x, long });
        await checkMenu(page, anchor);
        assert.equal((await page.locator('.ui-menu').boundingBox()).width, long ? Math.min(triggerWidth * 1.6, width - 16) : triggerWidth);
        assert.equal(await page.locator('.ui-menu-label').evaluate(n => n.scrollWidth > n.clientWidth && getComputedStyle(n).textOverflow === 'ellipsis'), long);
        await page.keyboard.press('Escape');
      }
      await anchor.evaluate(n => n.remove());
      await page.locator('.pv-chat-top button[aria-label*="搜索"]').click();
      if (mobile) {
        const search = page.locator('.ui-search-modal');
        const box = await search.boundingBox();
        assert.equal(box.x, 16);
        assert.equal(box.width, width - 32);
        assert.deepEqual(await search.locator('.ui-search-modal-field :is(input, .ui-btn)').evaluateAll(
          controls => controls.map(n => n.offsetHeight)), [32, 32]);
      } else {
        const field = page.locator('.ui-search-modal-field');
        assert.equal(await field.locator(':scope > .ui-btn').count(), 0);
        assert.ok(await field.evaluate(n => {
          const css = getComputedStyle(n);
          return n.querySelector('.ui-search').offsetWidth === n.clientWidth - parseFloat(css.paddingLeft) - parseFloat(css.paddingRight);
        }));
        const modal = page.locator('.ui-search-modal');
        for (const h of [540, 900, 1080, height]) {
          await page.setViewportSize({ width, height: h });
          for (const query of ['', '模型']) {
            await field.locator('input').fill(query);
            const box = await modal.boundingBox();
            assert.ok(Math.abs(box.y - h * 0.2) < 1);
            assert.ok(box.y + box.height <= h);
          }
        }
        await field.getByRole('button', { name: '清空' }).click();
        assert.equal(await field.locator('input').inputValue(), '');
        await page.mouse.click(10, 10);
        await field.waitFor({ state: 'detached' });
        await page.keyboard.press('Control+k');
      }
      await page.locator('.ui-search-modal input').fill('模型');
      await checkItemGaps(page, '.ui-search-item');
      await page.locator('.ui-search-modal input').fill('登录');
      await checkGroup(page, '.ui-search-group-title', '.ui-search-item-title');
      for (const key of ['Shift+Tab', 'Tab', 'Tab', 'Tab', 'Tab']) {
        await page.keyboard.press(key);
        assert.ok(await page.evaluate(() => !!document.activeElement.closest('.ui-search-modal')), '焦点离开搜索框');
      }
      await page.keyboard.press('Escape');
      if (mobile) await page.locator('[aria-label="展开侧栏"]').click();
      const sidebar = page.locator('.pv-side');
      assert.equal((await sidebar.boundingBox()).width, mobile ? width * 0.8 : 256);
      await checkTopbar(page, '.pv-side-head', 1);
      assert.equal((await page.locator('.pv-side-head').boundingBox()).y,
        (await page.locator('.pv-chat-top').boundingBox()).y);
      if (mobile) {
        await page.setViewportSize({ width: height, height: width });
        assert.equal((await sidebar.boundingBox()).width, 360);
        await page.setViewportSize({ width, height });
        assert.equal((await sidebar.boundingBox()).width, width * 0.8);
      }
      await checkHeading(page, '.pv-side-head .pv-side-name', 16);
      await checkGroup(page, '.pv-side-group', '.pv-sess-title');
      await checkItemGaps(sidebar, '.pv-sess');
      for (const status of [sidebar.locator('.ui-dot').first(), sidebar.locator('.ui-spinner').first(), sidebar.locator('.pv-sess-acts .ui-icon-btn:not(:has(.ui-dot))').first()]) {
        const offset = await status.evaluate(node => {
          const cy = el => { const r = el.getBoundingClientRect(); return r.y + r.height / 2; };
          return cy(node) - cy(node.closest('.pv-sess'));
        });
        assert.ok(Math.abs(offset) < 0.5);
      }
      if (mobile) {
        assert.equal((await sidebar.locator('.pv-side-new').boundingBox()).height, 40);
        assert.equal((await typography(page, '.pv-side .pv-sess-title')).size, 14);
        assert.equal((await typography(page, '.pv-side .pv-sess-time')).size, 12);
        const list = sidebar.locator('.pv-side-list');
        const createBox = await sidebar.locator(".pv-side-new").boundingBox();
        const sessionBox = await list.locator(".pv-sess").first().boundingBox();
        assert.deepEqual([createBox.x, createBox.width], [sessionBox.x, sessionBox.width], "新建对话与会话行两侧对齐");
        const rowHeight = (await list.locator('.pv-sess').first().boundingBox()).height;
        assert.ok(Math.round(rowHeight) === 56, `侧栏行高 ${rowHeight}`);
        await list.getByRole('button', { name: '更多操作', exact: true }).last().click();
        await checkItemGaps(page, '.ui-menu-item');
        await page.keyboard.press('Escape');
        assert.ok(await list.evaluate(n => n.scrollWidth === n.clientWidth), '侧栏不应横向滚动');
        await checkTouch(page, '.pv-side .ui-icon-btn');
        const footer = sidebar.locator('.pv-side-foot');
        assert.deepEqual(await footer.getByRole('button').evaluateAll(nodes => nodes.map(n => n.ariaLabel)), ['系统设置', '退出站点']);
        await footer.getByRole('button', { name: '退出站点' }).click();
        const logout = page.getByRole('alertdialog', { name: '退出站点？' });
        await logout.waitFor();
        await page.goBack();
        await logout.waitFor({ state: 'detached' });
        assert.ok(await sidebar.isVisible());
        await checkMobileSettings(page);
      }
      if (!mobile) {
        const unread = sidebar.locator('.pv-sess:has(.ui-dot)').first();
        const dot = unread.locator('.ui-dot');
        const before = await dot.boundingBox();
        await unread.hover();
        assert.deepEqual(await dot.boundingBox(), before);
        await dot.click();
        await page.locator('.ui-menu').waitFor();
        await checkItemGaps(page, '.ui-menu-item');
        await page.keyboard.press('Escape');
        assert.ok(await dot.isVisible());
      }
      await page.locator('.pv-sess').first().click();
      await checkItemGaps(page.locator('.pv-msg-actions'), '.ui-icon-btn', true);
      if (!mobile) await sidebar.locator('.pv-sess').first().getByRole('button', { name: '更多操作', exact: true }).waitFor();
      if (mobile) await checkTouch(page, '.pv-msg-actions .ui-icon-btn, .pv-code-head .ui-icon-btn');
    });
  }
}
