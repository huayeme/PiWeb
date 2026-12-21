import { layoutPrompt, layoutReplyTemplate } from './ui-preview-templates.js';
import { ICON_GROUPS, ICONS } from './ui/icons.js';
import { openHistory } from './ui-preview-history.js';
import { openPromptPage, openSessionSettings } from './ui-preview-prompts.js';
import { createWorkspacePreview, workspaceEntries } from './ui-preview-workspace.js';
import {
  closeMenu,
  createActionBar,
  createAttachmentBar,
  createButton,
  createCheckbox,
  createEmptyState,
  createField,
  createFormSection,
  createGlobalSearchModal,
  createIconButton,
  createNavigationModal,
  createPasswordInput,
  createReadOnlyText,
  createSearchHighlighter,
  createSearchInput,
  createSegmented,
  createSelect,
  createSettingRow,
  createStatus,
  createSwitch,
  createSwitchRow,
  el,
  iconEl,
  openConfirmDialog,
  openGlobalSearchDialog,
  openPopoverMenu,
  setFormActions,
  showCopyFeedback,
  showToast,
  trapModalTab,
} from './ui/components.js';

const root = document.documentElement;
const app = document.getElementById('app');
const mobile = root.hasAttribute('data-mobile') ? await import('./mobile/mobile.js') : null;
const standalone = !!mobile || new URLSearchParams(location.search).has('app');
if (standalone) {
  if (!mobile) document.title = 'PiWeb · 交互预览';
  app.className = 'pv-standalone';
} else {
  document.querySelector('.pv-header').hidden = false;
}

// Top theme toggle
let settingsThemeOpt = null;
let themeMode = mobile ? 'system' : root.dataset.theme || 'light';
const systemDark = matchMedia('(prefers-color-scheme: dark)');
function applyPreviewTheme(next) {
  themeMode = next;
  const resolved = next === 'system' ? (systemDark.matches ? 'dark' : 'light') : next;
  root.dataset.theme = resolved;
  themeSegmented?.setValue(resolved);
  settingsThemeOpt?.setValue(next);
}

