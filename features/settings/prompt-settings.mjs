import { t } from '../../core/i18n.mjs';
import { renameSyncWithRetry } from '../../core/json-store.mjs';
import fs from 'node:fs';
import path from 'node:path';
import {createHash, randomUUID} from 'node:crypto';
import { PiPromptRules } from '../../shared/prompt-rules.js';
const {maxLength} = PiPromptRules;
const fail = (message, status=400) => Object.assign(new Error(message), {status});

export function createPromptSettings({context, allowedDirs, currentDir, promptPreferences}) {
  function workspace(dir, scope) {
    const selected = dir ?? currentDir();
    const globalFallback = scope === 'system' && selected === currentDir();
    if (typeof selected !== 'string' || (!globalFallback && !allowedDirs().includes(selected))) throw fail(t('prompt.noWorkspace'), 404);
    try {
      if (!fs.statSync(selected).isDirectory()) throw fail(t('prompt.noWorkspace'), 404);
    } catch (error) { if (error.code === 'ENOENT') throw fail(t('prompt.noWorkspace'), 404); throw error; }
    return path.resolve(selected);
  }
  function snapshot(scope, dir) {
    if (!['system', 'project'].includes(scope)) throw fail(t('prompt.invalidScope'));
    const cwd = workspace(dir, scope);
    const preferences = promptPreferences(cwd);
    const loaded = context(cwd, preferences);

    const project = loaded.contextFiles.find(file => path.resolve(path.dirname(file.path)) === cwd);
    const file = scope === 'system' ? loaded.systemFile : project?.path || path.join(cwd, 'AGENTS.md');
    let content = '', exists = false, mode;
    try {
      const stat = fs.lstatSync(file);
      if (stat.isSymbolicLink() || !stat.isFile()) throw fail(t('prompt.notEditable'));
      mode = stat.mode;
      content = fs.readFileSync(file, 'utf8'); exists = true;
    } catch (error) { if (error.code !== 'ENOENT') throw error; }
    const revision = createHash('sha256').update(JSON.stringify([file, exists, content])).digest('hex');
    const sources = [{kind:'system', path:loaded.sources.system || null},
      ...(loaded.sources.append ? [{kind:'append', path:loaded.sources.append}] : []),
      ...loaded.contextFiles.map(entry => ({kind:'project', path:entry.path}))];
    return {scope, dir:cwd, content, exists, revision, ...preferences, sources, file, mode};
  }
  const publicSnapshot = value => {
    const {file, mode, ...data} = value;
    return {...data, editPath:file};
  };
  function read(scope, dir) { return publicSnapshot(snapshot(scope, dir)); }
  function save(input) {
    if (!input || typeof input !== 'object' || Array.isArray(input)) throw fail(t('prompt.invalidPayload'));
    if (!['save', 'reset'].includes(input.action)) throw fail(t('error.unsupportedAction'));
    if (input.action === 'reset' && input.scope !== 'system') throw fail(t('prompt.resetSystemOnly'));
    if (input.action === 'save' && (typeof input.content !== 'string' || input.content.length > maxLength))
      throw fail(t('prompt.tooLong', { max: maxLength }));
    const before = snapshot(input.scope, input.dir);
    if (input.revision !== before.revision) throw fail(t('prompt.conflict'), 409);

    if (input.action === 'reset') {
      if (before.exists) fs.unlinkSync(before.file);
    } else {
      const parent = path.dirname(before.file);
      fs.mkdirSync(parent, {recursive:true});
      const temporary = path.join(parent, '.'+path.basename(before.file)+'.'+randomUUID()+'.tmp');
      const descriptor = fs.openSync(temporary, 'wx', before.mode ?? 0o600);
      try {
        try {
          fs.writeFileSync(descriptor, input.content, 'utf8');
          if (process.platform !== 'win32' && before.mode !== undefined) fs.fchmodSync(descriptor, before.mode);
        } finally { fs.closeSync(descriptor); }
        renameSyncWithRetry(temporary, before.file);
      } finally { try { fs.unlinkSync(temporary); } catch (error) { if (error.code !== 'ENOENT') throw error; } }
    }
    return {ok:true, ...read(before.scope, before.dir)};
  }
  return Object.freeze({read, save});
}
