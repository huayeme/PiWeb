import fs from 'node:fs';
import path from 'node:path';
import { t } from '../../core/i18n.mjs';
import { PiChatRules as chatRules } from '../../shared/chat-rules.js';

const nameKey = name => process.platform === 'win32' ? name.toLowerCase() : name;

function branchOwnership(candidate, directory, previousNames, sourceFile) {
  if (!directory || !candidate || !sourceFile) return null;
  const file = path.resolve(candidate);
  const name = path.basename(file);
  if (file === path.resolve(sourceFile) || path.dirname(file) !== path.resolve(directory) || previousNames.has(nameKey(name))) return null;
  const info = fs.lstatSync(file, {throwIfNoEntry:false});
  if (!info?.isFile() || info.nlink !== 1) return null;
  return {file, info};
}

function removeOwnedBranch({file, info}) {
  const current = fs.lstatSync(file, {throwIfNoEntry:false});
  if (current?.isFile() && current.nlink === 1 && current.dev === info.dev &&
      current.ino === info.ino && current.birthtimeMs === info.birthtimeMs) fs.unlinkSync(file);
}

function forkBase(manager) {
  const saved = manager.getSessionName?.();
  if (saved) return saved.replace(/\s*（(?:分支|新对话)(?: \d+)?）$/, '');
  const first = manager.getBranch().find(e => e.type === 'message' && e.message.role === 'user')?.message.content;
  const text = typeof first === 'string' ? first : (first || []).filter(c => c.type === 'text').map(c => c.text).join(' ');
  return String(text || '').replace(/\s+/g, ' ').trim();
}

function forkDraft(content) {
  return {
    text:typeof content === 'string' ? content : content.filter(part => part.type === 'text').map(part => part.text).join('\n'),
    images:Array.isArray(content) ? content.filter(part => part.type === 'image').map(({data,mimeType}) => ({data,mimeType})) : [],
  };
}

export function readForkDraft(manager, entryId) {
  const entry = manager.getEntries().find(entry => entry.id === entryId);
  return entry?.type === 'message' && entry.message.role === 'user' ? forkDraft(entry.message.content) : null;
}

export function createSessionFork({tasks, host, managers, directory, archived, existingNames,
  canAutoRegenerate = (_manager, _entryId) => false, onError = _error => {}}) {
  const fail = (key, status) => { throw Object.assign(new Error(t(key)), {status}); };

  async function fork(record, load, operationId = null) {
    const assertLive = () => {
      try { host.assertLive(record); }
      catch (error) { error.status ??= 409; throw error; }
    };
    assertLive();
    const release = tasks.begin(record, 'fork');
    const check = () => {
      assertLive();
      tasks.assertPermit(record, release, 'fork');
      if (!host.isSelected(record)) fail('error.sessionChangedRefresh', 409);
    };
    let branch, sessionId, releaseReservation, published = false;
    try {
      tasks.claim(record, release, 'fork');
      const input = await load();
      check();
      if (input?.sessionId !== record.session.sessionId) fail('error.sessionChangedRefresh', 409);
      if (await archived(input.sessionId)) fail('branch.archived', 403);
      check();

      const source = record.session.sessionManager;
      const entries = source.getBranch();
      const index = entries.findIndex(e => e.id === input.entryId);
      let entry = entries[index];
      if (entry?.type !== 'message' || !['user','assistant'].includes(entry.message.role)) fail('branch.onlyMessage', 400);
      const regenerate = input.regenerate === true;
      if (regenerate) {
        if (entry.message.role !== 'assistant') fail('branch.onlyMessage', 400);
        entry = entries.slice(0, index).findLast(e => e.type === 'message' && e.message.role === 'user');
        if (!entry) fail('branch.onlyMessage', 400);
      }
      const isUser = entry.message.role === 'user';
      const target = isUser ? entry.parentId : entry.id;
      const content = isUser ? entry.message.content : '';
      const autoRegenerate = regenerate && canAutoRegenerate(source, entry.id);
      const cwd = source.getCwd();
      const file = source.getSessionFile();
      const base = (forkBase(source) || t('session.untitled')).slice(0, chatRules.sessionNameLength - 12);
      const taken = new Set(existingNames ? await existingNames(cwd).catch(() => []) : []);
      check();
      let name = base + t('branch.nameSuffix');
      for (let n = 2; taken.has(name); n++) name = base + t('branch.nameSuffixN', {n});

      const manager = target ? managers.open(file, directory, cwd) : managers.create(cwd, directory);
      const previousNames = new Set();
      if (target && directory) {
        try { for (const name of fs.readdirSync(directory)) previousNames.add(nameKey(name)); }
        catch (error) { if (error.code !== 'ENOENT') throw error; }
      }
      try {
        if (target) manager.createBranchedSession(target);
        else manager.newSession({parentSession:file});
      } finally {
        sessionId = manager.getSessionId?.();
        if (sessionId !== source.getSessionId() && target) branch = branchOwnership(manager.getSessionFile?.(), directory, previousNames, file);
      }
      if (sessionId === source.getSessionId()) fail('error.sessionInvalid', 409);
      releaseReservation = host.reserve(sessionId);
      const receipt = operationId ? {
        operationId, sourceSessionId:input.sessionId, sourceEntryId:isUser ? entry.id : null,
      } : null;
      const selected = await host.publishBranch(manager, cwd, releaseReservation, agent => {
        check();
        agent.setSessionName(name);
      }, receipt);
      if (!selected) fail('error.sessionInvalid', 409);
      published = true;
      return {
        ok:true, sessionId,
        ...(regenerate ? {autoRegenerate} : {}),
        ...forkDraft(content),
      };
    } finally {
      try {
        if (!published && branch && !host.isPublished(sessionId)) {
          try { removeOwnedBranch(branch); } catch (error) { onError(error); }
        }
      } finally {
        releaseReservation?.();
        release();
      }
    }
  }
  return Object.freeze({fork});
}