const themeSegmented = standalone ? null : createSegmented({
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
if (mobile) applyPreviewTheme(themeMode);
if (themeSegmented) document.getElementById('themeSwitch').append(themeSegmented.root);

systemDark.addEventListener('change', () => {
  if (themeMode === 'system') applyPreviewTheme('system');
});

async function copyText(text, { button, message }) {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    return showToast('复制失败，请手动复制', 'error');
  }
  if (button) showCopyFeedback(button);
  else showToast(message, 'success');
}

function section(title, rightControl = null) {
  const sec = el('section', 'pv-section');
  const head = el('div', 'pv-section-head');
  head.append(el('h2', 't-heading', title));
  if (rightControl) head.append(rightControl);
  sec.append(head);
  return sec;
}

// 1. Colors, Typography & Spacing
if (!standalone) {
  const sec = section('一、色彩、字号与留白规范');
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
  typeCard.append(el('div', 'pv-card-label', '全局字号层级'));
  const list = el('div', 'pv-type-list');
  const tiers = [
    ['t-title', '今天想聊点什么？', 'Title · 20px / 600'],
    ['t-heading', '系统设置', 'Heading · 16px / 600'],
    ['t-section', '默认模型', 'Section · 15px / 600'],
    ['t-body', '流式回复与工具执行过程保持一致的阅读节奏。', 'Body · 14px / 400'],
    ['t-caption', '5 分钟前 · DeepSeek V4.1 · 128K', 'Caption · 12px / 400'],
    ['t-menu-group', 'Anthropic', 'Menu group · 11px / 500'],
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

  const spaceCard = el('div', 'pv-card');
  spaceCard.append(el('div', 'pv-card-label', '全局留白、滚动与对齐规范（4px 基准网格）'));
  const spaceList = el('div', 'pv-type-list');
  const spacings = [
    ['--gap-inline', '8px', '行内控件间距', '同组相邻按钮、标签与图标、同行控件'],
    ['--gap-item', '12px', '设置行上下留白', '设置行内部上下内边距、列表与行内添加栏间距'],
    ['--sp-4', '16px', '分区标题到首行', '分区标题与下方第一行内容之间的视觉间距'],
    ['--gap-actions', '20px', '内容底部到操作栏', '所有表单、列表底部到下方操作按钮栏的统一留白'],
    ['--gap-section', '24px', '分区与分区之间', '相邻设置分区之间、内容画布上下内边距'],
    ['--pad-panel-x', '32px', '画布左右内边距', '系统设置一级内容区与二级整窗页的左右留白'],
  ];
  for (const [token, px, name, usage] of spacings) {
    const row = el('div', 'pv-type-item');
    const left = el('div', 'pv-space-left');
    const bar = el('span', 'pv-space-bar');
    bar.style.width = `var(${token})`;
    left.append(bar, el('span', 't-body', name), el('span', 't-caption', usage));
    row.append(left, el('span', 'pv-type-spec', `${token} · ${px}`));
    spaceList.append(row);
  }
  const scrollRow = el('div', 'pv-type-item');
  const scrollLeft = el('div', 'pv-space-left');
  scrollLeft.append(el('span', 't-body', '滚动条零挤压'), el('span', 't-caption', '全局隐藏滚动条（保留滚轮、触控与键盘滚动），避免滚动出现/消失时水平挤压页面'));
  scrollRow.append(scrollLeft, el('span', 'pv-type-spec', 'scrollbar-width: none · 0px'));
  spaceList.append(scrollRow);

  const alignRow = el('div', 'pv-type-item');
  const alignLeft = el('div', 'pv-space-left');
  alignLeft.append(el('span', 't-body', '图文光学居中'), el('span', 't-caption', '字体层校准中英文垂直度量，所有图文组件统一 .ui-icon 包裹与行高，杜绝文字偏高'));
  alignRow.append(alignLeft, el('span', 'pv-type-spec', 'ascent/descent-override · .ui-icon'));
  spaceList.append(alignRow);
  spaceCard.append(spaceList);

  sec.append(grid, spaceCard);
  app.append(sec);
}

// 2. Icons
if (!standalone) {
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
        cell.append(iconEl(name), el('span', '', name));
        cell.onclick = () => {
          void copyText(name, { message: `已复制图标名：${name}` });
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

// 组件展示和对话里的静态缩略图共用同一张插画。
const landscape = `<svg xmlns="http://www.w3.org/2000/svg" width="800" height="500" viewBox="0 0 800 500">
    <linearGradient id="sky" x2="0" y2="1"><stop stop-color="#a9ccde"/><stop offset=".6" stop-color="#ffebca"/></linearGradient>
    <path fill="url(#sky)" d="M0 0h800v500H0z"/>
    <circle cx="490" cy="165" r="64" fill="#ffae72"/>
    <path fill="#99b9bd" d="M0 195Q120 260 226 210T420 246T610 210T800 155V500H0Z"/>
    <path fill="#568a95" d="M0 300Q100 214 255 282T514 305T800 218V500H0Z"/>
    <path fill="#245665" d="M0 332Q120 290 281 373T599 365T800 310V500H0Z"/>
    <path fill="#133c48" d="M0 430Q150 377 355 435T800 399V500H0Z"/>
  </svg>`;

// 3. Base Components
if (!standalone) {
  const sec = section('三、基础组件');
  sec.id = 'componentsPreview';
  const grid = el('div', 'pv-grid-2');

  // Attachments
  const attachmentCard = el('div', 'pv-card');
  const attachmentRow = el('div', 'pv-row-wrap');
  const attachments = createAttachmentBar({ files: [
    new File([landscape], '远山.svg', { type: 'image/svg+xml' }),
    { name: '产品需求.pdf', size: 1468006 },
    { name: 'README.md', size: 4915 },
  ] });
  attachmentRow.append(attachments.root, attachments.addButton);
  attachmentCard.append(el('div', 'pv-card-label', '附件预览'), attachmentRow);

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
  );
  const r2 = el('div', 'pv-row-wrap');
  for (const [icon, label, selected] of [['sidebar', '侧栏', true], ['plus', '添加', false], ['search', '搜索', false], ['settings', '设置', false], ['copy', '复制', false], ['logout', '退出', false], ['close', '关闭', false]]) {
    const iconBtn = createIconButton(icon, {
      label,
      selected,
      onClick() {
        if (icon === 'copy') return showCopyFeedback(iconBtn);
        if (icon === 'sidebar') iconBtn.setSelected(iconBtn.getAttribute('aria-pressed') !== 'true');
        showToast(label);
      },
    });
    r2.append(iconBtn);
  }
  btnCard.append(r1, r2);

  // Switch & Segmented & Status
  const selCard = el('div', 'pv-card');
  selCard.append(el('div', 'pv-card-label', '开关、状态、分段选择与复选框'));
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
  const checks = el('div', 'pv-row-wrap');
  for (const label of ['未选', '已选', '部分选中']) {
    const check = createCheckbox({ label });
    check.checked = label === '已选';
    check.indeterminate = label === '部分选中';
    checks.append(check);
  }
  selCard.append(swRow, statusRow, seg1.root, seg2.root, checks);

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
    createButton('普通提示', { onClick: () => showToast('已复制代码内容', 'info') }),
    createButton('成功提示', { onClick: () => showToast('密码已更新', 'success') }),
    createButton('错误提示', { onClick: () => showToast('API Key 验证失败', 'error') }),
    createButton('确认弹窗', {
      onClick: () => openConfirmDialog({
        title: '删除此对话？',
        description: '删除后该对话的历史记录将从本地移除且无法恢复。',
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
  toolBlock.append(toolSum, el('div', 'ui-details-body', 'const PORT = 5600;\nconst HOST = "127.0.0.1";'));

  fbCard.append(toasts, thinkBlock, toolBlock);

  const readOnlyCard = el('div', 'pv-card');
  readOnlyCard.append(
    el('div', 'pv-card-label', '只读文本'),
    createReadOnlyText({
      label: '只读文本示例',
      text: '提交前运行项目测试。\n在提交说明中列出影响范围和验证结果。',
    }),
  );

  grid.append(btnCard, selCard, inputCard, fbCard);
  sec.append(attachmentCard, grid, readOnlyCard);
  app.append(sec);
}

// 4. Main Page Mockup
{
  const blank = { mode: 'empty' };
  let activeSession = blank;
  let drawer;
  const profileState = { displayName: 'Huaye', callName: 'Huaye', customAvatar: false };
  const appearance = { greet: true, thinking: true, tools: 'collapsed' };
  let selectedModel = 'deepseek/deepseek-chat';
  let modelGroups, syncModel;
  let selectedThinking = { value: 'high', label: '高' };

  const modeSeg = standalone ? null : createSegmented({
    value: 'empty',
    options: [
      { value: 'empty', label: '空态首页' },
      { value: 'chat', label: '对话流' },
      { value: 'streaming', label: '生成与异常' },
    ],
    onChange(next) {
      selectSession(workspaces.current.sessions.find(s => !s.archived && s.mode === next), next);
    },
  });
  const sec = modeSeg && section('四、主页面', modeSeg.root);
  const frame = el('div', 'pv-app-frame');
  let sideCollapsed = false;
  let compactOpen = false;
  const compact = matchMedia('(max-width: 860px)');

  // Sidebar
  const side = el('aside', 'pv-side');
  const sideHead = el('div', 'pv-side-head');
  const collapseSideBtn = createIconButton('sidebar', {
    label: '收起侧栏',
    onClick() {
      if (compact.matches) return closeCompactSide();
      sideCollapsed = true;
      syncSidebar();
    },
  });
  function confirmDiscardChanges() {
    return new Promise(resolve => {
      openConfirmDialog({
        title: '放弃未保存的更改？',
        description: '离开后当前页面尚未保存的修改将丢失。',
        confirmLabel: '放弃更改',
        cancelLabel: '继续编辑',
        tone: 'danger',
        onConfirm: () => resolve(true),
        onCancel: () => resolve(false),
      });
    });
  }

  let settingsModal, embeddedSearch, openSettingsCategory;
  let returnToChat = false;
  function refreshSearchPreview() {
    if (embeddedSearch) embeddedSearch.setQuery(embeddedSearch.input.value);
  }
  const workspaceName = el('span', 'pv-side-name t-heading');
  const workspaces = createWorkspacePreview({
    onRename: syncWorkspaceName,
    onSwitch() {
      syncWorkspaceName();
      renderSessions();
      startBlankChat();
      refreshSearchPreview();
    },
  });
  function syncWorkspaceName() {
    workspaceName.title = workspaceName.textContent = workspaces.current.name;
  }
  syncWorkspaceName();
  sideHead.append(workspaceName, collapseSideBtn);

  const newBtn = createButton('新建对话', { icon: 'newChat', onClick: startBlankChat });
  newBtn.classList.add('pv-side-new');
  function startBlankChat() {
    selectSession(mobile ? blank : null);
  }

  const sideList = el('div', 'pv-side-list');
  const sessionViews = new Map();
  let historyView;
  let syncComposer;

  // 每条对话独立演示回复。切到别处继续计时，停止后不再触发完成提醒。
  function setGeneration(item, state) {
    clearTimeout(item.replyTimer);
    item.generation = state;
    item.unread = state === 'done' && item !== activeSession;
    item.time = '刚刚';
    const turn = item.turns?.at(-1);
    if (turn?.pending && state !== 'running') {
      turn.pending = false;
      turn.answer = state === 'stopped' ? '已停止' : '当前为界面预览，消息仅保留在本页。';
    }
    if (state === 'running') {
      item.replyTimer = setTimeout(() => setGeneration(item, 'done'), 6000);
    }
    syncSessionActivity(item);
  }

  // 压缩只演示状态，不改动对话内容，也不生成新消息或未读提醒。
  function startCompaction(item, instructions = '') {
    if (item.archived || item.generation === 'running' || item.compaction) return false;
    if (item.mode === 'empty') {
      showToast('当前对话无需压缩');
      return false;
    }
    if (item !== activeSession) selectSession(item);
    item.compaction = {
      instructions,
      timer: setTimeout(() => finishCompaction(item), 6000),
    };
    syncSessionActivity(item);
    showToast('正在压缩上下文');
    return true;
  }

  function finishCompaction(item, stopped = false) {
    clearTimeout(item.compaction.timer);
    item.compaction = null;
    syncSessionActivity(item);
    showToast(stopped ? '已停止压缩' : '上下文已压缩', stopped ? 'info' : 'success');
  }

  function syncSessionActivity(item) {
    sessionViews.get(item)?.();
    if (item === activeSession) syncComposer();
    // 后台完成时不要重置正在用键盘浏览的搜索结果。
    if (!embeddedSearch?.root.contains(document.activeElement)) refreshSearchPreview();
  }

  function sessionMeta(item) {
    if (item.compaction) return '压缩中';
    if (item.generation === 'running') return '生成中';
    if (item.generation === 'stopped') return '已停止';
    return item.time;
  }

  function selectSession(item, mode = 'empty') {
    if (!settingsModal?.root.isConnected) drawer?.close();
    closeCompactSide();
    const previous = activeSession;
    activeSession = item ?? { mode, generation: mode === 'streaming' ? 'running' : undefined };
    activeSession.unread = false;
    sessionViews.get(previous)?.();
    sessionViews.get(activeSession)?.();
    historyView?.syncCurrent();
    modeSeg?.setValue(activeSession.mode);
    renderAppFrame();
    // 首屏保留运行中的样例，首次打开后开始模拟完成。
    if (activeSession.generation === 'running' && !activeSession.replyTimer) {
      setGeneration(activeSession, 'running');
    }
  }

  function renderSessions() {
    sessionViews.clear();
    sideList.replaceChildren();
    const visible = workspaces.current.sessions.filter(item => !item.archived);
    const favorites = visible.filter(item => item.starred);
    const recent = visible.filter(item => !item.starred);
    function group(label, items) {
      sideList.append(el('div', 'pv-side-group ui-section-head t-group', label));
      items.forEach(appendSession);
    }
    if (favorites.length) group('收藏', favorites);
    if (recent.length || !favorites.length) group('最近', recent);
  }

  const branchSuffix = / · 分支\d+$/;

  function setSessionTitle(node, text) {
    node.title = text;
    const base = text.replace(branchSuffix, '');
    if (base === text) {
      node.textContent = text;
      return;
    }
    // 标题过长时只省略原名，保留分支编号。
    const line = el('span', 'pv-branch-title');
    line.append(el('span', '', base), text.slice(base.length));
    node.replaceChildren(line);
  }

  function renameSession(item, title) {
    const input = el('input', 'pv-sess-title t-body');
    input.ariaLabel = '对话名称';
    input.value = item.title;
    input.onclick = event => event.stopPropagation();
    input.onkeydown = event => {
      if (event.isComposing) return;
      if (event.key === 'Escape') input.value = item.title;
      if (event.key === 'Enter' || event.key === 'Escape') {
        event.preventDefault();
        input.blur();
        title.focus({ preventScroll: true });
      }
    };
    input.onblur = () => {
      item.title = input.value.trim() || item.title;
      setSessionTitle(title, item.title);
      input.replaceWith(title);
      if (activeSession === item) setSessionTitle(chatTitle, item.title);
      refreshSearchPreview();
    };
    title.replaceWith(input);
    input.select();
  }

  const archiveEntry = {
    catId: 'privacy', page: 'archive', title: '已归档对话',
    detail: '数据与隐私', keywords: '历史管理 归档会话 数据隐私 archive privacy',
  };
  const importEntry = {
    catId: 'privacy', title: '导入对话',
    detail: '数据与隐私', keywords: '导入会话 选择文件 Pi JSONL import',
  };

  function renderPrivacy(content) {
    const workspace = workspaces.current;
    const picker = el('input');
    picker.type = 'file';
    picker.accept = '.jsonl,application/x-ndjson';
    picker.hidden = true;
    picker.onchange = () => {
      const file = picker.files[0];
      picker.value = '';
      if (!file || workspace !== workspaces.current) return;
      if (!/\.jsonl$/i.test(file.name)) return showToast('请选择 Pi JSONL 文件', 'error');

      // 仅用文件名展示导入后的对话位置，不读取、上传或保存文件。
      workspace.sessions.unshift({
        title: file.name.slice(0, -6).trim() || file.name,
        time: '刚刚', mode: 'chat', importPreview: true, detail: '导入预览', message: '',
      });
      renderSessions();
      refreshSearchPreview();
      showToast('已将对话预览添加到「' + workspace.name + '」', 'success');
    };
    const choose = createButton('选择文件', { onClick: () => picker.click() });
    const rows = [
      createSettingRow(archiveEntry.title, createButton('管理', { onClick: showHistory })),
      createSettingRow(importEntry.title, [choose, picker]),
    ];
    if (mobile) {
      const section = el('div', 'ui-section');
      section.append(...rows);
      content.append(section);
    } else content.append(...rows);
  }

  function showHistory() {
    historyView = openHistory(settingsModal, {
      title: archiveEntry.title,
      workspace: workspaces.current,
      createRow: createSessionRow,
      onLeave() { historyView = null; },
      onOpen(item) {
        returnToChat = !!mobile;
        selectSession(item);
        if (standalone) settingsModal.requestClose();
        else sec.scrollIntoView({ behavior: 'smooth' });
      },
      onRestore: items => setArchived(items, false),
      onDelete: deleteSessions,
      onExport: (trigger, items) => openPopoverMenu({
        trigger, above: true, groups: [{ items: exportOptions }],
        onSelect: option => previewExport(option, items.length),
      }),
    });
  }

  function setArchived(items, archived) {
    for (const item of items) item.archived = archived;
    if (items.includes(activeSession)) syncReadOnly();
    renderSessions();
    if (archived) historyView?.renderList();
  }

  function deleteSessions(items, onDeleted) {
    const workspace = workspaces.current;
    const single = items.length === 1;
    const subject = single ? '「' + items[0].title + '」' : '选中的 ' + items.length + ' 条对话';
    const dialog = openConfirmDialog({
      title: single ? '删除此对话？' : '删除 ' + items.length + ' 条对话？',
      description: single ? '将删除' + subject + '的全部本地消息记录，此操作不可撤销。' : '删除后，所选对话的消息记录将无法恢复。',
      confirmLabel: '删除',
      onCancel: () => drawer?.setConfirmDialog(null),
      onConfirm() {
        drawer?.setConfirmDialog(null);
        const removed = new Set(items);
        workspace.sessions = workspace.sessions.filter(item => !removed.has(item));
        renderSessions();
        if (removed.has(activeSession)) startBlankChat();
        if (settingsModal?.getActive() === 'workspace') settingsModal.refresh();
        refreshSearchPreview();
        onDeleted?.();
        showToast('已删除' + subject, 'success');
      },
    });
    drawer?.setConfirmDialog(dialog);
  }

  const exportOptions = ['Markdown', 'JSON', 'HTML', 'JSONL', 'PDF'].map(value => ({
    value, label: '导出 ' + value, icon: 'download',
  }));
  function previewExport({ value }, count = 1) {
    showToast('导出预览 · ' + value + (count > 1 ? ' · ' + count + ' 条对话' : ''));
  }

  function openSessionMenu(item, trigger, title) {
    openPopoverMenu({
      trigger,
      groups: [
        { items: [
          { value: 'rename', label: '重命名', icon: 'edit' },
          { value: 'star', label: item.starred ? '取消收藏' : '收藏', icon: 'star' },
          ...mobile ? [] : [
            { value: 'settings', label: '对话设置', icon: 'settings' },
            { value: 'compact', label: '压缩上下文', icon: 'minimize' },
          ],
        ] },
        ...mobile ? [] : [{ dividerBefore: true, items: exportOptions }],
        { dividerBefore: true, items: [
          ...mobile ? [] : [{ value: 'archive', label: '归档', icon: 'archive' }],
          { value: 'delete', label: '删除对话', icon: 'trash' },
        ] },
      ],
      onSelect(option) {
        const { value } = option;
        if (value === 'rename') return queueMicrotask(() => renameSession(item, title));
        if (value === 'settings') return openSessionSettings(item, confirmDiscardChanges);
        if (value === 'compact') return startCompaction(item);
        if (value === 'delete') return deleteSessions([item]);
        if (value === 'archive') return setArchived([item], true);
        if (value !== 'star') return previewExport(option);
        item.starred = !item.starred;
        renderSessions();
      },
    });
  }

  function createSessionRow(item, tag = 'div') {
    const root = el(tag, 'pv-sess ui-option');
    const main = el('span', 'pv-sess-main');
    // 侧栏标题旁另有菜单，归档页则让整行成为一个按钮或复选框标签。
    const title = el(tag === 'div' ? 'button' : 'span', 'pv-sess-title t-body');
    const opener = tag === 'div' ? title : root;
    if (tag !== 'label') opener.type = 'button';
    const time = el('span', 'pv-sess-time t-meta');
    main.append(title, time);
    root.append(main);

    function sync() {
      if (tag !== 'label') {
        root.classList.toggle('active', activeSession === item);
        opener.setAttribute('aria-current', String(activeSession === item));
      }
      setSessionTitle(title, item.title);
      time.textContent = item.generation === 'running' ? '刚刚' : sessionMeta(item);
    }
    return { root, title, sync };
  }

  function appendSession(item) {
    const { root: row, title, sync } = createSessionRow(item);
    row.onclick = () => {
      // 点回当前会话只收起抽屉，保留阅读位置和正在编辑的内容。
      if (item === activeSession && compactOpen) return closeCompactSide();
      if (drawer && item === activeSession) return drawer.close();
      selectSession(item);
    };

    const acts = el('div', 'pv-sess-acts');
    const more = createIconButton('moreHorizontal', {
      label: '更多操作', size: 'sm',
      onClick(event) {
        event.stopPropagation();
        openSessionMenu(item, more, title);
      },
    });
    more.setAttribute('aria-haspopup', 'listbox');
    more.setAttribute('aria-expanded', 'false');
    more.onkeydown = event => {
      if (event.key !== 'Escape' || more.ariaExpanded !== 'true') return;
      // 焦点回到对话行，避免「…」在鼠标移开后仍遮住蓝点。
      closeMenu();
      title.focus({ preventScroll: true });
    };
    function syncRow() {
      sync();
      const compacting = Boolean(item.compaction);
      const running = item.generation === 'running' || compacting;
      acts.replaceChildren();
      if (running || item.unread) {
        const status = el('span', running ? 'ui-spinner' : 'ui-dot accent');
        status.setAttribute('role', 'img');
        status.ariaLabel = compacting ? '压缩中' : running ? '运行中' : '未读';
        acts.append(status);
      }
      if (!running && (!mobile || !item.unread)) acts.append(more);
    }
    sessionViews.set(item, syncRow);
    syncRow();
    row.append(acts);
    sideList.append(row);
  }
  renderSessions();

  function confirmLogout() {
    openConfirmDialog({
      title: '退出站点？',
      description: '退出后需要重新输入访问密码才能继续使用。',
      confirmLabel: '退出站点',
      tone: 'danger',
      onConfirm() {
        if (settingsModal.getActive() === 'security') settingsModal.refresh();
        showToast('已退出站点');
      },
    });
  }

  const sideFoot = el('div', 'pv-side-foot');
  const sideAvatar = el('span', 'pv-avatar');
  sideAvatar.setAttribute('aria-hidden', 'true');
  const sideUser = el('span', 'pv-side-user');
  function syncProfile(avatar) {
    const { displayName, customAvatar } = profileState;
    sideUser.title = sideUser.textContent = displayName;
    sideAvatar.textContent = Array.from(displayName)[0].toUpperCase();
    sideAvatar.classList.toggle('photo', customAvatar);
    if (avatar) {
      avatar.textContent = sideAvatar.textContent;
      avatar.className = sideAvatar.className;
    }
  }
  syncProfile();
  sideFoot.append(sideAvatar, sideUser);
  sideFoot.append(createIconButton('settings', {
    label: '系统设置', onClick: () => openSettingsCategory(),
  }));
  if (!mobile) sideFoot.append(createIconButton('logout', { label: '退出站点', onClick: confirmLogout }));
  side.append(sideHead, newBtn, sideList, sideFoot);

  // Chat pane
  const pane = el('div', 'pv-chat-pane');
  const chatTop = el('div', 'pv-chat-top');
  const chatTopLeft = el('div', 'pv-chat-top-left');
  const chatTopRight = el('div', 'pv-chat-top-right');
  const expandSideBtn = createIconButton('sidebar', {
    label: '展开侧栏',
    onClick() {
      if (compact.matches) compactOpen = true;
      else sideCollapsed = false;
      syncSidebar();
      collapseSideBtn.focus({ preventScroll: true });
    },
  });
  expandSideBtn.hidden = true;
  const chatTitle = el('span', 't-heading', '新对话');
  chatTopLeft.append(expandSideBtn, chatTitle);

  let triggerGlobalSearch = () => {};
  const globalSearchBtn = createIconButton('search', {
    label: mobile ? '搜索对话或消息' : '全局搜索 (Ctrl+K)',
    onClick: () => triggerGlobalSearch(),
  });
  globalSearchBtn.setAttribute('aria-haspopup', 'dialog');
  globalSearchBtn.setAttribute('aria-keyshortcuts', 'Control+K Meta+K');
  chatTopRight.append(globalSearchBtn);

  chatTop.append(chatTopLeft, chatTopRight);

  // 窄窗口用覆盖式侧栏，独立记录开合，不改变宽窗口的折叠偏好。
  const compactShade = el('div', 'pv-side-shade');
  function closeCompactSide() {
    if (!compactOpen) return;
    compactOpen = false;
    closeMenu();
    syncSidebar();
    expandSideBtn.focus({ preventScroll: true });
  }
  function syncSidebar() {
    const narrow = compact.matches;
    if (!narrow) compactOpen = false;
    frame.classList.toggle('drawer-mode', narrow);
    frame.classList.toggle('side-collapsed', !narrow && sideCollapsed);
    compactShade.hidden = !compactOpen;
    side.hidden = narrow && !compactOpen;
    side.inert = narrow ? !compactOpen : sideCollapsed;
    pane.inert = compactOpen;
    expandSideBtn.hidden = !narrow && !sideCollapsed;
    expandSideBtn.setAttribute('aria-expanded', String(!side.inert));
  }
  if (!mobile) {
    frame.append(compactShade);
    compactShade.onclick = closeCompactSide;
    frame.addEventListener('keydown', event => {
      if (event.key !== 'Escape' || event.isComposing || event.defaultPrevented || !compactOpen) return;
      if (!document.querySelector('.ui-menu,.ui-backdrop,dialog[open]')) closeCompactSide();
    });
    compact.addEventListener('change', syncSidebar);
    syncSidebar();
  } else {
    frame.classList.add('drawer-mode');
    expandSideBtn.hidden = false;
  }

  const chatBody = el('div', 'pv-chat-body');
  const chatFoot = el('div', 'pv-chat-foot');
  // 引用或附件撑高输入区时，只让原本停在底部的对话跟随。
  let chatHeight = 0;
  new ResizeObserver(() => {
    const height = chatBody.clientHeight;
    if (height < chatHeight && chatBody.scrollHeight - chatBody.scrollTop <= chatHeight + 1) {
      chatBody.scrollTop = chatBody.scrollHeight;
    }
    chatHeight = height;
  }).observe(chatBody);

  const quoteBar = el('div', 'ui-alert-bar');
  quoteBar.setAttribute('role', 'group');
  quoteBar.ariaLabel = '引用消息';
  const quoteContent = el('div', 'ui-alert-bar-text');
  const quoteText = el('span', 't-caption');
  quoteText.setAttribute('aria-live', 'polite');
  quoteContent.append(iconEl('quote'), quoteText);
  quoteBar.append(quoteContent, createIconButton('close', { label: '取消引用', onClick: () => setQuote('') }));

  function syncQuote() {
    const text = activeSession.quoteDraft || '';
    quoteBar.hidden = !text;
    quoteText.title = quoteText.textContent = text;
  }

  function setQuote(text) {
    if (activeSession.archived) return;
    activeSession.quoteDraft = text.replace(/\s+/g, ' ').trim();
    syncQuote();
    chatFoot.querySelector('textarea')?.focus({ preventScroll: true });
  }

  const writableActions = [];
  const idleActions = [];
  let closePromptEditor;

  function openPromptEditor(message, text, trigger, turn) {
    closePromptEditor?.();
    const previousScroll = chatBody.scrollTop;
    const atBottom = chatBody.scrollHeight - chatBody.clientHeight - previousScroll <= 1;
    const editor = el('div', 'ui-section');
    const input = el('textarea', 'ui-textarea');
    input.ariaLabel = '编辑提问';
    input.rows = 3;
    input.value = text.textContent;

    function close(restoreFocus = false) {
      editor.replaceWith(message);
      closePromptEditor = null;
      chatBody.scrollTop = atBottom ? chatBody.scrollHeight : previousScroll;
      if (restoreFocus) trigger.focus({ preventScroll: true });
    }

    const cancel = createButton('取消', { onClick: () => close(true) });
    const send = createButton('发送', {
      variant: 'primary', disabled: true,
      onClick() {
        // 只修改这条预览对话里的提问，不发送请求。
        turn.question = input.value.trim();
        text.textContent = turn.question;
        close(true);
        refreshSearchPreview();
      },
    });
    input.oninput = () => {
      const value = input.value.trim();
      send.disabled = !value || value === text.textContent;
    };
    editor.onkeydown = event => {
      if (event.key !== 'Escape' || event.isComposing) return;
      event.preventDefault();
      close(true);
    };
    editor.append(input, createActionBar({ right: [cancel, send] }));
    closePromptEditor = close;
    message.replaceWith(editor);
    input.focus({ preventScroll: true });
    input.setSelectionRange(input.value.length, input.value.length);
    if (atBottom) chatBody.scrollTop = chatBody.scrollHeight;
    editor.scrollIntoView({ block: 'nearest', container: 'nearest', behavior: 'instant' });
  }

  function forkFromPrompt(turn) {
    const source = activeSession;
    const index = source.turns.indexOf(turn);
    if (index < 0 || source.archived || source.compaction || source.generation === 'running') return;

    const sessions = workspaces.current.sessions;
    const base = chatTitle.textContent.replace(branchSuffix, '');
    const titles = new Set(sessions.map(item => item.title));
    let n = 1;
    while (titles.has(`${base} · 分支${n}`)) n++;
    const title = `${base} · 分支${n}`;

    // 只保留提问之前的完整轮次，选中的问题作为新对话的未发送草稿。
    const turns = structuredClone(source.turns.slice(0, index));
    const branch = {
      title, time: '刚刚', mode: 'chat', turns, messageDraft: turn.question,
      prompt: structuredClone(source.prompt), tools: structuredClone(source.tools),
    };
    sessions.unshift(branch);
    renderSessions();
    selectSession(branch);
    refreshSearchPreview();
    sideList.querySelector('.pv-sess.active')?.scrollIntoView({ block: 'nearest', container: 'nearest' });
    const input = chatFoot.querySelector('textarea');
    input.focus({ preventScroll: true });
    input.setSelectionRange(input.value.length, input.value.length);
  }

  layoutPrompt.querySelector('img').src = 'data:image/svg+xml,' + encodeURIComponent(landscape);
  layoutPrompt.querySelector('.ui-alert-bar-text').prepend(iconEl('quote'));
  layoutPrompt.querySelector('.ui-attachment:last-child').prepend(iconEl('fileText', 'ui-attachment-icon'));

  function messageText(parts) {
    return parts.filter(part => !part.matches('details'))
      .map(part => (part.querySelector('pre') || part).innerText).join('\n\n');
  }

  function copyPreview(event) {
    showCopyFeedback(event.currentTarget);
  }

  function addCodeHeader(code, language, onClick = copyPreview) {
    const header = el('div', 'pv-code-head');
    const copy = createIconButton('copy', { label: '复制代码', size: 'sm', onClick });
    header.append(el('span', 't-caption', language), copy);
    code.prepend(header);
  }

  function layoutReply() {
    const reply = layoutReplyTemplate.content.cloneNode(true);
    addCodeHeader(reply.querySelector('.pv-code'), 'CSS');
    return reply.children;
  }

  function appendTurn(stream, turn, ...content) {
    const user = el('div', 'pv-msg-user t-body');
    const promptText = el('span', '', turn.question);
    const promptActions = el('div', 'pv-msg-actions');
    const quotePrompt = createIconButton('quote', {
      label: '引用提问', size: 'sm', onClick: () => setQuote(promptText.textContent),
    });
    const editPrompt = createIconButton('edit', {
      label: '编辑提问', size: 'sm', onClick: () => openPromptEditor(user, promptText, editPrompt, turn),
    });
    const forkPrompt = createIconButton('fork', {
      label: '从此提问创建分支', size: 'sm', onClick: () => forkFromPrompt(turn),
    });
    promptActions.append(createIconButton('copy', { label: '复制提问', size: 'sm', onClick: copyPreview }), quotePrompt, editPrompt, forkPrompt);
    user.append(promptText, promptActions);

    const reply = el('div', 'pv-msg-ai');
    const replyActions = el('div', 'pv-msg-actions');
    const quoteReply = createIconButton('quote', {
      label: '引用回复', size: 'sm',
      onClick: () => setQuote(messageText(content)),
    });
    const regenerateReply = createIconButton('refresh', {
      label: '重新生成回复', size: 'sm', onClick: () => showToast('重新生成回复'),
    });
    const forkReply = createIconButton('fork', { label: '从此回复创建分支', size: 'sm' });
    replyActions.append(
      createIconButton('copy', { label: '复制回复', size: 'sm', onClick: e => copyText(messageText(content), { button: e.currentTarget }) }),
      quoteReply, regenerateReply, forkReply,
    );
    reply.append(...content, replyActions);
    const prompt = turn.layout ? layoutPrompt.cloneNode(true) : user;
    if (turn.layout) prompt.append(user);
    if (turn.quote) {
      const quote = el('div', 'ui-alert-bar');
      quote.append(iconEl('quote'), el('span', 'ui-alert-bar-text t-caption', turn.quote));
      user.prepend(quote);
    }
    stream.append(prompt, reply);
    writableActions.push(quotePrompt, editPrompt, forkPrompt, quoteReply, regenerateReply, forkReply);
    idleActions.push(editPrompt, forkPrompt, regenerateReply, forkReply);
    return replyActions;
  }

  function syncReadOnly() {
    if (activeSession.archived) closePromptEditor?.();
    chatFoot.hidden = activeSession.mode === 'empty' || !!activeSession.archived;
    for (const button of writableActions) button.hidden = !!activeSession.archived;
  }
  pane.append(chatTop, chatBody, chatFoot);
  frame.append(side, pane);
  if (mobile) drawer = mobile.mountDrawer({ side, pane, expand: expandSideBtn, collapse: collapseSideBtn });
  if (sec) {
    sec.id = 'mainPreview';
    sec.append(frame);
    app.append(sec);
  } else {
    app.append(frame);
  }

  function syncAppearance() {
    const greeting = chatBody.querySelector('.pv-greeting');
    if (greeting) greeting.hidden = !appearance.greet;
    const thinking = chatBody.querySelector('[data-thinking]');
    if (thinking) thinking.hidden = !appearance.thinking;
  }

  function setToolStatus(details, status) {
    details.classList.toggle('running', status === 'running');
    details.classList.toggle('error', status === 'error');
    const meta = details.querySelector('.ui-details-meta');
    meta.hidden = !status;
    if (status === 'running') {
      meta.replaceChildren(el('span', 'ui-spinner'), el('span', '', '执行中…'));
    } else {
      meta.textContent = { error: '失败', done: '已完成', stopped: '已停止' }[status] || '';
    }
  }

  function makeToolBlock({ name, target, status = '', body = '', open = false }) {
    const details = el('details', 'ui-details');
    if (!name) details.dataset.thinking = '';
    details.open = name ? appearance.tools === 'expanded' : open;
    const sum = el('summary');
    sum.append(iconEl('chevronRight', 'ui-details-chev'));
    if (name) sum.append(el('span', 'ui-details-badge', name));
    sum.append(el('span', '', target));

    sum.append(el('span', 'ui-details-meta'));
    details.append(sum, el('div', 'ui-details-body', body));
    setToolStatus(details, status);
    return details;
  }

  // 输入框会随切换对话重建，附件和已解码的缩略图只留在本页对应的草稿中。
  const attachmentDrafts = new WeakMap();

  // 在已有预览会话中追加本地轮次，与示例共用生成、停止、未读与检索流程。
  function appendDraft(source, attachments) {
    const sessions = workspaces.current.sessions;
    const names = Array.from(attachments.root.querySelectorAll('.ui-attachment-name'), node => node.textContent);
    const question = [...names, source.messageDraft?.trim()].filter(Boolean).join('\n');
    if (!question) return;
    const item = source.mode === 'empty' ? { title: question.slice(0, 32), mode: 'chat', turns: [] } : source;
    item.turns ??= exampleTurns(item);
    item.turns.push({ question, quote: source.quoteDraft, pending: true, answer: '正在生成…' });
    source.messageDraft = source.quoteDraft = '';
    attachments.clear();
    const index = sessions.indexOf(item);
    if (index >= 0) sessions.splice(index, 1);
    sessions.unshift(item);
    item.mode = 'chat';
    item.time = '刚刚';
    renderSessions();
    selectSession(item);
    setGeneration(item, 'running');
    chatBody.scrollTop = chatBody.scrollHeight;
  }

  function buildComposer(syncReply) {
    const item = activeSession;
    const box = el('div', 'pv-composer');
    const ta = document.createElement('textarea');
    ta.rows = 1;
    ta.ariaLabel = '输入消息';
    ta.placeholder = item.mode === 'empty' ? (mobile ? '发消息…' : '输入消息，或将文件拖到这里…') : '继续提问…';
    ta.value = item.messageDraft ?? '';
    ta.oninput = () => { item.messageDraft = ta.value; syncSendState(); };

    const bar = el('div', 'pv-composer-bar');
    const left = el('div', 'pv-composer-left');

    if (!attachmentDrafts.has(item)) attachmentDrafts.set(item, createAttachmentBar({ above: true }));
    const attachments = attachmentDrafts.get(item);
    attachments.root.oninput = () => {
      syncSendState();
      ta.focus({ preventScroll: true });
    };
    box.onpaste = event => {
      if (item.archived || !event.clipboardData) return;
      const images = Array.from(event.clipboardData.files).filter(file => file.type.startsWith('image/'));
      if (!images.length) return;
      event.preventDefault();
      attachments.addFiles(images);
    };
    pane.ondragover = event => {
      if (!event.dataTransfer.types.includes('Files')) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = item.archived ? 'none' : 'copy';
      box.classList.toggle('dragover', !item.archived);
    };
    pane.ondragleave = event => {
      if (!pane.contains(event.relatedTarget)) box.classList.remove('dragover');
    };
    pane.ondrop = event => {
      box.classList.remove('dragover');
      if (!event.dataTransfer.types.includes('Files')) return;
      event.preventDefault();
      if (item.archived) return;
      const files = Array.from(event.dataTransfer.items)
        .filter(entry => entry.kind === 'file' && !entry.webkitGetAsEntry?.()?.isDirectory)
        .map(entry => entry.getAsFile()).filter(Boolean);
      if (files.length) attachments.addFiles(files);
    };

    const pill = el('div', 'ui-model-pill');

    const modelBtn = el('button', 'ui-model-btn');
    modelBtn.type = 'button';
    modelBtn.setAttribute('aria-expanded', 'false');
    const modelLabel = el('span');
    modelBtn.title = '选择模型';
    modelBtn.setAttribute('aria-haspopup', 'listbox');
    modelBtn.append(modelLabel, iconEl('chevronDown'));
    modelBtn.onclick = () => {
      const groups = modelGroups();
      if (!groups.length) return openSettingsCategory?.('models');
      openPopoverMenu({
        trigger: modelBtn,
        searchable: true,
        searchPlaceholder: '搜索模型…',
        above: true,
        value: selectedModel,
        groups,
        onSelect(item) {
          selectedModel = item.value;
          modelLabel.textContent = item.label;
        },
      });
    };

    const thinkBtn = el('button', 'ui-thinking-btn');
    const thinkLabel = el('span', '', selectedThinking.label);
    thinkBtn.title = '思考等级';
    thinkBtn.setAttribute('aria-haspopup', 'listbox');
    thinkBtn.append(thinkLabel, iconEl('chevronDown'));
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
          thinkLabel.textContent = item.label;
        },
      });
    };

    pill.append(modelBtn, thinkBtn);
    left.append(attachments.addButton, pill);

    const right = el('div', 'pv-composer-right');
    const sendBtn = createIconButton('send', { label: '发送' });
    sendBtn.classList.add('pv-send');
    function syncSendState() {
      sendBtn.disabled = !item.compaction && item.generation !== 'running' && !ta.value.trim() && attachments.root.hidden;
    }
    syncComposer = () => {
      const compacting = Boolean(item.compaction);
      const running = item.generation === 'running' || compacting;
      if (running) closePromptEditor?.();
      for (const button of idleActions) button.disabled = running;
      sendBtn.title = sendBtn.ariaLabel = compacting ? '停止压缩' : running ? '停止' : '发送';
      sendBtn.replaceChildren(iconEl(running ? 'stop' : 'send'));
      syncSendState();
      syncReply?.(item.generation);
    };

    function submitCompaction() {
      const match = /^\/compact(?:\s+([\s\S]*))?$/.exec(ta.value.trim());
      if (!match) return false;
      if (startCompaction(item, match[1])) ta.value = item.messageDraft = '';
      return true;
    }
    ta.onkeydown = event => {
      if (event.key !== 'Enter' || event.isComposing || event.shiftKey || event.ctrlKey || event.metaKey || event.altKey) return;
      if (submitCompaction()) event.preventDefault();
    };
    sendBtn.onclick = () => {
      if (item.compaction) return finishCompaction(item, true);
      if (item.generation !== 'running' && submitCompaction()) return;
      if (mobile && item.generation !== 'running') return appendDraft(item, attachments);
      if (item.generation !== 'running') {
        attachments.clear();
        if (item.quoteDraft) setQuote('');
      }
      if (activeSession.mode === 'empty') {
        const demo = workspaces.current.sessions.find(s => !s.archived && s.mode === 'streaming' && !s.compaction);
        selectSession(demo, 'streaming');
        if (activeSession.generation === 'running') return;
      }
      setGeneration(activeSession, activeSession.generation === 'running' ? 'stopped' : 'running');
    };
    syncComposer();
    right.append(createIconButton('mic', { label: '语音输入' }), sendBtn);

    bar.append(left, right);
    box.append(attachments.root, ta, bar);
    return box;
  }

  function renderAppFrame() {
    const { mode } = activeSession;
    closePromptEditor = null;
    writableActions.length = 0;
    idleActions.length = 0;
    chatBody.replaceChildren();
    chatFoot.replaceChildren(quoteBar);
    syncQuote();

    if (mode === 'empty') {
      setSessionTitle(chatTitle, '新对话');
      chatBody.className = 'pv-chat-body empty-mode';
      chatBody.append(el('h2', 'pv-greeting t-title', '今天想聊点什么？'), buildComposer());
    } else if (activeSession.importPreview) {
      setSessionTitle(chatTitle, activeSession.title);
      chatBody.className = 'pv-chat-body empty-mode';
      chatBody.append(createEmptyState({ title: '预览模式下不读取文件内容' }));
      chatFoot.append(buildComposer());
    } else {
      const live = mode === 'streaming';
      setSessionTitle(chatTitle, activeSession.title || (live ? '生成与异常' : '对话流'));
      chatBody.className = 'pv-chat-body';

      const stream = el('div', 'pv-stream');
      const turns = activeSession.turns ??= exampleTurns(activeSession);
      let syncReply;
      for (const turn of turns) {
        if (turn.pending) {
          const answer = el('p', 't-body', turn.answer);
          const actions = appendTurn(stream, turn, answer);
          syncReply = () => { answer.textContent = turn.answer; actions.hidden = !!turn.pending; };
        } else if (turn.live) {
          const sync = appendLiveExample(stream, turn);
          if (turn === turns.at(-1)) syncReply = sync;
          else sync('done');
        } else if (turn.config) appendConfigTurn(stream, turn);
        else if (turn.layout) appendTurn(stream, turn, ...layoutReply());
        else appendTurn(stream, turn, el('p', 't-body', turn.answer));
      }
      chatBody.append(stream);
      chatFoot.append(buildComposer(syncReply));
    }
    syncReadOnly();
    syncAppearance();
    syncModel();
    chatHeight = chatBody.clientHeight;
    chatBody.scrollTop = mode === 'chat' ? chatBody.scrollHeight : 0;
  }

  const configAnswer = '已经更新默认监听配置，首次启动时会自动在项目根目录生成配置文件：';
  function exampleTurns(item) {
    if (item.mode === 'streaming') {
      return [{ question: item.message || '运行一下本地测试，看看鉴权接口有没有问题。', live: true }];
    }
    if (item.role === '助手') return [{ question: item.detail, answer: item.message }];
    return [
      { question: item.message || '帮我把默认端口改成 5600，监听 127.0.0.1。', config: true, summary: configAnswer },
      { question: '登录页怎么排才能让表单不挡住插画？', answer: layoutPrompt.querySelector('.ui-alert-bar-text').textContent },
      { question: '用这张图，左右两栏的宽度怎么设？给我一段 CSS。', layout: true, summary: layoutReplyTemplate.content.querySelector('p').textContent },
    ];
  }

  function appendConfigTurn(stream, turn) {
    const think = makeToolBlock({
      name: '',
      target: '思考过程',
      status: '',
      body: '1. 先读取 server.mjs 确认当前默认监听端口与环境变量。\n2. 检查配置结构，保持只监听 127.0.0.1 并更新默认端口为 5600。',
      open: false,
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

    const answer = el('p', 't-body', configAnswer);
    const code = el('div', 'pv-code');
    addCodeHeader(code, 'JSON', event => copyText(code.querySelector('pre').textContent, { button: event.currentTarget }));
    code.append(el('pre', '', '{\n  "host": "127.0.0.1",\n  "port": 5600,\n  "secureCookies": false,\n  "trustedProxies": []\n}'));

    appendTurn(stream, turn, think, readTool, editTool, answer, code);
  }

  function appendLiveExample(stream, turn) {
    const liveThink = makeToolBlock({
      name: '',
      target: '思考过程',
      body: '先检查环境配置文件是否存在，再运行接口测试脚本验证登录态校验逻辑…',
      open: true,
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
      body: '> piweb@0.1.0 test\n> node --test tests/auth.test.mjs\n\n✔ POST /api/auth/login rejects invalid password (18ms)',
      open: true,
    });

    const liveText = el('p', 't-body');
    const actions = appendTurn(stream, turn, liveThink, errTool, runTool, liveText);
    return function syncReply(generation) {
      actions.hidden = generation === 'running';
      setToolStatus(liveThink, generation);
      setToolStatus(runTool, generation);
      liveText.textContent = '工作区内没有 .env 文件，这符合数据目录隔离规则。已完成首条登录校验用例。';
      if (generation === 'running') liveText.append('测试正在继续运行', el('span', 'pv-cursor'));
    };
  }

  // 5. Global Search Modal Preview (Unified search for sessions, messages & settings)
  const systemPromptEntry = {
    catId: 'models', page: 'systemPrompt', title: '系统提示词',
    detail: '模型与服务商', keywords: '系统指令 全局提示词 system prompt',
  };
  const searchableSettings = [
    { catId: 'general', title: '个人资料', detail: '头像、显示名称、首页称呼', keywords: 'profile account avatar name' },
    { catId: 'appearance', title: '主题模式', detail: '外观 · 跟随系统 / 浅色 / 深色', keywords: 'theme light dark' },
    { catId: 'appearance', title: '在首页显示个人问候语', detail: '外观', keywords: 'greeting' },
    { catId: 'appearance', title: '显示思考过程', detail: '外观 · 控制推理链路展示', keywords: 'thinking reasoning' },
    { catId: 'appearance', title: '工具执行详情', detail: '外观 · 默认展开 / 默认折叠', keywords: 'tools details' },
    { catId: 'models', title: '默认模型与思考等级', section: '默认模型', detail: '模型与服务商 · 默认服务商、默认模型', keywords: 'model provider default thinking' },
    systemPromptEntry,
    { catId: 'models', title: '上下文自动压缩', section: '上下文压缩', detail: '模型与服务商 · 预留 Token 与保留最近 Token', keywords: 'compaction context token' },
    { catId: 'models', title: '服务商账号管理', section: '服务商', detail: '模型与服务商 · 添加与管理服务商', keywords: 'anthropic openai deepseek oauth api key' },
    ...workspaceEntries,
    archiveEntry,
    importEntry,
    { catId: 'security', title: '登录保持时长与修改密码', detail: '安全与登录 · 密码校验、退出站点', keywords: 'password security login logout session' },
    { catId: 'advanced', title: '思考预算（Token）', detail: '高级 · 极低 / 低 / 中 / 高预算', keywords: 'budget thinking tokens' },
    { catId: 'advanced', title: '连接与缓存', detail: '高级 · 传输方式、缓存预热', keywords: 'transport sse websocket cache' },
    { catId: 'advanced', title: '重试与超时', detail: '高级 · 自动重试、最大重试次数、基础重试间隔、空闲超时', keywords: 'retry timeout' },
  ];

  const settingText = entry => `${entry.title} ${entry.detail} ${entry.keywords}`.toLowerCase();

  function revealSetting({ section, title }, words) {
    const pane = settingsModal.root.querySelector('.ui-modal-subpage:not([hidden]) .ui-modal-subpage-body')
      || settingsModal.root.querySelector('.ui-settings-content');
    const heading = [...pane.querySelectorAll('.ui-section-title')].find(el => el.textContent === (section || title));
    const group = heading?.closest('.ui-section');
    const labels = (group || pane).querySelectorAll('.ui-row-label, .ui-section-title');
    const match = [...labels].find(el => words.every(word => el.textContent.toLowerCase().includes(word)));
    const target = match?.closest('.ui-row, .ui-section') || group;
    target?.scrollIntoView({ block: 'center', container: 'nearest' });
  }

  {
    function runGlobalSearch(rawQuery) {
      const q = rawQuery.trim().toLowerCase();
      if (!q) return [{ label: '最近对话', items: workspaces.current.sessions
        .map((item, idx) => ({ type: 'session', idx, title: item.title, meta: sessionMeta(item), archived: item.archived }))
        .filter(item => !item.archived) }];
      const words = q.split(/\s+/);
      const matchText = text => words.every(w => text.toLowerCase().includes(w));

      // 对话和搜索共用当前轮次，分支的输入草稿不算已发送消息。
      const sessions = workspaces.current.sessions.map((s, idx) => {
        const turns = s.importPreview ? [] : s.turns ?? exampleTurns(s);
        const detail = s.role === '助手' ? turns[0].question : s.detail ?? turns.at(-1)?.question ?? '';
        return { ...s, idx, turns, detail };
      }).filter(s => !mobile || !s.archived);
      // 只在实际命中的分组展示；摘要命中且没有对应消息时，保留会话入口。
      const titleHits = [];
      const msgHits = [];
      for (const s of sessions) {
        const titleMatch = matchText(s.title);
        const before = msgHits.length;
        for (const [turnIndex, turn] of s.turns.entries()) {
          for (const [role, title] of [['用户', turn.question], ['助手', turn.answer || turn.summary]]) {
            if (!title || !matchText(title) || (titleMatch && title === s.title)) continue;
            msgHits.push({ type: 'message', idx: s.idx, turnIndex, title, role, query: q,
              detail: mobile ? (role === '用户' ? '提问 · ' : '回复 · ') + s.title : s.title,
              meta: mobile ? undefined : role });
          }
        }
        if (titleMatch || (before === msgHits.length && matchText(`${s.title} ${s.detail}`))) {
          titleHits.push({ type: 'session', idx: s.idx, title: s.title,
            detail: s.detail === s.title ? '' : s.detail, meta: sessionMeta(s) });
        }
      }

      const settingHits = mobile ? [] : searchableSettings
        .filter(s => matchText(settingText(s)))
        .slice(0, 6)
        .map(s => ({ type: 'setting', ...s, words }));

      return [
        { label: '对话', icon: 'chat', items: titleHits },
        { label: '消息内容', icon: 'fileText', items: msgHits },
        { label: '系统设置', icon: 'settings', items: settingHits },
      ];
    }

    async function handleGlobalSearchSelect(item) {
      if (item.type === 'session' || item.type === 'message') {
        const target = workspaces.current.sessions[item.idx];
        if (!target) return;
        selectSession(target);
        if (item.type === 'message') {
          const selector = (item.role || target.role) === '助手' ? '.pv-msg-ai' : '.pv-msg-user';
          const message = chatBody.querySelectorAll(selector)[item.turnIndex];
          const text = message?.querySelector(':scope > span, :scope > p');
          const mark = text && !text.childElementCount && createSearchHighlighter(item.query)(text);
          const targetNode = mark || message;
          if (targetNode) {
            chatBody.scrollTop += targetNode.getBoundingClientRect().top - chatBody.getBoundingClientRect().top
              - (chatBody.clientHeight - targetNode.offsetHeight) / 2;
          }
        }
        sec?.scrollIntoView({ behavior: 'smooth' });
      } else if (item.type === 'setting') {
        if (!await openSettingsCategory(item.catId, item.page)) return;
        revealSetting(item, item.words);
      }
    }

    triggerGlobalSearch = () => {
      let untrack;
      const dialog = openGlobalSearchDialog({
        title: '全局搜索',
        placeholder: mobile ? '搜索对话或消息…' : '搜索对话、消息或设置…',
        search: runGlobalSearch,
        onSelect: handleGlobalSearchSelect,
        onClose: () => untrack?.(),
      });
      if (mobile) untrack = mobile.trackSearch(dialog);
    };

    document.addEventListener('keydown', event => {
      if (event.defaultPrevented || event.isComposing) return;
      if (!(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey) return;
      if (event.key.toLowerCase() !== 'k') return;
      if (document.querySelector('.ui-backdrop') || (mobile && !side.hidden)) return;
      closeCompactSide();
      event.preventDefault();
      triggerGlobalSearch();
    });

    if (!standalone) {
      const searchStateSeg = createSegmented({
        value: 'results',
        options: [
          { value: 'results', label: '搜索结果' },
          { value: 'empty', label: '空输入' },
          { value: 'none', label: '无结果' },
        ],
        onChange(next) {
          if (next === 'results') embeddedSearch.setQuery('模型');
          else if (next === 'empty') embeddedSearch.setQuery('');
          else embeddedSearch.setQuery('不存在的关键词');
        },
      });

      const secSearch = section('五、全局搜索', searchStateSeg.root);
      secSearch.id = 'globalSearchPreview';
      const searchStage = el('div', 'pv-search-stage');

      embeddedSearch = createGlobalSearchModal({
        title: '全局搜索',
        placeholder: '搜索对话、消息或设置…',
        initialQuery: '模型',
        search: runGlobalSearch,
        onSelect: handleGlobalSearchSelect,
        onClose: () => sec.scrollIntoView({ behavior: 'smooth' }),
      });
      embeddedSearch.input.addEventListener('input', () => {
        const v = embeddedSearch.input.value.trim();
        if (!v) searchStateSeg.setValue('empty');
        else if (runGlobalSearch(v).some(g => g.items.length)) searchStateSeg.setValue('results');
        else searchStateSeg.setValue('none');
      });

      searchStage.append(embeddedSearch.root);
      secSearch.append(searchStage);
      app.append(secSearch);
    }
  }

  // 6. Settings Modal Preview (Unified top header + same-surface white dual-pane + interactive subpages)
  {
    const stage = el('div', standalone ? 'ui-backdrop' : 'pv-settings-stage');
    let settingsTrigger, stopTracking;
    if (mobile) stage.classList.add('pv-mobile-settings');

    function closeSettings() {
      if (!standalone) return sec.scrollIntoView({ behavior: 'smooth' });
      document.body.removeEventListener('keydown', onSettingsKey);
      stage.remove();
      stopTracking?.(returnToChat);
      returnToChat = false;
      app.inert = false;
      if (settingsTrigger?.isConnected) settingsTrigger.focus({ preventScroll: true });
    }

    function onSettingsKey(event) {
      if (event.defaultPrevented || event.isComposing) return;
      if (event.key === 'Tab') {
        const modal = settingsModal.root;
        if (!stage.contains(event.target) && event.target !== document.body && !event.target.closest('.ui-menu')) return;
        closeMenu({ restoreFocus: true });
        trapModalTab(event, modal);
        return;
      }
      if (event.key !== 'Escape') return;
      // 菜单、确认框和归档选择模式先处理自己的 Escape。
      if (document.querySelector('.ui-menu') || (event.target !== document.body && !stage.contains(event.target))) return;
      event.preventDefault();
      event.stopPropagation(); // 同一次 Escape 不能继续关闭刚弹出的放弃更改确认框。
      settingsModal.escape();
    }

    const API_PROTOCOLS = [
      { value: 'openai-completions', label: 'OpenAI Chat Completions' },
      { value: 'openai-responses', label: 'OpenAI Responses' },
      { value: 'anthropic-messages', label: 'Anthropic Messages' },
      { value: 'google-generative-ai', label: 'Google Gemini' },
      { value: 'mistral-conversations', label: 'Mistral Conversations' },
      { value: 'azure-openai-responses', label: 'Azure OpenAI Responses' },
      { value: 'bedrock-converse-stream', label: 'Amazon Bedrock Converse' },
      { value: 'google-vertex', label: 'Google Vertex AI' },
    ];

    function formatContextWindow(tokens) {
      const n = Number(tokens);
      if (!Number.isFinite(n) || n <= 0) return '';
      if (n >= 1000000) return `${Number((n / 1000000).toFixed(1))}M`;
      if (n >= 1000) return `${Math.round(n / 1000)}K`;
      return String(n);
    }

    function modelBadges(m) {
      const ctx = formatContextWindow(m.contextWindow);
      const list = [];
      if (ctx) list.push(ctx);
      list.push('文本');
      if (m.image) list.push('图片');
      if (m.thinking) list.push('思考');
      return list;
    }

    // Static preview of Pi 1.8.0's builtinProviders(). Model lists are examples.
    const keyLabels = {
      'amazon-bedrock': 'AWS 凭据',
      'google-vertex': 'Google Cloud 凭据',
      'github-copilot': 'Token',
      huggingface: 'Token',
    };
    function previewProvider(id, name, supports, models) {
      return {
        id, name, supports, models,
        custom: false,
        connected: false,
        authMode: supports.includes('apikey') ? 'apikey' : 'oauth',
        baseUrl: '',
        apiKey: '',
        headers: [],
      };
    }

    const providersState = [
      {
        id: 'anthropic',
        name: 'Anthropic',
        custom: false,
        connected: true,
        supports: ['oauth', 'apikey'],
        authMode: 'oauth',
        baseUrl: '',
        apiKey: '',
        headers: [],
        models: [
          { id: 'claude-sonnet-4.5', name: 'Claude Sonnet 4.5', contextWindow: 200000, maxTokens: 16384, image: true, thinking: true, enabled: true },
          { id: 'claude-opus-4.5', name: 'Claude Opus 4.5', contextWindow: 200000, maxTokens: 16384, image: true, thinking: true, enabled: true },
          { id: 'claude-haiku-4.5', name: 'Claude Haiku 4.5', contextWindow: 200000, maxTokens: 8192, image: true, thinking: false, enabled: false },
        ],
      },
      previewProvider('openai', 'OpenAI', ['oauth', 'apikey'], [
        { id: 'gpt-5', name: 'GPT-5', contextWindow: 256000, maxTokens: 16384, image: true, thinking: true, enabled: true },
        { id: 'gpt-5-mini', name: 'GPT-5 Mini', contextWindow: 128000, maxTokens: 16384, image: true, thinking: true, enabled: true },
        { id: 'gpt-4o-mini', name: 'GPT-4o Mini', contextWindow: 128000, maxTokens: 16384, image: true, thinking: false, enabled: false },
      ]),
      previewProvider('google', 'Google Gemini', ['apikey'], [
        { id: 'gemini-2.5-pro', name: 'Gemini 2.5 Pro', contextWindow: 1000000, maxTokens: 65536, image: true, thinking: true, enabled: true },
        { id: 'gemini-2.5-flash', name: 'Gemini 2.5 Flash', contextWindow: 1000000, maxTokens: 65536, image: true, thinking: true, enabled: true },
      ]),
      previewProvider('github-copilot', 'GitHub Copilot', ['oauth', 'apikey'], [
        { id: 'gpt-4.1', name: 'GPT-4.1', contextWindow: 128000, maxTokens: 16384, image: true, thinking: false, enabled: true },
        { id: 'claude-sonnet-4', name: 'Claude Sonnet 4', contextWindow: 200000, maxTokens: 16384, image: true, thinking: true, enabled: true },
      ]),
      previewProvider('openrouter', 'OpenRouter', ['oauth', 'apikey'], [
        { id: 'anthropic/claude-sonnet-4.5', name: 'Claude Sonnet 4.5', contextWindow: 200000, maxTokens: 16384, image: true, thinking: true, enabled: true },
        { id: 'deepseek/deepseek-r1', name: 'DeepSeek R1', contextWindow: 128000, maxTokens: 16384, image: false, thinking: true, enabled: true },
      ]),
      previewProvider('xai', 'xAI', ['oauth', 'apikey'], [
        { id: 'grok-3', name: 'Grok 3', contextWindow: 131072, maxTokens: 16384, image: true, thinking: true, enabled: true },
      ]),
      previewProvider('groq', 'Groq', ['apikey'], [
        { id: 'llama-3.3-70b-versatile', name: 'Llama 3.3 70B', contextWindow: 128000, maxTokens: 8192, image: false, thinking: false, enabled: true },
      ]),
      previewProvider('mistral', 'Mistral', ['apikey'], [
        { id: 'mistral-large-latest', name: 'Mistral Large', contextWindow: 128000, maxTokens: 8192, image: false, thinking: false, enabled: true },
      ]),
      previewProvider('azure', 'Azure OpenAI', ['apikey'], [
        { id: 'gpt-5', name: 'GPT-5', contextWindow: 256000, maxTokens: 16384, image: true, thinking: true, enabled: true },
      ]),
      previewProvider('amazon-bedrock', 'Amazon Bedrock', ['apikey'], [
        { id: 'amazon.nova-2-lite-v1:0', name: 'Nova 2 Lite', contextWindow: 1000000, maxTokens: 65535, image: true, thinking: true, enabled: true },
      ]),
      previewProvider('ant-ling', 'Ant Ling', ['apikey'], [
        { id: 'Ling-3.0-flash', name: 'Ling 3.0 Flash', contextWindow: 262144, maxTokens: 32768, image: false, thinking: true, enabled: true },
      ]),
      previewProvider('baseten', 'Baseten', ['apikey'], [
        { id: 'deepseek-ai/DeepSeek-V4-Pro-0813', name: 'DeepSeek V4 Pro 0813', contextWindow: 1048576, maxTokens: 262144, image: false, thinking: true, enabled: true },
      ]),
      previewProvider('cerebras', 'Cerebras', ['apikey'], [
        { id: 'gpt-oss-120b', name: 'GPT OSS 120B', contextWindow: 131072, maxTokens: 40960, image: false, thinking: true, enabled: true },
      ]),
      previewProvider('cloudflare-ai-gateway', 'Cloudflare AI Gateway', ['apikey'], [
        { id: 'claude-fable-5', name: 'Claude Fable 5', contextWindow: 1000000, maxTokens: 128000, image: true, thinking: true, enabled: true },
      ]),
      previewProvider('cloudflare-workers-ai', 'Cloudflare Workers AI', ['apikey'], [
        { id: '@cf/daily-co/phonellm-mini-alpha-2', name: 'PhoneLLM Mini Alpha 2', contextWindow: 262140, maxTokens: 262140, image: false, thinking: false, enabled: true },
      ]),
      previewProvider('fireworks', 'Fireworks', ['apikey'], [
        { id: 'accounts/fireworks/models/deepseek-v4p1-flash', name: 'DeepSeek V4.1 Flash', contextWindow: 1048576, maxTokens: 384000, image: true, thinking: true, enabled: true },
      ]),
      previewProvider('google-vertex', 'Google Vertex AI', ['apikey'], [
        { id: 'gemini-3-flash-preview', name: 'Gemini 3 Flash Preview', contextWindow: 1048576, maxTokens: 65536, image: true, thinking: true, enabled: true },
      ]),
      previewProvider('huggingface', 'Hugging Face', ['apikey'], [
        { id: 'Amazon-FMR/Ergo', name: 'Ergo 1.0', contextWindow: 1048576, maxTokens: 131072, image: false, thinking: true, enabled: true },
      ]),
      previewProvider('kimi-coding', 'Kimi For Coding', ['oauth', 'apikey'], [
        { id: 'k3', name: 'Kimi K3', contextWindow: 1048576, maxTokens: 1048576, image: true, thinking: true, enabled: true },
      ]),
      previewProvider('meta', 'Meta', ['oauth', 'apikey'], [
        { id: 'muse-ember-1.0', name: 'Muse Ember', contextWindow: 1048576, maxTokens: 524288, image: true, thinking: true, enabled: true },
      ]),
      previewProvider('minimax', 'MiniMax', ['apikey'], [
        { id: 'MiniMax-M2.7', name: 'MiniMax-M2.7', contextWindow: 204800, maxTokens: 131072, image: false, thinking: true, enabled: true },
      ]),
      previewProvider('minimax-cn', 'MiniMax CN', ['apikey'], [
        { id: 'MiniMax-M2.7', name: 'MiniMax-M2.7', contextWindow: 204800, maxTokens: 131072, image: false, thinking: true, enabled: true },
      ]),
      previewProvider('moonshotai', 'Moonshot AI', ['apikey'], [
        { id: 'kimi-k2.6', name: 'Kimi K2.6', contextWindow: 262144, maxTokens: 262144, image: true, thinking: true, enabled: true },
      ]),
      previewProvider('moonshotai-cn', 'Moonshot AI CN', ['apikey'], [
        { id: 'kimi-k2.6', name: 'Kimi K2.6', contextWindow: 262144, maxTokens: 262144, image: true, thinking: true, enabled: true },
      ]),
      previewProvider('nvidia', 'NVIDIA', ['apikey'], [
        { id: 'minimaxai/minimax-m3.1-flash', name: 'MiniMax-M3.1-Flash', contextWindow: 262144, maxTokens: 262144, image: true, thinking: true, enabled: true },
      ]),
      previewProvider('openai-codex', 'OpenAI Codex', ['oauth'], [
        { id: 'gpt-5.6-luna', name: 'GPT-5.6 Luna', contextWindow: 272000, maxTokens: 128000, image: true, thinking: true, enabled: true },
      ]),
      previewProvider('opencode', 'OpenCode Zen', ['apikey'], [
        { id: 'claude-fable-5', name: 'Claude Fable 5', contextWindow: 1000000, maxTokens: 128000, image: true, thinking: true, enabled: true },
      ]),
      previewProvider('opencode-go', 'OpenCode Go', ['apikey'], [
        { id: 'claude-haiku-5-5', name: 'Claude Haiku 5.5', contextWindow: 1000000, maxTokens: 128000, image: true, thinking: true, enabled: true },
      ]),
      previewProvider('qwen-token-plan', 'Qwen Token Plan Team', ['apikey'], [
        { id: 'deepseek-v4-flash-0731', name: 'DeepSeek V4 Flash 0731', contextWindow: 1000000, maxTokens: 384000, image: false, thinking: true, enabled: true },
      ]),
      previewProvider('qwen-token-plan-cn', 'Qwen Token Plan Team CN', ['apikey'], [
        { id: 'deepseek-v4-flash-0731', name: 'DeepSeek V4 Flash 0731', contextWindow: 1000000, maxTokens: 384000, image: false, thinking: true, enabled: true },
      ]),
      previewProvider('qwen-token-plan-individual', 'Qwen Token Plan Individual', ['apikey'], [
        { id: 'deepseek-v4-flash-0731', name: 'DeepSeek V4 Flash 0731', contextWindow: 1000000, maxTokens: 384000, image: false, thinking: true, enabled: true },
      ]),
      previewProvider('qwen-token-plan-individual-cn', 'Qwen Token Plan Individual CN', ['apikey'], [
        { id: 'deepseek-v4-flash-0731', name: 'DeepSeek V4 Flash 0731', contextWindow: 1000000, maxTokens: 384000, image: false, thinking: true, enabled: true },
      ]),
      previewProvider('radius', 'Radius', ['oauth', 'apikey'], [
        { id: 'balanced', name: 'Balanced', contextWindow: 1048576, maxTokens: 65536, image: true, thinking: true, enabled: true },
      ]),
      previewProvider('together', 'Together', ['apikey'], [
        { id: 'deepseek-ai/DeepSeek-V4.1-Flash', name: 'DeepSeek V4.1 Flash', contextWindow: 1048576, maxTokens: 384000, image: true, thinking: true, enabled: true },
      ]),
      previewProvider('typesafe', 'TypeSafe', ['apikey'], []),
      previewProvider('vercel-ai-gateway', 'Vercel AI Gateway', ['apikey'], [
        { id: 'alibaba/qwen-3-14b', name: 'Qwen3-14B', contextWindow: 40960, maxTokens: 16384, image: false, thinking: true, enabled: true },
      ]),
      previewProvider('xiaomi', 'Xiaomi', ['apikey'], [
        { id: 'mimo-v2.6-flash', name: 'MiMo-V2.6-Flash', contextWindow: 1048576, maxTokens: 131072, image: true, thinking: true, enabled: true },
      ]),
      previewProvider('xiaomi-token-plan-ams', 'Xiaomi Token Plan AMS', ['apikey'], [
        { id: 'mimo-v2.6-flash', name: 'MiMo-V2.6-Flash', contextWindow: 1048576, maxTokens: 131072, image: true, thinking: true, enabled: true },
      ]),
      previewProvider('xiaomi-token-plan-cn', 'Xiaomi Token Plan CN', ['apikey'], [
        { id: 'mimo-v2.6-flash', name: 'MiMo-V2.6-Flash', contextWindow: 1048576, maxTokens: 131072, image: true, thinking: true, enabled: true },
      ]),
      previewProvider('xiaomi-token-plan-sgp', 'Xiaomi Token Plan SGP', ['apikey'], [
        { id: 'mimo-v2.6-flash', name: 'MiMo-V2.6-Flash', contextWindow: 1048576, maxTokens: 131072, image: true, thinking: true, enabled: true },
      ]),
      previewProvider('zai', 'Z.AI', ['apikey'], [
        { id: 'glm-4.7', name: 'GLM-4.7', contextWindow: 202752, maxTokens: 131072, image: false, thinking: true, enabled: true },
      ]),
      previewProvider('zai-coding-cn', 'Z.AI Coding CN', ['apikey'], [
        { id: 'glm-5.3', name: 'GLM-5.3', contextWindow: 1000000, maxTokens: 131072, image: false, thinking: true, enabled: true },
      ]),
      {
        id: 'deepseek',
        name: 'DeepSeek',
        custom: true,
        connected: true,
        protocol: 'openai-completions',
        baseUrl: 'https://api.deepseek.com/v1',
        apiKey: 'sk-deepseek-demo-9876',
        headers: [{ key: 'X-Title', value: 'PiWeb' }],
        models: [
          {
            id: 'deepseek-chat',
            name: 'DeepSeek V4.1 Flash',
            contextWindow: 128000,
            maxTokens: 8192,
            image: false,
            thinking: true,
            cost: { input: 0.27, output: 1.1, cacheRead: 0.07, cacheWrite: 0.27 },
            enabled: true,
          },
          {
            id: 'deepseek-reasoner',
            name: 'DeepSeek R1',
            contextWindow: 128000,
            maxTokens: 16384,
            image: false,
            thinking: true,
            cost: { input: 0.55, output: 2.19, cacheRead: 0.14, cacheWrite: 0.55 },
            enabled: true,
          },
        ],
      },
    ];
    const THINKING_LEVEL_OPTIONS = [
      { value: 'auto', label: '跟随模型默认' },
      { value: 'off', label: '关闭' },
      { value: 'minimal', label: '极低' },
      { value: 'low', label: '低' },
      { value: 'medium', label: '中' },
      { value: 'high', label: '高' },
      { value: 'xhigh', label: '超高' },
      { value: 'max', label: '最高' },
    ];

    const defaultModelState = {
      provider: 'auto',
      model: '',
      thinking: 'auto',
    };

    const enabledModels = provider => provider.models.filter(model => model.enabled);

    // 输入区和设置页共用同一份可用模型列表，不重绘正在输入的内容。
    modelGroups = () => providersState.filter(p => p.connected).map(p => ({
      label: p.name,
      items: enabledModels(p).map(m => ({
        value: p.id + '/' + m.id,
        label: m.name || m.id,
      })),
    })).filter(group => group.items.length);
    syncModel = () => {
      const models = modelGroups().flatMap(group => group.items);
      const preferred = defaultModelState.provider + '/' + defaultModelState.model;
      const current = models.find(m => m.value === selectedModel) ||
        models.find(m => m.value === preferred) || models[0];
      selectedModel = current?.value;
      const label = frame.querySelector('.ui-model-btn > span');
      if (label) label.textContent = current?.label || '配置模型';
    };

    mountSettings();
    function mountSettings() {
    const systemPrompt = { enabled: true, body: '回答简洁准确，先给出结论，再说明依据。' };
    const compactionState = {
      enabled: true,
      reserveTokens: 16384,
      keepRecentTokens: 20000,
    };

    const advancedDefaults = () => ({
      budgets: { minimal: 1024, low: 2048, medium: 8192, high: 16384 },
      transport: 'auto',
      cacheWarming: 'off',
      retryEnabled: true,
      maxRetries: 3,
      baseDelayMs: 1000,
      httpIdleTimeoutMs: 120000,
    });
    const advancedState = advancedDefaults();
    let rootDirty;
    let loginDuration = '30';

    const startCategory = !standalone ? { '#models': 'models', '#privacy': 'privacy' }[location.hash] : undefined;
    settingsModal = createNavigationModal({
      title: '系统设置',
      active: startCategory ?? 'general',
      searchable: true,
      searchPlaceholder: mobile ? '搜索设置' : '搜索',
      categories: [
        { id: 'general', label: '账户与常规', icon: 'sliders', renderProfile(button) {
          const avatar = el('span', 'pv-avatar');
          syncProfile(avatar);
          avatar.ariaHidden = 'true';
          const text = el('span', 'pv-profile-text');
          text.append(el('span', 't-heading', profileState.displayName), el('span', 't-caption', this.label));
          button.append(avatar, text);
        } },
        { id: 'appearance', label: '外观', icon: 'palette', dividerBefore: true },
        { id: 'models', label: '模型与服务商', icon: 'cpu' },
        { id: 'workspace', label: '工作区', icon: 'folder' },
        { id: 'privacy', label: '数据与隐私', icon: 'database' },
        { id: 'security', label: '安全与登录', icon: 'shield' },
        { id: 'advanced', label: '高级', icon: 'wrench', dividerBefore: true },
      ].map(category => {
        const entries = searchableSettings.filter(item => item.catId === category.id);
        return {
          ...category,
          keywords: entries.map(settingText).join(' '),
          onSearch(query) {
            const hit = entries.find(item => item.section === query || item.title === query)
              || entries.find(item => settingText(item).includes(query));
            if (hit) revealSetting(hit, [query]);
          },
        };
      }),
      isDirty: () => rootDirty?.(),
      confirmDiscard: confirmDiscardChanges,
      onClose: closeSettings,
      renderContent(content, catId) {
        rootDirty = null;
        settingsThemeOpt = null;

        if (catId === 'general') {
          const s1 = createFormSection('个人资料');
          const avatarEl = el('span', 'pv-avatar');
          syncProfile(avatarEl);
          const pickAvatarBtn = createButton('更换', {
            onClick() {
              profileState.customAvatar = true;
              settingsModal.refresh();
            },
          });
          const clearAvatarBtn = profileState.customAvatar
            ? createButton('清除', {
                variant: 'destructive',
                onClick: () => openConfirmDialog({
                  title: '清除头像？', description: '将改用显示名称的首字作为头像。', confirmLabel: '清除头像',
                  onConfirm() {
                    profileState.customAvatar = false;
                    settingsModal.refresh();
                  },
                }),
              })
            : null;
          const avatarControls = [avatarEl, pickAvatarBtn, clearAvatarBtn].filter(Boolean);

          const nameInput = el('input', 'ui-input');
          nameInput.value = profileState.displayName;
          nameInput.onchange = () => {
            profileState.displayName = nameInput.value.trim() || 'Huaye';
            nameInput.value = profileState.displayName;
            syncProfile(avatarEl);
            showToast('显示名称已保存', 'success');
          };

          const callInput = el('input', 'ui-input');
          callInput.value = profileState.callName;
          callInput.onchange = () => {
            profileState.callName = callInput.value.trim() || profileState.displayName;
            callInput.value = profileState.callName;
            syncAppearance();
            showToast('首页称呼已保存', 'success');
          };

          s1.append(
            createSettingRow('头像', avatarControls),
            createSettingRow('显示名称', nameInput),
            createSettingRow('首页称呼', callInput),
          );
          content.append(s1);
        } else if (catId === 'appearance') {
          const s = createFormSection('界面与阅读');
          settingsThemeOpt = createSegmented({
            value: themeMode,
            options: [
              { value: 'system', label: '跟随系统' },
              { value: 'light', label: '浅色' },
              { value: 'dark', label: '深色' },
            ],
            onChange(v) {
              applyPreviewTheme(v);
            },
          });
          const greetRow = createSwitchRow('在首页显示个人问候语', {
            checked: appearance.greet,
            onChange(v) { appearance.greet = v; syncAppearance(); },
          });
          const thinkRow = createSwitchRow('显示思考过程', {
            checked: appearance.thinking,
            onChange(v) { appearance.thinking = v; syncAppearance(); },
          });
          const toolOpt = createSegmented({
            value: appearance.tools,
            options: [
              { value: 'expanded', label: '默认展开' },
              { value: 'collapsed', label: '默认折叠' },
            ],
            onChange(v) {
              appearance.tools = v;
              for (const panel of chatBody.querySelectorAll('details:not([data-thinking])')) panel.open = v === 'expanded';
            },
          });
          s.append(
            createSettingRow('主题模式', settingsThemeOpt.root),
            greetRow.root,
            thinkRow.root,
            createSettingRow('工具执行详情', toolOpt.root),
          );
          content.append(s);
        } else if (catId === 'models') {
          renderModelsPane(content);
        } else if (catId === 'workspace') {
          workspaces.render(content, settingsModal);
        } else if (catId === 'privacy') {
          renderPrivacy(content);
        } else if (catId === 'security') {
          const login = createFormSection('登录会话');
          const password = createFormSection('修改密码');
          const duration = createSelect({
            value: loginDuration,
            options: [
              { value: '7', label: '7 天' },
              { value: '30', label: '30 天' },
              { value: '90', label: '90 天' },
              { value: 'forever', label: '永久' },
            ],
            onChange(v) {
              loginDuration = v;
            },
          });
          const oldPw = createPasswordInput({ placeholder: '输入当前密码' });
          const oldPwField = createField(oldPw.root);
          const newPw = createPasswordInput({ placeholder: '输入新密码（至少 8 位）' });
          const newPwField = createField(newPw.root);
          const confirmPw = createPasswordInput({ placeholder: '再次输入新密码' });
          const confirmField = createField(confirmPw.root);
          rootDirty = () => [oldPw, newPw, confirmPw].some(pw => pw.input.value !== '');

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
          oldPw.input.oninput = () => oldPwField.setError('');
          newPw.input.oninput = () => {
            newPwField.setError('');
            validateConfirm();
          };
          confirmPw.input.oninput = validateConfirm;

          const logout = createButton('退出站点', { onClick: confirmLogout });
          login.append(
            createSettingRow('登录保持时长', duration.root),
            createSettingRow('当前登录', logout),
          );
          password.append(
            createSettingRow('当前密码', oldPwField.root),
            createSettingRow('新密码', newPwField.root),
            createSettingRow('确认新密码', confirmField.root),
          );
          const updatePassword = createButton('更新密码', {
            variant: 'primary', disabled: true,
            onClick() {
              if (!oldPw.input.value.trim()) {
                oldPwField.fail('请输入当前密码');
                return;
              }
              if (newPw.input.value.length < 8) {
                newPwField.fail('新密码长度不能少于 8 位');
                return;
              }
              if (newPw.input.value !== confirmPw.input.value) {
                confirmField.fail('两次输入的新密码不一致');
                return;
              }
              oldPwField.setError('');
              newPwField.setError('');
              confirmField.setError('');
              oldPw.input.value = '';
              newPw.input.value = '';
              confirmPw.input.value = '';
              updatePassword.disabled = true;
              showToast('密码已更新', 'success');
            },
          });
          password.oninput = () => {
            updatePassword.disabled = !oldPw.input.value.trim() || !newPw.input.value || !confirmPw.input.value;
          };
          password.append(createActionBar({ right: updatePassword }));
          content.append(login, password);
        } else if (catId === 'advanced') {
          renderAdvancedPane(content);
        }
      },
    });

    function normalizeHeaders(headers) {
      return headers
        .map(({ key, value }) => ({ key: key.trim(), value: value.trim() }))
        .filter(({ key, value }) => key || value);
    }

    function createHeadersSection(headers) {
      const fields = new Map();
      const add = createButton('添加一行', {
        icon: 'plus',
        onClick() { appendBlankRow().focus(); },
      });
      const root = createFormSection('自定义请求头', { actions: add });

      function appendBlankRow() {
        const header = { key: '', value: '' };
        headers.push(header);
        return appendRow(header);
      }

      function appendRow(header) {
        const row = el('div', 'ui-kv-row');
        function inputFor(key, label, placeholder) {
          const input = el('input', 'ui-input');
          input.ariaLabel = label;
          input.placeholder = placeholder;
          input.value = header[key];
          const field = createField(input);
          input.oninput = () => {
            header[key] = input.value;
            keyField.setError('');
            valueField.setError('');
          };
          row.append(field.root);
          return { input, setError: field.setError, fail: field.fail };
        }
        const keyField = inputFor('key', '请求头名称', '名称，如 X-Title');
        const valueField = inputFor('value', '请求头值', '值');
        fields.set(header, { key: keyField, value: valueField });
        row.append(createIconButton('trash', {
          label: '移除请求头',
          onClick() {
            headers.splice(headers.indexOf(header), 1);
            fields.delete(header);
            row.remove();
            if (!headers.length) appendBlankRow().focus();
          },
        }));
        root.append(row);
        return keyField.input;
      }

      if (headers.length) headers.forEach(appendRow);
      else appendBlankRow();

      function validate() {
        for (const [header, { key, value }] of fields) {
          const hasKey = Boolean(header.key.trim());
          const hasValue = Boolean(header.value.trim());
          if (hasKey === hasValue) continue;
          const missing = hasKey ? value : key;
          missing.fail(hasKey ? '请输入值' : '请输入名称');
          return false;
        }
        return true;
      }

      return { root, validate };
    }

    function openOAuthFlowSubpage(provider, { onSuccess } = {}) {
      const deviceCode = 'PIWB-4928';
      const authUrl = `https://auth.${provider.id}.example/device`;
      const codeInput = el('input', 'ui-input');
      codeInput.placeholder = '如需手动回调可粘贴授权码';

      settingsModal.pushSubpage({
        title: `${provider.name} 授权`,
        layout: 'single',
        refreshParent: false,
        isDirty: () => Boolean(codeInput.value.trim()),
        render(container, ctx) {
          const sStep = createFormSection('授权步骤');
          const openLinkBtn = createButton('打开授权页', {
            icon: 'externalLink',
            onClick: () => showToast('预览模式下不会打开外部授权页'),
          });
          const copyCodeBtn = createButton('复制验证码', {
            icon: 'copy',
            onClick() {
              void copyText(deviceCode, { button: copyCodeBtn });
            },
          });
          sStep.append(
            createSettingRow('授权链接', openLinkBtn, { description: authUrl }),
            createSettingRow('设备验证码', copyCodeBtn, { description: deviceCode }),
            createSettingRow('回调授权码', codeInput),
          );

          const cancelBtn = createButton('取消', {
            onClick: () => ctx.back({ force: false }),
          });
          const doneBtn = createButton('完成授权', {
            variant: 'primary',
            onClick() {
              doneBtn.setLoading(true);
              setTimeout(() => {
                if (!doneBtn.isConnected) return;
                doneBtn.setLoading(false);
                onSuccess?.();
              }, 450);
            },
          });

          container.append(sStep);
          setFormActions(container, { cancel: cancelBtn, submit: doneBtn });
        },
      });
    }

    function createModelRefresh(getName, canRefresh) {
      function sync() {
        button.disabled = !canRefresh() || button.dataset.loading === 'true';
      }
      const button = createButton('刷新模型', {
        icon: 'refresh',
        onClick() {
          button.setLoading(true);
          setTimeout(() => {
            if (!button.isConnected) return;
            button.setLoading(false);
            sync();
            if (!button.disabled) showToast(`已刷新 ${getName()} 模型列表`, 'success');
          }, 500);
        },
      });
      sync();
      return { button, sync };
    }

    function openOfficialProviderSubpage(providerId, { fromPicker = false, onBack } = {}) {
      const provider = providersState.find(p => p.id === providerId);
      if (!provider) return;

      const draft = {
        authMode: provider.authMode,
        apiKey: provider.apiKey,
        baseUrl: provider.baseUrl,
        headers: (provider.headers || []).map(h => ({ ...h })),
        models: provider.models.map(m => ({ ...m })),
      };
      let modelQuery = '';

      const isDirty = () => draft.models.some((m, i) => m.enabled !== provider.models[i].enabled) ||
        draft.authMode !== provider.authMode || (draft.authMode === 'apikey' && (
          draft.apiKey !== provider.apiKey || draft.baseUrl !== provider.baseUrl ||
          JSON.stringify(normalizeHeaders(draft.headers)) !== JSON.stringify(normalizeHeaders(provider.headers))
        ));

      settingsModal.pushSubpage({
        title: provider.name,
        layout: 'single',
        onBack,
        isDirty,
        render(container, ctx) {
          const sAuth = createFormSection('连接配置');
          const keyLabel = keyLabels[provider.id] || 'API Key';
          const supports = provider.supports || ['oauth', 'apikey'];
          if (supports.length > 1) {
            const authSeg = createSegmented({
              value: draft.authMode,
              options: [
                { value: 'oauth', label: 'OAuth 账号' },
                { value: 'apikey', label: keyLabel },
              ],
              onChange(next) {
                draft.authMode = next;
                ctx.rerender();
              },
            });
            sAuth.append(createSettingRow('认证方式', authSeg.root));
          }

          const authorized = provider.connected && provider.authMode === 'oauth';
          const disconnectLabel = authorized ? '取消授权' : '断开连接';
          const disconnectBtn = provider.connected
            ? createButton(disconnectLabel, {
                variant: 'destructive',
                onClick: () => openConfirmDialog({
                  title: authorized ? `取消 ${provider.name} 的授权？` : `断开与 ${provider.name} 的连接？`,
                  description: authorized
                    ? '将清除已保存的授权凭据，之后可以重新授权。'
                    : '将清除当前保存的凭据，你可以随时重新配置。',
                  cancelLabel: authorized ? '保留授权' : '取消',
                  confirmLabel: disconnectLabel,
                  onConfirm() {
                    provider.connected = false;
                    provider.apiKey = '';
                    draft.apiKey = '';
                    showToast(authorized ? `已取消 ${provider.name} 的授权` : `${provider.name} 已断开`);
                    if (fromPicker) {
                      ctx.rerender();
                    } else {
                      settingsModal.clearSubpages({ refreshRoot: true });
                    }
                  },
                }),
              })
            : null;

          let keyField, headersSection;
          const oauth = draft.authMode === 'oauth';
          const refresh = createModelRefresh(() => provider.name, () => oauth ? authorized : !!draft.apiKey.trim());
          if (oauth) {
            const authorize = createButton(authorized ? '重新授权' : '前往授权', {
              variant: provider.connected ? 'default' : 'primary',
              onClick() {
                openOAuthFlowSubpage(provider, {
                  onSuccess() {
                    const wasConnected = provider.connected;
                    provider.authMode = 'oauth';
                    provider.connected = true;
                    showToast(`${provider.name} 授权成功`, 'success');
                    if (fromPicker && !wasConnected) {
                      settingsModal.clearSubpages({ refreshRoot: true });
                    } else {
                      ctx.back({ force: true });
                      ctx.rerender();
                    }
                  },
                });
              },
            });
            sAuth.append(createSettingRow('OAuth 授权', authorized ? [disconnectBtn, authorize] : authorize));
          } else {
            const keyInput = createPasswordInput({ placeholder: keyLabels[provider.id] || 'sk-...', value: draft.apiKey });
            keyField = createField(keyInput.root);
            keyInput.input.oninput = () => {
              draft.apiKey = keyInput.input.value;
              keyField.setError('');
              refresh.sync();
            };
            const urlInput = el('input', 'ui-input');
            urlInput.value = draft.baseUrl;
            urlInput.placeholder = '默认地址（可选填代理地址）';
            urlInput.oninput = () => { draft.baseUrl = urlInput.value; };
            sAuth.append(
              createSettingRow(keyLabel, keyField.root),
              createSettingRow('接口地址', urlInput),
            );
            headersSection = createHeadersSection(draft.headers);
          }
          if (disconnectBtn && !(oauth && authorized)) {
            sAuth.append(createSettingRow(authorized ? '当前 OAuth 授权' : '当前连接', disconnectBtn));
          }

          const searchModels = createSearchInput({
            placeholder: '搜索模型…',
            onChange(q) {
              modelQuery = q;
              renderModelRows();
            },
          });
          searchModels.input.value = modelQuery;
          const sModels = createFormSection('可用模型', { actions: [searchModels.root, refresh.button] });
          const headAnchor = sModels.firstElementChild;

          function renderModelRows() {
            while (headAnchor.nextSibling) headAnchor.nextSibling.remove();
            const q = modelQuery.trim().toLowerCase();
            const matched = draft.models.filter(m =>
              !q || `${m.name} ${m.id}`.toLowerCase().includes(q));
            if (!matched.length) {
              sModels.append(createEmptyState({ title: q ? '无匹配模型' : '暂无可用对话模型' }));
              return;
            }
            for (const m of matched) {
              const sw = createSwitch({
                checked: m.enabled,
                label: m.name, disabled: oauth && !authorized,
                onChange(v) { m.enabled = v; },
              });
              sModels.append(createSettingRow(m.name || m.id, sw.root, { description: m.name && m.name !== m.id ? m.id : '', badges: modelBadges(m) }));
            }
          }
          if (modelQuery) searchModels.input.dispatchEvent(new Event('input'));
          else renderModelRows();

          if (sAuth.children.length > 1) container.append(sAuth);
          if (headersSection) container.append(headersSection.root);
          container.append(sModels);
          if (oauth && !authorized) return;
          const save = createButton('保存', {
            variant: 'primary',
            onClick() {
              if (!oauth) {
                if (!draft.apiKey.trim()) return keyField.fail(`请输入 ${keyLabel}`);
                if (!headersSection.validate()) return;
                provider.authMode = 'apikey';
                provider.apiKey = draft.apiKey;
                provider.baseUrl = draft.baseUrl;
                provider.headers = normalizeHeaders(draft.headers);
                provider.connected = true;
              }
              provider.models = draft.models;
              if (fromPicker) settingsModal.clearSubpages({ refreshRoot: true });
              else ctx.back();
              showToast('服务商设置已保存', 'success');
            },
          });
          setFormActions(container, { submit: save, isDirty });
        },
      });
    }

    function openCustomProviderSubpage(existing) {
      // 模型由编辑页直接保存；服务商表单只管理连接信息和开关。
      const models = existing?.models ?? [];
      const switches = new Map();
      const draft = {
        name: existing?.name ?? '',
        protocol: existing?.protocol ?? 'openai-completions',
        baseUrl: existing?.baseUrl ?? '',
        apiKey: existing?.apiKey ?? '',
        headers: structuredClone(existing?.headers ?? []),
      };
      const snapshot = () => JSON.stringify({ ...draft, headers: normalizeHeaders(draft.headers) });
      const initialSnapshot = snapshot();
      const isDirty = () => switches.size > 0 || snapshot() !== initialSnapshot;

      function openModelEditorSubpage(source, onSaved) {
        const modelDraft = source
          ? { ...source, cost: { input: '', output: '', cacheRead: '', cacheWrite: '', ...(source.cost || {}) } }
          : {
              id: '',
              name: '',
              contextWindow: 128000,
              maxTokens: 8192,
              image: false,
              thinking: false,
              cost: { input: '', output: '', cacheRead: '', cacheWrite: '' },
              enabled: true,
            };
        // 初值是数字，输入框回传字符串。按显示值比较，保留空值与 0 的区别。
        const modelSnapshot = () => JSON.stringify(modelDraft, (_, value) =>
          typeof value === 'number' ? String(value) : value);
        const initialModelSnapshot = modelSnapshot();
        const modelChanged = () => modelSnapshot() !== initialModelSnapshot;

        settingsModal.pushSubpage({
          title: source ? (source.name || source.id) : '添加模型',
          layout: 'single',
          refreshParent: false,
          isDirty: modelChanged,
          render(container, ctx) {
            const sInfo = createFormSection('模型信息');

            const idInput = el('input', 'ui-input');
            idInput.placeholder = '如 deepseek-r1';
            idInput.value = modelDraft.id;
            const idField = createField(idInput);
            idInput.oninput = () => {
              modelDraft.id = idInput.value;
              idField.setError('');
            };

            const nameInput = el('input', 'ui-input');
            nameInput.placeholder = '选填，默认使用模型 ID';
            nameInput.value = modelDraft.name;
            nameInput.oninput = () => { modelDraft.name = nameInput.value; };

            const ctxInput = el('input', 'ui-input');
            ctxInput.inputMode = 'numeric';
            ctxInput.placeholder = '128000';
            ctxInput.value = modelDraft.contextWindow ? String(modelDraft.contextWindow) : '';
            const ctxField = createField(ctxInput);
            ctxInput.oninput = () => {
              modelDraft.contextWindow = ctxInput.value.trim();
              ctxField.setError('');
            };

            const maxTokInput = el('input', 'ui-input');
            maxTokInput.inputMode = 'numeric';
            maxTokInput.placeholder = '8192';
            maxTokInput.value = modelDraft.maxTokens ? String(modelDraft.maxTokens) : '';
            const maxTokField = createField(maxTokInput);
            maxTokInput.oninput = () => {
              modelDraft.maxTokens = maxTokInput.value.trim();
              maxTokField.setError('');
            };

            sInfo.append(
              createSettingRow('模型 ID', idField.root),
              createSettingRow('显示名称', nameInput),
              createSettingRow('上下文窗口', ctxField.root),
              createSettingRow('最大输出', maxTokField.root),
            );

            const sCap = createFormSection('模型能力');
            const textRow = createSwitchRow('文本输入', { checked: true, disabled: true });
            const imageRow = createSwitchRow('图片输入', {
              checked: Boolean(modelDraft.image),
              onChange(v) { modelDraft.image = v; },
            });
            const thinkRow = createSwitchRow('思考推理', {
              checked: Boolean(modelDraft.thinking),
              onChange(v) { modelDraft.thinking = v; },
            });
            sCap.append(textRow.root, imageRow.root, thinkRow.root);

            const sCost = createFormSection('计费单价（美元 / 百万 Token）');
            const costFields = {};
            for (const [key, label, ph] of [
              ['input', '输入单价', '0'],
              ['output', '输出单价', '0'],
              ['cacheRead', '缓存读取', '0'],
              ['cacheWrite', '缓存写入', '0'],
            ]) {
              const inp = el('input', 'ui-input');
              inp.inputMode = 'decimal';
              inp.placeholder = ph;
              const raw = modelDraft.cost[key];
              inp.value = raw === '' || raw == null ? '' : String(raw);
              const fld = createField(inp);
              inp.oninput = () => {
                modelDraft.cost[key] = inp.value.trim();
                fld.setError('');
              };
              costFields[key] = { inp, fld };
              sCost.append(createSettingRow(label, fld.root));
            }

            const deleteModelBtn = source && models.length > 1
              ? createButton('移除模型', {
                  variant: 'destructive',
                  onClick: () => openConfirmDialog({
                    title: `移除「${source.name || source.id}」？`,
                    description: `将从 ${existing.name} 移除此模型。`,
                    confirmLabel: '移除',
                    onConfirm() {
                      switches.delete(source);
                      models.splice(models.indexOf(source), 1);
                      ctx.back();
                      onSaved();
                    },
                  }),
                })
              : null;

            const saveModelBtn = createButton('保存', {
              variant: 'primary',
              onClick() {
                const id = idInput.value.trim();
                if (!id) return idField.fail('请输入模型 ID');
                if (models.some(m => m !== source && m.id === id)) return idField.fail('模型 ID 已存在');
                const ctxRaw = ctxInput.value.trim();
                const ctxNum = ctxRaw ? Number(ctxRaw) : 128000;
                if (ctxRaw && (!Number.isInteger(ctxNum) || ctxNum <= 0)) {
                  ctxField.fail('请输入正整数');
                  return;
                }
                const maxRaw = maxTokInput.value.trim();
                const maxNum = maxRaw ? Number(maxRaw) : 8192;
                if (maxRaw && (!Number.isInteger(maxNum) || maxNum <= 0)) {
                  maxTokField.fail('请输入正整数');
                  return;
                }
                const parsedCost = {};
                for (const key of ['input', 'output', 'cacheRead', 'cacheWrite']) {
                  const raw = costFields[key].inp.value.trim();
                  const num = raw ? Number(raw) : 0;
                  if (raw && (!Number.isFinite(num) || num < 0)) {
                    costFields[key].fld.fail('请输入非负数字');
                    return;
                  }
                  parsedCost[key] = num;
                }
                const saved = {
                  id,
                  name: nameInput.value.trim() || id,
                  contextWindow: ctxNum,
                  maxTokens: maxNum,
                  image: Boolean(modelDraft.image),
                  thinking: Boolean(modelDraft.thinking),
                  cost: parsedCost,
                  enabled: modelDraft.enabled !== false,
                };
                if (source) {
                  if (selectedModel === `${existing.id}/${source.id}`) selectedModel = `${existing.id}/${id}`;
                  if (defaultModelState.provider === existing.id && defaultModelState.model === source.id) {
                    defaultModelState.model = id;
                  }
                  Object.assign(source, saved);
                } else {
                  models.push(saved);
                }
                ctx.back();
                onSaved();
                showToast(existing ? '模型已保存' : '服务商和模型已保存', 'success');
              },
            });

            container.append(sInfo, sCap, sCost);
            setFormActions(container, { left: deleteModelBtn, submit: saveModelBtn, isDirty: modelChanged });
          },
        });
      }

      settingsModal.pushSubpage({
        title: existing ? existing.name : '自定义兼容接口',
        layout: 'single',
        isDirty,
        render(container, ctx) {
          const sBase = createFormSection('基础信息');
          const nameInput = el('input', 'ui-input');
          nameInput.placeholder = '例如 DeepSeek / Ollama';
          nameInput.value = draft.name;
          nameInput.oninput = () => { draft.name = nameInput.value; };

          const protoSelect = createSelect({
            label: '接口协议',
            value: draft.protocol || 'openai-completions',
            variant: 'filled',
            options: API_PROTOCOLS,
            onChange(v) { draft.protocol = v; syncActions(); },
          });

          const urlInput = el('input', 'ui-input');
          urlInput.placeholder = 'https://api.example.com/v1';
          urlInput.value = draft.baseUrl;
          const urlField = createField(urlInput);
          urlInput.oninput = () => {
            draft.baseUrl = urlInput.value;
            urlField.setError('');
            refresh.sync();
          };

          const keyInput = createPasswordInput({ placeholder: '输入 API Key（选填）', value: draft.apiKey });
          keyInput.input.oninput = () => { draft.apiKey = keyInput.input.value; };

          sBase.append(
            createSettingRow('服务商名称', nameInput),
            createSettingRow('接口协议', protoSelect.root),
            createSettingRow('接口地址', urlField.root),
            createSettingRow('API Key', keyInput.root),
          );
          const headersSection = createHeadersSection(draft.headers);

          function validEndpoint() {
            const url = draft.baseUrl.trim();
            return /^https?:\/\//i.test(url) && URL.canParse(url);
          }
          function validateProvider() {
            if (!validEndpoint()) {
              urlField.fail(draft.baseUrl.trim() ? '请输入以 http:// 或 https:// 开头的接口地址' : '请输入接口地址');
              return false;
            }
            return headersSection.validate();
          }

          function saveProvider() {
            const provider = existing ?? { id: 'custom-' + Date.now(), custom: true, connected: true, models };
            Object.assign(provider, draft, {
              name: draft.name.trim() || '自定义服务商',
              baseUrl: draft.baseUrl.trim(),
              headers: normalizeHeaders(draft.headers),
            });
            for (const [model, enabled] of switches) model.enabled = enabled;
            if (existing) ctx.back();
            else {
              providersState.push(provider);
              settingsModal.clearSubpages({ refreshRoot: true });
            }
            return provider;
          }

          function editModel(model) {
            if (!existing && !validateProvider()) return;
            openModelEditorSubpage(model, () => {
              if (existing) {
                syncModel();
                ctx.rerender();
              } else {
                // 首个模型和新服务商一起保存，取消编辑则两者都不创建。
                const provider = saveProvider();
                openCustomProviderSubpage(provider);
              }
            });
          }

          const refresh = createModelRefresh(() => draft.name || '服务商', validEndpoint);
          const addModelBtn = createButton('添加模型', { icon: 'plus', onClick: () => editModel() });
          const sList = createFormSection('模型列表', { actions: [refresh.button, addModelBtn] });
          for (const m of models) {
            const sw = createSwitch({
              checked: switches.get(m) ?? m.enabled,
              label: m.name || m.id,
              onChange(v) {
                if (v === m.enabled) switches.delete(m);
                else switches.set(m, v);
              },
            });
            sList.append(createSettingRow(
              m.name || m.id,
              [
                createIconButton('settings', {
                  label: `配置模型：${m.name || m.id}`,
                  onClick: () => editModel(m),
                }),
                sw.root,
              ],
              { description: m.name && m.name !== m.id ? m.id : '', badges: modelBadges(m) },
            ));
          }

          const deleteBtn = existing
            ? createButton('删除服务商', {
                variant: 'destructive',
                onClick: () => openConfirmDialog({
                  title: `删除「${existing.name}」？`,
                  description: '删除后该服务商及其模型配置将从本地移除。',
                  confirmLabel: '删除',
                  onConfirm() {
                    const idx = providersState.findIndex(p => p.id === existing.id);
                    if (idx >= 0) providersState.splice(idx, 1);
                    showToast(`已删除「${existing.name}」`, 'success');
                    settingsModal.clearSubpages({ refreshRoot: true });
                  },
                }),
              })
            : null;

          const saveBtn = createButton('保存', {
            variant: 'primary',
            onClick() {
              if (!validateProvider()) return;
              saveProvider();
              showToast('服务商设置已保存', 'success');
            },
          });

          container.append(sBase, headersSection.root, sList);
          const syncActions = setFormActions(container, { left: deleteBtn, submit: saveBtn, isDirty });
        },
      });
    }

    function openAddProviderSubpage() {
      function providerRow(name, badges, onClick) {
        const choice = createSettingRow(name, iconEl('chevronRight'), { badges, onClick });
        choice.ariaLabel = `配置 ${name}`;
        return choice;
      }

      let query = '';
      settingsModal.pushSubpage({
        title: '添加服务商',
        layout: 'single',
        render(container) {
          const search = createSearchInput({
            placeholder: '搜索服务商…',
            onChange(q) {
              query = q;
              renderPickerList();
            },
          });
          search.input.value = query;

          const customRow = providerRow(
            'Custom', ['OpenAI', 'Anthropic', 'Gemini'],
            () => openCustomProviderSubpage(),
          );

          container.append(search.root, customRow);

          function renderPickerList() {
            while (customRow.nextSibling) customRow.nextSibling.remove();
            const q = query.trim().toLowerCase();
            const available = providersState.filter(p => !p.custom && !p.connected);
            const matched = available.filter(p =>
              !q || p.name.toLowerCase().includes(q) || p.id.toLowerCase().includes(q));

            if (!matched.length) {
              if (q && 'custom'.includes(q)) return;
              container.append(createEmptyState({
                title: available.length ? '未找到匹配服务商' : '暂无更多可添加的服务商',
              }));
              return;
            }

            for (const p of matched) {
              const badges = (p.supports || []).map(m => m === 'oauth' ? 'OAuth' : keyLabels[p.id] || 'API Key');
              container.append(providerRow(p.name, badges, () =>
                openOfficialProviderSubpage(p.id, {
                  fromPicker: true,
                  onBack: renderPickerList,
                }),
              ));
            }
          }

          renderPickerList();
        },
      });
    }

    function renderModelsPane(content) {
      content.replaceChildren();
      syncModel();

      const connectedProviders = providersState.filter(p => p.connected);
      if (defaultModelState.provider !== 'auto' && !connectedProviders.some(p => p.id === defaultModelState.provider)) {
        defaultModelState.provider = 'auto';
        defaultModelState.model = '';
      }
      const s1 = createFormSection('默认模型');
      const defProvider = createSelect({
        value: defaultModelState.provider,
        options: [
          { value: 'auto', label: '跟随 Pi 默认' },
          ...connectedProviders.map(p => ({ value: p.id, label: p.name })),
        ],
        onChange(next) {
          if (next === defaultModelState.provider) return;
          defaultModelState.provider = next;
          defaultModelState.model = '';
          syncDefaultModel();
        },
      });
      const providerRow = createSettingRow('默认服务商', defProvider.root);
      s1.append(providerRow);

      // 只替换联动的模型行，保留服务商选择器及其键盘焦点。
      let modelRow;
      function syncDefaultModel() {
        modelRow?.remove();
        const provider = connectedProviders.find(p => p.id === defaultModelState.provider);
        if (!provider) return;
        const providerModels = enabledModels(provider).map(m => ({ value: m.id, label: m.name || m.id }));
        if (!providerModels.some(m => m.value === defaultModelState.model)) {
          defaultModelState.model = providerModels[0]?.value || '';
        }
        const defModel = createSelect({
          value: defaultModelState.model,
          options: providerModels.length ? providerModels : [{ value: '', label: '暂无可用模型' }],
          onChange(next) {
            defaultModelState.model = next;
          },
        });
        modelRow = createSettingRow('默认模型', defModel.root);
        providerRow.after(modelRow);
      }
      syncDefaultModel();

      const defThinking = createSelect({
        value: defaultModelState.thinking,
        options: THINKING_LEVEL_OPTIONS,
        onChange(next) {
          defaultModelState.thinking = next;
        },
      });
      s1.append(
        createSettingRow('默认思考等级', defThinking.root),
        createSettingRow(systemPromptEntry.title, createButton('编辑', {
          onClick: () => openPromptPage(settingsModal, systemPrompt),
        })),
      );

      const sCompact = createFormSection('上下文压缩');
      function tokenRow(label, key) {
        const input = el('input', 'ui-input');
        input.inputMode = 'numeric';
        input.value = String(compactionState[key]);
        input.onchange = () => {
          const n = Number(input.value.trim());
          if (!Number.isInteger(n) || n <= 0) {
            input.value = String(compactionState[key]);
            showToast(`${label} 需为正整数，已恢复原值`, 'error');
            return;
          }
          input.value = String(n);
          if (n === compactionState[key]) return;
          compactionState[key] = n;
          showToast(`${label} 已保存`, 'success');
        };
        return createSettingRow(label, input);
      }
      const tokenRows = [tokenRow('预留 Token', 'reserveTokens'), tokenRow('保留最近 Token', 'keepRecentTokens')];
      function syncTokenRows() {
        for (const row of tokenRows) row.hidden = !compactionState.enabled;
      }
      const compactToggle = createSwitchRow('自动压缩', {
        checked: compactionState.enabled,
        onChange(v) {
          compactionState.enabled = v;
          syncTokenRows();
        },
      });
      sCompact.append(compactToggle.root, ...tokenRows);
      syncTokenRows();

      const addProvider = createButton('添加服务商', { icon: 'plus', onClick: openAddProviderSubpage });
      const s2 = createFormSection('服务商', { actions: addProvider });
      if (connectedProviders.length) {
        for (const p of connectedProviders) {
          s2.append(createSettingRow(
            p.name,
            createButton('管理', {
              onClick() {
                if (p.custom) openCustomProviderSubpage(p);
                else openOfficialProviderSubpage(p.id);
              },
            }),
            { description: `${enabledModels(p).length} 个模型` },
          ));
        }
      } else {
        s2.append(createEmptyState({ icon: 'cpu', title: '尚未添加服务商' }));
      }
      content.append(s1, sCompact, s2);
    }

    function renderAdvancedPane(content) {
      content.replaceChildren();
      const draft = structuredClone(advancedState);
      const defaults = advancedDefaults();

      const fields = [];
      function integerRow(label, key, { group, min = 0 } = {}) {
        const input = el('input', 'ui-input');
        input.inputMode = 'numeric';
        const field = createField(input);
        const values = () => group ? draft[group] : draft;
        input.value = values()[key];
        input.oninput = () => {
          values()[key] = input.value.trim();
          field.setError('');
        };
        fields.push({ input, field, key, values, min });
        return createSettingRow(label, field.root);
      }
      const sBudget = createFormSection('思考预算（Token）');
      for (const [key, label] of [['minimal', '极低'], ['low', '低'], ['medium', '中'], ['high', '高']]) {
        sBudget.append(integerRow(label, key, { group: 'budgets', min: 1 }));
      }

      const sConn = createFormSection('连接与缓存');
      const transportSeg = createSegmented({
        value: draft.transport,
        options: [
          { value: 'auto', label: '自动' },
          { value: 'sse', label: 'SSE' },
          { value: 'websocket', label: 'WebSocket' },
        ],
        onChange(v) { draft.transport = v; },
      });
      const cacheSeg = createSegmented({
        value: draft.cacheWarming,
        options: [
          { value: 'off', label: '关闭' },
          { value: 'streaming', label: '流式' },
          { value: 'idle', label: '空闲' },
        ],
        onChange(v) { draft.cacheWarming = v; },
      });
      sConn.append(
        createSettingRow('传输方式', transportSeg.root),
        createSettingRow('缓存预热', cacheSeg.root),
      );

      const sRetry = createFormSection('重试与超时');
      const retryRow = createSwitchRow('自动重试', {
        checked: draft.retryEnabled,
        onChange(v) { draft.retryEnabled = v; },
      });
      sRetry.append(
        retryRow.root,
        integerRow('最大重试次数', 'maxRetries'),
        integerRow('基础重试间隔 (ms)', 'baseDelayMs'),
        integerRow('空闲超时 (ms)', 'httpIdleTimeoutMs'),
      );

      const snapshot = state => JSON.stringify(state, (_, value) => typeof value === 'number' ? String(value) : value);
      rootDirty = () => snapshot(draft) !== snapshot(advancedState);
      const resetBtn = createButton('恢复默认', {
        onClick() {
          Object.assign(draft, structuredClone(defaults));
          transportSeg.setValue(draft.transport);
          cacheSeg.setValue(draft.cacheWarming);
          retryRow.input.checked = draft.retryEnabled;
          for (const { input, field, key, values } of fields) {
            input.value = values()[key];
            field.setError('');
          }
          syncActions();
        },
      });
      const saveBtn = createButton('保存', {
        variant: 'primary',
        onClick() {
          for (const { input, field, min } of fields) {
            const n = Number(input.value);
            if (!input.value.trim() || !Number.isInteger(n) || n < min) {
              field.fail(min ? '请输入正整数' : '请输入非负整数');
              return;
            }
          }
          for (const { input, key, values } of fields) {
            values()[key] = Number(input.value);
            input.value = values()[key];
          }
          Object.assign(advancedState, structuredClone(draft));
          syncActions();
          showToast('高级设置已保存', 'success');
        },
      });

      content.append(sBudget, sConn, sRetry);
      const syncActions = setFormActions(content, {
        left: resetBtn, submit: saveBtn, isDirty: rootDirty,
        syncLeft: () => { resetBtn.disabled = snapshot(draft) === snapshot(defaults); },
      });
    }

    stage.append(settingsModal.root);
    if (standalone) {
      settingsModal.root.tabIndex = -1;
      stage.onpointerdown = event => {
        if (event.target !== stage) return;
        event.preventDefault();
        settingsModal.requestClose();
      };
    } else {
      const secSettings = section('六、系统设置');
      secSettings.id = 'settingsPreview';
      stage.id = 'workspace';
      secSettings.append(stage);
      app.append(secSettings);
      if (location.hash === '#workspace') settingsModal.select('workspace');
      if (startCategory) stage.scrollIntoView({ block: 'center', behavior: 'instant' });
    }

    openSettingsCategory = async (id, page) => {
      if (id && !await settingsModal.select(id)) return false;
      if (standalone) {
        closeMenu();
        settingsTrigger = document.activeElement;
        app.inert = true;
        document.body.append(stage);
        if (mobile) stopTracking = mobile.trackSettings(settingsModal.root);
        document.body.addEventListener('keydown', onSettingsKey);
        settingsModal.root.focus({ preventScroll: true });
      }
      if (page === archiveEntry.page) showHistory();
      else if (page === systemPromptEntry.page) openPromptPage(settingsModal, systemPrompt);
      else if (page) workspaces.open(page, settingsModal);
      if (!standalone) stage.scrollIntoView({ block: 'center', behavior: 'smooth' });
      return true;
    };
    }
  }
  if (!standalone && location.hash === '#mainPreview') selectSession(workspaces.current.sessions[0]);
  else renderAppFrame();
}
