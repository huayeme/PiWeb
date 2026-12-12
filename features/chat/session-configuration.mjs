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
  delete saved.autoCompact;
  return saved;
}

export function validateManagement(data) {
  const invalid =
    typeof data.name !== 'string' ||
    data.name.length > chatRules.memberNameLength ||
    typeof data.prompt !== 'string' ||
    data.prompt.length > chatRules.promptLength ||
    !chatRules.tools.includes(data.tools) ||
    !chatRules.thinkingLevels.includes(data.thinking) ||
    typeof data.avatar !== 'string' ||
    (data.avatar && !chatRules.aiAvatarPattern.test(data.avatar)) ||
    data.avatar.length > chatRules.aiAvatarLength;
  if (invalid) return t('config.invalidSettings');
  if (data.userMember !== undefined && !validUserMember(data.userMember)) return t('config.invalidMember');
  return null;
}

export function configurationSnapshot(session) {
  const saved = savedManagement(session);
  const model = configuredModel(session);
  return {
    ...saved,
    name: saved.name || '',
    model: model ? `${model.provider}/${model.id}` : '',
    thinking: session.thinkingLevel,
    tools: saved.tools || chatRules.defaultTools,
    prompt: saved.prompt || '',
    avatar: saved.avatar || '',
    activeTools: [...(session.getActiveToolNames?.() || [])],
    configurationRecovery: structuredClone(recovery.get(session) || null),
  };
}

function applyTools(session, data) {
  if (!data.tools) return;
  const names = session.getAllTools().map(tool => tool.name);
  const active = data.tools === 'none'
    ? []
    : data.tools === 'read'
      ? names.filter(n => ['read', 'grep', 'find', 'ls'].includes(n))
      : names;
  session.setActiveToolsByName(active);
}

export function initializeManagement(session) {
  const data = savedManagement(session);
  if (data.thinking) session.setThinkingLevel(data.thinking, { persist: false });
  applyTools(session, data);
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
    const model = (await discover()).find(m => `${m.provider}/${m.id}` === input.model);
    check();
    if (!model) return null;
    const saved = savedManagement(session);
    stage = 'model';
    await session.setModel(model, { persist: false });
    check();
    stage = 'thinking';
    await session.setThinkingLevel(input.thinking, { persist: false });
    check();
    stage = 'tools';
    applyTools(session, input);
    check();
    stage = 'history';
    session.sessionManager.appendCustomEntry(managementType, {
      ...saved,
      name: input.name.trim(),
      prompt: input.prompt,
      tools: input.tools,
      avatar: input.avatar,
      userMember: input.userMember || saved.userMember || { name: chatRules.userName, avatar: '' },
      thinking: input.thinking,
    });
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
