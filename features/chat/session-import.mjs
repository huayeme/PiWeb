import {randomUUID} from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import {tmpdir} from 'node:os';
import {saveUploadBody} from '../../core/upload-body.mjs';
import {t} from '../../core/i18n.mjs';

const entryId = /^[\w-]{1,128}$/u;
const invalid = () => Object.assign(new Error(t('session.importInvalid')), {status:400});
const nativeTypes = new Set(['message', 'thinking_level_change', 'model_change', 'compaction', 'branch_summary',
  'custom', 'custom_message', 'context_edit', 'label', 'session_info', 'usage', 'session_cost', 'model_usage', 'agent_state']);

function transcript(input, cwd, id) {
  let rows;
  try { rows = input.replace(/^\uFEFF/u, '').split(/\r?\n/u).filter(line => line.trim()).map(line => JSON.parse(line)); }
  catch { throw invalid(); }
  const [header, ...entries] = rows;
  if (header?.type !== 'session' || ![1, 2, 3].includes(header.version ?? 1) ||
      !entries.some(entry => entry?.type === 'message' && ['user','assistant'].includes(entry.message?.role))) throw invalid();
  const ids = new Set();
  for (const entry of entries) {
    if (!nativeTypes.has(entry?.type)) throw invalid();
    if (entry.type === 'message' && (!entry.message || typeof entry.message.role !== 'string')) throw invalid();
    if ((header.version ?? 1) >= 2) {
      if (typeof entry.id !== 'string' || !entryId.test(entry.id) || ids.has(entry.id) ||
          (entry.parentId != null && !ids.has(entry.parentId))) throw invalid();
      ids.add(entry.id);
    }
  }
  const stamp = new Date().toISOString();
  return [{type:'session', version:header.version ?? 1, id, timestamp:stamp, cwd}, ...entries]
    .map(entry => JSON.stringify(entry)).join('\n') + '\n';
}

export function createSessionImport({directory, markFile}) {
  return async function importSession(req, cwd, validate) {
    const temporary = await fs.mkdtemp(path.join(tmpdir(), 'piweb-session-import-'));
    const input = path.join(temporary, 'source.jsonl');
    try {
      await saveUploadBody(req, input, {beforeCommit:validate});
      const id = randomUUID();
      const content = transcript(await fs.readFile(input, 'utf8'), cwd, id);
      await fs.mkdir(directory, {recursive:true});
      const output = path.join(directory, id + '.jsonl');
      const staged = path.join(directory, id + '.import');
      await fs.writeFile(staged, content, {flag:'wx', mode:0o600});
      try {
        validate();
        await fs.rename(staged, output);
      } finally { await fs.rm(staged, {force:true}); }
      markFile(output);
      return {ok:true, sessionId:id};
    } finally { await fs.rm(temporary, {recursive:true, force:true}); }
  };
}
