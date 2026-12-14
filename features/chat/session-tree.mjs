import { t } from '../../core/i18n.mjs';

const failure = (key, status = 409) => Object.assign(new Error(t(key)), {status});
const validEntryId = id => typeof id === 'string' && /^[\w-]{1,80}$/.test(id);
const supportedImage = block => block?.type === 'image' && typeof block.data === 'string' &&
  typeof block.mimeType === 'string' && /^image\/(png|jpeg|gif|webp)$/i.test(block.mimeType);
const textOf = content => typeof content === 'string' ? content : (Array.isArray(content) ? content : [])
  .filter(block => block?.type === 'text' && typeof block.text === 'string').map(block => block.text).join('\n');

function visible(entry) {
  if (entry.type === 'message') return entry.message.role !== 'system';
  return entry.type === 'compaction' || entry.type === 'branch_summary' ||
    (entry.type === 'custom_message' && entry.display === true);
}

function roleOf(entry) {
  return entry.type === 'message' ? entry.message.role : entry.type;
}

function entryText(entry) {
  if (entry.type === 'compaction') return t('tree.compaction');
  if (entry.type === 'branch_summary') return entry.summary || t('tree.branchSummary');
  if (entry.type === 'custom_message') return textOf(entry.content);
  const {role, content, toolName, command, stopReason} = entry.message;
  if (role === 'toolResult') return toolName || t('tree.tool');
  if (role === 'bashExecution') return command || t('tree.tool');
  return textOf(content) || t(role === 'user' ? 'tree.imageOrAttachment' : stopReason === 'aborted' ? 'tree.aborted' : 'tree.record');
}

function userMaterial(content) {
  const images = Array.isArray(content) ? content.filter(supportedImage).map(({data, mimeType}) => ({type:'image', data, mimeType})) : [];
  return {text:textOf(content), images};
}

export function previewBranch(manager, entryId, pinnedLeafId = null) {
  if (!validEntryId(entryId) || !manager.getEntry(entryId)) throw failure('tree.invalidNode', 404);
  if (pinnedLeafId !== null) {
    if (!validEntryId(pinnedLeafId) || !manager.getEntry(pinnedLeafId)) throw failure('tree.invalidNode', 404);
    const path = manager.getBranch(pinnedLeafId);
    if (!path.some(entry => entry.id === entryId)) throw failure('tree.changed');
    return path;
  }
  const active = new Set(manager.getBranch().map(entry => entry.id));
  const children = Map.groupBy(manager.getEntries(), entry => entry.parentId);
  let leaf = manager.getEntry(entryId);
  while (children.has(leaf.id)) {
    const next = children.get(leaf.id);
    leaf = next.find(entry => active.has(entry.id)) ?? next.at(-1);
  }
  return manager.getBranch(leaf.id);
}

export function projectSessionTree(manager, query = '') {
  const entries = manager.getEntries();
  const needle = query.trim().slice(0, 160).toLocaleLowerCase();
  const leafId = manager.getLeafId();
  const active = new Set(manager.getBranch().map(entry => entry.id));
  const visibleParents = new Map();
  const rows = [];
  for (const entry of entries) {
    const parent = visibleParents.get(entry.parentId) ?? null;
    const shown = visible(entry);
    visibleParents.set(entry.id, shown ? entry.id : parent);
    if (!shown) continue;
    const text = entryText(entry).replace(/\s+/g, ' ').trim();
    rows.push({id:entry.id, parent, role:roleOf(entry), active:active.has(entry.id),
      text:text.slice(0, 200), ...(needle ? {match:text.toLocaleLowerCase().includes(needle)} : {})});
  }
  const currentId = visibleParents.get(leafId) ?? null;
  return {leafId, currentId, nodes:rows};
}

