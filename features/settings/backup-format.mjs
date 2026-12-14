import {createHash} from 'node:crypto';
import {createReadStream} from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import {t} from '../../core/i18n.mjs';
import {portableBackupFiles} from './backup-settings-data.mjs';

const configFiles = new Set(['directories.json', 'PiWeb.json', 'appearance.json', 'account.json', 'prompts.json', 'pi-resources.json',
  'maintenance.json', 'session-archive.json', 'session-stars.json', 'session-unread.json', 'session-drafts.json']);
const sessionFile = /^[\w][\w.-]{0,200}\.jsonl$/u;
const format = 'piweb-backup-v1';
const chunkSize = 48 * 1024;
const lineLimit = 96 * 1024;
const maxSettingsBytes = 32 * 1024 * 1024;
const invalid = () => Object.assign(new Error(t('backup.invalid')), {status:400});
const validPath = name => typeof name === 'string' && (portableBackupFiles.has(name) || name.startsWith('config/') && configFiles.has(name.slice(7)) ||
  name.startsWith('sessions/') && sessionFile.test(name.slice(9)));
const row = object => JSON.stringify(object) + '\n';

async function fileInfo(file) {
  try { return await fs.lstat(file); }
  catch (error) { if (error.code === 'ENOENT') return null; throw error; }
}

function* bufferChunks(buffer) {
  for (let offset = 0; offset < buffer.length; offset += chunkSize) yield buffer.subarray(offset, offset + chunkSize);
}

export async function* exportBackup({paths, version}) {
  yield row({type:format, version, createdAt:new Date().toISOString(), workspaceDir:paths.workspaceDir});
  let count = 0;
  for (const directory of [paths.configDir, paths.sessionsDir, paths.agentDir]) {
    const info = await fileInfo(directory);
    if (info && (!info.isDirectory() || path.relative(directory, await fs.realpath(directory)) !== '')) throw invalid();
  }
  const sessions = await fs.readdir(paths.sessionsDir).catch(error => { if (error.code !== 'ENOENT') throw error; return []; });
  const names = [...[...configFiles].map(name => 'config/' + name), ...portableBackupFiles.keys(),
    ...sessions.filter(name => sessionFile.test(name)).sort().map(name => 'sessions/' + name)];
  for (const name of names) {
    const file = path.join(paths.dataDir, name);
    const stat = await fileInfo(file);
    if (!stat?.isFile() || !stat.size) continue;
    const handle = await fs.open(file, 'r');
    try {
      const actual = await handle.stat();
      if (actual.ino !== stat.ino || actual.dev !== stat.dev || !actual.isFile()) throw invalid();
      const portable = portableBackupFiles.get(name);
      let bytes = stat.size, contents;
      if (portable) {
        if (bytes > maxSettingsBytes) throw invalid();
        const source = JSON.parse(await handle.readFile('utf8'));
        if (!source || typeof source !== 'object' || Array.isArray(source)) throw invalid();
        const buffer = Buffer.from(JSON.stringify(portable(source), null, 2) + '\n');
        bytes = buffer.length;
        contents = bufferChunks(buffer);
      } else contents = createReadStream(file, {fd:handle.fd, autoClose:false, start:0, end:stat.size - 1, highWaterMark:chunkSize});
      let size = 0;
      const digest = createHash('sha256');
      yield row({type:'file', name});
      for await (const chunk of contents) {
        digest.update(chunk);
        size += chunk.length;
        yield row({type:'data', data:chunk.toString('base64')});
      }
      if (size !== bytes) throw invalid();
      yield row({type:'sha256', digest:digest.digest('hex'), size});
      count++;
    } finally { await handle.close(); }
  }
  yield row({type:'end', count});
}

async function* lines(stream) {
  let previous = Buffer.alloc(0);
  for await (const chunk of stream) {
    let start = 0, newline;
    while ((newline = chunk.indexOf(10, start)) !== -1) {
      const part = chunk.subarray(start, newline);
      if (previous.length + part.length > lineLimit) throw invalid();
      yield Buffer.concat([previous, part]).toString('utf8');
      previous = Buffer.alloc(0);
      start = newline + 1;
    }
    if (previous.length + chunk.length - start > lineLimit) throw invalid();
    previous = Buffer.concat([previous, chunk.subarray(start)]);
  }
  if (previous.length) throw invalid();
}

export async function readBackup(stream, directory) {
  let header, active = null, ended = false;
  const files = new Map();
  try {
    for await (const line of lines(stream)) {
      let entry;
      try { entry = JSON.parse(line); } catch { throw invalid(); }
      if (ended || !entry || typeof entry !== 'object' || Array.isArray(entry)) throw invalid();
      if (!header) {
        if (entry.type !== format || typeof entry.version !== 'string' || !/^\d+\.\d+\.\d+[\w.-]*$/.test(entry.version) ||
            !Number.isFinite(Date.parse(entry.createdAt)) || typeof entry.workspaceDir !== 'string') throw invalid();
        header = {version:entry.version, createdAt:entry.createdAt, workspaceDir:entry.workspaceDir};
      } else if (!active && entry.type === 'file') {
        if (!validPath(entry.name) || files.has(entry.name)) throw invalid();
        const file = path.join(directory, entry.name);
        await fs.mkdir(path.dirname(file), {recursive:true, mode:0o700});
        const handle = await fs.open(file, 'wx', 0o600);
        active = {name:entry.name, handle, size:0, digest:createHash('sha256')};
      } else if (active && entry.type === 'data') {
        if (typeof entry.data !== 'string' || !entry.data || entry.data.length > chunkSize * 4 / 3) throw invalid();
        const bytes = Buffer.from(entry.data, 'base64');
        if (!bytes.length || bytes.toString('base64') !== entry.data) throw invalid();
        await active.handle.writeFile(bytes);
        active.digest.update(bytes);
        active.size += bytes.length;
        if (!active.name.startsWith('sessions/') && active.size > maxSettingsBytes) throw invalid();
      } else if (active && entry.type === 'sha256') {
        if (entry.digest !== active.digest.digest('hex') || entry.size !== active.size) throw invalid();
        await active.handle.close();
        files.set(active.name, active.size);
        active = null;
      } else if (!active && entry.type === 'end' && entry.count === files.size) ended = true;
      else throw invalid();
    }
    if (!header || !ended) throw invalid();
    return {...header, files:[...files].map(([name, size]) => ({name, size}))};
  } finally { if (active) await active.handle.close(); }
}

export {fileInfo, invalid, validPath};
