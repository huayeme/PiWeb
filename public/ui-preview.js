import { ICONS } from './ui/icons.js';
import {
  createButton,
  createIconButton,
  createPasswordInput,
  createSearchInput,
  createSegmented,
  createSelect,
  createSettingRow,
  createSwitch,
  el,
  iconEl,
  openPopoverMenu,
  showToast,
} from './ui/components.js';

const root = document.documentElement;
const app = document.getElementById('app');

// Top theme toggle
let settingsThemeOpt = null;
function applyPreviewTheme(next) {
  if (next !== 'light' && next !== 'dark') return;
  if (root.dataset.theme !== next) root.dataset.theme = next;
  themeSegmented.setValue(next);
  if (settingsThemeOpt) settingsThemeOpt.setValue(next);
}

const themeSegmented = createSegmented({
  label: '切换预览主题',
  value: root.dataset.theme || 'light',
  options: [
    { value: 'light', label: '浅色', icon: 'sun' },
    { value: 'dark', label: '深色', icon: 'moon' },
  ],
  onChange(next) {
    applyPreviewTheme(next);
  },
});
document.getElementById('themeSwitch').append(themeSegmented.root);

new MutationObserver(() => {
  const cur = root.dataset.theme;
  if (cur === 'light' || cur === 'dark') {
    themeSegmented.setValue(cur);
    if (settingsThemeOpt) settingsThemeOpt.setValue(cur);
  }
}).observe(root, { attributes: true, attributeFilter: ['data-theme'] });

function section(title, rightControl = null) {
  const sec = el('section', 'pv-section');
  const head = el('div', 'pv-section-head');
  head.append(el('h2', 't-heading', title));
  if (rightControl) head.append(rightControl);
  sec.append(head);
  return sec;
}

// 1. Colors & Typography
{
  const sec = section('一、色彩与字号规范');
  const grid = el('div', 'pv-grid-2');

  const colorCard = el('div', 'pv-card');
  colorCard.append(el('div', 'pv-card-label', '核心色板'));
  const swatches = el('div', 'pv-swatches');
  const palette = [
    ['主画布', '--bg'],
    ['侧栏底色', '--bg-subtle'],
    ['弹窗 / 卡片', '--bg-panel'],
    ['控件填充', '--bg-control'],
    ['代码底色', '--bg-code'],
    ['强调蓝', '--accent'],
    ['危险红', '--danger'],
    ['状态绿', '--success'],
  ];
  for (const [name, token] of palette) {
    const item = el('div', 'pv-swatch');
    const chip = el('div', 'pv-swatch-chip');
    chip.style.background = `var(${token})`;
    item.append(chip, el('span', 'pv-swatch-name', name), el('span', 'pv-swatch-token', token));
    swatches.append(item);
  }
  colorCard.append(swatches);

  const typeCard = el('div', 'pv-card');
  typeCard.append(el('div', 'pv-card-label', '全局四级字号层级'));
  const list = el('div', 'pv-type-list');
  const tiers = [
    ['t-title', '今天想做点什么？', 'Title · 22px / 600'],
    ['t-heading', '模型与服务商', 'Heading · 15px / 600'],
    ['t-body', '流式回复与工具执行过程保持一致的阅读节奏。', 'Body · 14px / 400'],
    ['t-caption', '5 分钟前 · DeepSeek V4.1 · 128K', 'Caption · 12px / 400'],
  ];
  for (const [cls, sample, spec] of tiers) {
    const row = el('div', 'pv-type-item');
    row.append(el('span', cls, sample), el('span', 'pv-type-spec', spec));
    list.append(row);
  }
  const monoRow = el('div', 'pv-type-item');
  const monoSample = el('code', '', 'const port = 5600; // JetBrains Mono');
  monoRow.append(monoSample, el('span', 'pv-type-spec', 'Mono · 13px / 400'));
  list.append(monoRow);
  typeCard.append(list);

  grid.append(colorCard, typeCard);
  sec.append(grid);
  app.append(sec);
}

