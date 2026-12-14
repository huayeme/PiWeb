import { PiChatRules } from '../shared/chat-rules.js';
import { PiPromptRules } from '../shared/prompt-rules.js';

const entryType = 'PiWeb-session-preferences';
const defaults = Object.freeze({name:'', avatar:'', prompt:'', promptEnabled:true, promptAppend:'', toolMode:'inherit', tools:Object.freeze([])});
const preferenceEntry = entry => entry.type === 'custom' && entry.customType === entryType;

export function validSessionPreferences(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const {name, avatar, prompt, promptEnabled = true, promptAppend = '', toolMode, tools = []} = value;
  return typeof name === 'string' && name.length <= PiChatRules.memberNameLength &&
    typeof avatar === 'string' && avatar.length <= PiChatRules.userAvatarLength && (!avatar || PiChatRules.userAvatarPattern.test(avatar)) &&
    typeof prompt === 'string' && prompt.length <= PiPromptRules.maxLength && typeof promptEnabled === 'boolean' &&
    typeof promptAppend === 'string' && promptAppend.length <= PiPromptRules.maxLength && PiChatRules.toolModes.includes(toolMode) &&
    Array.isArray(tools) && tools.length <= 256 && tools.every(item => typeof item === 'string' && PiChatRules.toolNamePattern.test(item));
}

export function readSessionPreferences(manager) {
  const saved = manager?.getEntries?.().findLast(preferenceEntry)?.data;
  if (!validSessionPreferences(saved)) return {...defaults, tools:[]};
  const {name, avatar, prompt, promptEnabled = true, promptAppend = '', toolMode, tools = []} = saved;
  return {name, avatar, prompt, promptEnabled, promptAppend, toolMode, tools:[...new Set(tools)].sort()};
}

export function effectiveRolePrompt({prompt, promptEnabled, promptAppend}) {
  return [promptEnabled ? prompt : '', promptAppend].filter(value => value.trim()).join('\n\n');
}

export function hasRestrictedSessionTools(manager) {
  return manager?.getEntries?.().some(entry => preferenceEntry(entry) &&
    validSessionPreferences(entry.data) && entry.data.toolMode !== 'inherit');
}

export function writeSessionPreferences(manager, settings) {
  const {name, avatar, prompt, promptEnabled = true, promptAppend = '', toolMode, tools = []} = settings;
  manager.appendCustomEntry(entryType, {name, avatar, prompt, promptEnabled, promptAppend, toolMode, tools});
}
