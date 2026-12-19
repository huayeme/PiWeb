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
  createSubpageHeader,
  createSwitch,
  createSwitchRow,
  el,
  iconEl,
  openConfirmDialog,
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
    value: 'collapsed',
    options: [
      { value: 'expanded', label: '默认展开' },
      { value: 'collapsed', label: '默认折叠' },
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
    createButton('确认弹窗', {
      size: 'sm',
      onClick: () => openConfirmDialog({
        title: '删除此对话？',
        description: '删除后该会话的历史记录将从本地移除且无法恢复。',
        confirmLabel: '删除',
        onConfirm: () => showToast('已删除对话', 'success'),
      }),
    }),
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
      { value: 'streaming', label: '生成与异常' },
    ],
    onChange(next) {
      mode = next;
      streamingMock = next === 'streaming';
      renderAppFrame();
    },
  });
  const sec = section('四、主页面效果预览（Claude 极简风格）', modeSeg.root);
  const frame = el('div', 'pv-app-frame');
  let sideCollapsed = false;

  // Sidebar
  const side = el('aside', 'pv-side');
  const sideHead = el('div', 'pv-side-head');
  const collapseSideBtn = createIconButton('sidebar', {
    label: '收起侧栏',
    size: 'sm',
    onClick() {
      sideCollapsed = true;
      syncSidebar();
    },
  });
  sideHead.append(el('span', 't-heading', 'Studio'), collapseSideBtn);

  const newBtn = el('button', 'pv-side-new');
  newBtn.type = 'button';
  newBtn.innerHTML = ICONS.newChat;
  newBtn.append(el('span', '', '新建对话'));
  newBtn.onclick = () => {
    mode = 'empty';
    streamingMock = false;
    modeSeg.setValue('empty');
    setActiveSession(0);
    renderAppFrame();
  };

  const sideList = el('div', 'pv-side-list');
  sideList.append(el('div', 'pv-side-group', '最近'));
  const demoSessions = [
    { title: '新对话', time: '刚刚', mode: 'empty' },
    { title: '梳理登录与配置文件设计', time: '5 分钟前', mode: 'chat' },
    { title: '执行自动化测试并修复报错', time: '生成中', mode: 'streaming', running: true },
    { title: '整理极简组件库规范', time: '昨天', mode: 'chat' },
  ];
  let activeSessionIdx = 0;
  const sessionEls = [];

  function setActiveSession(idx) {
    activeSessionIdx = idx;
    sessionEls.forEach((row, i) => row.classList.toggle('active', i === idx));
  }

  demoSessions.forEach((item, idx) => {
    const row = el('div', 'pv-sess' + (idx === 0 ? ' active' : ''));
    row.tabIndex = 0;
    const mainCol = el('div', 'pv-sess-main');
    const titleRow = el('div', 'pv-sess-title-row');
    if (item.running) titleRow.append(el('span', 'ui-dot accent'));
    titleRow.append(el('span', 'pv-sess-title', item.title));
    mainCol.append(titleRow, el('span', 'pv-sess-time', item.time));

    const acts = el('div', 'pv-sess-acts');
    acts.append(
      createIconButton('edit', {
        label: '重命名',
        size: 'sm',
        onClick(e) {
          e.stopPropagation();
          showToast(`重命名「${item.title}」`);
        },
      }),
      createIconButton('trash', {
        label: '删除对话',
        size: 'sm',
        onClick(e) {
          e.stopPropagation();
          openConfirmDialog({
            title: '删除此对话？',
            description: `将删除「${item.title}」的全部本地消息记录，此操作不可撤销。`,
            confirmLabel: '删除',
            onConfirm: () => showToast(`已删除「${item.title}」`, 'success'),
          });
        },
      }),
    );

    row.onclick = () => {
      setActiveSession(idx);
      mode = item.mode;
      streamingMock = item.mode === 'streaming';
      modeSeg.setValue(item.mode);
      renderAppFrame();
    };
    row.append(mainCol, acts);
    sideList.append(row);
    sessionEls.push(row);
  });

  const sideFoot = el('div', 'pv-side-foot');
  sideFoot.append(
    createButton('系统设置', {
      variant: 'ghost',
      size: 'sm',
      icon: 'settings',
      onClick: () => document.getElementById('settingsPreview')?.scrollIntoView({ behavior: 'smooth' }),
    }),
    createIconButton('logout', {
      label: '退出登录',
      size: 'sm',
      onClick: () => openConfirmDialog({
        title: '退出当前登录？',
        description: '退出后需要重新输入访问密码才能继续使用。',
        confirmLabel: '退出登录',
        tone: 'primary',
        onConfirm: () => showToast('已退出登录'),
      }),
    }),
  );
  side.append(sideHead, newBtn, sideList, sideFoot);

  // Chat pane
  const pane = el('div', 'pv-chat-pane');
  const chatTop = el('div', 'pv-chat-top');
  const expandSideBtn = createIconButton('sidebar', {
    label: '展开侧栏',
    size: 'sm',
    onClick() {
      sideCollapsed = false;
      syncSidebar();
    },
  });
  expandSideBtn.hidden = true;
  const chatTitle = el('span', 't-heading', '新对话');
  const chatDot = el('span', 'ui-dot accent');
  chatDot.hidden = true;
  chatTop.append(expandSideBtn, chatTitle, chatDot);

  function syncSidebar() {
    frame.classList.toggle('side-collapsed', sideCollapsed);
    expandSideBtn.hidden = !sideCollapsed;
  }

  const chatBody = el('div', 'pv-chat-body');
  const chatFoot = el('div', 'pv-chat-foot');
  pane.append(chatTop, chatBody, chatFoot);
  frame.append(side, pane);
  sec.append(frame);
  app.append(sec);

  function makeToolBlock({ name, target, status = 'done', body = '', open = false, mono = true }) {
    const cls = ['ui-details', status === 'error' ? 'error' : '', status === 'running' ? 'running' : ''].filter(Boolean).join(' ');
    const details = el('details', cls);
    details.open = open;
    const sum = el('summary');
    sum.append(iconEl('chevronRight', 'ui-details-chev'));
    if (name) sum.append(el('span', 'ui-details-badge', name));
    sum.append(el('span', '', target));

    const meta = el('span', 'ui-details-meta');
    if (status === 'running') {
      meta.append(el('span', 'ui-spinner'), el('span', '', '执行中…'));
    } else if (status === 'error') {
      meta.append(el('span', '', '失败'));
    } else if (status === 'done') {
      meta.append(el('span', '', '已完成'));
    }
    if (meta.childNodes.length) sum.append(meta);
    details.append(sum, el('div', mono ? 'ui-details-body mono' : 'ui-details-body', body));
    return details;
  }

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
      if (streamingMock && mode === 'empty') {
        mode = 'streaming';
        modeSeg.setValue('streaming');
      }
      renderAppFrame();
    };
    right.append(sendBtn);

    bar.append(left, right);
    box.append(ta, bar);
    return box;
  }

  let openSettingsCategory = null;

  function renderAppFrame() {
    chatBody.replaceChildren();
    chatFoot.replaceChildren();
    chatDot.hidden = !streamingMock;

    if (mode === 'empty') {
      chatTitle.textContent = '新对话';
      chatBody.className = 'pv-chat-body empty-mode';
      chatBody.append(el('h2', 't-title', '今天想做点什么？'), buildComposer());
      chatFoot.hidden = true;
    } else if (mode === 'chat') {
      chatTitle.textContent = '梳理登录与配置文件设计';
      chatBody.className = 'pv-chat-body';

      const stream = el('div', 'pv-stream');
      stream.append(el('div', 'pv-msg-user', '帮我把默认端口改成 5600，监听 127.0.0.1。'));

      const ai = el('div', 'pv-msg-ai');
      const think = makeToolBlock({
        name: '',
        target: '思考过程',
        status: '',
        body: '1. 先读取 server.mjs 确认当前默认监听端口与环境变量。\n2. 检查配置结构，保持只监听 127.0.0.1 并更新默认端口为 5600。',
        open: false,
        mono: false,
      });
      const readTool = makeToolBlock({
        name: 'read',
        target: 'server.mjs',
        status: 'done',
        body: 'const HOST = process.env.HOST || "127.0.0.1";\nconst PORT = Number(process.env.PORT || 5599);',
        open: false,
      });
      const editTool = makeToolBlock({
        name: 'edit',
        target: 'piweb.config.json',
        status: 'done',
        body: '{\n  "host": "127.0.0.1",\n  "port": 5600\n}',
        open: true,
      });

      const answer = el('p', 't-body', '已经更新默认监听配置，首次启动时会自动在项目根目录生成配置文件：');
      const code = el('div', 'pv-code');
      const copyCode = createIconButton('copy', { label: '复制代码', size: 'sm', onClick: () => showToast('代码已复制', 'success') });
      copyCode.classList.add('pv-code-copy');
      code.append(copyCode, el('pre', '', '{\n  "host": "127.0.0.1",\n  "port": 5600,\n  "secureCookies": false,\n  "trustedProxies": []\n}'));

      const msgActs = el('div', 'pv-msg-actions');
      msgActs.append(
        createIconButton('copy', { label: '复制回复', size: 'sm', onClick: () => showToast('已复制回复', 'success') }),
        createIconButton('refresh', { label: '重新生成', size: 'sm', onClick: () => showToast('重新生成回复') }),
      );

      ai.append(think, readTool, editTool, answer, code, msgActs);
      stream.append(ai);
      chatBody.append(stream);
      chatFoot.hidden = false;
      chatFoot.append(buildComposer());
    } else {
      chatTitle.textContent = '执行自动化测试并修复报错';
      chatBody.className = 'pv-chat-body';

      const stream = el('div', 'pv-stream');
      stream.append(el('div', 'pv-msg-user', '运行一下本地测试，看看鉴权接口有没有问题。'));

      const ai = el('div', 'pv-msg-ai');
      const liveThink = makeToolBlock({
        name: '',
        target: '思考过程',
        status: 'running',
        body: '先检查环境配置文件是否存在，再运行接口测试脚本验证登录态校验逻辑…',
        open: true,
        mono: false,
      });
      const errTool = makeToolBlock({
        name: 'read',
        target: '.env',
        status: 'error',
        body: 'Error: ENOENT: no such file or directory, open "./data/workspace/.env"',
        open: true,
      });
      const runTool = makeToolBlock({
        name: 'bash',
        target: 'npm test',
        status: 'running',
        body: '> piweb@0.1.0 test\n> node --test tests/auth.test.mjs\n\n✔ POST /api/auth/login rejects invalid password (18ms)',
        open: true,
      });

      const liveText = el('p', 't-body');
      liveText.append(
        document.createTextNode('工作区内没有 .env 文件，这符合数据目录隔离规则；测试正在继续运行，已完成首条登录校验用例'),
        el('span', 'pv-cursor'),
      );

      ai.append(liveThink, errTool, runTool, liveText);
      stream.append(ai);
      chatBody.append(stream);

      // Contextual inline notice above composer (e.g. when sending without a configured model)
      const notice = el('div', 'ui-alert-bar');
      const noticeText = el('span', 'ui-alert-bar-text');
      noticeText.append(iconEl('info'), el('span', '', '尚未配置可用模型服务商，完成接入后即可发送新消息。'));
      notice.append(
        noticeText,
        createButton('去配置', {
          size: 'sm',
          onClick() {
            openSettingsCategory?.('models');
            document.getElementById('settingsPreview')?.scrollIntoView({ behavior: 'smooth' });
          },
        }),
      );

      chatFoot.hidden = false;
      chatFoot.append(notice, buildComposer());
    }
  }
  renderAppFrame();

  // 5. Settings Modal Preview (Unified top header + same-surface white dual-pane + interactive subpages)
  {
    const secSettings = section('五、系统设置弹窗预览（通栏标题 · 同白底分栏 · 可进入二级子页）');
    secSettings.id = 'settingsPreview';
    const stage = el('div', 'pv-settings-stage');

    const providersState = [
      {
        id: 'anthropic',
        name: 'Anthropic',
        custom: false,
        connected: true,
        authMode: 'oauth',
        baseUrl: 'https://api.anthropic.com',
        apiKey: '',
        models: [
          { id: 'claude-sonnet-4.5', name: 'Claude Sonnet 4.5', ctx: '200K', thinking: true, enabled: true },
          { id: 'claude-opus-4.5', name: 'Claude Opus 4.5', ctx: '200K', thinking: true, enabled: true },
          { id: 'claude-haiku-4.5', name: 'Claude Haiku 4.5', ctx: '200K', thinking: false, enabled: false },
        ],
      },
      {
        id: 'openai',
        name: 'OpenAI',
        custom: false,
        connected: false,
        authMode: 'apikey',
        baseUrl: 'https://api.openai.com/v1',
        apiKey: '',
        models: [
          { id: 'gpt-5', name: 'GPT-5', ctx: '256K', thinking: true, enabled: true },
          { id: 'gpt-5-mini', name: 'GPT-5 Mini', ctx: '128K', thinking: true, enabled: true },
        ],
      },
      {
        id: 'deepseek',
        name: 'DeepSeek',
        custom: true,
        connected: true,
        protocol: 'openai',
        baseUrl: 'https://api.deepseek.com/v1',
        apiKey: 'sk-deepseek-demo-9876',
        models: [
          { id: 'deepseek-chat', name: 'DeepSeek V4.1 Flash', ctx: '128K', thinking: true, enabled: true },
          { id: 'deepseek-reasoner', name: 'DeepSeek R1', ctx: '128K', thinking: true, enabled: true },
        ],
      },
    ];

    /** @type {null | { type: 'official', providerId: string } | { type: 'custom', providerId: string | null }} */
    let modelSubpage = null;

    const settingsModal = createNavigationModal({
      title: '系统设置',
      active: 'general',
      searchable: true,
      searchPlaceholder: '搜索',
      categories: [
        { id: 'general', label: '账户与常规', icon: 'sliders', keywords: 'profile account 名称 问候 头像' },
        { id: 'appearance', label: '外观', icon: 'palette', dividerBefore: true, keywords: 'theme 浅色 深色 思考 工具' },
        { id: 'models', label: '模型与服务商', icon: 'cpu', keywords: 'provider api key deepseek anthropic openai' },
        { id: 'security', label: '安全与登录', icon: 'shield', keywords: 'password session 密码 登录 设备' },
        { id: 'workspace', label: '工作区', icon: 'folder', dividerBefore: true, keywords: 'data path 隔离 目录' },
      ],
      onClose: () => showToast('关闭系统设置'),
      renderContent(content, catId) {
        settingsThemeOpt = null;
        if (catId !== 'models') modelSubpage = null;

        if (catId === 'general') {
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
          const toolOpt = createSegmented({
            value: 'collapsed',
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
          renderModelsPane(content);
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
          const oldPw = createPasswordInput({ placeholder: '输入当前密码' });
          const newPw = createPasswordInput({ placeholder: '输入新密码（至少 8 位）' });
          const confirmPw = createPasswordInput({ placeholder: '再次输入新密码' });
          const confirmField = createField(confirmPw.root);

          function validateConfirm() {
            const a = newPw.input.value;
            const b = confirmPw.input.value;
            if (b && a !== b) {
              confirmField.setError('两次输入的新密码不一致');
              return false;
            }
            confirmField.setError('');
            return true;
          }
          newPw.input.oninput = validateConfirm;
          confirmPw.input.oninput = validateConfirm;

          s1.append(
            createSettingRow('登录保持时长', duration.root),
            createSettingRow('当前密码', oldPw.root),
            createSettingRow('新密码', newPw.root),
            createSettingRow('确认新密码', confirmField.root),
          );
          const submitWrap = el('div', 'pv-form-actions');
          submitWrap.append(createButton('更新密码', {
            variant: 'primary',
            size: 'sm',
            onClick() {
              if (!newPw.input.value) {
                confirmField.setError('请先输入新密码');
                return;
              }
              if (newPw.input.value !== confirmPw.input.value) {
                confirmField.setError('两次输入的新密码不一致');
                return;
              }
              confirmField.setError('');
              showToast('密码已更新', 'success');
            },
          }));
          s1.append(submitWrap);

          const s2 = createFormSection('已登录设备');
          const headRow = createSettingRow(
            '当前活跃会话',
            createButton('退出所有设备', {
              size: 'sm',
              onClick: () => openConfirmDialog({
                title: '退出所有已登录设备？',
                description: '除当前浏览器外，其余设备将立即失效并需要重新输入密码。',
                confirmLabel: '全部退出',
                onConfirm: () => showToast('已注销其他设备会话', 'success'),
              }),
            }),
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

    function renderModelsPane(content) {
      content.replaceChildren();

      // Subpage 1: Official Provider Config / Manage
      if (modelSubpage?.type === 'official') {
        const provider = providersState.find(p => p.id === modelSubpage.providerId);
        if (!provider) { modelSubpage = null; renderModelsPane(content); return; }

        content.append(createSubpageHeader(provider.name, {
          onBack() { modelSubpage = null; renderModelsPane(content); },
          right: createStatus(provider.connected ? '已连接' : '未连接', provider.connected ? 'success' : 'muted'),
        }));

        const sAuth = createFormSection('连接配置');
        const authSeg = createSegmented({
          value: provider.authMode,
          options: [
            { value: 'oauth', label: 'OAuth 账号' },
            { value: 'apikey', label: 'API Key' },
          ],
          onChange(next) {
            provider.authMode = next;
            renderModelsPane(content);
          },
        });
        sAuth.append(createSettingRow('认证方式', authSeg.root));

        if (provider.authMode === 'oauth') {
          sAuth.append(createSettingRow(
            '账号授权',
            createButton(provider.connected ? '重新授权' : '前往 OAuth 登录', {
              variant: provider.connected ? 'default' : 'primary',
              size: 'sm',
              onClick() {
                provider.connected = true;
                showToast(`${provider.name} OAuth 授权成功`, 'success');
                renderModelsPane(content);
              },
            }),
            { description: provider.connected ? '已通过 OAuth 绑定，凭据保存在 ./data/agent/auth.json' : '打开官方授权页并在完成后自动写入本地凭据。' },
          ));
        } else {
          const keyInput = createPasswordInput({ placeholder: 'sk-...', value: provider.apiKey });
          const urlInput = el('input', 'ui-input');
          urlInput.value = provider.baseUrl;
          urlInput.placeholder = '默认官方地址（可选填代理地址）';
          sAuth.append(
            createSettingRow('API Key', keyInput.root),
            createSettingRow('接口地址', urlInput, { description: '留空使用官方默认地址。' }),
          );
          const testBtn = createButton('测试连接', {
            size: 'sm',
            onClick() {
              testBtn.setLoading(true);
              setTimeout(() => {
                testBtn.setLoading(false);
                showToast(`${provider.name} 连接测试通过`, 'success');
              }, 700);
            },
          });
          const saveBtn = createButton('保存配置', {
            variant: 'primary',
            size: 'sm',
            onClick() {
              provider.apiKey = keyInput.input.value;
              provider.baseUrl = urlInput.value;
              provider.connected = true;
              showToast(`已保存 ${provider.name} 配置`, 'success');
              renderModelsPane(content);
            },
          });
          const acts = el('div', 'pv-form-actions split');
          const leftSlot = el('div');
          if (provider.connected) {
            leftSlot.append(createButton('断开连接', {
              variant: 'ghost',
              size: 'sm',
              onClick: () => openConfirmDialog({
                title: `断开 ${provider.name}？`,
                description: '将清除当前保存的凭据，你可以随时重新配置。',
                confirmLabel: '断开连接',
                onConfirm() {
                  provider.connected = false;
                  provider.apiKey = '';
                  showToast(`已断开 ${provider.name}`);
                  renderModelsPane(content);
                },
              }),
            }));
          }
          const rightSlot = el('div', 'pv-form-actions-right');
          rightSlot.append(testBtn, saveBtn);
          acts.append(leftSlot, rightSlot);
          sAuth.append(acts);
        }

        const sModels = createFormSection('可用模型', { subtitle: '控制是否在主界面模型选择器中展示。' });
        for (const m of provider.models) {
          const item = el('div', 'pv-model-item');
          const info = el('div', 'pv-model-info');
          const tags = el('div', 'pv-model-tags');
          tags.append(el('span', 't-body', m.name), el('span', 'ui-badge', m.ctx));
          if (m.thinking) tags.append(el('span', 'ui-badge', '思考'));
          info.append(tags, el('span', 't-caption', m.id));
          const sw = createSwitch({
            checked: m.enabled,
            label: m.name,
            onChange(v) { m.enabled = v; showToast(`${m.name} 已${v ? '启用' : '停用'}`); },
          });
          item.append(info, sw.root);
          sModels.append(item);
        }

        content.append(sAuth, sModels);
        return;
      }

      // Subpage 2: Add / Edit Custom Provider
      if (modelSubpage?.type === 'custom') {
        const existing = modelSubpage.providerId
          ? providersState.find(p => p.id === modelSubpage.providerId)
          : null;
        const draft = existing
          ? { ...existing, models: existing.models.map(m => ({ ...m })) }
          : {
              id: 'custom-' + Date.now(),
              name: '',
              custom: true,
              connected: true,
              protocol: 'openai',
              baseUrl: '',
              apiKey: '',
              models: [{ id: 'my-model-1', name: '自定义模型 1', ctx: '128K', thinking: false, enabled: true }],
            };

        content.append(createSubpageHeader(existing ? `${existing.name}（自定义）` : '添加自定义服务商', {
          onBack() { modelSubpage = null; renderModelsPane(content); },
        }));

        const sBase = createFormSection('基础信息');
        const nameInput = el('input', 'ui-input');
        nameInput.placeholder = '例如 DeepSeek / Ollama / OpenRouter';
        nameInput.value = draft.name;

        const protoSeg = createSegmented({
          value: draft.protocol || 'openai',
          options: [
            { value: 'openai', label: 'OpenAI 兼容' },
            { value: 'anthropic', label: 'Anthropic 兼容' },
          ],
          onChange(v) { draft.protocol = v; },
        });

        const urlInput = el('input', 'ui-input');
        urlInput.placeholder = 'https://api.example.com/v1';
        urlInput.value = draft.baseUrl;
        const urlField = createField(urlInput);

        const keyInput = createPasswordInput({ placeholder: '输入 API Key（本地服务可留空）', value: draft.apiKey });

        sBase.append(
          createSettingRow('服务商名称', nameInput),
          createSettingRow('接口协议', protoSeg.root),
          createSettingRow('接口地址', urlField.root),
          createSettingRow('API Key', keyInput.root),
        );

        const sList = createFormSection('模型列表', { subtitle: '添加该服务商支持调用的模型 ID 与显示名称。' });
        const listWrap = el('div');

        function renderCustomModels() {
          listWrap.replaceChildren();
          for (let i = 0; i < draft.models.length; i++) {
            const m = draft.models[i];
            const row = el('div', 'pv-model-item');
            const info = el('div', 'pv-model-info');
            const tags = el('div', 'pv-model-tags');
            tags.append(el('span', 't-body', m.name || m.id), el('span', 'ui-badge', m.ctx || '128K'));
            if (m.thinking) tags.append(el('span', 'ui-badge', '思考'));
            info.append(tags, el('span', 't-caption', m.id));
            row.append(
              info,
              createIconButton('trash', {
                label: '移除模型',
                size: 'sm',
                onClick() {
                  draft.models.splice(i, 1);
                  renderCustomModels();
                },
              }),
            );
            listWrap.append(row);
          }
          if (!draft.models.length) {
            listWrap.append(el('p', 't-caption', '尚未添加模型，请在下方填入模型 ID。'));
          }
        }
        renderCustomModels();

        const addRow = el('div', 'pv-inline-add');
        const newIdInput = el('input', 'ui-input');
        newIdInput.placeholder = '模型 ID，如 deepseek-r1';
        const newNameInput = el('input', 'ui-input');
        newNameInput.placeholder = '显示名称（选填）';
        const addModelBtn = createButton('添加', {
          icon: 'plus',
          onClick() {
            const id = newIdInput.value.trim();
            if (!id) { showToast('请输入模型 ID', 'error'); return; }
            draft.models.push({ id, name: newNameInput.value.trim() || id, ctx: '128K', thinking: false, enabled: true });
            newIdInput.value = '';
            newNameInput.value = '';
            renderCustomModels();
          },
        });
        addRow.append(newIdInput, newNameInput, addModelBtn);
        sList.append(listWrap, addRow);

        const acts = el('div', 'pv-form-actions split');
        const leftSlot = el('div');
        if (existing) {
          leftSlot.append(createButton('删除服务商', {
            variant: 'ghost',
            size: 'sm',
            onClick: () => openConfirmDialog({
              title: `删除「${existing.name}」？`,
              description: '删除后该服务商及其自定义模型配置将从本地移除。',
              confirmLabel: '删除',
              onConfirm() {
                const idx = providersState.findIndex(p => p.id === existing.id);
                if (idx >= 0) providersState.splice(idx, 1);
                modelSubpage = null;
                showToast(`已删除「${existing.name}」`, 'success');
                renderModelsPane(content);
              },
            }),
          }));
        }

        const testBtn = createButton('测试连接', {
          size: 'sm',
          onClick() {
            testBtn.setLoading(true);
            setTimeout(() => {
              testBtn.setLoading(false);
              showToast('接口连通正常', 'success');
            }, 700);
          },
        });
        const saveBtn = createButton('保存', {
          variant: 'primary',
          size: 'sm',
          onClick() {
            const u = urlInput.value.trim();
            if (!/^https?:\/\/.+/.test(u)) {
              urlField.setError('请输入以 http:// 或 https:// 开头的接口地址');
              return;
            }
            urlField.setError('');
            draft.name = nameInput.value.trim() || '自定义服务商';
            draft.baseUrl = u;
            draft.apiKey = keyInput.input.value;
            if (existing) Object.assign(existing, draft);
            else providersState.push(draft);
            modelSubpage = null;
            showToast(`已保存「${draft.name}」`, 'success');
            renderModelsPane(content);
          },
        });
        const rightSlot = el('div', 'pv-form-actions-right');
        rightSlot.append(testBtn, saveBtn);
        acts.append(leftSlot, rightSlot);

        content.append(sBase, sList, acts);
        return;
      }

      // Main Models Overview List
      const s1 = createFormSection('默认模型');
      const defModel = createSelect({
        value: 'auto',
        variant: 'ghost',
        options: [
          { value: 'auto', label: '跟随 Pi 默认' },
          { value: 'anthropic/claude-sonnet-4.5', label: 'Claude Sonnet 4.5' },
          { value: 'deepseek/v4.1-flash', label: 'DeepSeek V4.1 Flash' },
          { value: 'deepseek/r1', label: 'DeepSeek R1' },
        ],
        onChange: () => showToast('默认模型已保存', 'success'),
      });
      s1.append(createSettingRow('新对话默认模型', defModel.root));

      const s2 = createFormSection('服务商账号', { subtitle: '凭据仅保存在当前项目 ./data/agent 目录内。' });
      for (const p of providersState) {
        const desc = p.custom
          ? (p.connected ? `已连接 · ${p.models.length} 个模型` : '未连接')
          : (p.connected ? `已连接 · ${p.authMode === 'oauth' ? 'OAuth' : 'API Key'}` : '未连接');
        s2.append(createSettingRow(
          p.custom ? `${p.name}（自定义）` : p.name,
          createButton(p.connected ? '管理' : '配置', {
            size: 'sm',
            onClick() {
              modelSubpage = p.custom
                ? { type: 'custom', providerId: p.id }
                : { type: 'official', providerId: p.id };
              renderModelsPane(content);
            },
          }),
          { description: desc },
        ));
      }
      const addWrap = el('div', 'pv-form-actions');
      addWrap.append(createButton('添加自定义服务商', {
        icon: 'plus',
        size: 'sm',
        onClick() {
          modelSubpage = { type: 'custom', providerId: null };
          renderModelsPane(content);
        },
      }));
      s2.append(addWrap);

      content.append(s1, s2);
    }

    openSettingsCategory = id => settingsModal.select(id);

    stage.append(settingsModal.root);
    secSettings.append(stage);
    app.append(secSettings);
  }
}

// 6. Standalone Login Page Preview (Sign-in / First-time Setup)
{
  let loginMode = 'signin';
  const loginSeg = createSegmented({
    value: 'signin',
    options: [
      { value: 'signin', label: '密码登录' },
      { value: 'setup', label: '首次设置密码' },
    ],
    onChange(next) {
      loginMode = next;
      renderLogin();
    },
  });
  const sec = section('六、独立登录页预览', loginSeg.root);
  const stage = el('div', 'pv-login-stage');

  function renderLogin() {
    stage.replaceChildren();
    const card = el('div', 'pv-login-card');
    const head = el('div', 'pv-login-head');

    if (loginMode === 'signin') {
      head.append(
        el('h2', 't-title', 'PiWeb'),
        el('p', 't-caption', '请输入访问密码以继续'),
      );
      const form = el('div', 'pv-login-form');
      const pw = createPasswordInput({ placeholder: '访问密码' });
      const pwField = createField(pw.root);
      pw.input.oninput = () => pwField.setError('');

      const meta = el('div', 'pv-login-meta');
      const keepSel = createSelect({
        value: '30',
        variant: 'ghost',
        options: [
          { value: '7', label: '保持 7 天' },
          { value: '30', label: '保持 30 天' },
          { value: '90', label: '保持 90 天' },
          { value: 'forever', label: '永久保持' },
        ],
      });
      meta.append(el('span', 't-caption', '登录有效时长'), keepSel.root);

      const submit = createButton('登录', {
        variant: 'primary',
        onClick() {
          if (!pw.input.value.trim()) {
            pwField.setError('请输入访问密码');
            return;
          }
          submit.setLoading(true);
          setTimeout(() => {
            submit.setLoading(false);
            if (pw.input.value === 'wrong') {
              pwField.setError('密码错误，请重试');
            } else {
              showToast('登录成功', 'success');
            }
          }, 600);
        },
      });
      submit.classList.add('pv-login-submit');
      form.append(pwField.root, meta, submit);
      card.append(head, form);
    } else {
      head.append(
        el('h2', 't-title', '设置访问密码'),
        el('p', 't-caption', '首次开启远程访问保护，请设置个人登录密码'),
      );
      const form = el('div', 'pv-login-form');
      const pw1 = createPasswordInput({ placeholder: '新密码（至少 8 位）' });
      const pw2 = createPasswordInput({ placeholder: '再次输入以确认密码' });
      const pw2Field = createField(pw2.root);

      const checkMatch = () => {
        if (pw2.input.value && pw1.input.value !== pw2.input.value) {
          pw2Field.setError('两次输入的密码不一致');
          return false;
        }
        pw2Field.setError('');
        return true;
      };
      pw1.input.oninput = checkMatch;
      pw2.input.oninput = checkMatch;

      const submit = createButton('完成设置并进入', {
        variant: 'primary',
        onClick() {
          if (pw1.input.value.length < 8) {
            pw2Field.setError('密码长度不能少于 8 位');
            return;
          }
          if (!checkMatch() || pw1.input.value !== pw2.input.value) {
            pw2Field.setError('两次输入的密码不一致');
            return;
          }
          submit.setLoading(true);
          setTimeout(() => {
            submit.setLoading(false);
            showToast('访问密码已设置', 'success');
          }, 600);
        },
      });
      submit.classList.add('pv-login-submit');
      form.append(pw1.root, pw2Field.root, submit);
      card.append(head, form);
    }
    stage.append(card);
  }

  renderLogin();
  sec.append(stage);
  app.append(sec);
}
