import '../../public/chat/chat-rules.js';

export const SETTINGS = [
  {
    "key": "defaultProvider",
    "type": "provider"
  },
  {
    "key": "defaultModel",
    "type": "model"
  },
  {
    "key": "defaultThinkingLevel",
    "type": "select",
    "default": "medium",
    "options": globalThis.PiChatRules.thinkingLevels
  },
  {
    "key": "modelThinkingLevels",
    "type": "json",
    "valueType": "text"
  },
  {
    "key": "thinkingBudgets",
    "type": "json",
    "valueType": "number"
  },
  {
    "key": "enabledModels",
    "type": "list"
  },
  {
    "key": "cacheWarming",
    "type": "select",
    "default": "streaming",
    "options": [
      "off",
      "streaming",
      "idle"
    ]
  },
  {
    "key": "steeringMode",
    "type": "select",
    "default": "one-at-a-time",
    "options": [
      "one-at-a-time",
      "all"
    ]
  },
  {
    "key": "followUpMode",
    "type": "select",
    "default": "one-at-a-time",
    "options": [
      "one-at-a-time",
      "all"
    ]
  },
  {
    "key": "defaultProjectTrust",
    "type": "select",
    "default": "ask",
    "options": [
      "ask",
      "always",
      "never"
    ]
  },
  {
    "key": "defaultTools",
    "type": "tools"
  },
  {
    "key": "codemode.mode",
    "type": "select",
    "default": "on",
    "options": [
      "on",
      "only"
    ]
  },
  {
    "key": "codemode.inlineBudget",
    "type": "number",
    "default": 3000,
    "min": 0,
    "max": 100000,
    "step": 100
  },
  {
    "key": "compaction.enabled",
    "type": "switch",
    "default": true
  },
  {
    "key": "compaction.reserveTokens",
    "type": "number",
    "default": 16384,
    "min": 0,
    "max": 2000000,
    "step": 1024
  },
  {
    "key": "compaction.keepRecentTokens",
    "type": "number",
    "default": 20000,
    "min": 0,
    "max": 2000000,
    "step": 1024
  },
  {
    "key": "compaction.modelOverrides",
    "type": "json",
    "valueType": "object"
  },
  {
    "key": "branchSummary.reserveTokens",
    "type": "number",
    "default": 16384,
    "min": 0,
    "max": 2000000,
    "step": 1024
  },
  {
    "key": "branchSummary.skipPrompt",
    "type": "switch",
    "default": false
  },
  {
    "key": "httpProxy",
    "type": "text"
  },
  {
    "key": "httpIdleTimeoutMs",
    "type": "number",
    "default": 300000,
    "min": 0,
    "max": 86400000,
    "step": 1000
  },
  {
    "key": "websocketConnectTimeoutMs",
    "type": "number",
    "default": 15000,
    "min": 0,
    "max": 86400000,
    "step": 1000
  },
  {
    "key": "retry.enabled",
    "type": "switch",
    "default": true
  },
  {
    "key": "retry.maxRetries",
    "type": "number",
    "default": 3,
    "min": 0,
    "max": 100,
    "step": 1
  },
  {
    "key": "retry.baseDelayMs",
    "type": "number",
    "default": 2000,
    "min": 0,
    "max": 600000,
    "step": 100
  },
  {
    "key": "retry.maxAgentDelayMs",
    "type": "number",
    "default": 60000,
    "min": 0,
    "max": 3600000,
    "step": 1000
  },
  {
    "key": "retry.provider.timeoutMs",
    "type": "number",
    "min": 0,
    "max": 86400000,
    "step": 1000
  },
  {
    "key": "retry.provider.maxRetries",
    "type": "number",
    "default": 0,
    "min": 0,
    "max": 100,
    "step": 1
  },
  {
    "key": "retry.provider.maxRetryDelayMs",
    "type": "number",
    "default": 60000,
    "min": 0,
    "max": 3600000,
    "step": 1000
  },
  {
    "key": "shellPath",
    "type": "text"
  },
  {
    "key": "shellCommandPrefix",
    "type": "text"
  },
  {
    "key": "npmCommand",
    "type": "list"
  },
  {
    "key": "packages",
    "type": "json",
    "valueType": "array"
  },
  {
    "key": "extensions",
    "type": "list"
  },
  {
    "key": "skills",
    "type": "list"
  },
  {
    "key": "prompts",
    "type": "list"
  },
  {
    "key": "enableSkillCommands",
    "type": "switch",
    "default": true
  },
  {
    "key": "enableInstallTelemetry",
    "type": "switch",
    "default": true
  },
  {
    "key": "images.autoResize",
    "type": "switch",
    "default": true
  },
  {
    "key": "images.blockImages",
    "type": "switch",
    "default": false
  },
  {
    "key": "showThinking",
    "type": "switch",
    "default": true,
    "local": true
  },
  {
    "key": "detectInputDevice",
    "type": "switch",
    "default": true,
    "local": true
  },
  {
    "key": "readParentAgents",
    "type": "switch",
    "default": true,
    "local": true
  }
];
export const SCHEMA = new Map(SETTINGS.map(s => [s.key, s]));
