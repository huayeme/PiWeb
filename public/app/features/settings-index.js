import { workspaceEntries } from './workspace.js';

export const archiveEntry = { catId: 'privacy', page: 'archive', title: '已归档对话', detail: '数据与隐私' };
export const importEntry = { catId: 'privacy', title: '导入对话', detail: '数据与隐私' };
// 只检索界面上的标题和设置项名称，分区说明仅用于展示。
export const systemPromptEntry = { catId: 'models', page: 'systemPrompt', title: '系统提示词', detail: '模型与服务商' };
function settingRows(catId, section, titles) {
  return titles.map(title => ({ catId, title, section, detail: section }));
}
export const searchableSettings = [
  { catId: 'general', title: '个人资料', detail: '账户与常规' },
  ...settingRows('general', '个人资料', ['头像', '显示名称', '首页称呼']),
  ...settingRows('appearance', '界面与阅读', ['主题模式', '在首页显示个人问候语', '显示思考过程', '工具执行详情']),
  ...settingRows('models', '默认模型', ['默认服务商', '默认模型', '默认思考等级']),
  systemPromptEntry,
  { catId: 'models', title: '上下文压缩', detail: '模型与服务商' },
  ...settingRows('models', '上下文压缩', ['自动压缩', '预留 Token', '保留最近 Token']),
  { catId: 'models', title: '服务商', detail: '模型与服务商' },
  ...workspaceEntries,
  archiveEntry,
  importEntry,
  ...settingRows('security', '登录会话', ['登录保持时长', '当前登录', '退出站点']),
  { catId: 'security', title: '修改密码', detail: '安全与登录' },
  { catId: 'advanced', title: '思考预算（Token）', detail: '高级' },
  ...settingRows('advanced', '思考预算（Token）', ['极低', '低', '中', '高']),
  { catId: 'advanced', title: '连接与缓存', detail: '高级' },
  ...settingRows('advanced', '连接与缓存', ['传输方式', '缓存预热']),
  { catId: 'advanced', title: '重试与超时', detail: '高级' },
  ...settingRows('advanced', '重试与超时', ['自动重试', '最大重试次数', '基础重试间隔 (ms)', '空闲超时 (ms)']),
];
