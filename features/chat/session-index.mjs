import fs from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import { createInterface } from 'node:readline';
import path from 'node:path';
import { writeJsonFileAtomicAsync } from '../../core/json-store.mjs';

const stamp = s => `${s.dev}:${s.ino}:${s.size}:${s.mtimeMs}:${s.ctimeMs}`;

export function createSessionIndex(directory, cacheFile = null, { onError, resolveWorkspace = path.resolve, defaultWorkspace = '' } = {}) {
  const cache = new Map();
  let pending = null, restored = false;
  const MESSAGE = Buffer.from('"type":"message"'), INFO = Buffer.from('"type":"session_info"'), USER = Buffer.from('"role":"user"');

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

  const tagged = (line, tag, limit = 48) => line.subarray(0, Math.min(limit, line.length)).indexOf(tag) !== -1;
  async function summarize(file, stats) {
    let header = null, name, firstMessage = '', messageCount = 0, carry = null;
    const input = createReadStream(file);
    try {
      for await (const chunk of input) {
        const data = carry ? Buffer.concat([carry, chunk]) : chunk;
        let pos = 0, newline;
        while ((newline = data.indexOf(10, pos)) !== -1) {
          const line = data.subarray(pos, newline);
          pos = newline + 1;
          if (!line.length) continue;
          if (!header) {
            let entry;
            try { entry = JSON.parse(line.toString()); } catch { return null; }
            if (entry?.type !== 'session' || typeof entry.id !== 'string') return null;
            header = entry; continue;
          }
          if (tagged(line, INFO)) {
            try { name = JSON.parse(line.toString()).name?.trim() || undefined; } catch {}
            continue;
          }
          if (!tagged(line, MESSAGE)) continue;
          messageCount++;
          if (!firstMessage && tagged(line, USER, 400)) {
            try {
              const content = JSON.parse(line.toString()).message?.content;
              firstMessage = (typeof content === 'string' ? content :
                (Array.isArray(content) ? content.filter(c=>c.type==='text').map(c=>c.text).join(' ') : '')).slice(0,120);
            } catch {}
          }
        }
        carry = data.subarray(pos);
      }
    } finally { input.destroy(); }
    if (!header) return null;
    return {path:file,id:header.id,cwd:typeof header.cwd==='string'?header.cwd:'',name,
      firstMessage:firstMessage || '',messageCount,
      modified:new Date(stats.mtimeMs)};
  }

  async function restore() {
    if (!cacheFile) return;
    try {
      const saved = JSON.parse(await fs.readFile(cacheFile, 'utf8'));
      if (saved?.version !== 2 || !saved.files) return;
      for (const [name, entry] of Object.entries(saved.files)) {
        if (!entry?.signature || !entry.info) continue;
        cache.set(name, {signature: entry.signature, info: {...entry.info, modified: new Date(entry.info.modified)}});
      }
    } catch (error) {
      if (error?.code !== 'ENOENT') onError?.(error);
    }
  }
  async function save() {
    if (!cacheFile) return;
    const files = Object.fromEntries([...cache].filter(([,entry])=>entry.info).map(([name,entry])=>[name,{signature:entry.signature,info:entry.info}]));
    try { await writeJsonFileAtomicAsync(cacheFile, {version:2, files}); }
    catch (error) { onError?.(error); }
  }
  async function scan() {
    if (!restored) { restored = true; await restore(); }
    const names = (await fs.readdir(directory).catch(e=>{if(e.code==='ENOENT')return [];throw e;})).filter(n=>n.endsWith('.jsonl'));
    const present = new Set(names);
    let dirty = false;
    for (const name of cache.keys()) if (!present.has(name)) { cache.delete(name); dirty = true; }
    const results = new Array(names.length);
    let cursor = 0;
    await Promise.all(Array.from({length:Math.min(10,names.length)},async()=>{
      while (cursor < names.length) {
        const i = cursor++, name = names[i], file = path.join(directory,name);
        try {
          const stats = await fs.stat(file), signature = stamp(stats), saved = cache.get(name);
          if (saved?.signature === signature && saved.info) { results[i] = saved.info; continue; }
          const info = await summarize(file,stats);

          if (stamp(await fs.stat(file)) === signature) { cache.set(name,{signature,info}); dirty = true; }
          else if (cache.delete(name)) dirty = true;
          results[i] = info;
        } catch (error) {
          if (cache.delete(name)) dirty = true;
          if (!['ENOENT','EACCES','EPERM','EISDIR'].includes(error.code)) throw error;
        }
      }
    }));
    if (dirty) await save();
    return results.filter(Boolean).sort((a,b)=>b.modified-a.modified);
  }
  async function find(id) {
    if (typeof id !== 'string' || !id) return null;
    async function header(name) {
      const file = path.join(directory, name);
      const input = createReadStream(file, {encoding:'utf8'});
      const lines = createInterface({input, crlfDelay:Infinity});
      try {
        for await (const line of lines) {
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
    for (const [name, saved] of cache) if (saved.info?.id === id) {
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
    const signature = stamp(stats), saved = cache.get(name);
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
    if (entry && cache.get(name)?.signature !== signature) cache.set(name, { signature, header: entry, info: null });
    return entry;
  }

  async function latest(cwd, archived = new Set()) {
    const current = resolveCwd(cwd);
    const workspaceFor = workspaceLookup(defaultWorkspace || current);
    const names = (await fs.readdir(directory).catch(e=>{if(e.code==='ENOENT')return [];throw e;})).filter(n=>n.endsWith('.jsonl'));
    const present = new Set(names);
    for (const name of cache.keys()) if (!present.has(name)) cache.delete(name);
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
    list() {
      if (!pending) pending = scan().then(items => {
        // Preserve the original header in the cache. Resolve old paths when exposing sessions.
        const workspaceFor = workspaceLookup();
        return items.map(item => ({...item, cwd:workspaceFor(item.cwd)}));
      }).finally(()=>{pending=null;});
      return pending;
    },
  };
}