// 2. Icons
{
  const sec = section('二、统一线性图标库（20×20 · 1.6px 描边）');
  const grid = el('div', 'pv-icons');
  for (const [name, markup] of Object.entries(ICONS)) {
    const cell = el('div', 'pv-icon-cell');
    cell.innerHTML = markup;
    cell.append(el('span', '', name));
    grid.append(cell);
  }
  sec.append(grid);
  app.append(sec);
}

// 3. Base Components
{
  const sec = section('三、基础交互组件（均可直接点击体验）');
  const grid = el('div', 'pv-grid-2');

  // Buttons & Icon buttons
  const btnCard = el('div', 'pv-card');
  btnCard.append(el('div', 'pv-card-label', '按钮与图标按钮'));
  const r1 = el('div', 'pv-row-wrap');
  r1.append(
    createButton('发送', { variant: 'primary', onClick: () => showToast('已发送', 'success') }),
    createButton('配置', { variant: 'default', onClick: () => showToast('点击了默认按钮') }),
    createButton('停止', { variant: 'danger', onClick: () => showToast('已停止生成', 'error') }),
    createButton('取消', { variant: 'ghost' }),
    createButton('禁用', { variant: 'primary', disabled: true }),
    createButton('小按钮', { size: 'sm' }),
  );
  const r2 = el('div', 'pv-row-wrap');
  for (const [icon, label] of [['sidebar', '侧栏'], ['plus', '添加'], ['search', '搜索'], ['settings', '设置'], ['copy', '复制'], ['logout', '退出'], ['close', '关闭']]) {
    r2.append(createIconButton(icon, { label, onClick: () => showToast(label) }));
  }
  btnCard.append(r1, r2);

  // Switch & Segmented
  const selCard = el('div', 'pv-card');
  selCard.append(el('div', 'pv-card-label', '开关与分段选择'));
  const swRow = el('div', 'pv-row-wrap');
  swRow.append(
    createSwitch({ checked: true, label: '开启' }).root,
    createSwitch({ checked: false, label: '关闭' }).root,
    createSwitch({ checked: true, disabled: true, label: '禁用' }).root,
    el('span', 'ui-badge', '128K'),
    el('span', 'ui-badge', '思考'),
  );
  const seg1 = createSegmented({
    value: 'system',
    options: [
      { value: 'system', label: '跟随系统', icon: 'monitor' },
      { value: 'light', label: '浅色', icon: 'sun' },
      { value: 'dark', label: '深色', icon: 'moon' },
    ],
  });
  const seg2 = createSegmented({
    value: '7',
    options: [
      { value: '7', label: '7 天' },
      { value: '15', label: '15 天' },
      { value: '30', label: '30 天' },
      { value: '90', label: '90 天' },
      { value: 'forever', label: '永久' },
    ],
  });
  selCard.append(swRow, seg1.root, seg2.root);

  // Inputs & Select
  const inputCard = el('div', 'pv-card');
  inputCard.append(el('div', 'pv-card-label', '输入框与下拉选择'));
  const col = el('div', 'pv-col');
  const txt = el('input', 'ui-input');
  txt.placeholder = 'API 地址，例如 https://api.openai.com/v1';
  const pw = createPasswordInput({ placeholder: '输入 API Key 或密码', value: 'sk-demo-123456' });
  const search = createSearchInput({ placeholder: '搜索模型…' });
  const select = createSelect({
    value: 'auto',
    options: [
      { value: 'auto', label: '跟随 Pi 默认' },
      { value: 'deepseek-v4.1', label: 'DeepSeek V4.1 Flash' },
      { value: 'claude-sonnet', label: 'Claude Sonnet 4.5' },
      { value: 'gpt-5', label: 'GPT-5' },
    ],
  });
  col.append(txt, pw.root, search.root, select.root);
  inputCard.append(col);

  // Toast & Collapsible blocks
  const fbCard = el('div', 'pv-card');
  fbCard.append(el('div', 'pv-card-label', '轻提示与折叠内容块'));
  const toasts = el('div', 'pv-row-wrap');
  toasts.append(
    createButton('普通提示', { size: 'sm', onClick: () => showToast('已复制代码内容', 'info') }),
    createButton('成功提示', { size: 'sm', onClick: () => showToast('密码已更新', 'success') }),
    createButton('错误提示', { size: 'sm', onClick: () => showToast('API Key 验证失败', 'error') }),
  );

  const thinkBlock = el('details', 'ui-details');
  const thinkSum = el('summary');
  thinkSum.append(iconEl('chevronRight', 'ui-details-chev'), el('span', '', '思考过程'));
  thinkBlock.append(thinkSum, el('div', 'ui-details-body', '先检查项目根目录配置，确认端口与本地数据路径保持一致。'));

  const toolBlock = el('details', 'ui-details');
  toolBlock.open = true;
  const toolSum = el('summary');
  toolSum.append(iconEl('chevronRight', 'ui-details-chev'), el('span', 'ui-details-badge', 'read'), el('span', '', 'server.mjs'));
  toolBlock.append(toolSum, el('div', 'ui-details-body mono', 'const PORT = 5600;\nconst HOST = "127.0.0.1";'));

  fbCard.append(toasts, thinkBlock, toolBlock);

  grid.append(btnCard, selCard, inputCard, fbCard);
  sec.append(grid);
  app.append(sec);
}

