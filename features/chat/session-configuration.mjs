import fs from 'node:fs';
import { createLogger } from '../../core/logger.mjs';
import { t } from '../../core/i18n.mjs';
const configLog = createLogger('model-switch');
import { PiChatRules as chatRules } from '../../shared/chat-rules.js';
import { validUserMember } from '../../core/member-identity.mjs';
import { configuredModel } from './session-models.mjs';

const recovery = new WeakMap();
export const managementType = 'PiWeb-chat-management';

export function savedManagement(session) {
  const saved = structuredClone(
    session.sessionManager
      .getEntries()
      .filter(e => e.type === 'custom' && e.customType === managementType)
      .at(-1)?.data || {},
  );
  const { name, prompt, avatar, userMember } = saved;
  return Object.fromEntries(Object.entries({ name, prompt, avatar, userMember }).filter(([, value]) => value !== undefined));
}

export function validateManagement(data) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return t('config.invalidSettings');
  const invalid =
    (data.name !== undefined && (typeof data.name !== 'string' || data.name.length > chatRules.memberNameLength)) ||
    (data.prompt !== undefined && (typeof data.prompt !== 'string' || data.prompt.length > chatRules.promptLength)) ||
    (data.model !== undefined && (typeof data.model !== 'string' || data.model.length > 1024)) ||
    (data.thinking !== undefined && !chatRules.thinkingLevels.includes(data.thinking)) ||
    (data.tools !== undefined && (!Array.isArray(data.tools) || data.tools.some(name => typeof name !== 'string'))) ||
    (data.avatar !== undefined && (typeof data.avatar !== 'string' ||
      (data.avatar && !chatRules.aiAvatarPattern.test(data.avatar)) || data.avatar.length > chatRules.aiAvatarLength));
  if (invalid) return t('config.invalidSettings');
  if (data.userMember !== undefined && !validUserMember(data.userMember)) return t('config.invalidMember');
  return null;
}

export function configurationSnapshot(session) {
  const saved = savedManagement(session);
  const model = configuredModel(session);
  const file = session.sessionManager.getSessionFile?.();
  return {
    ...saved,
    name: saved.name || '',
    model: model ? `${model.provider}/${model.id}` : '',
    explicitModel: session.explicitModel ?? null,
    thinking: session.thinkingLevel,
    thinkingLevels: [...(session.getAvailableThinkingLevels?.() || [])],
    prompt: saved.prompt || '',
    avatar: saved.avatar || '',
    activeTools: [...(session.getActiveToolNames?.() || [])],
    savedToFile:!!file && fs.existsSync(file),
    pendingTools:!!session.hasPendingTools,
    availableTools: session.getAllTools().filter(tool => tool.exposure !== 'hidden')
      .map(({ name, description, exposure, sourceInfo }) => ({ name, description, exposure, source:sourceInfo?.source })),
    configurationRecovery: structuredClone(recovery.get(session) || null),
  };
}

export async function configureManagement(record, permit, { tasks, assertCurrent, discover, data }) {
  const input = structuredClone(data);
  const { session } = record;
  const check = () => {
    assertCurrent(record);
    tasks.assertPermit(record, permit, 'management');
  };
  let stage = 'discovery';
  try {
    check();
    tasks.claim(record, permit, 'management');
    if (input.base !== undefined) {
      const current = configurationSnapshot(session);
      const explicit = current.explicitModel;
      const values = {
        ...current,
        model:explicit ? `${explicit.provider}/${explicit.id}` : '',
        tools:current.availableTools.map(tool => tool.name).filter(name => current.activeTools.includes(name)),
      };
      const keys = ['name','prompt','avatar','model','thinking','tools','userMember'];
      if (!input.base || typeof input.base !== 'object' || Array.isArray(input.base) ||
          keys.some(key => Object.hasOwn(input, key) && JSON.stringify(input.base[key]) !== JSON.stringify(values[key]))) {
        throw Object.assign(new Error(t('manage.conflict')), {status:409});
      }
    }
    const names = new Set(session.getAllTools().filter(tool => tool.exposure !== 'hidden').map(tool => tool.name));
    if (input.tools?.some(name => !names.has(name))) {
      throw Object.assign(new Error(t('config.invalidSettings')), { status: 400 });
    }
    if (input.model === '') {
      stage = 'model';
      if (!await session.selectAutomaticModel()) return null;
      check();
    } else if (input.model !== undefined) {
      const model = (await discover()).find(m => `${m.provider}/${m.id}` === input.model);
      check();
      if (!model) return null;
      stage = 'model';
      await session.setModel(model, { persist: false });
      check();
    }
    if (input.thinking !== undefined) {
      if (!session.getAvailableThinkingLevels().includes(input.thinking)) {
        throw Object.assign(new Error(t('chat.thinkingUnavailable')), { status: 400 });
      }
      stage = 'thinking';
      await session.setThinkingLevel(input.thinking, { persist: false });
      check();
    }
    if (input.tools !== undefined) {
      stage = 'tools';
      session.setActiveToolsByName([...new Set(input.tools)]);
    }
    const identity = {};
    for (const key of ['name', 'prompt', 'avatar', 'userMember']) {
      if (input[key] !== undefined) identity[key] = key === 'name' ? input[key].trim() : input[key];
    }
    if (Object.keys(identity).length) {
      stage = 'history';
      session.sessionManager.appendCustomEntry(managementType, { ...savedManagement(session), ...identity });
    }
    recovery.delete(session);
    return configurationSnapshot(session);
  } catch (error) {
    error.configurationFailure = { stage, recovery: 'retry-full-request', possiblyApplied: stage !== 'discovery' };
    if (stage !== 'discovery') recovery.set(session, structuredClone(error.configurationFailure));
    throw error;
  }
}

export async function configureRuntime(record, { tasks, assertCurrent, kind, value, discover, match }) {
  const { session } = record;
  assertCurrent(record);
  const permit = tasks.begin(record, 'management');
  const check = () => {
    assertCurrent(record);
    tasks.assertPermit(record, permit, 'management');
  };
  let stage = 'discovery';
  try {
    check();
    tasks.claim(record, permit, 'management');
    if (kind === 'model') {
      const discoveryStarted = performance.now();
      const models = await discover();
      check();
      configLog.info('discovery', {
        durationMs: Math.round(performance.now() - discoveryStarted),
        models: models.length,
      });
      const model = await match(value, models);
      if (!model) return null;
      stage = 'model';
      const applyStarted = performance.now();
      try {
        await session.setModel(model, { persist: false });
        check();
      } finally {
        configLog.info('set-model', {
          durationMs: Math.round(performance.now() - applyStarted),
          provider: model.provider,
          model: model.id,
        });
      }
    } else if (kind === 'thinking') {
      const levels = [...session.getAvailableThinkingLevels()];
      const level = levels.find(l => l.toLowerCase() === String(value).toLowerCase());
      if (!level) return { invalid: true, levels };
      stage = 'thinking';
      await session.setThinkingLevel(level, { persist: false });
      check();
    } else {
      throw new Error(t('config.unknownOp'));
    }

    if (recovery.get(session)?.request === kind) recovery.delete(session);
    return configurationSnapshot(session);
  } catch (error) {
    if (stage !== 'discovery') {
      error.configurationFailure = { stage, recovery: 'retry-full-request', possiblyApplied: true, request: kind };
      if (!recovery.has(session)) recovery.set(session, structuredClone(error.configurationFailure));
    }
    throw error;
  } finally {
    permit();
  }
}
