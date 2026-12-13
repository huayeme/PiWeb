import { PiChatRules as chatRules } from '../../shared/chat-rules.js';

const definitions = [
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
    "options": chatRules.thinkingLevels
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
    "key": "cacheWarming",
    "globalOnly": true,
    "type": "select",
    "options": [
      "off",
      "streaming",
      "idle"
    ]
  },
  {
    "key": "steeringMode",
    "type": "select",
    "options": [
      "one-at-a-time",
      "all"
    ]
  },
  {
    "key": "followUpMode",
    "type": "select",
    "options": [
      "one-at-a-time",
      "all"
    ]
  },
  {
    "key": "defaultTools",
    "type": "tools"
  },
  // Preserve native values and pending changes created by older forms.
  // Code Mode is a Pi extension and is configured in Pi's own settings.
  {
    key: 'codemode.mode',
    type: 'select',
    options: ['on', 'only'],
    extension: 'codemode',
  },
  {
    key: 'codemode.inlineBudget',
    type: 'number',
    min: 0,
    max: 100000,
    extension: 'codemode',
  },
  {
    "key": "compaction.enabled",
    "type": "switch"
  },
  {
    "key": "compaction.reserveTokens",
    "type": "number",
    "min": 0,
    "max": 2000000,
    "step": 1024
  },
  {
    "key": "compaction.keepRecentTokens",
    "type": "number",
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
    "key": "httpIdleTimeoutMs",
    "type": "number",
    "min": 0,
    "max": 86400000,
    "step": 1000
  },
  {
    "key": "websocketConnectTimeoutMs",
    "type": "number",
    "min": 0,
    "max": 86400000,
    "step": 1000
  },
  {
    "key": "retry.enabled",
    "type": "switch"
  },
  {
    "key": "retry.maxRetries",
    "type": "number",
    "min": 0,
    "max": 100,
    "step": 1
  },
  {
    "key": "retry.baseDelayMs",
    "type": "number",
    "min": 0,
    "max": 600000,
    "step": 100
  },
  {
    "key": "retry.maxAgentDelayMs",
    "type": "number",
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
    "min": 0,
    "max": 100,
    "step": 1
  },
  {
    "key": "retry.provider.maxRetryDelayMs",
    "type": "number",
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
    "key": "prompts",
    "type": "list"
  },
  {
    "key": "enableSkillCommands",
    "type": "switch"
  },
  {
    "key": "images.autoResize",
    "type": "switch"
  },
  {
    "key": "images.blockImages",
    "type": "switch"
  },
  {
    "key": "showThinking",
    "type": "switch",
    "default": true,
    "owner": "piweb",
    "view": true
  },
  {
    "key": "toolPanelDefault",
    "type": "select",
    "options": [
      "collapsed",
      "expanded"
    ],
    "default": "collapsed",
    "owner": "piweb",
    "view": true
  },
  {
    "key": "detectInputDevice",
    "type": "switch",
    "default": true,
    "owner": "piweb",
    "view": true
  },
  {
    "key": "readParentAgents",
    "type": "switch",
    "default": true,
    "owner": "piweb",
    "workspaceOverride": true
  }
];
// This schema describes the global settings form. Pi handles trusted project overrides itself.
const supportedSettings = definitions.map(spec => ({ owner:'pi', ...spec }));
export const SETTINGS = supportedSettings.filter(spec => !spec.extension);
export const SCHEMA = new Map(supportedSettings.map(spec => [spec.key, spec]));
