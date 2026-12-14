import {randomUUID} from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import {t} from '../../core/i18n.mjs';

const entryId = /^[\w-]{1,128}$/u;
const invalid = () => Object.assign(new Error(t('session.importInvalid')), {status:400});
const nativeTypes = new Set(['message', 'thinking_level_change', 'model_change', 'compaction', 'branch_summary',
  'custom', 'custom_message', 'context_edit', 'label', 'session_info', 'usage', 'session_cost', 'model_usage', 'agent_state']);
const maxEntryBytes = 128 * 1024 * 1024;

async function* lines(stream) {
  let parts = [], size = 0;
  function append(part) {
    if (!part.length) return;
    size += part.length;
    if (size > maxEntryBytes) throw Object.assign(new Error(t('session.importEntryTooLarge')), {status:413});
    parts.push(part);
  }
  function take() {
    const line = (parts.length === 1 ? parts[0] : Buffer.concat(parts, size)).toString('utf8').replace(/\r$/u, '');
    parts = [];
    size = 0;
    return line;
  }
  for await (const chunk of stream) {
    let start = 0, end;
    while ((end = chunk.indexOf(10, start)) !== -1) {
      append(chunk.subarray(start, end));
      yield take();
      start = end + 1;
    }
    append(chunk.subarray(start));
  }
  if (size) yield take();
}

async function writeTranscript(stream, file, cwd, id) {
  const ids = new Set();
  let version, hasConversation = false;
  for await (const raw of lines(stream)) {
    const line = version === undefined ? raw.replace(/^\uFEFF/u, '') : raw;
    if (!line.trim()) continue;
    let entry;
    try { entry = JSON.parse(line); }
    catch { throw invalid(); }
    if (version === undefined) {
      if (entry?.type !== 'session' || ![1, 2, 3].includes(entry.version ?? 1)) throw invalid();
      version = entry.version ?? 1;
      await file.writeFile(JSON.stringify({type:'session', version, id, timestamp:new Date().toISOString(), cwd}) + '\n');
      continue;
    }
    if (!nativeTypes.has(entry?.type)) throw invalid();
    if (entry.type === 'message' && (!entry.message || typeof entry.message.role !== 'string')) throw invalid();
    if (entry.type === 'message' && ['user','assistant'].includes(entry.message.role)) hasConversation = true;
    if (version >= 2) {
      if (typeof entry.id !== 'string' || !entryId.test(entry.id) || ids.has(entry.id) ||
          (entry.parentId != null && !ids.has(entry.parentId))) throw invalid();
      ids.add(entry.id);
    }
    await file.writeFile(line + '\n');
  }
  if (!hasConversation) throw invalid();
}

export function createSessionImport({directory, markFile}) {
  return async function importSession(req, cwd, validate) {
    const id = randomUUID();
    const output = path.join(directory, id + '.jsonl');
    const staged = path.join(directory, id + '.import');
    let created = false;
    try {
      await fs.mkdir(directory, {recursive:true});
      const file = await fs.open(staged, 'wx', 0o600);
      created = true;
      try { await writeTranscript(req.iterator({destroyOnReturn:false}), file, cwd, id); }
      finally { await file.close(); }
      validate();
      await fs.rename(staged, output);
      markFile(output);
      return {ok:true, sessionId:id};
    } catch (error) {
      req.resume();
      throw error;
    } finally { if (created) await fs.rm(staged, {force:true}); }
  };
}
