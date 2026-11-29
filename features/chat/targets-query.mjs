

export function createTargetsQuery({sessionEntryToContextMessages}) {

  return function read(record) {
    const agent = record.session;

    const messages = agent.sessionManager.getBranch().flatMap(entry =>
      sessionEntryToContextMessages(entry)
        .filter(m => m.role === 'user' || m.role === 'assistant')
        .map(m => ({role:m.role, entryId:entry.id, groupTurn:m.groupTurn, standalone:m.standalone===true})));
    return {sessionId:agent.sessionId, messages};
  };
}