// 4. Main Page Mockup (Claude style + merged Model|Thinking pill)
{
  let mode = 'empty';
  let streamingMock = false;
  let selectedModel = { value: 'deepseek/v4.1-flash', label: 'DeepSeek V4.1 Flash' };
  let selectedThinking = { value: 'high', label: '高' };

  const modeSeg = createSegmented({
    value: 'empty',
    options: [
      { value: 'empty', label: '空态首页' },
      { value: 'chat', label: '对话流' },
    ],
    onChange(next) {
      mode = next;
      renderAppFrame();
    },
  });
  const sec = section('四、主页面效果预览（Claude 极简风格）', modeSeg.root);
  const frame = el('div', 'pv-app-frame');

  // Sidebar
  const side = el('aside', 'pv-side');
  const sideHead = el('div', 'pv-side-head');
  sideHead.append(el('span', 't-heading', 'Studio'), createIconButton('sidebar', { label: '收起侧栏', size: 'sm' }));
  const newBtn = el('button', 'pv-side-new');
  newBtn.type = 'button';
  newBtn.innerHTML = ICONS.newChat;
  newBtn.append(el('span', '', '新建对话'));
  newBtn.onclick = () => { mode = 'empty'; modeSeg.setValue('empty'); renderAppFrame(); };

  const sideList = el('div', 'pv-side-list');
  sideList.append(el('div', 'pv-side-group', '最近'));
  const demoSessions = [
    ['新对话', '刚刚', 'empty'],
    ['梳理登录与配置文件设计', '5 分钟前', 'chat'],
    ['整理极简组件库规范', '昨天', 'chat'],
  ];
  const sessionButtons = demoSessions.map(([title, time, targetMode], idx) => {
    const btn = el('button', 'pv-sess' + (idx === 0 ? ' active' : ''));
    btn.type = 'button';
    btn.append(el('span', 'pv-sess-title', title), el('span', 'pv-sess-time', time));
    btn.onclick = () => {
      sessionButtons.forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      mode = targetMode;
      modeSeg.setValue(targetMode);
      renderAppFrame();
    };
    sideList.append(btn);
    return btn;
  });
  const sideFoot = el('div', 'pv-side-foot');
  sideFoot.append(
    createButton('系统设置', { variant: 'ghost', size: 'sm', icon: 'settings', onClick: () => document.getElementById('settingsPreview')?.scrollIntoView({ behavior: 'smooth' }) }),
    createIconButton('logout', { label: '退出登录', size: 'sm', onClick: () => showToast('退出登录') }),
  );
  side.append(sideHead, newBtn, sideList, sideFoot);

  // Chat pane
  const pane = el('div', 'pv-chat-pane');
  const chatTop = el('div', 'pv-chat-top');
  const chatTitle = el('span', 't-heading', '新对话');
  const chatDot = el('span', 'ui-dot accent');
  chatDot.hidden = true;
  chatTop.append(chatTitle, chatDot);

  const chatBody = el('div', 'pv-chat-body');
  const chatFoot = el('div', 'pv-chat-foot');
  pane.append(chatTop, chatBody, chatFoot);
  frame.append(side, pane);
  sec.append(frame);
  app.append(sec);

  function buildComposer() {
    const box = el('div', 'pv-composer');
    const ta = document.createElement('textarea');
    ta.rows = 1;
    ta.placeholder = '输入消息…';
    const bar = el('div', 'pv-composer-bar');
    const left = el('div', 'pv-composer-left');

    const plusBtn = createIconButton('plus', { label: '添加', onClick: () => showToast('扩展入口占位') });
    const pill = el('div', 'ui-model-pill');
    const modelBtn = el('button', 'ui-model-btn');
    modelBtn.type = 'button';
    modelBtn.setAttribute('aria-expanded', 'false');
    const modelLabel = el('span', '', selectedModel.label);
    modelBtn.append(modelLabel);
    modelBtn.onclick = () => {
      openPopoverMenu({
        trigger: modelBtn,
        searchable: true,
        searchPlaceholder: '搜索模型…',
        above: true,
        value: selectedModel.value,
        groups: [
          {
            label: 'DeepSeek',
            items: [
              { value: 'deepseek/v4.1-flash', label: 'DeepSeek V4.1 Flash', meta: '思考 · 128K' },
              { value: 'deepseek/r1', label: 'DeepSeek R1', meta: '思考 · 128K' },
            ],
          },
          {
            label: 'Anthropic',
            items: [
              { value: 'anthropic/claude-sonnet-4.5', label: 'Claude Sonnet 4.5', meta: '思考 · 200K' },
            ],
          },
        ],
        onSelect(item) {
          selectedModel = item;
          modelLabel.textContent = item.label;
        },
      });
    };

    const thinkBtn = el('button', 'ui-thinking-btn', selectedThinking.label);
    thinkBtn.type = 'button';
    thinkBtn.setAttribute('aria-expanded', 'false');
    thinkBtn.onclick = () => {
      openPopoverMenu({
        trigger: thinkBtn,
        above: true,
        value: selectedThinking.value,
        groups: [{
          items: [
            { value: 'off', label: '关闭' },
            { value: 'low', label: '低' },
            { value: 'medium', label: '中' },
            { value: 'high', label: '高' },
            { value: 'xhigh', label: '超高' },
          ],
        }],
        onSelect(item) {
          selectedThinking = item;
          thinkBtn.textContent = item.label;
        },
      });
    };
    pill.append(modelBtn, thinkBtn);
    left.append(plusBtn, pill);

    const right = el('div', 'pv-composer-right');
    const actionBtn = createButton(streamingMock ? '停止' : '发送', {
      variant: streamingMock ? 'danger' : 'primary',
      onClick() {
        streamingMock = !streamingMock;
        chatDot.hidden = !streamingMock;
        renderAppFrame();
      },
    });
    right.append(actionBtn);

    bar.append(left, right);
    box.append(ta, bar);
    return box;
  }

  function renderAppFrame() {
    chatBody.replaceChildren();
    chatFoot.replaceChildren();
    if (mode === 'empty') {
      chatTitle.textContent = '新对话';
      chatBody.className = 'pv-chat-body empty-mode';
      chatBody.append(el('h2', 't-title', '今天想做点什么？'), buildComposer());
      chatFoot.hidden = true;
    } else {
      chatTitle.textContent = '梳理登录与配置文件设计';
      chatBody.className = 'pv-chat-body';
      const stream = el('div', 'pv-stream');
      stream.append(el('div', 'pv-msg-user', '帮我把默认端口改成 5600，监听 127.0.0.1。'));

      const ai = el('div', 'pv-msg-ai');
      const think = el('details', 'ui-details');
      const tSum = el('summary');
      tSum.append(iconEl('chevronRight', 'ui-details-chev'), el('span', '', '思考过程'));
      think.append(tSum, el('div', 'ui-details-body', '检查配置文件默认项并更新端口与主机地址。'));

      const tool = el('details', 'ui-details');
      tool.open = true;
      const toolSum = el('summary');
      toolSum.append(iconEl('chevronRight', 'ui-details-chev'), el('span', 'ui-details-badge', 'edit'), el('span', '', 'piweb.config.json'));
      tool.append(toolSum, el('div', 'ui-details-body mono', '{\n  "host": "127.0.0.1",\n  "port": 5600\n}'));

      const answer = el('p', 't-body', '已经更新默认监听配置，首次启动时会自动在项目根目录生成配置文件：');
      const code = el('div', 'pv-code');
      const copyCode = createIconButton('copy', { label: '复制代码', size: 'sm', onClick: () => showToast('代码已复制', 'success') });
      copyCode.classList.add('pv-code-copy');
      code.append(copyCode, el('pre', '', '{\n  "host": "127.0.0.1",\n  "port": 5600,\n  "secureCookies": false,\n  "trustedProxies": []\n}'));

      const msgActs = el('div', 'pv-msg-actions');
      msgActs.append(createIconButton('copy', { label: '复制回复', size: 'sm', onClick: () => showToast('已复制回复', 'success') }));

      ai.append(think, tool, answer, code, msgActs);
      stream.append(ai);
      chatBody.append(stream);
      chatFoot.hidden = false;
      chatFoot.append(buildComposer());
    }
  }
  renderAppFrame();
}

