import fs from 'node:fs';
import path from 'node:path';
import { t } from '../../core/i18n.mjs';
import { PiChatRules as chatRules } from '../../shared/chat-rules.js';
import { readSessionIdentity, sessionIdentityType } from './session-identity.mjs';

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

export function createSessionFork({tasks, host, managers, directory, create, archived, existingNames, discard = async agent => {
  try { await agent.shutdownExtensions?.('quit'); }
  finally { agent.dispose?.(); }
}, onError = () => {}}) {
  const fail = (key, status) => { throw Object.assign(new Error(t(key)), {status}); };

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
    let agent, branch, sessionId, releaseReservation, published = false;
    try {
      tasks.claim(record, release, 'fork');
      const input = await load();
      check();
      if (input?.sessionId !== record.session.sessionId) fail('error.sessionChangedRefresh', 409);
      if (await archived(input.sessionId)) fail('branch.archived', 403);
      check();

      const source = record.session.sessionManager;
      const entry = source.getBranch().find(e => e.id === input.entryId);
      if (entry?.type !== 'message' || !['user','assistant'].includes(entry.message.role)) {
        fail('branch.onlyMessage', 400);
      }
      const isUser = entry.message.role === 'user';
      const target = isUser ? entry.parentId : entry.id;
      const content = isUser ? entry.message.content : '';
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
        if (sessionId !== source.getSessionId()) {
          releaseReservation = host.reserve?.(sessionId);
          if (target) branch = branchOwnership(manager.getSessionFile?.(), directory, previousNames, file);
        }
      }
      const identity = readSessionIdentity(source);
      if (Object.keys(identity).length) manager.appendCustomEntry(sessionIdentityType, identity);
      agent = await create(manager, cwd);
      check();
      agent.setSessionName(name);
      host.publish(agent);
      published = true;
      sessionId = agent.sessionId;
      return {
        ok:true, sessionId,
        text: typeof content === 'string' ? content : content.filter(c => c.type === 'text').map(c => c.text).join('\n'),
        images: Array.isArray(content) ? content.filter(c => c.type === 'image').map(({data,mimeType}) => ({data,mimeType})) : [],
      };
    } finally {
      try {
        if (!published && !host.isPublished?.(sessionId)) {
          if (agent) await discard(agent).catch(onError);
          if (branch && !host.isPublished?.(sessionId)) {
            try { removeOwnedBranch(branch); } catch (error) { onError(error); }
          }
        }
      } finally {
        releaseReservation?.();
        release();
      }
    }
  }
  return Object.freeze({fork});
}
