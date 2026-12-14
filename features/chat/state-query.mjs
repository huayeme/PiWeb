import {visibleEntries, visibleMessages} from './transcript.mjs';
import {projectReplyTiming} from './reply-timing.mjs';
import {historyPage} from './history-page.mjs';
import {configuredModel, sessionUsage} from './session-models.mjs';
import {readSessionPreferences} from '../../core/session-preferences.mjs';
import {isSessionDraft} from './session-files.mjs';
import {previewBranch} from './session-tree.mjs';
import {t} from '../../core/i18n.mjs';
import {PiMessageContent} from '../../shared/message-content.js';

const serialize = m => ({role:m.role, content:m.content, timestamp:m.timestamp, standalone:m.standalone===true,
  stopReason:m.stopReason, errorMessage:m.errorMessage, usage:m.usage || null,
  durationMs:m.durationMs ?? null, replyStartedAt:m.replyStartedAt, replyEndedAt:m.replyEndedAt});

function branchUsage(entries) {
  const total = PiMessageContent.emptyUsage();
  for (const entry of entries) {
    if (entry.type === 'message' && ['assistant', 'toolResult'].includes(entry.message.role)) {
      PiMessageContent.addUsage(total, entry.message.usage);
    } else if (['usage', 'compaction', 'branch_summary'].includes(entry.type)) {
      PiMessageContent.addUsage(total, entry.usage);
    }
  }
  return total;
}

export function createStateQuery({archived, workspaceIdFor = _cwd => null, sessionEntryToContextMessages, readQueue = _record => undefined,
  readUnread = _id => undefined, promptSnapshot = _record => ({entryRequests:new Map(), deliveries:[]})}) {
  return async function read(record, input = {}) {
    const {rounds, before, after, from, messageOrdinal, viewLeafId, readingTarget, readingIndex} = input;
    const agent = record.session;
    const manager = agent.sessionManager;

    const isArchived = await archived(agent.sessionId);

    let {entryId} = input;
    if (!entryId && messageOrdinal != null) {
      const index = Number(messageOrdinal);
      if (String(messageOrdinal).trim() && Number.isSafeInteger(index) && index >= 0) {
        entryId = manager.getEntries().filter(entry => entry.type === 'message' &&
          ['user', 'assistant'].includes(entry.message?.role))[index]?.id;
      }
      if (!entryId) throw Object.assign(new Error(t('tree.invalidNode')), {status:404});
    }
    const preview = Boolean(entryId);
    const entries = preview ? previewBranch(manager, entryId, viewLeafId || null) : manager.getBranch();
    const visible = visibleEntries(entries);
    const questions = visible.filter(entry => entry.message?.role === 'user' && entry.id);
    const reading = {count:questions.length, first:visible[0]?.id ?? null};
    if (readingIndex) {
      return {sessionId:agent.sessionId, reading:{
        ...reading, entries:questions.map(entry => {
          const content = entry.message.content;
          const text = typeof content === 'string' ? content : Array.isArray(content)
            ? content.find(block => block.type === 'text')?.text : '';
          return {id:entry.id, text:String(text ?? '').trim().split(/\r?\n/, 1)[0].slice(0, 120)};
        }),
      }};
    }
    const {entryRequests, deliveries} = promptSnapshot(record);
    const live = !preview && record.liveMessage;
    if (live) visible.push({message:live});
    const target = preview ? entries.findIndex(entry => entry.id === entryId) : -1;
    const visibleIds = preview && new Set(visible.map(entry => entry.id));
    const anchorId = visibleIds && (entries.slice(0, target + 1).findLast(entry => visibleIds.has(entry.id))?.id ?? visible[0]?.id);
    const around = readingTarget === 'latest' ? undefined : readingTarget || anchorId || undefined;
    const page = historyPage(visible, {rounds, before, after, from, around});
    const messages = page.entries.flatMap(entry => entry.type ? visibleMessages(entry, sessionEntryToContextMessages)
      .map(message => ({...serialize(message), ...projectReplyTiming(manager, entry), entryId:entry.id, requestId:entryRequests.get(entry.id)})) : [serialize(entry.message)]);
    const calls = page.history && new Set(messages.flatMap(message => (Array.isArray(message.content) ? message.content : [])
      .filter(block => block.type === 'toolCall').map(block => block.id)));
    const toolResults = calls && !calls.size ? [] : entries.flatMap(entry => entry.type === 'message' && entry.message.role === 'toolResult' &&
      (!calls || calls.has(entry.message.toolCallId)) ? sessionEntryToContextMessages(entry)
        .map(({toolCallId, content, isError}) => ({entryId:entry.id, toolCallId, content, isError})) : []);
    if (!preview && !before && !page.history?.after && record.liveToolResults?.size) {
      const savedCalls = new Set(toolResults.map(result => result.toolCallId));
      for (const result of record.liveToolResults.values()) {
        if ((!calls || calls.has(result.toolCallId)) && !savedCalls.has(result.toolCallId)) toolResults.push(result);
      }
    }
    const model = configuredModel(agent);
    const {name, avatar} = readSessionPreferences(manager);
    return {
      sessionId:agent.sessionId, archived:isArchived,
      queue:readQueue(record),
      reading,
      unread:readUnread(agent.sessionId),
      assistant:{name, avatar}, draft:isSessionDraft(manager),
      model:model?.id ?? null, modelProvider:model?.provider ?? null, ...sessionUsage(agent),
      unavailableModel:agent.unavailableModel ?? null,
      workspaceId:workspaceIdFor(manager.getCwd()),
      streaming:record.streaming, runId:record.runId ?? null, canSteer:!!record.canSteer, sequence:record.sequence,
      treeLeafId:manager.getLeafId?.() ?? null,
      ...(preview ? {preview:true, viewLeafId:entries.at(-1)?.id, previewAnchorId:anchorId, previewEntryId:entryId} : {}),
      toolResults, messages,
      ...(!before && !after && deliveries.length ? {promptDeliveries:deliveries} : {}),
      ...(page.history ? {history:page.history, historyUsage:before || after ? undefined : branchUsage(entries)} : {}),
    };
  };
}
