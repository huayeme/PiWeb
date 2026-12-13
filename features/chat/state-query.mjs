import { t } from '../../core/i18n.mjs';
import {savedManagement} from './chat-management.mjs';
import {projectReplyTiming} from './reply-timing.mjs';
import {historyPage} from './history-page.mjs';
import {treeBranch} from './tree-branch.mjs';
import {configuredModel} from './session-models.mjs';

const serialize = m => ({role:m.role, content:m.content, timestamp:m.timestamp, standalone:m.standalone===true,
  stopReason:m.stopReason, errorMessage:m.errorMessage, usage:m.usage || null,
  durationMs:m.durationMs ?? null, replyStartedAt:m.replyStartedAt, replyEndedAt:m.replyEndedAt});
const error = (message, statusCode) => Object.assign(new Error(message), {statusCode, code:'STATE_PREVIEW'});

export function createStateQuery({archived, workspaceIdFor = () => null, sessionEntryToContextMessages}) {
  return async function read(record, input = {}) {
    const {entryId, sessionId, rounds, before, from} = input;
    const agent = record.session;
    const manager = agent.sessionManager;

    if (entryId && sessionId !== agent.sessionId) throw error(t('error.sessionChangedShort'), 409);
    if (entryId && !manager.getEntry(entryId)) throw error(t('error.entryMissing'), 404);
    const isArchived = await archived(agent.sessionId);

    const entries = entryId ? treeBranch(manager, entryId) : manager.getBranch();
    if (!entries) throw error(t('error.entryMissing'), 404);
    const visible = entries.filter(entry => entry.type === 'message' && ['user', 'assistant'].includes(entry.message.role));
    if (!entryId) {
      // The user event can already be covered by this snapshot's sequence, even if
      // the SDK is still preparing the prompt and has not added it to history yet.
      const pending = record.pendingPrompt;
      if (pending) {
        const lastUser = entries.findLastIndex(e => e.type === 'message' && e.message.role === 'user');
        const anchor = pending.after == null ? -1 : entries.findIndex(e => e.id === pending.after);
        if ((pending.after == null || anchor >= 0) && lastUser <= anchor) {
          const {role, content, images, timestamp} = pending.message;
          visible.push({message:{role, content:[{type:'text', text:content}, ...images], timestamp}});
        }
      }
      const live = record.liveMessage;
      if (live) visible.push({message:live});
    }
    const page = historyPage(visible, {rounds, before, from, preview:!!entryId});
    const messages = page.entries.flatMap(entry => entry.type === 'message' ? sessionEntryToContextMessages(entry)
      .map(message => ({...serialize(message), ...projectReplyTiming(manager, entry), entryId:entry.id})) : [serialize(entry.message)]);
    const calls = page.history && new Set(messages.flatMap(message => (Array.isArray(message.content) ? message.content : [])
      .filter(block => block.type === 'toolCall').map(block => block.id)));
    // A tool result can be persisted after the end of the requested window. Match its call ID,
    // not its position, while still avoiding projecting bodies for calls that aren't on the page.
    const toolResults = calls && !calls.size ? [] : entries.flatMap(entry => entry.type === 'message' && entry.message.role === 'toolResult' &&
      (!calls || calls.has(entry.message.toolCallId)) ? sessionEntryToContextMessages(entry)
        .map(({toolCallId, content, isError}) => ({entryId:entry.id, toolCallId, content, isError})) : []);
    if (!entryId && !before && record.liveToolResults?.size) {
      const savedCalls = new Set(toolResults.map(result => result.toolCallId));
      for (const result of record.liveToolResults.values()) {
        if ((!calls || calls.has(result.toolCallId)) && !savedCalls.has(result.toolCallId)) toolResults.push(result);
      }
    }
    return {
      sessionId:agent.sessionId, management:savedManagement(agent), archived:isArchived,
      preview:!!entryId, leafId:manager.getLeafId(), viewLeafId:entryId ? entries.at(-1)?.id : manager.getLeafId(),
      model:configuredModel(agent)?.id ?? null, modelProvider:configuredModel(agent)?.provider ?? null, thinkingLevel:agent.thinkingLevel ?? null,
      unavailableModel:agent.unavailableModel ?? null,
      workspaceId:workspaceIdFor(manager.getCwd()),
      tools:[...agent.getActiveToolNames()], streaming:record.streaming, sequence:record.sequence,
      toolResults, messages,
      ...(page.history ? {history:page.history, historyUsage:before ? undefined : entries.flatMap(entry => {
        const usage = entry.type === 'message' && ['assistant', 'toolResult'].includes(entry.message.role)
          ? entry.message.usage
          : ['usage','compaction','branch_summary'].includes(entry.type) ? entry.usage : null;
        return usage ? [usage] : [];
      })} : {}),
    };
  };
}
