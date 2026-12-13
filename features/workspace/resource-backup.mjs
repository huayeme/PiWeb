import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { renameSyncWithRetry, writeJsonFileAtomic } from '../../core/json-store.mjs';

const contained = (root, file) => {
  const relative = path.relative(root, file);
  return relative !== '' && !path.isAbsolute(relative) && relative !== '..' && !relative.startsWith('..' + path.sep);
};
const identity = stat => [stat.dev, stat.ino, stat.size, stat.mtimeMs, stat.ctimeMs].join('/');

export function removableResource(resource, cwd, agentDir) {
  if (resource.origin !== 'top-level' || !path.isAbsolute(resource.path)) return null;
  const {scope, kind, path:file} = resource;
  const roots = scope === 'user' ? [path.join(agentDir, kind)] : [
    path.join(cwd, '.pi', kind),
    ...(kind === 'skills' ? [path.join(cwd, '.agents', 'skills')] : []),
  ];
  if (!roots.some(root => contained(root, file))) return null;
  try {
    const stat = fs.lstatSync(file);
    if (!stat.isFile() || path.relative(file, fs.realpathSync(file)) !== '') return null;
    const fingerprint = identity(stat);
    const id = createHash('sha256').update(JSON.stringify([kind, scope, file, fingerprint])).digest('hex');
    return {id, file, fingerprint, mode:stat.mode};
  } catch { return null; }
}

function copyAcrossDevices(source, destination) {
  const descriptor = fs.openSync(source.file, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0));
  try {
    if (identity(fs.fstatSync(descriptor)) !== source.fingerprint) throw new Error('Resource changed');
    const output = fs.openSync(destination, 'wx', source.mode);
    try {
      const buffer = Buffer.allocUnsafe(65536);
      for (let length; (length = fs.readSync(descriptor, buffer)) !== 0;) {
        fs.writeFileSync(output, buffer.subarray(0, length));
      }
    } finally { fs.closeSync(output); }
  } finally { fs.closeSync(descriptor); }
  if (identity(fs.lstatSync(source.file)) !== source.fingerprint ||
      path.relative(source.file, fs.realpathSync(source.file)) !== '') throw new Error('Resource changed');
  fs.unlinkSync(source.file);
}

export function moveResourceToBackup(source, backupDir) {
  fs.mkdirSync(backupDir, {recursive:true, mode:0o700});
  if (path.relative(backupDir, fs.realpathSync(backupDir)) !== '') throw new Error('Invalid resource backup directory');
  const directory = path.join(backupDir, randomUUID());
  fs.mkdirSync(directory, {mode:0o700});
  const destination = path.join(directory, path.basename(source.file));
  const manifest = path.join(directory, 'resource.json');
  try {
    writeJsonFileAtomic(manifest, {original:source.file, savedAt:new Date().toISOString()}, {indent:2});
    if (identity(fs.lstatSync(source.file)) !== source.fingerprint ||
        path.relative(source.file, fs.realpathSync(source.file)) !== '') throw new Error('Resource changed');
    try { renameSyncWithRetry(source.file, destination); }
    catch (error) {
      if (error.code !== 'EXDEV') throw error;
      copyAcrossDevices(source, destination);
    }
    return destination;
  } catch (error) {
    fs.rmSync(destination, {force:true});
    fs.rmSync(manifest, {force:true});
    fs.rmdirSync(directory);
    throw error;
  }
}
