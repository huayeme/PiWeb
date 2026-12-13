import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { renameSyncWithRetry } from '../../core/json-store.mjs';
import { t } from '../../core/i18n.mjs';
import { PiPromptRules } from '../../shared/prompt-rules.js';

const projectNames = ['AGENTS.override.md', 'AGENTS.md', 'AGENTS.MD', 'CLAUDE.md', 'CLAUDE.MD'];
const fail = (key, status = 400, values) => Object.assign(new Error(t(key, values)), {status});
const samePath = (a, b) => path.relative(a, b) === '';

function fileInfo(file) {
  try { return fs.lstatSync(file); }
  catch (error) { if (error.code !== 'ENOENT') throw error; return null; }
}

function readLocalFile(file) {
  const before = fileInfo(file);
  if (!before) return {exists:false, content:'', mode:undefined};
  if (!before.isFile() || before.isSymbolicLink()) throw fail('prompt.notEditable');
  const descriptor = fs.openSync(file, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0));
  try {
    const stat = fs.fstatSync(descriptor);
    const current = fileInfo(file);
    if (!current?.isFile() || current.dev !== stat.dev || current.ino !== stat.ino ||
        before.dev !== stat.dev || before.ino !== stat.ino) throw fail('prompt.conflict', 409);
    return {exists:true, content:fs.readFileSync(descriptor, 'utf8'), mode:stat.mode};
  } finally { fs.closeSync(descriptor); }
}

function validateDirectory(cwd, agentDir) {
  const stat = fileInfo(cwd);
  if (!stat?.isDirectory() || !samePath(cwd, fs.realpathSync(cwd)) || samePath(cwd, agentDir)) {
    throw fail('prompt.invalidWorkspace', 404);
  }
}

function checkProjectCandidates(cwd) {
  // Use Pi's candidate order so an unused lower-priority link does not block a valid file.
  for (const name of projectNames) {
    const file = path.join(cwd, name);
    const stat = fileInfo(file);
    if (stat?.isSymbolicLink()) throw fail('prompt.notEditable');
    if (!stat?.isFile()) continue;
    try { fs.accessSync(file, fs.constants.R_OK); return; }
    catch (error) { if (!['EACCES', 'EPERM', 'ENOENT'].includes(error.code)) throw error; }
  }
}

export function createPromptSettings({context, agentDir}) {
  function snapshot(cwd) {
    validateDirectory(cwd, agentDir);
    checkProjectCandidates(cwd);
    const loaded = context(cwd);
    const selected = loaded.find(entry => samePath(path.dirname(entry.path), cwd));
    const editPath = selected?.path ?? path.join(cwd, 'AGENTS.md');
    if (!projectNames.includes(path.basename(editPath))) throw fail('prompt.notEditable');
    validateDirectory(cwd, agentDir);
    const file = readLocalFile(editPath);
    const revision = createHash('sha256').update(JSON.stringify([editPath, file.exists, file.content, file.mode])).digest('hex');
    const sources = loaded.map(entry => {
      const dir = path.dirname(entry.path);
      return {path:entry.path, scope:samePath(dir, cwd) ? 'project' : samePath(dir, agentDir) ? 'agent' : 'parent'};
    });
    return {...file, editPath, revision, sources};
  }

  function read(cwd) {
    const {mode, ...result} = snapshot(cwd);
    return result;
  }

  function save(cwd, input) {
    if (input?.action !== 'save' || typeof input.revision !== 'string' || typeof input.content !== 'string' ||
        Object.keys(input).some(key => !['action', 'content', 'revision'].includes(key))) {
      throw fail('prompt.invalidPayload');
    }
    if (input.content.length > PiPromptRules.maxLength) throw fail('prompt.tooLong', 400, {max:PiPromptRules.maxLength});
    const before = snapshot(cwd);
    if (before.revision !== input.revision) throw fail('prompt.conflict', 409);
    const temporary = path.join(cwd, '.piweb-prompt-' + randomUUID() + '.tmp');
    const descriptor = fs.openSync(temporary, 'wx', before.mode ?? 0o600);
    try {
      try {
        fs.writeFileSync(descriptor, input.content, 'utf8');
        if (process.platform !== 'win32' && before.mode !== undefined) fs.fchmodSync(descriptor, before.mode);
      } finally { fs.closeSync(descriptor); }
      if (snapshot(cwd).revision !== before.revision) throw fail('prompt.conflict', 409);
      if (before.exists) renameSyncWithRetry(temporary, before.editPath);
      else {
        try { fs.linkSync(temporary, before.editPath); }
        catch (error) { if (error.code === 'EEXIST') throw fail('prompt.conflict', 409); throw error; }
      }
    } finally { fs.rmSync(temporary, {force:true}); }
    return {ok:true, ...read(cwd)};
  }

  return Object.freeze({read, save});
}