// 5. Settings Modal Preview (Claude flat style — single top-right close)
{
  const sec = section('五、系统设置弹窗预览（Claude 平铺风格 · 单一入口）');
  sec.id = 'settingsPreview';
  const stage = el('div', 'pv-settings-stage');
  const modal = el('div', 'ui-modal');

  const head = el('div', 'ui-modal-head');
  head.append(el('h3', 't-heading', '系统设置'), createIconButton('close', { label: '关闭', onClick: () => showToast('右上角唯一关闭入口') }));

  const body = el('div', 'ui-settings-body');
  const nav = el('nav', 'ui-settings-nav');
  const content = el('div', 'ui-settings-content');

  const categories = [
    { id: 'appearance', label: '外观', icon: 'palette' },
    { id: 'models', label: '模型与服务商', icon: 'cpu' },
    { id: 'security', label: '安全与登录', icon: 'shield' },
  ];
  let activeCat = 'appearance';

  const navBtns = categories.map(cat => {
    const btn = el('button', 'ui-nav-item');
    btn.type = 'button';
    btn.innerHTML = ICONS[cat.icon];
    btn.append(el('span', '', cat.label));
    btn.onclick = () => { activeCat = cat.id; renderSettings(); };
    nav.append(btn);
    return { id: cat.id, btn };
  });

  function renderSettings() {
    settingsThemeOpt = null;
    for (const item of navBtns) item.btn.setAttribute('aria-current', item.id === activeCat ? 'page' : 'false');
    content.replaceChildren();

    if (activeCat === 'appearance') {
      const s = el('div', 'ui-section');
      const title = el('h4', 'ui-section-title');
      title.append(iconEl('palette', 'ui-sec-icon'), el('span', '', '外观'));
      settingsThemeOpt = createSegmented({
        value: root.dataset.theme || 'light',
        options: [
          { value: 'system', label: '跟随系统' },
          { value: 'light', label: '浅色' },
          { value: 'dark', label: '深色' },
        ],
        onChange(v) {
          if (v === 'light' || v === 'dark') applyPreviewTheme(v);
          showToast('主题已切换', 'success');
        },
      });
      const thinkSw = createSwitch({ checked: true, label: '显示思考过程', onChange: v => showToast(v ? '已开启思考过程' : '已隐藏思考过程') });
      const toolOpt = createSegmented({
        value: 'expanded',
        options: [
          { value: 'expanded', label: '默认展开' },
          { value: 'collapsed', label: '默认折叠' },
        ],
        onChange: () => showToast('工具面板默认状态已保存', 'success'),
      });
      s.append(
        title,
        createSettingRow('主题模式', settingsThemeOpt.root),
        createSettingRow('显示思考过程', thinkSw.root),
        createSettingRow('工具执行详情', toolOpt.root),
      );
      content.append(s);
    } else if (activeCat === 'models') {
      const s1 = el('div', 'ui-section');
      const t1 = el('h4', 'ui-section-title');
      t1.append(iconEl('cpu', 'ui-sec-icon'), el('span', '', '默认模型'));
      const defModel = createSelect({
        value: 'auto',
        options: [
          { value: 'auto', label: '跟随 Pi 默认' },
          { value: 'deepseek/v4.1-flash', label: 'DeepSeek V4.1 Flash' },
          { value: 'anthropic/claude-sonnet-4.5', label: 'Claude Sonnet 4.5' },
        ],
        onChange: () => showToast('默认模型已保存', 'success'),
      });
      s1.append(t1, createSettingRow('新对话默认模型', defModel.root));

      const s2 = el('div', 'ui-section');
      const t2 = el('h4', 'ui-section-title');
      t2.append(el('span', '', '服务商账号'));
      const providers = [
        ['Anthropic', '已连接 · OAuth', true],
        ['OpenAI', '未连接', false],
        ['DeepSeek（自定义）', 'https://api.deepseek.com/v1 · 2 个模型', true],
      ];
      s2.append(t2);
      for (const [name, meta, connected] of providers) {
        const row = el('div', 'pv-provider-row');
        const info = el('div', 'pv-provider-info');
        info.append(el('span', 't-body', name), el('span', 't-caption', meta));
        row.append(info, createButton(connected ? '管理' : '连接', { size: 'sm', onClick: () => showToast(name) }));
        s2.append(row);
      }
      const addWrap = el('div', 'pv-form-actions');
      addWrap.append(createButton('添加自定义服务商', { icon: 'plus', onClick: () => showToast('打开添加自定义服务商') }));
      s2.append(addWrap);

      content.append(s1, s2);
    } else {
      const s1 = el('div', 'ui-section');
      const t1 = el('h4', 'ui-section-title');
      t1.append(iconEl('shield', 'ui-sec-icon'), el('span', '', '登录会话'));
      const duration = createSegmented({
        value: '7',
        options: [
          { value: '7', label: '7 天' },
          { value: '15', label: '15 天' },
          { value: '30', label: '30 天' },
          { value: '90', label: '90 天' },
          { value: 'forever', label: '永久' },
        ],
        onChange: v => showToast(`登录保持时长：${v === 'forever' ? '永久' : v + ' 天'}`, 'success'),
      });
      s1.append(t1, createSettingRow('登录保持时长', duration.root));

      const s2 = el('div', 'ui-section');
      s2.append(el('h4', 'ui-section-title', '修改密码'));
      const oldPw = createPasswordInput({ placeholder: '当前密码' });
      const newPw = createPasswordInput({ placeholder: '新密码' });
      const confirmPw = createPasswordInput({ placeholder: '确认新密码' });
      const submitRow = el('div', 'pv-form-actions');
      submitRow.append(createButton('更新密码', { variant: 'primary', onClick: () => showToast('密码已更新', 'success') }));
      s2.append(
        createSettingRow('当前密码', oldPw.root),
        createSettingRow('新密码', newPw.root),
        createSettingRow('确认新密码', confirmPw.root),
        submitRow,
      );
      content.append(s1, s2);
    }
  }
  renderSettings();

  body.append(nav, content);
  modal.append(head, body);
  stage.append(modal);
  sec.append(stage);
  app.append(sec);
}
