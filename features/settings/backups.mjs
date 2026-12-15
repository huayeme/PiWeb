import {createHash, randomUUID} from 'node:crypto';
import {createReadStream, createWriteStream} from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import {Readable} from 'node:stream';
import {pipeline} from 'node:stream/promises';
import {t} from '../../core/i18n.mjs';
import {readJsonFile, readJsonFileAsync, writeJsonFileAtomic} from '../../core/json-store.mjs';
import {PiWorkspaceLink} from '../../shared/workspace-link.js';
import {exportBackup, fileInfo, invalid, readBackup, validPath} from './backup-format.mjs';
import {portableBackupFiles} from './backup-settings-data.mjs';

const stageId = /^[0-9a-f-]{36}$/u;
const generatedFile = /^piweb-\d{4}-\d{2}-\d{2}T[\d-]+Z-[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}(-[a-f0-9]{16})?\.piweb-backup$/u;
const day = 86_400_000;
const maintenanceName = 'config/maintenance.json';
const resourcePolicyName = 'config/pi-resources.json';
const conflict = key => Object.assign(new Error(t(key)), {status:409});

export function createBackups({paths, version}) {
  const defaultDirectory = path.join(paths.dataDir, 'backups');
  const instanceSuffix = '-' + createHash('sha256').update(paths.dataDir).digest('hex').slice(0, 16) + '.piweb-backup';
  const staging = path.join(paths.tmpDir, 'backup-restore');
  const settingsFile = path.join(paths.configDir, 'backup-settings.json');
  const pendingFile = path.join(paths.configDir, 'backup-restore-pending.json');
  const statusFile = path.join(paths.configDir, 'backup-status.json');
  const activeStages = new Set();
  let creating;

  const settings = () => ({enabled:false, days:7, keep:5, directory:'', ...readJsonFile(settingsFile, () => ({}))});
  const writeStatus = patch => writeJsonFileAtomic(statusFile, {...readJsonFile(statusFile, () => ({})), ...patch});
  const makeName = (suffix = '.piweb-backup') => 'piweb-' + new Date().toISOString().replace(/[.:]/g, '-') + '-' + randomUUID() + suffix;
  function stageDirectory(id) {
    if (typeof id !== 'string' || !stageId.test(id) || !PiWorkspaceLink.isId(id)) throw invalid();
    return path.join(staging, id);
  }

  async function atomicCopy(source, target) {
    const temporary = target + '.' + randomUUID() + '.restore-part';
    try {
      await fs.copyFile(source, temporary, fs.constants.COPYFILE_EXCL);
      if (process.platform !== 'win32') await fs.chmod(temporary, 0o600);
      await fs.rename(temporary, target);
    } finally { await fs.rm(temporary, {force:true}); }
  }

  async function safeDirectory(directory) {
    await fs.mkdir(directory, {recursive:true, mode:0o700});
    if (path.relative(directory, await fs.realpath(directory)) !== '') throw invalid();
  }

  async function snapshotFile(root, keep) {
    await safeDirectory(root);
    const inDefaultDirectory = path.relative(defaultDirectory, root) === '';
    const name = makeName(inDefaultDirectory ? '.piweb-backup' : instanceSuffix);
    const file = path.join(root, name);
    try {
      await pipeline(Readable.from(exportBackup({paths, version})), createWriteStream(file + '.part', {flags:'wx', mode:0o600}));
      await fs.rename(file + '.part', file);
      const names = (await fs.readdir(root)).filter(name => {
        const match = generatedFile.exec(name);
        return match && (inDefaultDirectory ? !match[1] : name.endsWith(instanceSuffix));
      }).sort().reverse();
      for (const expired of names.filter(previous => previous !== name).slice(keep - 1)) await fs.rm(path.join(root, expired), {force:true});
      writeStatus({lastBackup:Date.now(), lastFile:name, lastDirectory:root, backupError:null});
    } finally { await fs.rm(file + '.part', {force:true}); }
  }

  async function prepareWorkspacePaths(directory, manifest, links = {}, output = null) {
    const defaultSource = manifest.workspaceDir;
    const defaultTarget = paths.workspaceDir;
    const file = path.join(directory, 'config', 'directories.json');
    const missingDirectories = [];
    const moved = new Map([[defaultSource, defaultTarget]]);
    if (await fileInfo(file)) {
      const saved = JSON.parse(await fs.readFile(file, 'utf8'));
      if (!saved || !Array.isArray(saved.dirs) || ![saved.ids, saved.labels, saved.settings].every(value =>
        value && typeof value === 'object' && !Array.isArray(value)) ||
        saved.dirs.some(dir => typeof dir !== 'string' || !Object.hasOwn(saved.ids, dir))) throw invalid();
      const state = {dirs:[], ids:{}, labels:{}, settings:{}};
      const ids = new Set();
      const relocatedIds = new Set();
      const resolvedPaths = new Set();
      const registeredPaths = new Set(saved.dirs);
      for (const [source, id] of Object.entries(saved.ids)) {
        if (!PiWorkspaceLink.isId(id) || ids.has(id)) throw invalid();
        ids.add(id);
        let target = moved.get(source) ?? source;
        if (Object.hasOwn(links, source)) {
          target = await fs.realpath(links[source]).catch(() => '');
          if (!target || !(await fs.stat(target).catch(() => null))?.isDirectory()) {
            throw Object.assign(new Error(t('backup.invalidDirectory', {path:links[source]})), {status:400});
          }
          moved.set(source, target);
        }
        const registered = registeredPaths.has(source);
        if (target !== defaultTarget && registered &&
            (!path.isAbsolute(target) || !(await fs.stat(target).catch(() => null))?.isDirectory())) missingDirectories.push(source);
        if (!path.isAbsolute(target)) continue;
        const normalized = path.normalize(target);
        const key = process.platform === 'win32' ? normalized.toLowerCase() : normalized;
        if (resolvedPaths.has(key)) {
          throw Object.assign(new Error(t('backup.invalidDirectory', {path:target})), {status:400});
        }
        resolvedPaths.add(key);
        state.ids[target] = id;
        if (path.relative(source, target) !== '') relocatedIds.add(id);
        if (Object.hasOwn(saved.labels, source)) state.labels[target] = saved.labels[source];
        if (Object.hasOwn(saved.settings, source)) state.settings[target] = saved.settings[source];
        if (registered) state.dirs.push(target);
      }
      if (output) {
        writeJsonFileAtomic(path.join(output, 'config', 'directories.json'), state, {indent:2});
        const sourcePolicy = path.join(directory, resourcePolicyName);
        if (relocatedIds.size && await fileInfo(sourcePolicy)) {
          const policy = await readJsonFileAsync(sourcePolicy, {});
          for (const id of relocatedIds) {
            const workspace = policy.workspaces?.[id];
            if (workspace && typeof workspace === 'object') delete workspace.trust;
          }
          writeJsonFileAtomic(path.join(output, resourcePolicyName), policy, {indent:2});
        }
      }
    }
    const drafts = path.join(directory, 'config', 'session-drafts.json');
    if (output && await fileInfo(drafts)) {
      const entries = readJsonFile(drafts, () => ({}));
      for (const draft of Object.values(entries)) {
        if (draft && moved.has(draft.cwd)) draft.cwd = moved.get(draft.cwd);
      }
      writeJsonFileAtomic(path.join(output, 'config', 'session-drafts.json'), entries, {indent:2});
    }
    for (const item of manifest.files.filter(item => item.name.startsWith('sessions/'))) {
      const file = path.join(directory, item.name);
      const handle = await fs.open(file, 'r');
      let header, end;
      try {
        const prefix = Buffer.alloc(64 * 1024);
        const {bytesRead} = await handle.read(prefix);
        end = prefix.subarray(0, bytesRead).indexOf(10);
        if (end < 0) throw invalid();
        try { header = JSON.parse(prefix.subarray(0, end).toString('utf8')); } catch { throw invalid(); }
      } finally { await handle.close(); }
      if (header?.type !== 'session' || typeof header.id !== 'string' || typeof header.cwd !== 'string') throw invalid();
      const target = moved.get(header.cwd);
      if (!output || !target || target === header.cwd) continue;
      const destination = path.join(output, item.name);
      await fs.mkdir(path.dirname(destination), {recursive:true, mode:0o700});
      await fs.rm(destination, {force:true});
      await pipeline(Readable.from((async function* () {
        yield JSON.stringify({...header, cwd:target}) + '\n';
        yield* createReadStream(file, {start:end + 1});
      })()), createWriteStream(destination, {flags:'wx', mode:0o600}));
    }
    return missingDirectories;
  }

  async function stage(stream) {
    const id = randomUUID();
    await safeDirectory(staging);
    const directory = stageDirectory(id);
    await fs.mkdir(directory, {mode:0o700});
    activeStages.add(id);
    try {
      const manifest = await readBackup(stream, directory);
      for (const item of manifest.files.filter(item => !item.name.startsWith('sessions/'))) {
        const value = JSON.parse(await fs.readFile(path.join(directory, item.name), 'utf8'));
        const list = ['config/session-archive.json', 'config/session-stars.json'].includes(item.name);
        if (list ? !Array.isArray(value) || value.some(id => typeof id !== 'string') :
          !value || typeof value !== 'object' || Array.isArray(value)) throw invalid();
      }
      const missingDirectories = await prepareWorkspacePaths(directory, manifest);
      const files = await Promise.all(manifest.files.map(async item =>
        ({...item, conflict:!!await fileInfo(path.join(paths.dataDir, item.name))})));
      const result = {id, ...manifest, files, missingDirectories};
      writeJsonFileAtomic(path.join(directory, 'manifest.json'), result);
      return result;
    } catch (error) {
      await fs.rm(directory, {recursive:true, force:true});
      if (error instanceof SyntaxError) throw invalid();
      throw error;
    } finally { activeStages.delete(id); }
  }

  async function requestRestore(id, links = {}) {
    const directory = stageDirectory(id);
    if (activeStages.has(id)) throw conflict('backup.pending');
    activeStages.add(id);
    try {
      const manifest = readJsonFile(path.join(directory, 'manifest.json'), null);
      if (manifest?.id !== id || !manifest.files.length || manifest.files.some(item => !validPath(item.name)) ||
          !links || typeof links !== 'object' || Array.isArray(links) || Object.entries(links).some(([source, target]) =>
            !manifest.missingDirectories.includes(source) || typeof target !== 'string' || !path.isAbsolute(target) || target.includes('\0'))) throw invalid();
      if (Object.keys(links).length) await prepareWorkspacePaths(directory, manifest, links);
      if (readJsonFile(pendingFile, null)) throw conflict('backup.pending');
      writeJsonFileAtomic(pendingFile, {id, phase:'pending', links});
      return {ok:true, pending:true};
    } finally { activeStages.delete(id); }
  }

  async function applyPending() {
    const pending = readJsonFile(pendingFile, null);
    if (!pending) return;
    const targetFor = name => path.join(paths.dataDir, name);
    let directory, original, manifest, names;
    async function finish(restoreError = null) {
      writeStatus({lastRestore:Date.now(), restoredVersion:manifest?.version ?? null, restoreError});
      await fs.rm(pendingFile, {force:true});
      if (directory) await fs.rm(directory, {recursive:true, force:true}).catch(() => {});
    }
    async function rollback(targets) {
      for (const {name, existed} of targets) {
        if (!names.includes(name) && name !== maintenanceName) throw invalid();
        if (existed) await atomicCopy(path.join(original, name), targetFor(name));
        else await fs.rm(targetFor(name), {force:true});
      }
    }
    try {
      directory = stageDirectory(pending.id);
      original = path.join(directory, 'original');
      manifest = readJsonFile(path.join(directory, 'manifest.json'), null);
      names = manifest?.files.map(item => item.name) ?? [];
      if (!names.length || names.some(name => !validPath(name))) throw invalid();
      for (const folder of ['config', 'sessions', 'agent']) await safeDirectory(path.join(paths.dataDir, folder));
    } catch (error) {
      if (pending.phase === 'applying') throw error;
      await finish(error.message);
      return;
    }
    if (pending.phase === 'applying') {
      await rollback(pending.targets);
      await finish(t('backup.interrupted'));
      return;
    }
    if (pending.phase === 'completed') {
      await finish();
      return;
    }
    const targets = [];
    const prepared = path.join(directory, 'prepared');
    try {
      await prepareWorkspacePaths(directory, manifest, pending.links, prepared);
      const hasArchivedMaintenance = names.includes(maintenanceName);
      const maintenanceSource = hasArchivedMaintenance ? path.join(directory, maintenanceName) : targetFor(maintenanceName);
      if ((await fileInfo(maintenanceSource))?.isFile()) {
        const maintenance = await readJsonFileAsync(maintenanceSource, {});
        if (maintenance.history?.policy === 'delete') {
          maintenance.history.policy = 'keep';
          writeJsonFileAtomic(path.join(prepared, maintenanceName), maintenance, {indent:2});
          if (!hasArchivedMaintenance) names.push(maintenanceName);
        }
      }
      for (const name of names) {
        if (!(await fileInfo(path.join(directory, name)))?.isFile() &&
            (name !== maintenanceName || hasArchivedMaintenance)) throw invalid();
        const current = await fileInfo(targetFor(name));
        if (current && !current.isFile()) throw invalid();
        targets.push({name, existed:!!current});
        const portable = portableBackupFiles.get(name);
        if (portable) {
          const archived = await readJsonFileAsync(path.join(directory, name), {});
          const existing = await readJsonFileAsync(targetFor(name), {});
          if (!existing || typeof existing !== 'object' || Array.isArray(existing)) throw invalid();
          writeJsonFileAtomic(path.join(prepared, name), portable(archived, existing), {indent:2});
        }
        if (current) {
          const target = path.join(original, name);
          await fs.mkdir(path.dirname(target), {recursive:true, mode:0o700});
          await atomicCopy(targetFor(name), target);
        }
      }
    } catch (error) {
      await finish(error.message);
      return;
    }
    writeJsonFileAtomic(pendingFile, {id:pending.id, phase:'applying', targets});
    try {
      for (const name of names) {
        const transformed = path.join(prepared, name);
        await atomicCopy(await fileInfo(transformed) ? transformed : path.join(directory, name), targetFor(name));
      }
    } catch (error) {
      await rollback(targets);
      await finish(error.message);
      return;
    }
    writeJsonFileAtomic(pendingFile, {id:pending.id, phase:'completed'});
    await finish();
  }

  async function sweep() {
    const folder = await fileInfo(staging);
    if (folder?.isDirectory() && path.relative(staging, await fs.realpath(staging)) === '') {
      for (const id of await fs.readdir(staging)) {
        if (!PiWorkspaceLink.isId(id)) continue;
        const directory = stageDirectory(id);
        const info = await fileInfo(directory);
        if (!info?.isDirectory() || Date.now() - info.mtimeMs < day || activeStages.has(id) || readJsonFile(pendingFile, null)?.id === id) continue;
        activeStages.add(id);
        try { await fs.rm(directory, {recursive:true, force:true}); }
        finally { activeStages.delete(id); }
      }
    }
    const current = settings();
    const {lastBackup = 0, lastDirectory = defaultDirectory} = readJsonFile(statusFile, () => ({}));
    const root = current.directory || defaultDirectory;
    if (current.enabled && (root !== lastDirectory || Date.now() - lastBackup >= current.days * day)) {
      await snapshotFile(root, current.keep);
    }
  }

  return {
    export:() => ({name:makeName(), stream:Readable.from(exportBackup({paths, version}))}),
    stage, requestRestore, applyPending,
    view:() => ({...settings(), ...readJsonFile(statusFile, () => ({})), pending:!!readJsonFile(pendingFile, null), defaultDirectory}),
    save(input) {
      const directory = input?.directory ?? '';
      if (typeof input?.enabled !== 'boolean' || !Number.isSafeInteger(input.days) || input.days < 1 ||
          !Number.isSafeInteger(input.keep) || input.keep < 1 || typeof directory !== 'string' ||
          directory.length > 4096 || directory.includes('\0') || (directory && !path.isAbsolute(directory))) throw invalid();
      writeJsonFileAtomic(settingsFile, {enabled:input.enabled, days:input.days, keep:input.keep, directory:directory ? path.resolve(directory) : ''});
      return {ok:true};
    },
    sweep() {
      creating ??= sweep().catch(error => { writeStatus({backupError:error.message}); }).finally(() => { creating = null; });
      return creating;
    },
  };
}
