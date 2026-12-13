import { t } from '../../core/i18n.mjs';
import { PiChatRules as chatRules } from '../../shared/chat-rules.js';

const failure = (message, status = 400) => Object.assign(new Error(message), {status});

export function sessionName(value) {
  const name = typeof value === 'string' ? value.trim() : '';
  if (!name || name.length > chatRules.sessionNameLength) {
    throw failure(t('common.nameError', {limit:chatRules.sessionNameLength}));
  }
  return name;
}

export function createSessionActions({tasks, assertCurrent, sendFor, archived, discover, matchModel}) {
  function begin(record, kind) {
    assertCurrent(record);
    try { return tasks.begin(record, kind); }
    catch (error) {
      if (error.code === 'TASK_BUSY') throw failure(t('error.stopReplyFirst'), 409);
      throw error;
    }
  }

  async function writable(record) {
    const locked = await archived(record.session.sessionId);
    assertCurrent(record);
    if (locked) throw failure(t('error.archivedReadOnlyUnarchive'), 403);
  }

  function rename(record, name, {notify = true} = {}) {
    assertCurrent(record);
    record.session.setSessionName(sessionName(name));
    assertCurrent(record);
    if (notify) sendFor(record, {kind:'session'});
  }

  async function configure(record, {kind, value, match = matchModel}) {
    const release = begin(record, kind);
    const { session } = record;
    const check = () => {
      assertCurrent(record);
      tasks.assertPermit(record, release, kind);
    };
    try {
      await writable(record);
      tasks.claim(record, release, kind);
      if (kind === 'model') {
        const models = await discover(session);
        check();
        const model = await match(value, models);
        check();
        if (!model) return null;
        await session.setModel(model, {persist:false});
        check();
        sendFor(record, {kind:'model'});
        return {model};
      }
      const levels = [...session.getAvailableThinkingLevels()];
      const level = levels.find(item => item.toLowerCase() === String(value).toLowerCase());
      if (!level) return {invalid:true, levels};
      await session.setThinkingLevel(level, {persist:false});
      check();
      sendFor(record, {kind:'thinking'});
      return {thinking:session.thinkingLevel};
    } finally { release(); }
  }

  async function executeExtensionCommand(record, name, args) {
    const release = begin(record, 'extension');
    try {
      await writable(record);
      tasks.claim(record, release, 'extension');
      const handled = await record.session.executeExtensionCommand?.(name, args);
      if (handled) sendFor(record, {kind:'reset'});
      return handled;
    } finally { release(); }
  }

  return {configure, executeExtensionCommand, rename};
}
