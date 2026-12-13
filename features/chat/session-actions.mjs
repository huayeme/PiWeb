import { t } from '../../core/i18n.mjs';
import { PiChatRules as chatRules } from '../../shared/chat-rules.js';
import { configureRuntime, configureManagement, configurationSnapshot, savedManagement, validateManagement } from './session-configuration.mjs';

const failure = (message, status = 400) => Object.assign(new Error(message), {status});

export function sessionName(value) {
  const name = typeof value === 'string' ? value.trim() : '';
  if (!name || name.length > chatRules.sessionNameLength) {
    throw failure(t('common.nameError', {limit:chatRules.sessionNameLength}));
  }
  return name;
}

export function createSessionActions({tasks, assertCurrent, sendFor, archived, discover, match}) {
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

  async function compact(record, instructions, signal) {
    const release = begin(record, 'compaction');
    const abort = () => { void tasks.stop(record, {compaction:true}).catch(() => {}); };
    let started = false;
    try {
      signal?.throwIfAborted();
      await writable(record);
      signal?.throwIfAborted();
      signal?.addEventListener('abort', abort, {once:true});
      started = true;
      sendFor(record, {kind:'streaming', value:true});
      const result = await tasks.compact(record, release, instructions || undefined);
      signal?.throwIfAborted();
      assertCurrent(record);
      return result;
    } finally {
      signal?.removeEventListener('abort', abort);
      release();
      if (started) {
        sendFor(record, {kind:'streaming', value:false});
        sendFor(record, {kind:'reset'});
      }
    }
  }

  async function configure(record, input) {
    await writable(record);
    const {kind, value, discover:find = () => discover(record), match:select = match} = input;
    const result = await configureRuntime(record, {tasks, assertCurrent, kind, value, discover:find, match:select});
    assertCurrent(record);
    if (result && !result.invalid) sendFor(record, {kind:kind === 'model' ? 'model' : 'thinking'});
    return result;
  }

  async function exportSession(record, {format, target}) {
    const release = begin(record, 'management');
    try {
      const {session} = record;
      if (format === 'native') {
        return await (target.endsWith('.jsonl') ? session.exportToJsonl(target) : session.exportToHtml(target || undefined));
      }
      const manager = session.sessionManager;
      if (format === 'json') return {text:JSON.stringify(manager.getEntries(), null, 2), extension:'json', mime:'application/json'};
      if (format !== 'md') throw failure(t('error.unsupportedAction'));
      const name = savedManagement(session).name || chatRules.aiName;
      const text = manager.getBranch()
        .filter(entry => entry.type === 'message' && ['user','assistant'].includes(entry.message.role))
        .map(({message}) => {
          const author = message.role === 'user' ? t('tree.you') : name;
          const content = typeof message.content === 'string' ? message.content :
            (message.content || []).filter(part => part.type === 'text').map(part => part.text).join('\n');
          return `## ${author}\n\n${content}`;
        }).join('\n\n');
      return {text,extension:'md',mime:'text/markdown'};
    } finally { release(); }
  }

  function snapshot(record) {
    assertCurrent(record);
    return configurationSnapshot(record.session);
  }

  function management(record) {
    return Object.freeze({
      busy: () => tasks.busy(record),
      snapshot: () => snapshot(record),
      compact: () => compact(record),
      exportData: format => exportSession(record, {format}),
      async save(data) {
        const release = begin(record, 'management');
        try {
          await writable(record);
          const invalid = validateManagement(data);
          if (invalid) throw failure(invalid);
          const result = await configureManagement(record, release, {tasks, assertCurrent, data, discover:() => discover(record)});
          if (!result) throw failure(t('error.modelUnavailable'));
          sendFor(record, {kind:'reset'});
          return result;
        } finally { release(); }
      },
    });
  }

  async function executeExtensionCommand(record, name, args) {
    const release = begin(record, 'management');
    try {
      await writable(record);
      tasks.claim(record, release, 'management');
      const handled = await record.session.executeExtensionCommand?.(name, args);
      if (handled) sendFor(record, {kind:'reset'});
      return handled;
    } finally { release(); }
  }

  return {compact, configure, executeExtensionCommand, exportSession, management, rename, snapshot};
}
