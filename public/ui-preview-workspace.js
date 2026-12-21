import {
  createButton, createEmptyState, createField, createFormSection,
  createIconButton, createReadOnlyText, createSearchItem, createSegmented, createSettingRow,
  createSwitch, el, iconEl, openConfirmDialog, showCopyFeedback, showToast,
} from './ui/components.js';
import { openPromptPage } from './ui-preview-prompts.js';

export const workspaceEntries = [
  { catId: 'workspace', title: '工作区', detail: '名称、目录、对话数量、信任策略', keywords: 'workspace 项目信任 路径 会话数量' },
  { catId: 'workspace', page: 'switch', title: '切换工作区', detail: '工作区路径、已收藏的工作区', keywords: '收藏工作区 常用工作区 目录 switch favorites' },
  { catId: 'workspace', page: 'prompt', title: '项目提示词', detail: '工作区 · 项目指令、AGENTS.md', keywords: 'prompt 说明文件 上级目录 当前目录 预览' },
  { catId: 'workspace', page: 'resources', title: '扩展与技能', detail: '工作区 · 项目资源、资源包', keywords: 'extensions skills 重新加载 扫描' },
];

// Fixtures live only for the lifetime of this preview. Names can change, IDs cannot.
function example(id, name, trusted) {
  const studio = id === 'studio';
  const sources = [
    { path: 'AGENTS.md', label: '当前目录的 AGENTS.md', text: studio ? '修改界面前先读 DESIGN_RULES.md。' : '在 examples 目录内维护示例和测试。' },
    { path: '../AGENTS.md', label: '上级目录的 AGENTS.md', parent: true, text: '用简体中文回答，保留英文标识符。' },
  ];
  const sessions = [
    {
      title: studio ? '梳理登录与配置文件设计' : '配置本地示例服务',
      time: '5 分钟前', mode: 'chat', unread: true, detail: '默认端口 5600，数据目录隔离在 ./data/',
      message: '帮我把默认端口改成 5600，监听 127.0.0.1。',
      prompt: { enabled: true, body: '你是后端工程师，重点检查配置变更对已有部署的影响。' },
    },
    {
      title: studio ? '执行自动化测试并修复报错' : '验证示例项目的登录接口',
      mode: 'streaming', generation: 'running', detail: '运行本地鉴权接口测试脚本与异常排查',
      message: '运行一下本地测试，看看鉴权接口有没有问题。',
    },
  ];
  if (studio) sessions.push({
    title: '整理极简组件库与模型配置规范', time: '昨天', mode: 'chat', role: '助手',
    detail: '统一 32px 控件高度、字号层级与模型服务商弹窗',
    message: '默认模型与思考等级统一收在模型与服务商一级页中配置。',
  });
  if (studio) {
    const archived = [
      ['侧栏未读提醒', '2 天前', '什么时候显示未读蓝点？', '在其他对话中收到完整回复后显示，打开对应对话后清除。'],
      ['项目指令的加载顺序', '3 天前', '在哪里查看合成后的项目指令？', '打开系统设置中的工作区，进入项目提示词，页面底部会显示预览。'],
      ['导出对话记录', '上周', '怎样保留方便阅读的对话副本？', '在对话菜单选择导出 Markdown，也可以导出 PDF 方便打印。'],
      ['调整代码块的阅读体验', '上周', '代码块里用了什么字体？', '代码块使用 JetBrains Mono 等宽字体。'],
    ];
    for (const [title, time, detail, message] of archived) {
      sessions.push({ title, time, detail, message, mode: 'chat', role: '助手', archived: true });
    }
  }
  return {
    id, name, dir: 'D:/Projects/' + name, sessions,
    policy: 'inherit', trustedByPi: trusted,
    prompt: {
      enabled: true,
      files: Object.fromEntries(sources.map(file => [file.path, !file.parent])),
      body: studio ? '复用基础组件，保持浅色和深色主题一致。' : '示例应能在本地独立运行，不依赖外部服务。',
    },
    sources,
    resources: [
      { name: 'Git 状态', kind: '扩展', path: '.pi/extensions/git.ts', loaded: trusted, enabled: true },
      { name: studio ? '界面检查' : '示例测试', kind: '技能', path: studio ? '.pi/skills/ui-review' : '.pi/skills/test', loaded: false, enabled: false },
    ],
    packages: studio ? [{ name: 'npm:pi-studio-tools', managed: true }] : [{ name: './tools/examples', managed: false }],
  };
}

const isTrusted = ws => ws.policy === 'inherit' ? ws.trustedByPi : ws.policy === 'trust';

