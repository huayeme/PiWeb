
(() => {
  const pages = [
    {id:'appearance', title:'appearance.title', icon:'systemTheme'},
    {id:'chat', title:'settings.page.chat', icon:'bubble'},
    {id:'model', startsGroup:true, title:'settings.providersAndModels', icon:'grid'},
    {id:'prompts', title:'prompt.system', icon:'file'},
    {id:'tools', title:'settings.page.tools', icon:'terminal'},
    {id:'network', title:'settings.page.network', icon:'connection'},
    {id:'security', startsGroup:true, title:'site.security', icon:'shieldCheck'},
    {id:'updates', title:'update.title', icon:'package'},
    {id:'reset', title:'settings.resetDefault', icon:'retry'},
  ];
  const groups = {
    display: [null, 'appearance'],
    input: ['settings.section.input', 'chat'],
    images: ['settings.section.images', 'chat'],
    context: ['settings.section.context', 'chat'],
    accounts: [null, 'model'],
    customProviders: [null, 'model'],
    model: ['settings.section.modelSelection', 'model'],
    tuning: ['settings.section.thinking', 'model'],
    cache: ['settings.section.cache', 'model'],
    prompts: [null, 'prompts'],
    tools: ['settings.section.permissions', 'tools'],
    execution: ['settings.section.execution', 'tools'],
    extensions: ['settings.section.extensions', 'tools'],
    network: ['settings.section.connection', 'network'],
    retry: ['settings.section.retry', 'network'],
    security: [null, 'security'],
    updates: [null, 'updates'],
    reset: [null, 'reset'],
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
  "enabledModels": {
    "group": "model",
    "label": "i18n:settings.enabledModels.label",
    "desc": "i18n:settings.enabledModels.desc",
    "example": "i18n:settings.enabledModels.example"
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
    "group": "input",
    "label": "i18n:settings.steeringMode.label",
    "labels": {
      "one-at-a-time": "i18n:settings.steeringMode.labels.one-at-a-time",
      "all": "i18n:settings.steeringMode.labels.all"
    }
  },
  "followUpMode": {
    "group": "input",
    "label": "i18n:settings.followUpMode.label",
    "labels": {
      "one-at-a-time": "i18n:settings.followUpMode.labels.one-at-a-time",
      "all": "i18n:settings.followUpMode.labels.all"
    }
  },
  "defaultProjectTrust": {
    "group": "tools",
    "label": "i18n:settings.defaultProjectTrust.label",
    "desc": "i18n:settings.defaultProjectTrust.desc",
    "optionDetails": {
      "ask": "i18n:settings.defaultProjectTrust.details.ask",
      "always": "i18n:settings.defaultProjectTrust.details.always",
      "never": "i18n:settings.defaultProjectTrust.details.never"
    },
    "labels": {
      "ask": "i18n:settings.defaultProjectTrust.labels.ask",
      "always": "i18n:settings.defaultProjectTrust.labels.always",
      "never": "i18n:settings.defaultProjectTrust.labels.never"
    }
  },
  "defaultTools": {
    "group": "tools",
    "label": "i18n:settings.defaultTools.label",
    "desc": "i18n:settings.defaultTools.desc"
  },
  "codemode.mode": {
    "group": "execution",
    "label": "i18n:settings.codemode.mode.label",
    "optionDetails": {
      "on": "i18n:settings.codemode.mode.details.on",
      "only": "i18n:settings.codemode.mode.details.only"
    },
    "labels": {
      "on": "i18n:settings.codemode.mode.labels.on",
      "only": "i18n:settings.codemode.mode.labels.only"
    }
  },
  "codemode.inlineBudget": {
    "group": "execution",
    "label": "i18n:settings.codemode.inlineBudget.label",
    "desc": "i18n:settings.codemode.inlineBudget.desc"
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
  "branchSummary.reserveTokens": {
    "group": "context",
    "label": "i18n:settings.branchSummary.reserveTokens.label"
  },
  "branchSummary.skipPrompt": {
    "group": "context",
    "label": "i18n:settings.branchSummary.skipPrompt.label",
    "desc": "i18n:settings.branchSummary.skipPrompt.desc"
  },
  "httpProxy": {
    "group": "network",
    "label": "i18n:settings.httpProxy.label",
    "desc": "i18n:settings.httpProxy.desc",
    "example": "i18n:settings.httpProxy.example"
  },
  "httpIdleTimeoutMs": {
    "group": "network",
    "label": "i18n:settings.httpIdleTimeoutMs.label",
    "desc": "i18n:settings.httpIdleTimeoutMs.desc"
  },
  "websocketConnectTimeoutMs": {
    "group": "network",
    "label": "i18n:settings.websocketConnectTimeoutMs.label",
    "desc": "i18n:settings.websocketConnectTimeoutMs.desc"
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
    "label": "i18n:settings.retry.baseDelayMs.label",
    "desc": "i18n:settings.retry.baseDelayMs.desc"
  },
  "retry.maxAgentDelayMs": {
    "group": "retry",
    "label": "i18n:settings.retry.maxAgentDelayMs.label"
  },
  "retry.provider.timeoutMs": {
    "group": "network",
    "label": "i18n:settings.retry.provider.timeoutMs.label",
    "desc": "i18n:settings.retry.provider.timeoutMs.desc"
  },
  "retry.provider.maxRetries": {
    "group": "retry",
    "label": "i18n:settings.retry.provider.maxRetries.label",
    "desc": "i18n:settings.retry.provider.maxRetries.desc"
  },
  "retry.provider.maxRetryDelayMs": {
    "group": "retry",
    "label": "i18n:settings.retry.provider.maxRetryDelayMs.label",
    "desc": "i18n:settings.retry.provider.maxRetryDelayMs.desc"
  },
  "shellPath": {
    "group": "execution",
    "label": "i18n:settings.shellPath.label",
    "desc": "i18n:settings.shellPath.desc",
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
  "skills": {
    "group": "extensions",
    "label": "i18n:settings.skills.label",
    "desc": "i18n:settings.skills.desc",
    "example": "i18n:settings.skills.example"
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
  window.PiSettingsPresentation = {decorate, pages, groups};
})();
