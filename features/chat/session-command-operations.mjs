import { t } from '../../core/i18n.mjs';
import { createSessionCommands } from './session-commands.mjs';
import { configuredModel } from './session-models.mjs';

export function createSessionCommandOperations({
  slot, assertCurrent, assertSelected, commandsQuery, archivedQuery, getCurrentCwd,
  actions, reloadResources, renameSession,
}) {
  const queryCommands = commandsQuery && createSessionCommands(commandsQuery);
  function readCommands() {
    const record = slot();
    assertCurrent(record);
    return {commands: queryCommands.commands(record), cwd: queryCommands.cwd(record)};
  }

  function commandOperations() {
    const record = slot();
    const check = () => assertSelected(record);
    const agent = () => { check(); return record.session; };
    return Object.freeze({
      streaming() { return record.streaming; },
      reloadResources() {
        const session = agent();
        reloadResources(session.sessionManager.getCwd());
      },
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
      renameSession: name => renameSession(record, name),
      compactSession: instructions => actions.compact(record, record.session.sessionId, instructions),
      exportSession(format) {
        agent();
        return {sessionId:record.session.sessionId, format};
      },
      applySetting: (kind, value) => actions.configure(record, {kind,value}),
      executeExtensionCommand: (name, args) => actions.executeExtensionCommand(record, name, args),
    });
  }

  return { readCommands, commandOperations };
}
