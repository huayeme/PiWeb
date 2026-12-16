import { t } from '../../shared/i18n.js';

export function settingsNavItem(ui, {page, name, icon, onSelect}) {
  const {element, icons} = ui;
  const item = element('button', 'settings-nav-item ui-nav-row');
  item.type = 'button';
  item.dataset.category = page.dataset.category;
  item.setAttribute('aria-controls', page.id);
  const glyph = element('span', 'settings-nav-icon');
  glyph.innerHTML = icon;
  const arrow = element('span', 'settings-nav-arrow');
  arrow.innerHTML = icons.chevronRight;
  item.append(glyph, element('span', 'settings-nav-label', name), arrow);
  item.onclick = onSelect;
  return item;
}

export const settingsPages = [
  {id:'appearance', title:'settings.page.general', icon:'systemTheme'},
  {id:'account', title:'settings.page.account', icon:'user'},
  {id:'model', title:'settings.page.models', icon:'grid'},
  {id:'agent', title:'settings.page.agent', icon:'terminal'},
  {id:'security', startsGroup:true, title:'settings.page.siteSecurity', icon:'shieldCheck'},
  {id:'maintenance', title:'settings.page.maintenance', icon:'history'},
  {id:'advanced', title:'settings.page.advanced', icon:'settings'},
];

const groups = {
  display: ['appearance.title', 'appearance'],
  input: ['settings.section.input', 'appearance'],
  voice: ['voice.settings', 'appearance'],
  reading: ['settings.display', 'appearance'],
  imagePreferences: ['settings.section.images', 'appearance'],
  account: ['account.profile', 'account'],
  accounts: [null, 'model'],
  customProviders: [null, 'model'],
  model: ['settings.section.modelSelection', 'model'],
  prompts: ['prompt.system', 'agent'],
  tools: ['settings.section.tools', 'agent'],
  resources: [null, 'agent'],
  security: ['site.security', 'security'],
  updates: ['update.title', 'security'],
  system: ['settings.page.system', 'maintenance'],
  backups: ['backup.title', 'maintenance'],
  history: ['maintenance.history', 'maintenance'],
  uploads: ['maintenance.uploads', 'maintenance'],
  tuning: ['settings.section.thinking', 'advanced'],
  cache: ['settings.section.cache', 'advanced'],
  images: ['settings.section.images', 'advanced'],
  context: ['settings.section.context', 'advanced'],
  queue: ['settings.section.piQueue', 'advanced'],
  extensions: ['settings.section.extensions', 'advanced'],
  execution: ['settings.section.execution', 'advanced'],
  network: ['settings.section.connection', 'advanced'],
  retry: ['settings.section.retry', 'advanced'],
  reset: ['settings.resetDefault', 'advanced'],
};

export const settingsGroups = Object.entries(groups).map(([id, [title, page]]) => ({id, title, page}));

export const advancedGroups = {
  images: ['images.blockImages'],
  context: ['compaction.enabled', 'compaction.reserveTokens', 'compaction.keepRecentTokens', 'compaction.modelOverrides'],
  tuning: ['modelThinkingLevels', 'thinkingBudgets'],
  cache: ['cacheWarming'],
  extensions: ['prompts', 'npmCommand', 'packages', 'extensions', 'skills', 'enableSkillCommands', 'codemode.mode', 'codemode.inlineBudget'],
  execution: ['shellPath', 'shellCommandPrefix'],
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