function renderResources(body, ctx, ws) {
  const trusted = isTrusted(ws);
  const pending = ws.resources.filter(item => (item.override ?? item.enabled) !== item.loaded).length;
  const reload = createButton(pending ? `重新加载 (${pending})` : '重新加载', {
    icon: 'refresh', disabled: !trusted,
    onClick() {
      reload.setLoading(true);
      setTimeout(() => {
        if (!reload.isConnected) return;
        for (const item of ws.resources) item.loaded = item.override ?? item.enabled;
        ctx.rerender();
        showToast(`已重新加载，共 ${ws.resources.length} 项资源、${ws.packages.length} 个资源包`, 'success');
      }, 500);
    },
  });
  const list = createFormSection('项目资源', {
    actions: reload,
    subtitle: trusted ? '' : '工作区未受信任，无法加载资源。',
  });
  for (const item of ws.resources) {
    const enabled = item.override ?? item.enabled;
    const state = enabled !== item.loaded ? '待重新加载' : item.loaded ? '已加载' : '未加载';
    const toggle = createSwitch({
      label: item.name, checked: enabled, disabled: !trusted,
      onChange(value) {
        item.override = value;
        ctx.rerender();
      },
    });
    const restore = createIconButton('undo', {
      label: '恢复继承设置：' + item.name, disabled: !trusted || item.override == null,
      onClick() {
        delete item.override;
        ctx.rerender();
      },
    });
    const remove = createIconButton('trash', {
      label: '备份并移除：' + item.name, disabled: !trusted,
      onClick: () => openConfirmDialog({
        title: '备份并移除「' + item.name + '」？', confirmLabel: '备份并移除',
        description: '将 ' + item.path + ' 移至资源备份目录。',
        onConfirm() {
          ws.resources = ws.resources.filter(r => r !== item);
          ctx.rerender();
          showToast('已移至资源备份目录', 'success');
        },
      }),
    });
    const description = trusted ? item.kind + ' · ' + state : item.kind;
    const row = createSettingRow(item.name, [restore, remove, toggle.root], { description });
    row.title = item.path;
    list.append(row);
  }
  if (!ws.resources.length) list.append(createEmptyState({ icon: 'plug', title: '暂无扩展与技能' }));
  body.append(list);

  if (ws.packages.length) {
    const packages = createFormSection('资源包');
    for (const pkg of ws.packages) {
      const action = pkg.managed ? '卸载' : '移除来源';
      const remove = createButton(action, {
        variant: 'destructive', disabled: !trusted,
        onClick: () => openConfirmDialog({
          title: action + '「' + pkg.name + '」？', confirmLabel: action,
          description: pkg.managed ? '将卸载此工作区的资源包，此后不再加载。' : '仅移除来源，保留本地文件。',
          onConfirm() {
            ws.packages = ws.packages.filter(p => p !== pkg);
            ctx.rerender();
          },
        }),
      });
      packages.append(createSettingRow(pkg.name, remove));
    }
    body.append(packages);
  }
}

// 只用来比较预览中的目录，不访问文件系统，也不改动显示的原路径。
function directoryKey(dir) {
  const path = dir.replaceAll('\\', '/').replace(/\/+$/, '') || '/';
  return /^[a-z]:/i.test(path) ? path.toLowerCase() : path;
}

function emptyWorkspace(dir) {
  return {
    name: dir.split(/[\\/]/).filter(Boolean).at(-1) || dir,
    dir, sessions: [], policy: 'inherit', trustedByPi: false,
    prompt: { enabled: true, files: {}, body: '' },
    sources: [], resources: [], packages: [],
  };
}

