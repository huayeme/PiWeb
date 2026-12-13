import {visibleEntries, visibleMessages} from './transcript.mjs';

export function createTargetsQuery({sessionEntryToContextMessages}) {

  return function read(record) {
    const agent = record.session;

    const messages = visibleEntries(agent.sessionManager.getBranch()).flatMap(entry =>
      visibleMessages(entry, sessionEntryToContextMessages)
        .map(m => ({role:m.role, entryId:entry.id, groupTurn:m.groupTurn, standalone:m.standalone===true})));
    return {sessionId:agent.sessionId, messages};
  };
}
