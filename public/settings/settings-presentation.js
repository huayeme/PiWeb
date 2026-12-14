import { t } from '../../shared/i18n.js';

export const settingsPages = [
  {id:'appearance', title:'settings.page.general', icon:'systemTheme'},
  {id:'account', title:'settings.page.account', icon:'user'},
  {id:'model', title:'settings.page.models', icon:'grid'},
  {id:'agent', title:'settings.page.agent', icon:'terminal'},
  {id:'security', startsGroup:true, title:'settings.page.siteSecurity', icon:'shieldCheck'},
  {id:'advanced', title:'settings.page.advanced', icon:'settings'},
];

const groups = {
  display: ['appearance.title', 'appearance'],
  input: ['settings.section.input', 'appearance'],
  uploads: ['maintenance.uploads', 'appearance'],
  voice: ['voice.settings', 'appearance'],
  reading: ['settings.display', 'appearance'],
  images: ['settings.section.images', 'agent'],
  context: ['settings.section.context', 'agent'],
  account: ['account.profile', 'account'],
  accounts: [null, 'model'],
  customProviders: [null, 'model'],
  model: ['settings.section.modelSelection', 'model'],
  tuning: ['settings.section.thinking', 'model'],
  cache: ['settings.section.cache', 'model'],
  prompts: ['prompt.system', 'agent'],
  tools: ['settings.section.tools', 'agent'],
  execution: ['settings.section.execution', 'agent'],
  extensions: ['settings.section.extensions', 'agent'],
  security: ['site.security', 'security'],
  updates: ['update.title', 'security'],
  history: ['maintenance.history', 'security'],
  network: ['settings.section.connection', 'advanced'],
  retry: ['settings.section.retry', 'advanced'],
  queue: ['settings.section.piQueue', 'advanced'],
  system: ['settings.page.system', 'advanced'],
  reset: ['settings.resetDefault', 'advanced'],
};

export const settingsGroups = Object.entries(groups).map(([id, [title, page]]) => ({id, title, page}));

export const advancedGroups = {
  images: ['images.blockImages'],
  context: ['compaction.enabled', 'compaction.reserveTokens', 'compaction.keepRecentTokens', 'compaction.modelOverrides'],
  tuning: ['modelThinkingLevels', 'thinkingBudgets'],
  cache: ['cacheWarming'],
  prompts: ['prompts'],
  execution: ['shellPath', 'shellCommandPrefix'],
  extensions: ['npmCommand', 'packages', 'extensions', 'skills', 'enableSkillCommands', 'codemode.mode', 'codemode.inlineBudget'],
  network: ['httpIdleTimeoutMs', 'websocketConnectTimeoutMs', 'retry.provider.timeoutMs', 'retry.provider.maxRetries', 'retry.provider.maxRetryDelayMs'],
  retry: ['retry.enabled', 'retry.maxRetries', 'retry.baseDelayMs', 'retry.maxAgentDelayMs'],
  queue: ['steeringMode', 'followUpMode'],
};

export function settingsCatalog(ui) {
  const sections = new Map();
  for (const {id, title} of settingsGroups) {
    const section = ui.components.section(title ? t(title) : '');
    section.dataset.settingsGroup = id;
    if (title) section.dataset.settingLabel = t(title);
    if (!title) section.querySelector('h3').hidden = true;
    const rows = ui.components.group();
    section.append(rows);
    sections.set(id, {section, rows});
  }
  return sections;
}
