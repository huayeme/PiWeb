
(() => {
  const groups = [
  {
    "id": "model",
    "title": "i18n:settings.group.model"
  },
  {
    "id": "input",
    "title": "i18n:settings.group.input"
  },
  {
    "id": "tools",
    "title": "i18n:settings.group.tools"
  },
  {
    "id": "privacy",
    "title": "i18n:settings.group.privacy"
  },
  {
    "id": "advanced",
    "title": "i18n:settings.group.advanced",
    "advanced": true
  }
];
  const fields = {
  "defaultProvider": {
    "group": "model",
    "label": "i18n:settings.defaultProvider.label",
    "desc": "",
    "placeholder": ""
  },
  "defaultModel": {
    "group": "model",
    "label": "i18n:settings.defaultModel.label",
    "desc": "",
    "placeholder": ""
  },
  "defaultThinkingLevel": {
    "group": "model",
    "label": "i18n:settings.defaultThinkingLevel.label",
    "desc": "i18n:settings.defaultThinkingLevel.desc",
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
    "group": "advanced",
    "label": "i18n:settings.modelThinkingLevels.label",
    "desc": "i18n:settings.modelThinkingLevels.desc",
    "placeholder": "i18n:settings.modelThinkingLevels.placeholder"
  },
  "thinkingBudgets": {
    "group": "advanced",
    "label": "i18n:settings.thinkingBudgets.label",
    "desc": "i18n:settings.thinkingBudgets.desc",
    "placeholder": "i18n:settings.thinkingBudgets.placeholder"
  },
  "enabledModels": {
    "group": "advanced",
    "label": "i18n:settings.enabledModels.label",
    "desc": "",
    "placeholder": "i18n:settings.enabledModels.placeholder"
  },
  "cacheWarming": {
    "group": "advanced",
    "label": "i18n:settings.cacheWarming.label",
    "desc": "i18n:settings.cacheWarming.desc",
    "labels": {
      "off": "i18n:settings.cacheWarming.labels.off",
      "streaming": "i18n:settings.cacheWarming.labels.streaming",
      "idle": "i18n:settings.cacheWarming.labels.idle"
    }
  },
  "steeringMode": {
    "group": "input",
    "label": "i18n:settings.steeringMode.label",
    "desc": "",
    "labels": {
      "one-at-a-time": "i18n:settings.steeringMode.labels.one-at-a-time",
      "all": "i18n:settings.steeringMode.labels.all"
    }
  },
  "followUpMode": {
    "group": "input",
    "label": "i18n:settings.followUpMode.label",
    "desc": "",
    "labels": {
      "one-at-a-time": "i18n:settings.followUpMode.labels.one-at-a-time",
      "all": "i18n:settings.followUpMode.labels.all"
    }
  },
  "defaultProjectTrust": {
    "group": "tools",
    "label": "i18n:settings.defaultProjectTrust.label",
    "desc": "i18n:settings.defaultProjectTrust.desc",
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
    "group": "advanced",
    "label": "i18n:settings.codemode.mode.label",
    "desc": "i18n:settings.codemode.mode.desc",
    "labels": {
      "on": "i18n:settings.codemode.mode.labels.on",
      "only": "i18n:settings.codemode.mode.labels.only"
    }
  },
  "codemode.inlineBudget": {
    "group": "advanced",
    "label": "i18n:settings.codemode.inlineBudget.label",
    "desc": "i18n:settings.codemode.inlineBudget.desc"
  },
  "compaction.enabled": {
    "group": "advanced",
    "label": "i18n:settings.compaction.enabled.label",
    "desc": "i18n:settings.compaction.enabled.desc"
  },
  "compaction.reserveTokens": {
    "group": "advanced",
    "label": "i18n:settings.compaction.reserveTokens.label",
    "desc": "i18n:settings.compaction.reserveTokens.desc"
  },
  "compaction.keepRecentTokens": {
    "group": "advanced",
    "label": "i18n:settings.compaction.keepRecentTokens.label",
    "desc": "i18n:settings.compaction.keepRecentTokens.desc"
  },
  "compaction.modelOverrides": {
    "group": "advanced",
    "label": "i18n:settings.compaction.modelOverrides.label",
    "desc": "i18n:settings.compaction.modelOverrides.desc",
    "placeholder": "i18n:settings.compaction.modelOverrides.placeholder"
  },
  "branchSummary.reserveTokens": {
    "group": "advanced",
    "label": "i18n:settings.branchSummary.reserveTokens.label",
    "desc": "i18n:settings.branchSummary.reserveTokens.desc"
  },
  "branchSummary.skipPrompt": {
    "group": "advanced",
    "label": "i18n:settings.branchSummary.skipPrompt.label",
    "desc": "i18n:settings.branchSummary.skipPrompt.desc"
  },
  "httpProxy": {
    "group": "advanced",
    "label": "i18n:settings.httpProxy.label",
    "placeholder": "i18n:settings.httpProxy.placeholder"
  },
  "httpIdleTimeoutMs": {
    "group": "advanced",
    "label": "i18n:settings.httpIdleTimeoutMs.label",
    "desc": "i18n:settings.httpIdleTimeoutMs.desc"
  },
  "websocketConnectTimeoutMs": {
    "group": "advanced",
    "label": "i18n:settings.websocketConnectTimeoutMs.label",
    "desc": "i18n:settings.websocketConnectTimeoutMs.desc"
  },
  "retry.enabled": {
    "group": "advanced",
    "label": "i18n:settings.retry.enabled.label",
    "desc": "i18n:settings.retry.enabled.desc"
  },
  "retry.maxRetries": {
    "group": "advanced",
    "label": "i18n:settings.retry.maxRetries.label"
  },
  "retry.baseDelayMs": {
    "group": "advanced",
    "label": "i18n:settings.retry.baseDelayMs.label",
    "desc": "i18n:settings.retry.baseDelayMs.desc"
  },
  "retry.maxAgentDelayMs": {
    "group": "advanced",
    "label": "i18n:settings.retry.maxAgentDelayMs.label"
  },
  "retry.provider.timeoutMs": {
    "group": "advanced",
    "label": "i18n:settings.retry.provider.timeoutMs.label",
    "desc": "i18n:settings.retry.provider.timeoutMs.desc"
  },
  "retry.provider.maxRetries": {
    "group": "advanced",
    "label": "i18n:settings.retry.provider.maxRetries.label",
    "desc": "i18n:settings.retry.provider.maxRetries.desc"
  },
  "retry.provider.maxRetryDelayMs": {
    "group": "advanced",
    "label": "i18n:settings.retry.provider.maxRetryDelayMs.label",
    "desc": "i18n:settings.retry.provider.maxRetryDelayMs.desc"
  },
  "shellPath": {
    "group": "advanced",
    "label": "i18n:settings.shellPath.label",
    "desc": "",
    "placeholder": "i18n:settings.shellPath.placeholder"
  },
  "shellCommandPrefix": {
    "group": "advanced",
    "label": "i18n:settings.shellCommandPrefix.label",
    "desc": "",
    "placeholder": "i18n:settings.shellCommandPrefix.placeholder"
  },
  "npmCommand": {
    "group": "advanced",
    "label": "i18n:settings.npmCommand.label",
    "desc": "",
    "placeholder": "i18n:settings.npmCommand.placeholder"
  },
  "packages": {
    "group": "tools",
    "label": "i18n:settings.packages.label",
    "desc": "i18n:settings.packages.desc",
    "placeholder": "i18n:settings.packages.placeholder"
  },
  "extensions": {
    "group": "tools",
    "label": "i18n:settings.extensions.label",
    "desc": "i18n:settings.extensions.desc",
    "placeholder": "i18n:settings.extensions.placeholder"
  },
  "skills": {
    "group": "tools",
    "label": "i18n:settings.skills.label",
    "desc": "",
    "placeholder": "i18n:settings.skills.placeholder"
  },
  "prompts": {
    "group": "tools",
    "label": "i18n:settings.prompts.label",
    "desc": "",
    "placeholder": "i18n:settings.prompts.placeholder"
  },
  "enableSkillCommands": {
    "group": "tools",
    "label": "i18n:settings.enableSkillCommands.label",
    "desc": "i18n:settings.enableSkillCommands.desc"
  },
  "enableInstallTelemetry": {
    "group": "privacy",
    "label": "i18n:settings.enableInstallTelemetry.label",
    "desc": "i18n:settings.enableInstallTelemetry.desc"
  },
  "images.autoResize": {
    "group": "advanced",
    "label": "i18n:settings.images.autoResize.label",
    "desc": "i18n:settings.images.autoResize.desc"
  },
  "images.blockImages": {
    "group": "tools",
    "label": "i18n:settings.images.blockImages.label"
  },
  "showThinking": {
    "group": "model",
    "label": "i18n:settings.showThinking.label",
    "desc": "i18n:settings.showThinking.desc"
  },
  "detectInputDevice": {
    "group": "input",
    "label": "i18n:settings.detectInputDevice.label",
    "desc": "i18n:settings.detectInputDevice.desc"
  },
  "readParentAgents": {
    "group": "tools",
    "label": "i18n:settings.readParentAgents.label",
    "desc": "i18n:settings.readParentAgents.desc"
  }
};
  const order = new Map(Object.keys(fields).map((key,index) => [key,index]));
  const tr = value => typeof value === 'string' && value.startsWith('i18n:') ? PiI18n.t(value.slice(5)) : value;
  const trMap = map => map && typeof map === 'object' && !Array.isArray(map) ? Object.fromEntries(Object.entries(map).map(([key,value]) => [key, tr(value)])) : map;
  function decorate(data) {
    const settings = (data.settings || []).map(spec => {
      const merged = {...spec,...(fields[spec.key] || {group:'other',label:spec.key})};
      return {...merged, label: tr(merged.label), desc: tr(merged.desc), placeholder: tr(merged.placeholder), labels: trMap(merged.labels), options: trMap(merged.options)};
    });
    settings.sort((a,b) => (order.get(a.key) ?? Infinity) - (order.get(b.key) ?? Infinity));
    const list = settings.some(s=>s.group==='other') ? [...groups,{id:'other',title:'i18n:settings.group.other'}] : groups;
    return {...data,settings,groups:list.map(group => ({...group,title:tr(group.title)}))};
  }
  window.PiSettingsPresentation = {decorate};
})();