export function createSessionTree({tasks, host, archived, emit}) {
  function assertSelected(record, sessionId) {
    host.assertLive(record);
    if (!sessionId || sessionId !== record.session.sessionId || !host.isSelected(record)) throw failure('error.sessionChangedRefresh');
  }

  function target(record, input) {
    assertSelected(record, input?.sessionId);
    const manager = record.session.sessionManager;
    if (!Object.hasOwn(input, 'leafId') || input.leafId !== manager.getLeafId()) throw failure('tree.changed');
    const entry = validEntryId(input.entryId) ? manager.getEntry(input.entryId) : null;
    if (!entry || !visible(entry)) throw failure('tree.invalidNode', 404);
    return entry;
  }

  async function read(record, sessionId, query) {
    assertSelected(record, sessionId);
    const locked = await archived(sessionId);
    assertSelected(record, sessionId);
    return {sessionId, archived:locked, busy:tasks.busy(record), ...projectSessionTree(record.session.sessionManager, query)};
  }

  async function apply(record, entry) {
    const {session} = record;
    const previous = session.sessionManager.getLeafId();
    try {
      const result = await session.navigateTree(entry.id);
      if (result.cancelled) throw failure('tree.cancelled');
      return result;
    } finally {
      if (session.sessionManager.getLeafId() !== previous) {
        if (!session.runActive) record.liveToolResults?.clear();
        emit(record, {kind:'reset', reason:'tree-navigation'});
      }
    }
  }

  async function navigate(record, load) {
    const input = await load();
    const entry = target(record, input);
    const release = tasks.begin(record, 'tree');
    try {
      if (await archived(input.sessionId)) throw failure('error.archivedReadOnlyUnarchive', 403);
      target(record, input);
      const result = await apply(record, entry);
      assertSelected(record, input.sessionId);
      if (result.interrupted) throw failure('tree.cancelled');
      if (roleOf(entry) !== 'user') return {ok:true};
      return {ok:true, draft:userMaterial(entry.message.content)};
    } finally { release(); }
  }

  function prepareRetry(record, input) {
    const answer = target(record, input);
    if (roleOf(answer) !== 'assistant') throw failure('tree.onlyAnswer', 400);
    const branch = record.session.sessionManager.getBranch(answer.id);
    const index = branch.findLastIndex(entry => roleOf(entry) === 'user');
    if (index < 0) throw failure('tree.noPrompt', 400);
    const user = branch[index];
    const content = user.message.content;
    const images = Array.isArray(content) ? content.filter(part => part?.type === 'image')
      .map(({data, mimeType}) => ({type:'image', data, mimeType})) : [];
    const text = textOf(content);
    if (!text.trim() && !images.length) throw failure('error.emptyMessage', 400);
    return {parentId:user.parentId, text, images, extension:false};
  }

  function selectPromptBranch(record, leafId, requireLeaf) {
    const {session} = record;
    const manager = session.sessionManager;
    if (requireLeaf && (!validEntryId(leafId) || !manager.getEntry(leafId) ||
        manager.getEntries().some(entry => entry.parentId === leafId))) throw failure('tree.changed');
    if (manager.getLeafId() === leafId) return;
    session.selectPromptBranch(leafId);
    record.liveToolResults?.clear();
    emit(record, {kind:'reset', reason:'tree-navigation'});
  }

  function prepareEdit(record, entryId) {
    const manager = record.session.sessionManager;
    const entry = validEntryId(entryId) ? manager.getEntry(entryId) : null;
    if (!entry || roleOf(entry) !== 'user') throw failure('tree.invalidNode', 404);
    const originalLeaf = manager.getLeafId();
    const originalCount = manager.getEntryCount?.() ?? manager.getEntries().length;
    selectPromptBranch(record, entry.parentId, false);
    return () => {
      const submitted = manager.getEntries().slice(originalCount).some(item => roleOf(item) === 'user');
      if (!submitted) selectPromptBranch(record, originalLeaf, false);
    };
  }

  return {read, navigate, prepareRetry, selectPromptBranch, prepareEdit};
}
