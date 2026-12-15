export const escapePattern = value => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export const retiredCopy = {
  workspaceSettings:['仅用于当前工作区', '从下一轮任务起生效', '全局默认为'],
  systemSettings:['这些设置用于此实例', 'Pi · 全局', 'PiWeb · 全局', '工作区可单独覆盖', '保存后更新网页', '下次发送时读取', '等待此实例空闲后应用'],
  workspacePicker:'输入完整目录路径，在新标签页打开。',
};
