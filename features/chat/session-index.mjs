import fs from 'node:fs/promises';
import { createReadStream, watch } from 'node:fs';
import { createInterface } from 'node:readline';
import path from 'node:path';
import { writeJsonFileAtomicAsync } from '../../core/json-store.mjs';
import {fileStatSignature} from '../../core/instance-paths.mjs';

const cacheVersion = 4;

export function createSessionIndex(directory, cacheFile = null, {
  onError = _error => {}, resolveWorkspace = path.resolve, defaultWorkspace = '',
  watchDir = watch, now = Date.now, rescanMs = 60_000, unmonitoredMs = 1000,
} = {}) {
  const cache = new Map();
  const dirtyFiles = new Set();
  let pending = null, restored, snapshot, watcher, closed = false;
  let fullScan = true, nextScanAt = 0, remap = true, diskDirty = false, saving = null, nextSaveAt = 0;

  const resolveCwd = (cwd, fallback = defaultWorkspace) => {
    const target = typeof cwd === 'string' && cwd ? cwd : fallback;
    return target ? resolveWorkspace(target) : '';
  };
  function workspaceLookup(fallback = defaultWorkspace) {
    const resolved = new Map();
    return cwd => {
      if (!resolved.has(cwd)) resolved.set(cwd, resolveCwd(cwd, fallback));
      return resolved.get(cwd);
    };
  }

  async function summarize(file, stats) {
    let header = null, name, firstMessage, messageCount = 0, lastConversationAt = 0, reliable = true;
    const input = createReadStream(file, {encoding:'utf8'});
    const lines = createInterface({input, crlfDelay:Infinity});
    try {
      for await (const raw of lines) {
        const line = header ? raw : raw.replace(/^\uFEFF/, '');
        if (!line.trim()) continue;
        let entry;
        try { entry = JSON.parse(line); }
        catch {
          if (!header) return null;
          reliable = false;
          continue;
        }
        if (!header) {
          if (entry?.type !== 'session' || typeof entry.id !== 'string') return null;
          header = entry;
          continue;
        }
        if (typeof entry?.type !== 'string') reliable = false;
        if (entry?.type === 'session_info') {
          name = typeof entry.name === 'string' ? entry.name.trim() || undefined : undefined;
        }
        if (entry?.type !== 'message') continue;
        messageCount++;
        const {role, content, timestamp} = entry.message ?? {};
        if (typeof role !== 'string') reliable = false;
        if (role !== 'user' && role !== 'assistant') continue;
        const date = Number.isFinite(timestamp) ? timestamp : Date.parse(entry.timestamp);
        if (Number.isFinite(date) && date > 0) lastConversationAt = Math.max(lastConversationAt, date);
        else reliable = false;
        if (firstMessage === undefined && role === 'user') {
          firstMessage = (typeof content === 'string' ? content :
            (Array.isArray(content) ? content.filter(part => part?.type === 'text').map(part => part.text).join(' ') : '')).slice(0,120);
        }
      }
    } finally { lines.close(); input.destroy(); }
    if (!header) return null;
    return {path:file,id:header.id,cwd:typeof header.cwd==='string'?header.cwd:'',name,
      firstMessage:firstMessage ?? '',messageCount,lastConversationAt:reliable ? lastConversationAt : null,
      modified:new Date(stats.mtimeMs)};
  }

  async function restore() {
    if (!cacheFile) return;
    try {
      const saved = JSON.parse(await fs.readFile(cacheFile, 'utf8'));
      if (saved?.version !== cacheVersion || !saved.files) return;
      for (const [name, entry] of Object.entries(saved.files)) {
        if (!entry?.signature || !entry.info) continue;
        cache.set(name, {signature: entry.signature, info: {...entry.info, modified: new Date(entry.info.modified)}});
      }
    } catch (error) {
      if (error?.code !== 'ENOENT') onError?.(error);
    }
  }
  async function save() {
    const files = Object.fromEntries([...cache].filter(([,entry])=>entry.info).map(([name,entry])=>[name,{signature:entry.signature,info:entry.info}]));
    await writeJsonFileAtomicAsync(cacheFile, {version:cacheVersion, files});
  }

  function startWatcher() {
    if (watcher || closed) return;
    try {
      watcher = watchDir(directory, {persistent:false}, (_event, filename) => {
        if (!filename) fullScan = true;
        else if (filename.endsWith('.jsonl')) dirtyFiles.add(filename);
      });
      watcher.on('error', error => {
        watcher?.close();
        watcher = null;
        fullScan = true;
        if (!['ENOENT','ENOSPC','EPERM','EACCES'].includes(error.code)) onError?.(error);
      });
    } catch (error) {
      if (!['ENOENT','ENOSPC','EPERM','EACCES'].includes(error.code)) onError?.(error);
    }
  }

  function queueSave() {
    if (!cacheFile || !diskDirty || saving || now() < nextSaveAt) return;
    diskDirty = false;
    nextSaveAt = now() + 3000;
    saving = save().catch(error => { diskDirty = true; onError?.(error); }).finally(() => { saving = null; });
    return saving;
  }

  function projectSnapshot() {
    const all = [], ids = new Map(), workspaces = new Map();
    const workspaceFor = workspaceLookup();
    const entries = [...cache.values()].filter(entry => entry.info)
      .sort((left,right) => right.info.modified - left.info.modified);
    for (const {info, signature} of entries) {
      const item = Object.freeze({...info, signature, cwd:workspaceFor(info.cwd)});
      all.push(item);
      if (!ids.has(info.id)) ids.set(info.id, item);
      if (!workspaces.has(item.cwd)) workspaces.set(item.cwd, []);
      workspaces.get(item.cwd).push(item);
    }
    return {all, ids, workspaces};
  }

  async function scan() {
    restored ??= restore();
    await restored;
    startWatcher();
    const rescan = fullScan || now() >= nextScanAt;
    const changes = [...dirtyFiles];
    dirtyFiles.clear();
    fullScan = false;
    let names = changes;
    if (rescan) {
      try {
        names = (await fs.readdir(directory)).filter(name => name.endsWith('.jsonl'));
      } catch (error) {
        if (error.code !== 'ENOENT') { fullScan = true; throw error; }
        names = [];
      }
      const present = new Set(names);
      for (const name of cache.keys()) {
        if (!present.has(name) && cache.delete(name)) diskDirty = true;
      }
      nextScanAt = now() + (watcher ? rescanMs : unmonitoredMs);
    }
    let cursor = 0;
    await Promise.all(Array.from({length:Math.min(10,names.length)},async()=>{
      while (cursor < names.length) {
        const name = names[cursor++], file = path.join(directory,name);
        try {
          const stats = await fs.stat(file), signature = fileStatSignature(stats), saved = cache.get(name);
          if (saved?.signature === signature && Object.hasOwn(saved, 'info')) continue;
          const info = await summarize(file,stats);
          if (fileStatSignature(await fs.stat(file)) === signature) {
            cache.set(name,{signature,info});
            if (info || saved?.info) diskDirty = true;
          } else dirtyFiles.add(name);
        } catch (error) {
          if (cache.delete(name)) diskDirty = true;
          if (!['ENOENT','EACCES','EPERM','EISDIR'].includes(error.code)) {
            dirtyFiles.add(name);
            throw error;
          }
        }
      }
    }));
    const initial = !snapshot;
    if (initial || remap || rescan || changes.length) {
      snapshot = projectSnapshot();
      remap = false;
    }
    const write = queueSave();
    if (initial) await write;
    return snapshot;
  }

  function readSnapshot() {
    if (!pending) pending = scan().finally(() => { pending = null; });
    return pending;
  }

  function markFile(file) {
    if (!file || path.relative(directory, path.dirname(file)) !== '') return;
    const name = path.basename(file);
    if (name.endsWith('.jsonl')) dirtyFiles.add(name);
  }

  async function find(id, preferredFile = null) {
    if (typeof id !== 'string' || !id) return null;
    async function header(name) {
      const file = path.join(directory, name);
      const input = createReadStream(file, {encoding:'utf8'});
      const lines = createInterface({input, crlfDelay:Infinity});
      try {
        for await (const line of lines) {
          if (!line.trim()) continue;
          const entry = JSON.parse(line);
          return entry?.type === 'session' && entry.id === id
            ? {id, path:file, cwd:resolveCwd(entry.cwd)} : null;
        }
        return null;
      } catch (error) {
        if (error instanceof SyntaxError || ['ENOENT','EACCES','EPERM','EISDIR'].includes(error.code)) return null;
        throw error;
      } finally { lines.close(); input.destroy(); }
    }

    const tried = new Set();
    if (preferredFile && path.relative(directory, path.dirname(preferredFile)) === '') {
      const name = path.basename(preferredFile);
      tried.add(name);
      const target = await header(name);
      if (target) return target;
    }
    const indexed = snapshot?.ids.get(id);
    if (indexed && !tried.has(path.basename(indexed.path))) {
      const name = path.basename(indexed.path);
      tried.add(name);
      const target = await header(name);
      if (target) return target;
    }

    const names = await fs.readdir(directory).catch(e=>{if(e.code==='ENOENT')return [];throw e;});
    for (const name of names) if (!tried.has(name) && (name.endsWith(`_${id}.jsonl`) || name === `${id}.jsonl`)) {
      const target = await header(name);
      if (target) return target;
    }
    return null;
  }
  async function readHeader(name, file, stats) {
    const signature = fileStatSignature(stats), saved = cache.get(name);
    if (saved?.signature === signature) {
      if (saved.info) return { id: saved.info.id, cwd: saved.info.cwd };
      if (saved.header) return saved.header;
    }
    const input = createReadStream(file, {encoding:'utf8'});
    const lines = createInterface({input, crlfDelay:Infinity});
    let entry = null;
    try {
      for await (const line of lines) {
        const parsed = JSON.parse(line);
        if (parsed?.type === 'session' && typeof parsed.id === 'string') entry = parsed;
        break;
      }
    } catch (error) {
      if (!(error instanceof SyntaxError) && !['ENOENT','EACCES','EPERM','EISDIR'].includes(error.code)) throw error;
    } finally { lines.close(); input.destroy(); }
    return entry;
  }

  async function latest(cwd, archived = new Set()) {
    const current = resolveCwd(cwd);
    if (snapshot) {
      const items = (await readSnapshot()).workspaces.get(current) ?? [];
      const item = items.find(session => !archived.has(session.id));
      return item ? {path:item.path, id:item.id, cwd:item.cwd, modified:item.modified.getTime()} : null;
    }
    const workspaceFor = workspaceLookup(defaultWorkspace || current);
    const names = (await fs.readdir(directory).catch(e=>{if(e.code==='ENOENT')return [];throw e;})).filter(n=>n.endsWith('.jsonl'));
    let best = null, cursor = 0;
    await Promise.all(Array.from({length:Math.min(10,names.length)},async()=>{
      while (cursor < names.length) {
        const name = names[cursor++], file = path.join(directory, name);
        try {
          const stats = await fs.stat(file);
          if (best && stats.mtimeMs <= best.modified) continue;
          const entry = await readHeader(name, file, stats);
          if (!entry || archived.has(entry.id)) continue;
          if (workspaceFor(entry.cwd) !== current) continue;
          if (!best || stats.mtimeMs > best.modified) best = {path:file, id:entry.id, cwd:current, modified:stats.mtimeMs};
        } catch (error) {
          if (!['ENOENT','EACCES','EPERM','EISDIR'].includes(error.code)) throw error;
        }
      }
    }));
    return best;
  }
  return {
    find,
    latest,
    markFile,
    remapWorkspaces() { remap = true; },
    async list(cwd) {
      const index = await readSnapshot();
      return cwd === undefined ? index.all : index.workspaces.get(resolveCwd(cwd)) ?? [];
    },
    async close() {
      closed = true;
      watcher?.close();
      watcher = null;
      await pending?.catch(() => {});
      await saving;
      if (diskDirty && cacheFile) {
        try { await save(); }
        catch (error) { onError?.(error); }
      }
    },
  };
}
