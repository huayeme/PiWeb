import { t } from '../../core/i18n.mjs';
import { createSessionCommands } from './session-commands.mjs';
import { configureRuntime } from './session-configuration.mjs';
import { configuredModel } from './session-models.mjs';

export function createSessionCommandOperations({
  slot, assertCurrent, commandsQuery, archivedQuery, getCurrentCwd,
  tasks, sendFor, modelDiscovery, commandModelMatch,
}) {
  let commandCaches = new WeakMap();
  const queryCommands = commandsQuery && createSessionCommands(commandsQuery);
  function readCommands() {
    const record = slot();
    assertCurrent(record);
    if (!commandCaches.has(record)) {
      const commands = queryCommands.commands(record);

      assertCurrent(record);
      const cached = structuredClone(commands);
      commandCaches.set(record, cached);
      return {commands: structuredClone(cached), cwd: queryCommands.cwd(record)};
    }
    return {commands: structuredClone(commandCaches.get(record)), cwd: queryCommands.cwd(record)};
  }
  function clearCommandCaches() { commandCaches = new WeakMap(); }

  function commandOperations() {
    const record = slot();
    const check = () => assertCurrent(record);
    const agent = () => { check(); return record.session; };
    return Object.freeze({
      streaming() { return record.streaming; },
      async archived() { check(); return archivedQuery ? !!(await archivedQuery(record.session.sessionId)) : false; },
      readCommandState(kind) {
        const session = agent();
        if (kind === 'name') return session.sessionManager.getSessionName?.() || '';
        if (kind === 'copy') return session.getLastAssistantText?.() || '';
        if (kind === 'thinking') return Object.freeze([...(session.getAvailableThinkingLevels?.() || [])]);
        if (kind === 'session') {
          const totals = session.getSessionStats?.() || {}, tokens = totals.tokens || {};
          return Object.freeze({
            name: session.sessionManager.getSessionName?.() || '',
            sessionId: totals.sessionId || '', sessionFile: totals.sessionFile || '',
            cwd: session.sessionManager.getCwd?.() || getCurrentCwd(),
            model: configuredModel(session) ? `${session.model.provider}/${session.model.id}` : null,
            totalMessages: totals.totalMessages, userMessages: totals.userMessages,
            assistantMessages: totals.assistantMessages, toolCalls: totals.toolCalls,
            tokens: Object.freeze({input:tokens.input, output:tokens.output, cacheRead:tokens.cacheRead, total:tokens.total}),
            cost: totals.cost,
          });
        }
        throw new Error(t('error.unknownCommand'));
      },
      async renameSession(name) {
        agent().setSessionName(name);
        check();
        sendFor(record, {kind:'session'});
      },
      async exportSession(target) {
        const session = agent();
        if (target.endsWith('.jsonl')) return session.exportToJsonl(target);
        return session.exportToHtml(target || undefined);
      },
      async compactSession(instructions) {
        agent();
        const release = tasks.begin(record, 'compaction');
        try {
          sendFor(record, {kind:'streaming', value:true});
          const result = await tasks.compact(record, release, instructions || undefined);
          check();
          return result;
        } finally {
          release();
          sendFor(record, {kind:'streaming', value:false});
          sendFor(record, {kind:'reset'});
        }
      },

      async applySetting(kind, value) {
        agent();
        const result = await configureRuntime(record, {tasks, assertCurrent, kind, value,
          discover: modelDiscovery, match: commandModelMatch});
        if (result && !result.invalid) sendFor(record, {kind: kind === 'model' ? 'model' : 'thinking'});
        return result;
      },
    });
  }

  return { readCommands, clearCommandCaches, commandOperations };
}
