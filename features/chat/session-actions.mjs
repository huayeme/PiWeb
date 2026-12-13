import { t } from '../../core/i18n.mjs';

const failure = (message, status = 400) => Object.assign(new Error(message), {status});

export function createSessionActions({tasks, assertCurrent, assertSelected, sendFor, archived, discover, matchModel}) {
  function begin(record, kind) {
    assertSelected(record);
    try { return tasks.begin(record, kind); }
    catch (error) {
      if (error.code === 'TASK_BUSY') throw failure(t('error.stopReplyFirst'), 409);
      throw error;
    }
  }

  function claim(record, release, kind, locked) {
    assertSelected(record);
    if (locked) throw failure(t('error.archivedReadOnlyUnarchive'), 403);
    tasks.claim(record, release, kind);
  }

  async function configure(record, {kind, value, match = matchModel}) {
    const release = begin(record, kind);
    const { session } = record;
    const check = (assert = assertSelected) => {
      assert(record);
      tasks.assertPermit(record, release, kind);
    };
    try {
      claim(record, release, kind, await archived(session.sessionId));
      if (kind === 'model') {
        const models = await discover(session);
        check();
        const model = await match(value, models);
        check();
        if (!model) return null;
        // Once handed to Pi the change belongs to the session, including its notification.
        await session.setModel(model, {persist:false});
        check(assertCurrent);
        sendFor(record, {kind:'model'});
        const selected = session.model;
        return selected?.id && selected.id !== 'unknown' ? {model:selected} : null;
      }
      const levels = [...session.getAvailableThinkingLevels()];
      const level = levels.find(item => item.toLowerCase() === String(value).toLowerCase());
      if (!level) return {invalid:true, levels};
      await session.setThinkingLevel(level, {persist:false});
      check(assertCurrent);
      sendFor(record, {kind:'thinking'});
      return {thinking:session.thinkingLevel};
    } finally { release(); }
  }

  async function executeExtensionCommand(record, name, args) {
    const release = begin(record, 'extension');
    try {
      claim(record, release, 'extension', await archived(record.session.sessionId));
      const handled = await record.session.executeExtensionCommand?.(name, args);
      if (handled) sendFor(record, {kind:'reset'});
      return handled;
    } finally { release(); }
  }

  return {configure, executeExtensionCommand};
}
