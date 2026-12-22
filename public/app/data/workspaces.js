export function createWorkspaceData(id, name, trusted) {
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
