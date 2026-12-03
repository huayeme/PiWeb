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
    const params = new URLSearchParams();
    for (const [key,value] of Object.entries({rounds,before,from})) if (value != null) params.set(key, value);
    const agent = record.session;
    const manager = agent.sessionManager;

    if (entryId && sessionId !== agent.sessionId) throw error(t('error.sessionChangedShort'), 409);
    if (entryId && !treeBranch(manager, entryId)) throw error(t('error.entryMissing'), 404);
    const isArchived = await archived(agent.sessionId);

    const entries = entryId ? treeBranch(manager, entryId) : manager.getBranch();
    if (!entries) throw error(t('error.entryMissing'), 404);
    const messages = entries.flatMap(entry => sessionEntryToContextMessages(entry)
      .filter(m => m.role === 'user' || m.role === 'assistant')
      .map(m => ({...serialize(m), ...projectReplyTiming(manager, entry), entryId:entry.id})));
    if (!entryId) {
      // The user event can already be covered by this snapshot's sequence, even if
      // the SDK is still preparing the prompt and has not added it to history yet.
      const pending = record.pendingPrompt;
      if (pending) {
        const lastUser = entries.findLastIndex(e => e.type === 'message' && e.message.role === 'user');
        const anchor = pending.after == null ? -1 : entries.findIndex(e => e.id === pending.after);
        if ((pending.after == null || anchor >= 0) && lastUser <= anchor) {
          const {role, content, images, timestamp} = pending.message;
          messages.push(serialize({role, content:[{type:'text', text:content}, ...images], timestamp}));
        }
      }
      const live = record.liveMessage;
      if (live) messages.push(serialize(live));
    }
    const toolResults = entries.flatMap(entry => sessionEntryToContextMessages(entry)
      .filter(m => m.role === 'toolResult')
      .map(({toolCallId, content, isError}) => ({entryId:entry.id, toolCallId, content, isError})));
    if (!entryId && !before && record.liveToolResults?.size) {
      const savedCalls = new Set(toolResults.map(result => result.toolCallId));
      for (const result of record.liveToolResults.values()) {
        if (!savedCalls.has(result.toolCallId)) toolResults.push(result);
      }
    }
    const snapshot = {
      sessionId:agent.sessionId, management:savedManagement(agent), archived:isArchived,
      preview:!!entryId, leafId:manager.getLeafId(), viewLeafId:entryId ? entries.at(-1)?.id : manager.getLeafId(),
      model:configuredModel(agent)?.id ?? null, modelProvider:configuredModel(agent)?.provider ?? null, thinkingLevel:agent.thinkingLevel ?? null,
      workspaceId:workspaceIdFor(manager.getCwd()),
      tools:agent.getActiveToolNames(), streaming:record.streaming, sequence:record.sequence,
      toolResults, messages,
    };

    const page = historyPage(snapshot, params);
    return Object.fromEntries(Object.entries(page).map(([key,value]) => [key, structuredClone(value)]));
  };
}
