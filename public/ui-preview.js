import { ICON_GROUPS, ICONS } from './ui/icons.js';
import {
  createButton,
  createField,
  createFormSection,
  createIconButton,
  createNavigationModal,
  createPasswordInput,
  createSearchInput,
  createSegmented,
  createSelect,
  createSettingRow,
  createStatus,
  createSwitch,
  createSwitchRow,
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
  const total = Object.keys(ICONS).length;
  const search = createSearchInput({
    placeholder: `搜索 ${total} 个图标…`,
    onChange: q => renderIcons(q),
  });
  search.root.classList.add('pv-icon-search');
  const sec = section(`二、统一线性图标库（${total} 个 · 20×20 · 1.6px 描边）`, search.root);
  const groupsWrap = el('div', 'pv-icon-groups');

  function renderIcons(filter = '') {
    groupsWrap.replaceChildren();
    const q = filter.trim().toLowerCase();
    for (const group of ICON_GROUPS) {
      const matched = group.icons.filter(name => !q || name.toLowerCase().includes(q) || group.label.includes(q));
      if (!matched.length) continue;
      const block = el('div', 'pv-icon-group');
      block.append(el('div', 'pv-icon-group-label', `${group.label}（${matched.length}）`));
      const grid = el('div', 'pv-icons');
      for (const name of matched) {
        const cell = el('button', 'pv-icon-cell');
        cell.type = 'button';
        cell.title = `点击复制图标名：${name}`;
        cell.innerHTML = ICONS[name] || '';
        cell.append(el('span', '', name));
        cell.onclick = () => {
          void navigator.clipboard?.writeText(name);
          showToast(`已复制图标名：${name}`, 'success');
        };
        grid.append(cell);
      }
      block.append(grid);
      groupsWrap.append(block);
    }
    if (!groupsWrap.childNodes.length) {
      groupsWrap.append(el('div', 't-caption', '没有匹配的图标'));
    }
  }
  renderIcons();
  sec.append(groupsWrap);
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
    createButton('取消', { variant: 'outline', onClick: () => showToast('已取消') }),
    createButton('连接中', { variant: 'primary', loading: true }),
    createButton('刷新中', { loading: true }),
    createButton('禁用', { variant: 'primary', disabled: true }),
    createButton('小按钮', { size: 'sm' }),
  );
  const r2 = el('div', 'pv-row-wrap');
  for (const [icon, label, selected] of [['sidebar', '侧栏', true], ['plus', '添加', false], ['search', '搜索', false], ['settings', '设置', false], ['copy', '复制', false], ['logout', '退出', false], ['close', '关闭', false]]) {
    const iconBtn = createIconButton(icon, {
      label,
      selected,
      onClick() {
        if (icon === 'sidebar') iconBtn.setSelected(iconBtn.getAttribute('aria-pressed') !== 'true');
        showToast(label);
      },
    });
    r2.append(iconBtn);
  }
  btnCard.append(r1, r2);

  // Switch & Segmented & Status
  const selCard = el('div', 'pv-card');
  selCard.append(el('div', 'pv-card-label', '开关、状态与分段选择'));
  const swRow = el('div', 'pv-row-wrap');
  swRow.append(
    createSwitch({ checked: true, label: '开启' }).root,
    createSwitch({ checked: false, label: '关闭' }).root,
    createSwitch({ checked: true, disabled: true, label: '禁用' }).root,
    el('span', 'ui-badge', '128K'),
    el('span', 'ui-badge', '思考'),
  );
  const statusRow = el('div', 'pv-row-wrap');
  statusRow.append(
    createStatus('已连接', 'success'),
    createStatus('处理中', 'accent'),
    createStatus('未连接', 'muted'),
    createStatus('连接失败', 'danger'),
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
  selCard.append(swRow, statusRow, seg1.root, seg2.root);

  // Inputs & Select
  const inputCard = el('div', 'pv-card');
  inputCard.append(el('div', 'pv-card-label', '输入框、校验提示与下拉选择'));
  const col = el('div', 'pv-col');
  const txt = el('input', 'ui-input');
  txt.placeholder = 'API 地址，例如 https://api.openai.com/v1';
  const pw = createPasswordInput({ placeholder: '输入 API Key 或密码', value: 'sk-demo-123456' });
  const errInput = el('input', 'ui-input');
  errInput.value = 'http://invalid';
  const errField = createField(errInput, { error: '请输入有效的接口地址' });
  errInput.oninput = () => errField.setError(/^https?:\/\/.+\..+/.test(errInput.value.trim()) ? '' : '请输入有效的接口地址');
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
  col.append(txt, pw.root, errField.root, search.root, select.root);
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
    createButton('系统设置', {
      variant: 'ghost',
      size: 'sm',
      icon: 'settings',
      onClick: () => document.getElementById('settingsPreview')?.scrollIntoView({ behavior: 'smooth' }),
    }),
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
    const sendBtn = el('button', streamingMock ? 'pv-send-btn stop' : 'pv-send-btn');
    sendBtn.type = 'button';
    sendBtn.title = sendBtn.ariaLabel = streamingMock ? '停止' : '发送';
    sendBtn.innerHTML = ICONS[streamingMock ? 'stop' : 'send'];
    sendBtn.onclick = () => {
      streamingMock = !streamingMock;
      chatDot.hidden = !streamingMock;
      renderAppFrame();
    };
    right.append(sendBtn);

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

// 5. Settings Modal Preview (Unified top header + same-surface white dual-pane)
{
  const sec = section('五、系统设置弹窗预览（通栏标题 · 同白底分栏）');
  sec.id = 'settingsPreview';
  const stage = el('div', 'pv-settings-stage');

  const settingsModal = createNavigationModal({
    title: '系统设置',
    active: 'general',
    searchable: true,
    searchPlaceholder: '搜索',
    categories: [
      { id: 'general', label: '账户与常规', icon: 'sliders', keywords: 'profile account 名称 问候 头像' },
      { id: 'appearance', label: '外观', icon: 'palette', dividerBefore: true, keywords: 'theme 浅色 深色 思考 工具' },
      { id: 'models', label: '模型与服务商', icon: 'cpu', keywords: 'provider api key deepseek anthropic' },
      { id: 'security', label: '安全与登录', icon: 'shield', keywords: 'password session 密码 登录 设备' },
      { id: 'workspace', label: '工作区', icon: 'folder', dividerBefore: true, keywords: 'data path 隔离 目录' },
    ],
    onClose: () => showToast('关闭系统设置'),
    renderContent(content, catId) {
      settingsThemeOpt = null;
      if (catId === 'general') {
        const banner = el('div', 'pv-banner');
        const bText = el('span', 'pv-banner-text');
        bText.append(iconEl('info'), el('span', '', '当前尚未配置任何模型服务商，前往完成接入即可开始对话。'));
        banner.append(bText, createButton('去配置', { size: 'sm', onClick: () => settingsModal.select('models') }));
        content.append(banner);

        const s1 = createFormSection('个人资料');
        const nameInput = el('input', 'ui-input');
        nameInput.value = 'Huaye';
        const callInput = el('input', 'ui-input');
        callInput.value = 'Huaye';
        const greetRow = createSwitchRow('在首页显示个人问候语', {
          checked: true,
          onChange: v => showToast(v ? '已开启首页问候' : '已关闭首页问候'),
        });
        const roleSelect = createSelect({
          value: 'none',
          variant: 'ghost',
          options: [
            { value: 'none', label: '请选择' },
            { value: 'dev', label: '软件开发' },
            { value: 'design', label: '界面设计' },
            { value: 'writing', label: '研究与写作' },
          ],
        });
        const idWrap = el('span', 'pv-inline-copy');
        idWrap.append(
          el('span', '', 'piweb-local-7a91c4e2'),
          createIconButton('copy', { label: '复制实例 ID', size: 'sm', onClick: () => showToast('已复制实例 ID', 'success') }),
        );
        s1.append(
          createSettingRow('头像', el('span', 'pv-avatar lg', 'H')),
          createSettingRow('显示名称', nameInput),
          createSettingRow('首页称呼', callInput),
          greetRow.root,
          createSettingRow('常用场景', roleSelect.root),
          createSettingRow('实例标识', idWrap),
        );
        content.append(s1);
      } else if (catId === 'appearance') {
        const s = createFormSection('界面与阅读');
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
        const thinkRow = createSwitchRow('显示思考过程', {
          checked: true,
          description: '在支持推理的模型回复中折叠展示思考链路。',
          onChange: v => showToast(v ? '已开启思考过程' : '已隐藏思考过程'),
        });
        const toolOpt = createSelect({
          value: 'collapsed',
          variant: 'ghost',
          options: [
            { value: 'expanded', label: '默认展开' },
            { value: 'collapsed', label: '默认折叠' },
          ],
          onChange: () => showToast('工具面板默认状态已保存', 'success'),
        });
        s.append(
          createSettingRow('主题模式', settingsThemeOpt.root),
          thinkRow.root,
          createSettingRow('工具执行详情', toolOpt.root),
        );
        content.append(s);
      } else if (catId === 'models') {
        const s1 = createFormSection('默认模型');
        const defModel = createSelect({
          value: 'auto',
          variant: 'ghost',
          options: [
            { value: 'auto', label: '跟随 Pi 默认' },
            { value: 'anthropic/sonnet-5.5', label: 'Sonnet 5.5' },
            { value: 'deepseek/v4.1-flash', label: 'DeepSeek V4.1' },
          ],
          onChange: () => showToast('默认模型已保存', 'success'),
        });
        s1.append(createSettingRow('新对话默认模型', defModel.root));

        const s2 = createFormSection('服务商账号', { subtitle: '凭据仅保存在当前项目 ./data/agent 目录内。' });
        const providers = [
          ['Anthropic', '已连接 · OAuth', true],
          ['OpenAI', '未连接', false],
          ['DeepSeek（自定义）', '已连接 · 2 个模型', true],
        ];
        for (const [name, desc, connected] of providers) {
          s2.append(createSettingRow(
            name,
            createButton(connected ? '管理' : '配置', { size: 'sm', onClick: () => showToast(name) }),
            { description: desc },
          ));
        }
        const addWrap = el('div', 'pv-form-actions');
        addWrap.append(createButton('添加自定义服务商', { icon: 'plus', size: 'sm', onClick: () => showToast('打开自定义服务商表单') }));
        s2.append(addWrap);

        content.append(s1, s2);
      } else if (catId === 'security') {
        const s1 = createFormSection('登录安全', { subtitle: '仅当开放局域网或反向代理访问时建议开启。' });
        const duration = createSelect({
          value: '30',
          variant: 'ghost',
          options: [
            { value: '7', label: '7 天' },
            { value: '30', label: '30 天' },
            { value: '90', label: '90 天' },
            { value: 'forever', label: '永久' },
          ],
          onChange: () => showToast('登录保持时长已更新', 'success'),
        });
        const oldPw = createPasswordInput({ placeholder: '当前密码' });
        const newPw = createPasswordInput({ placeholder: '新密码' });
        s1.append(
          createSettingRow('登录保持时长', duration.root),
          createSettingRow('当前密码', oldPw.root),
          createSettingRow('新密码', newPw.root),
        );
        const submitWrap = el('div', 'pv-form-actions');
        submitWrap.append(createButton('更新密码', { variant: 'primary', size: 'sm', onClick: () => showToast('密码已更新', 'success') }));
        s1.append(submitWrap);

        const s2 = createFormSection('已登录设备');
        const headRow = createSettingRow(
          '当前活跃会话',
          createButton('退出所有设备', { size: 'sm', onClick: () => showToast('已注销其他设备会话') }),
          { description: '可在异常访问时立即令全部登录态失效。' },
        );
        const table = el('table', 'ui-table');
        table.innerHTML = `
          <thead><tr><th>设备</th><th>来源</th><th>登录时间</th><th>最近活跃</th></tr></thead>
          <tbody>
            <tr><td>Chrome (Windows)</td><td>127.0.0.1</td><td>今天 00:35</td><td>刚刚</td></tr>
            <tr><td>Safari (iOS)</td><td>192.168.1.24</td><td>昨天 21:10</td><td>2 小时前</td></tr>
          </tbody>
        `;
        s2.append(headRow, table);
        content.append(s1, s2);
      } else {
        const s = createFormSection('本地数据隔离', { subtitle: 'PiWeb 不读取全局 ~/.pi 配置，所有数据均位于当前项目目录。' });
        for (const [label, pathVal] of [
          ['Agent 配置目录', './data/agent'],
          ['会话历史目录', './data/sessions'],
          ['Agent 工作目录', './data/workspace'],
        ]) {
          const valEl = el('code', '', pathVal);
          valEl.style.color = 'var(--fg-secondary)';
          s.append(createSettingRow(label, valEl));
        }
        content.append(s);
      }
    },
  });

  stage.append(settingsModal.root);
  sec.append(stage);
  app.append(sec);
}
