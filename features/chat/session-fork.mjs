import fs from 'node:fs';
import path from 'node:path';
import { t } from '../../core/i18n.mjs';
import { branchTitlePatterns } from '../../shared/i18n.js';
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
  if (saved) return saved.replace(branchTitlePatterns.inheritedSuffix, '');
  const first = (manager.getEntries?.() ?? manager.getBranch())
    .find(e => e.type === 'message' && e.message.role === 'user')?.message.content;
  const text = typeof first === 'string' ? first : (first || []).filter(c => c.type === 'text').map(c => c.text).join(' ');
  return String(text || '').replace(/\s+/g, ' ').trim();
}

function forkDraft(content) {
  return {
    text:typeof content === 'string' ? content : content.filter(part => part.type === 'text').map(part => part.text).join('\n'),
    images:Array.isArray(content) ? content.filter(part => part.type === 'image').map(({data,mimeType}) => ({data,mimeType})) : [],
  };
}

export function createSessionFork({tasks, host, managers, directory, archived, existingNames,
  onError = _error => {}}) {
  const fail = (key, status) => { throw Object.assign(new Error(t(key)), {status}); };
  const reservedNames = new Map();

  async function fork(record, load) {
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
    let branch, sessionId, releaseReservation, releaseName, published = false;
    try {
      tasks.claim(record, release, 'fork');
      const input = await load();
      check();
      if (input?.regenerate === true) fail('error.legacyPromptRoute', 400);
      if (input?.sessionId !== record.session.sessionId) fail('error.sessionChangedRefresh', 409);
      if (await archived(input.sessionId)) fail('branch.archived', 403);
      check();

      const source = record.session.sessionManager;
      const previewLeaf = input.viewLeafId;
      if (previewLeaf != null && (typeof previewLeaf !== 'string' || !source.getEntry(previewLeaf))) fail('tree.changed', 409);
      const entry = source.getBranch(previewLeaf ?? undefined).find(e => e.id === input.entryId);
      if (entry?.type !== 'message' || !['user','assistant'].includes(entry.message.role)) fail('branch.onlyMessage', 400);
      const isUser = entry.message.role === 'user';
      const target = isUser ? entry.parentId : entry.id;
      const content = isUser ? entry.message.content : '';
      const cwd = source.getCwd();
      const file = source.getSessionFile();
      const base = forkBase(source) || t('session.untitled');
      const taken = new Set(await existingNames?.(cwd));
      check();
      const reserved = reservedNames.get(cwd) ?? new Set();
      reservedNames.set(cwd, reserved);
      const nameWithSuffix = suffix => base.slice(0, chatRules.sessionNameLength - suffix.length).trimEnd().toWellFormed() + suffix;
      let name = nameWithSuffix(t('branch.nameSuffix'));
      for (let n = 2; taken.has(name) || reserved.has(name); n++) name = nameWithSuffix(t('branch.nameSuffixN', {n}));
      reserved.add(name);
      releaseName = () => {
        reserved.delete(name);
        if (!reserved.size) reservedNames.delete(cwd);
      };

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
      record.session.inheritPreferences?.(manager);
      releaseReservation = host.reserve(sessionId);
      const selected = await host.publishBranch(manager, cwd, releaseReservation, agent => {
        check();
        agent.setSessionName(name);
      });
      if (!selected) fail('error.sessionInvalid', 409);
      published = true;
      return {ok:true, sessionId, ...forkDraft(content)};
    } finally {
      try {
        if (!published && branch && !host.isPublished(sessionId)) {
          try { removeOwnedBranch(branch); } catch (error) { onError(error); }
        }
      } finally {
        releaseReservation?.();
        releaseName?.();
        release();
      }
    }
  }
  return Object.freeze({fork});
}
