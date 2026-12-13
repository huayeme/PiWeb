import { PiI18n } from '../../shared/i18n.js';

export const PiSettingsPresentation = (() => {
  const pages = [
    {id:'appearance', title:'settings.page.general', icon:'systemTheme'},
    {id:'account', title:'settings.page.account', icon:'user'},
    {id:'model', title:'settings.page.models', icon:'grid'},
    {id:'agent', title:'settings.page.agent', icon:'terminal'},
    {id:'security', startsGroup:true, title:'settings.page.siteSecurity', icon:'shieldCheck'},
    {id:'advanced', title:'settings.page.advanced', icon:'settings'},
  ];
  const groups = {
    display: ['appearance.title', 'appearance', 'settings.scope.piweb'],
    input: ['settings.section.input', 'appearance'],
    images: ['settings.section.images', 'appearance'],
    context: ['settings.section.context', 'appearance'],
    account: ['account.profile', 'account', 'settings.scope.piweb'],
    accounts: [null, 'model', 'settings.scope.piGlobal'],
    customProviders: [null, 'model', 'settings.scope.piGlobal'],
    model: ['settings.section.modelSelection', 'model'],
    tuning: ['settings.section.thinking', 'model'],
    cache: ['settings.section.cache', 'model'],
    prompts: ['prompt.system', 'agent'],
    tools: ['settings.section.permissions', 'agent'],
    execution: ['settings.section.execution', 'agent'],
    extensions: ['settings.section.extensions', 'agent'],
    security: ['site.security', 'security', 'settings.scope.piweb'],
    updates: ['update.title', 'security', 'settings.scope.piweb'],
    network: ['settings.section.connection', 'advanced'],
    retry: ['settings.section.retry', 'advanced'],
    queue: ['settings.section.piQueue', 'advanced', 'settings.scope.pi'],
    system: ['settings.page.system', 'advanced', 'settings.scope.piweb'],
    reset: ['settings.resetDefault', 'advanced'],
  };
  // Navigation order is independent of schema order; only populated groups are displayed.
  const fields = {
  "defaultProvider": {
    "group": "model",
    "label": "i18n:settings.defaultProvider.label"
  },
  "defaultModel": {
    "group": "model",
    "label": "i18n:settings.defaultModel.label"
  },
  "defaultThinkingLevel": {
    "group": "model",
    "label": "i18n:settings.defaultThinkingLevel.label",
    "labels": {
      "off": "i18n:settings.defaultThinkingLevel.labels.off",
      "minimal": "i18n:settings.defaultThinkingLevel.labels.minimal",
      "low": "i18n:settings.defaultThinkingLevel.labels.low",
      "medium": "i18n:settings.defaultThinkingLevel.labels.medium",
      "high": "i18n:settings.defaultThinkingLevel.labels.high",
      "xhigh": "i18n:settings.defaultThinkingLevel.labels.xhigh",
      "max": "i18n:settings.defaultThinkingLevel.labels.max"
    }
  },
  "modelThinkingLevels": {
    "group": "tuning",
    "label": "i18n:settings.modelThinkingLevels.label",
    "desc": "i18n:settings.modelThinkingLevels.desc",
    "example": "i18n:settings.modelThinkingLevels.example"
  },
  "thinkingBudgets": {
    "group": "tuning",
    "label": "i18n:settings.thinkingBudgets.label",
    "desc": "i18n:settings.thinkingBudgets.desc",
    "example": "i18n:settings.thinkingBudgets.example"
  },
  "cacheWarming": {
    "group": "cache",
    "label": "i18n:settings.cacheWarming.label",
    "labels": {
      "off": "i18n:settings.cacheWarming.labels.off",
      "streaming": "i18n:settings.cacheWarming.labels.streaming",
      "idle": "i18n:settings.cacheWarming.labels.idle"
    }
  },
  "detectInputDevice": {
    "group": "input",
    "label": "i18n:settings.detectInputDevice.label"
  },
  "steeringMode": {
    "group": "queue",
    "label": "i18n:settings.steeringMode.label",
    "desc": "i18n:settings.queuePiOnly",
    "labels": {
      "one-at-a-time": "i18n:settings.steeringMode.labels.one-at-a-time",
      "all": "i18n:settings.steeringMode.labels.all"
    }
  },
  "followUpMode": {
    "group": "queue",
    "label": "i18n:settings.followUpMode.label",
    "desc": "i18n:settings.queuePiOnly",
    "labels": {
      "one-at-a-time": "i18n:settings.followUpMode.labels.one-at-a-time",
      "all": "i18n:settings.followUpMode.labels.all"
    }
  },
  "defaultTools": {
    "group": "tools",
    "label": "i18n:settings.defaultTools.label"
  },
  "codemode.mode": {
    "group": "execution",
    "label": "i18n:settings.codemode.mode.label",
    "labels": {
      "on": "i18n:settings.codemode.mode.labels.on",
      "only": "i18n:settings.codemode.mode.labels.only"
    }
  },
  "codemode.inlineBudget": {
    "group": "execution",
    "label": "i18n:settings.codemode.inlineBudget.label"
  },
  "compaction.enabled": {
    "group": "context",
    "label": "i18n:settings.compaction.enabled.label"
  },
  "compaction.reserveTokens": {
    "group": "context",
    "label": "i18n:settings.compaction.reserveTokens.label"
  },
  "compaction.keepRecentTokens": {
    "group": "context",
    "label": "i18n:settings.compaction.keepRecentTokens.label"
  },
  "compaction.modelOverrides": {
    "group": "context",
    "label": "i18n:settings.compaction.modelOverrides.label",
    "desc": "i18n:settings.compaction.modelOverrides.desc",
    "example": "i18n:settings.compaction.modelOverrides.example"
  },
  "httpIdleTimeoutMs": {
    "group": "network",
    "label": "i18n:settings.httpIdleTimeoutMs.label"
  },
  "websocketConnectTimeoutMs": {
    "group": "network",
    "label": "i18n:settings.websocketConnectTimeoutMs.label"
  },
  "retry.enabled": {
    "group": "retry",
    "label": "i18n:settings.retry.enabled.label"
  },
  "retry.maxRetries": {
    "group": "retry",
    "label": "i18n:settings.retry.maxRetries.label"
  },
  "retry.baseDelayMs": {
    "group": "retry",
    "label": "i18n:settings.retry.baseDelayMs.label"
  },
  "retry.maxAgentDelayMs": {
    "group": "retry",
    "label": "i18n:settings.retry.maxAgentDelayMs.label"
  },
  "retry.provider.timeoutMs": {
    "group": "network",
    "label": "i18n:settings.retry.provider.timeoutMs.label"
  },
  "retry.provider.maxRetries": {
    "group": "retry",
    "label": "i18n:settings.retry.provider.maxRetries.label"
  },
  "retry.provider.maxRetryDelayMs": {
    "group": "retry",
    "label": "i18n:settings.retry.provider.maxRetryDelayMs.label"
  },
  "shellPath": {
    "group": "execution",
    "label": "i18n:settings.shellPath.label",
    "example": "i18n:settings.shellPath.example"
  },
  "shellCommandPrefix": {
    "group": "execution",
    "label": "i18n:settings.shellCommandPrefix.label",
    "desc": "i18n:settings.shellCommandPrefix.desc",
    "example": "i18n:settings.shellCommandPrefix.example"
  },
  "npmCommand": {
    "group": "extensions",
    "label": "i18n:settings.npmCommand.label",
    "desc": "i18n:settings.npmCommand.desc",
    "example": "i18n:settings.npmCommand.example"
  },
  "packages": {
    "group": "extensions",
    "label": "i18n:settings.packages.label",
    "desc": "i18n:settings.packages.desc",
    "example": "i18n:settings.packages.example"
  },
  "extensions": {
    "group": "extensions",
    "label": "i18n:settings.extensions.label",
    "desc": "i18n:settings.extensions.desc",
    "example": "i18n:settings.extensions.example"
  },
  "prompts": {
    "group": "prompts",
    "label": "i18n:settings.prompts.label",
    "desc": "i18n:settings.prompts.desc",
    "example": "i18n:settings.prompts.example"
  },
  "enableSkillCommands": {
    "group": "extensions",
    "label": "i18n:settings.enableSkillCommands.label"
  },
  "images.autoResize": {
    "group": "images",
    "label": "i18n:settings.images.autoResize.label"
  },
  "images.blockImages": {
    "group": "images",
    "label": "i18n:settings.images.blockImages.label"
  },
  "showThinking": {
    "group": "display",
    "label": "i18n:settings.showThinking.label"
  },
  "toolPanelDefault": {
    "group": "display",
    "label": "i18n:settings.toolPanelDefault.label",
    "labels": {
      "collapsed": "i18n:settings.toolPanelDefault.labels.collapsed",
      "expanded": "i18n:settings.toolPanelDefault.labels.expanded"
    }
  },
  "readParentAgents": {
    "group": "prompts",
    "label": "i18n:settings.readParentAgents.label"
  }
};
  const order = new Map(Object.keys(fields).map((key,index) => [key,index]));
  const tr = value => typeof value === 'string' && value.startsWith('i18n:') ? PiI18n.t(value.slice(5)) : value;
  const trMap = map => map && typeof map === 'object' && !Array.isArray(map) ? Object.fromEntries(Object.entries(map).map(([key,value]) => [key, tr(value)])) : map;
  function decorate(data) {
    const settings = (data.settings || []).map(spec => {
      if (!Object.hasOwn(fields, spec.key)) throw new Error(PiI18n.t('settings.unknownField', {key:spec.key}));
      const merged = {...spec,...fields[spec.key]};
      return {...merged, label: tr(merged.label), desc: tr(merged.desc), example: tr(merged.example), labels: trMap(merged.labels), optionDetails: trMap(merged.optionDetails), options: trMap(merged.options)};
    });
    settings.sort((a,b) => (order.get(a.key) ?? Infinity) - (order.get(b.key) ?? Infinity));
    return {...data,settings};
  }
  return {decorate, pages, groups};
})();
