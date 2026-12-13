import {readSessionIdentity} from './session-identity.mjs';
import {projectReplyTiming} from './reply-timing.mjs';
import {historyPage} from './history-page.mjs';
import {configuredModel} from './session-models.mjs';

const serialize = m => ({role:m.role, content:m.content, timestamp:m.timestamp, standalone:m.standalone===true,
  stopReason:m.stopReason, errorMessage:m.errorMessage, usage:m.usage || null,
  durationMs:m.durationMs ?? null, replyStartedAt:m.replyStartedAt, replyEndedAt:m.replyEndedAt});

export function createStateQuery({archived, workspaceIdFor = () => null, sessionEntryToContextMessages, promptSnapshot = _record => ({entryRequests:new Map(), deliveries:[]})}) {
  return async function read(record, input = {}) {
    const {rounds, before, from} = input;
    const agent = record.session;
    const manager = agent.sessionManager;

    const isArchived = await archived(agent.sessionId);

    const entries = manager.getBranch();
    const visible = entries.filter(entry => entry.type === 'message' && ['user', 'assistant'].includes(entry.message.role));
    const {entryRequests, deliveries} = promptSnapshot(record);
    const live = record.liveMessage;
    if (live) visible.push({message:live});
    const page = historyPage(visible, {rounds, before, from});
    const messages = page.entries.flatMap(entry => entry.type === 'message' ? sessionEntryToContextMessages(entry)
      .map(message => ({...serialize(message), ...projectReplyTiming(manager, entry), entryId:entry.id, requestId:entryRequests.get(entry.id)})) : [serialize(entry.message)]);
    const calls = page.history && new Set(messages.flatMap(message => (Array.isArray(message.content) ? message.content : [])
      .filter(block => block.type === 'toolCall').map(block => block.id)));
    const toolResults = calls && !calls.size ? [] : entries.flatMap(entry => entry.type === 'message' && entry.message.role === 'toolResult' &&
      (!calls || calls.has(entry.message.toolCallId)) ? sessionEntryToContextMessages(entry)
        .map(({toolCallId, content, isError}) => ({entryId:entry.id, toolCallId, content, isError})) : []);
    if (!before && record.liveToolResults?.size) {
      const savedCalls = new Set(toolResults.map(result => result.toolCallId));
      for (const result of record.liveToolResults.values()) {
        if ((!calls || calls.has(result.toolCallId)) && !savedCalls.has(result.toolCallId)) toolResults.push(result);
      }
    }
    const model = configuredModel(agent);
    return {
      sessionId:agent.sessionId, management:readSessionIdentity(manager), archived:isArchived,
      model:model?.id ?? null, modelProvider:model?.provider ?? null, thinkingLevel:agent.thinkingLevel ?? null,
      unavailableModel:agent.unavailableModel ?? null,
      workspaceId:workspaceIdFor(manager.getCwd()),
      streaming:record.streaming, sequence:record.sequence,
      toolResults, messages,
      ...(!before && deliveries.length ? {promptDeliveries:deliveries} : {}),
      ...(page.history ? {history:page.history, historyUsage:before ? undefined : entries.flatMap(entry => {
        const usage = entry.type === 'message' && ['assistant', 'toolResult'].includes(entry.message.role)
          ? entry.message.usage
          : ['usage','compaction','branch_summary'].includes(entry.type) ? entry.usage : null;
        return usage ? [usage] : [];
      })} : {}),
    };
  };
}