export function createWorkspacePreview({ onRename, onSwitch }) {
  const studio = example('studio', 'Studio', true);
  const sandbox = example('sandbox', 'Sandbox', false);
  const examples = new Map([studio, sandbox].map(ws => [directoryKey(ws.dir), ws]));
  const favorites = new Map(examples);
  let current = studio;

  function renderSwitcher(body, ctx) {
    const form = el('form', 'ui-section');
    const line = el('div', 'ui-section-head');
    const input = el('input', 'ui-input');
    input.ariaLabel = '工作区路径';
    input.placeholder = '输入工作区路径';
    input.autocomplete = 'off';
    input.spellcheck = false;
    const currentKey = directoryKey(current.dir);

    function target() {
      const dir = input.value.trim();
      const key = directoryKey(dir);
      if (key === currentKey) return current;
      return favorites.get(key) || examples.get(key) || emptyWorkspace(dir);
    }

    function switchTo(ws) {
      if (ws === current) return;
      current = ws;
      ctx.back();
      onSwitch();
    }

    const save = createButton('收藏', {
      icon: 'star',
      onClick() {
        const ws = target();
        favorites.set(directoryKey(ws.dir), ws);
        renderFavorites();
        input.select();
      },
    });
    const change = createButton('切换', { type: 'submit', variant: 'primary' });
    function syncActions() {
      const dir = input.value.trim();
      const key = directoryKey(dir);
      const saved = Boolean(dir) && favorites.has(key);
      save.disabled = !dir || saved;
      save.querySelector('.ui-btn-label').textContent = saved ? '已收藏' : '收藏';
      change.disabled = !dir || key === currentKey;
    }
    input.oninput = syncActions;
    form.onsubmit = event => {
      event.preventDefault();
      if (!change.disabled) switchTo(target());
    };
    const actions = el('div', 'ui-section-actions');
    actions.append(save, change);
    line.append(input, actions);
    form.append(line);
    body.append(form);

    const list = createFormSection('已收藏的工作区');
    const heading = list.firstElementChild;
    body.append(list);
    function renderFavorites() {
      syncActions();
      list.replaceChildren(heading);
      if (!favorites.size) list.append(createEmptyState({ title: '还没有收藏的工作区' }));
      for (const [key, ws] of favorites) {
        const row = el('div', 'ui-row');
        const select = createSearchItem({ icon: 'folder', title: ws.name, detail: ws.dir });
        select.title = ws.dir;
        if (ws === current) {
          select.disabled = true;
          select.setAttribute('aria-current', 'true');
          const check = iconEl('check', 'ui-search-item-icon');
          check.style.color = 'var(--success)';
          select.append(check);
        }
        select.onclick = () => switchTo(ws);
        const remove = createIconButton('close', {
          label: '取消收藏 ' + ws.name,
          onClick() {
            favorites.delete(key);
            renderFavorites();
          },
        });
        row.append(select, remove);
        list.append(row);
      }
    }
    renderFavorites();
  }

  function open(page, modal) {
    const ws = current;
    if (page === 'switch') {
      modal.pushSubpage({ title: '切换工作区', render: renderSwitcher });
    } else if (page === 'prompt') {
      openPromptPage(modal, ws.prompt, ws.sources);
    } else if (page === 'resources') {
      modal.pushSubpage({
        title: '扩展与技能',
        render: (body, ctx) => renderResources(body, ctx, ws),
      });
    }
  }

  function render(content, modal) {
    const ws = current;
    const info = createFormSection('当前工作区', {
      actions: createButton('切换', { onClick: () => open('switch', modal) }),
    });
    const name = el('input', 'ui-input');
    name.ariaLabel = '工作区名称';
    name.maxLength = 80;
    name.value = ws.name;
    const field = createField(name);
    name.oninput = () => field.setError('');
    name.onkeydown = e => {
      if (e.isComposing) return;
      if (e.key === 'Escape') {
        if (name.value !== ws.name) e.preventDefault();
        name.value = ws.name;
        field.setError('');
      }
      if (e.key === 'Enter') name.blur();
    };
    name.onchange = () => {
      name.value = name.value.trim();
      if (!name.value) return field.setError('请输入工作区名称');
      if (name.value === ws.name) return;
      ws.name = name.value;
      onRename();
      showToast('工作区名称已更新', 'success');
    };
    const path = el('div', 'ui-input-wrap');
    const dir = createReadOnlyText({ label: '工作区目录', text: ws.dir });
    const copy = createIconButton('copy', {
      label: '复制目录', size: 'sm',
      async onClick() {
        try {
          await navigator.clipboard.writeText(ws.dir);
          showCopyFeedback(copy);
        } catch {
          document.getSelection()?.selectAllChildren(dir);
          showToast('请手动复制选中的目录');
        }
      },
    });
    copy.classList.add('ui-input-action');
    path.append(dir, copy);
    info.append(
      createSettingRow('名称', field.root),
      createSettingRow('目录', path),
      createSettingRow('对话数量', el('span', 't-body', ws.sessions.length)),
    );

    const project = createFormSection('项目配置');
    const policy = createSegmented({
      label: '信任策略', value: ws.policy,
      options: [
        { value: 'inherit', label: '跟随 Pi' },
        { value: 'trust', label: '信任' },
        { value: 'block', label: '不信任' },
      ],
      onChange(value) {
        function apply() {
          ws.policy = value;
          modal.refresh();
        }
        if (!isTrusted(ws) && (value === 'trust' || (value === 'inherit' && ws.trustedByPi))) {
          openConfirmDialog({
            title: '信任「' + ws.name + '」？', tone: 'primary', confirmLabel: '信任',
            description: '信任后，Pi 可以加载这个目录的配置并运行项目扩展。',
            onConfirm: apply, onCancel: () => policy.setValue(ws.policy),
          });
        } else apply();
      },
    });
    project.append(
      createSettingRow('信任策略', policy.root),
      createSettingRow('项目提示词', createButton('编辑', { onClick: () => open('prompt', modal) })),
      createSettingRow('扩展与技能', createButton('管理', { onClick: () => open('resources', modal) })),
    );
    content.append(info, project);
  }

  return {
    get current() { return current; },
    render, open,
  };
}
