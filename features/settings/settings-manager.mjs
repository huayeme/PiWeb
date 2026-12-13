import { t } from '../../core/i18n.mjs';
import { renameSyncWithRetry } from '../../core/json-store.mjs';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {SCHEMA, SETTINGS} from './settings-schema.mjs';

function setKey(obj, key, value) {
  const parts = key.split(".");
  let o = obj;
  for (const k of parts.slice(0, -1)) {
    if (!o[k] || typeof o[k] !== "object" || Array.isArray(o[k])) o[k] = {};
    o = o[k];
  }
  o[parts[parts.length - 1]] = value;
}

function delKey(obj, key) {
  const parts = key.split(".");
  const stack = [obj];
  let o = obj;
  for (const k of parts.slice(0, -1)) {
    if (!o?.[k] || typeof o[k] !== "object") return;
    o = o[k];
    stack.push(o);
  }
  delete o[parts[parts.length - 1]];

  for (let i = stack.length - 1; i > 0; i--) {
    const parent = stack[i - 1], k = parts[i - 1];
    if (parent[k] && typeof parent[k] === "object" && !Array.isArray(parent[k]) && Object.keys(parent[k]).length === 0) delete parent[k];
  }
}

const isPlainObject = (v) => !!v && typeof v === "object" && !Array.isArray(v);
const sameValue = (a, b) => JSON.stringify(a) === JSON.stringify(b);

function coerce(spec, raw) {
  switch (spec.type) {
    case "switch":
      if (typeof raw !== "boolean") return { error: t('settings.error.boolean') };
      return { value: raw };
    case "select": {
      const hit = spec.options.find((o) => sameValue(o, raw));
      if (hit === undefined) {

        const loose = spec.options.find((o) => String(o) === String(raw));
        if (loose === undefined) return { error: t('settings.error.oneOf', { options: spec.options.map(String).join(' / ') }) };
        return { value: loose };
      }
      return { value: hit };
    }
    case "number": {
      const n = typeof raw === "number"
        ? raw
        : typeof raw === "string" && raw.trim() !== ""
          ? Number(raw.trim())
          : NaN;
      if (!Number.isFinite(n)) return { error: t('settings.error.number') };
      if (!Number.isSafeInteger(n)) return { error: t('settings.error.integer') };
      if (spec.min !== undefined && n < spec.min) return { error: t('settings.error.min', { min: spec.min }) };
      if (spec.max !== undefined && n > spec.max) return { error: t('settings.error.max', { max: spec.max }) };
      return { value: n };
    }
    case "text":
    case "path":
    case "model":
    case "provider":
      if (typeof raw !== "string") return { error: t('settings.error.text') };
      return { value: raw };
    case "list":
    case "tools": {
      const arr = Array.isArray(raw) ? raw : String(raw).split("\n");
      const list = arr.map((s) => String(s).trim()).filter(Boolean);
      return { value: spec.type === "tools" || list.length ? list : undefined };
    }
    case "json":
      if (raw === undefined || raw === null || raw === "") return { value: undefined };
      if (typeof raw === "string") {
        try {
          return { value: JSON.parse(raw) };
        } catch (e) {
          return { error: t('settings.error.json', { message: e.message }) };
        }
      }
      if (!isPlainObject(raw) && !Array.isArray(raw)) return { error: t('settings.error.objectOrArray') };
      return { value: raw };
    default:
      return { error: t('settings.error.unknownType') };
  }
}

const fail=(message,status=400)=>Object.assign(new Error(message),{status});

export function createSettingsManager({piFile,localFile,pendingFile,canChange=()=>true,onChanged=()=>{},io=fs}) {
 function read(file) {
  try {const value=JSON.parse(io.readFileSync(file,'utf8'));return isPlainObject(value)?value:{};}
  catch(error) {if(error.code==='ENOENT')return {};throw fail(t('settings.error.readFailed',{message:error.message}),500);}
 }
 const readPi=()=>read(piFile),readLocal=()=>read(localFile);
 const readPending = () => pendingFile ? read(pendingFile) : {};
 const pendingKeys = pending => Object.keys(pending).filter(key => SCHEMA.get(key)?.owner === 'pi');
 function applyPendingValues(pi, pending) {
   for (const key of pendingKeys(pending)) {
     const change = pending[key];
     if (change?.remove) delKey(pi, key);
     else if (Object.hasOwn(change ?? {}, 'value')) setKey(pi, key, change.value);
   }
   return pi;
 }
function flattenPatch(obj, prefix = "", out = Object.create(null)) {
  for (const [k, v] of Object.entries(obj)) {
    const key = prefix ? `${prefix}.${k}` : k;
    if (SCHEMA.has(key)) out[key] = v;
    else if (isPlainObject(v)) flattenPatch(v, key, out);
    else out[key] = v;
  }
  return out;
}

  function persist(changes) {
    const rename = (src, dest) => renameSyncWithRetry(src, dest, { rename: io.renameSync.bind(io) });
    const prepared = [], committed = [];
    try {
      for (const [file, value] of changes) {
        io.mkdirSync(path.dirname(file), { recursive: true });
        const original = io.existsSync(file) ? io.readFileSync(file) : null;
        const tmp = `${file}.${crypto.randomUUID()}.tmp-PiWeb`;
        prepared.push({ file, tmp, original });
        io.writeFileSync(tmp, JSON.stringify(value, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
      }
      for (const item of prepared) {
        if (item.file === piFile && item.original !== null) {
          const bakTmp = `${piFile}.${crypto.randomUUID()}.bak-tmp`;
          try {
            io.writeFileSync(bakTmp, item.original, { flag: 'wx', mode: 0o600 });
            rename(bakTmp, piFile + ".bak-PiWeb");
            io.chmodSync(piFile + ".bak-PiWeb", 0o600);
          } catch {} finally {
            try { io.unlinkSync(bakTmp); } catch {}
          }
        }
        rename(item.tmp, item.file);
        committed.push(item);
      }
    } catch (error) {
      const failures = [];
      for (const item of committed.reverse()) {
        try {
          if (item.original === null) {
            io.unlinkSync(item.file);
          } else {
            const rollbackTmp = `${item.file}.${crypto.randomUUID()}.tmp-PiWeb`;
            try {
              io.writeFileSync(rollbackTmp, item.original, { flag: 'wx', mode: 0o600 });
              rename(rollbackTmp, item.file);
            } finally {
              try { io.unlinkSync(rollbackTmp); } catch {}
            }
          }
        } catch (rollback) { failures.push(rollback.message); }
      }
      throw fail(t('settings.error.writeFailed', { message: error.message, rollback: failures.length ? t('settings.error.rollbackFailed', { items: failures.join(', ') }) : '' }), 500);
    } finally {
      for (const item of prepared) try { io.unlinkSync(item.tmp); } catch {}
    }
  }
 function exposedSettings(pi, local) {
  const piValues=flattenPatch(pi),localValues=flattenPatch(local);
  const flat=Object.create(null),values={};
  for(const [key,spec] of SCHEMA) {
   const source=spec.owner==='piweb'?localValues:piValues;
   if(!Object.hasOwn(source,key))continue;
   flat[key]=source[key];
   setKey(values,key,source[key]);
  }
  return {values,flat};
 }
 function payload(context={}) {
  let writable=true;
  try {io.accessSync(path.dirname(piFile),io.constants.W_OK);} catch {writable=false;}
  const pending = readPending();
  const settings = SETTINGS.map(spec => {
   if (spec.owner !== 'pi' || !context.defaults) return spec;
   const value = spec.key.split('.').reduce((parent, key) => parent?.[key], context.defaults);
   return {...spec, default:value};
  });
  return {file:piFile,writable,settings:structuredClone(settings),pendingPi:pendingKeys(pending).length > 0,
   ...exposedSettings(applyPendingValues(readPi(), pending),readLocal()),
   toolChoices:context.tools?.names ?? [],defaultToolNames:context.tools?.defaults ?? []};
 }
 function advancedValues(body) {
   const values = {};
   for (const [key, raw] of Object.entries(flattenPatch(isPlainObject(body?.patch) ? body.patch : {}))) {
     const spec = SCHEMA.get(key);
     if (spec?.owner !== 'pi' || spec.type !== 'json') continue;
     const {value,error} = coerce(spec, raw);
     if (error) throw fail(t('settings.error.invalidValue', {key, message:error}));
     values[key] = value;
   }
   return values;
 }
 function save(body, { validateModel, assertWritable } = {}) {
  if (!isPlainObject(body)) throw fail(t('settings.error.nothingToChange'));
  const patch=flattenPatch(isPlainObject(body.patch)?body.patch:{});
  const remove=Array.isArray(body.remove)?body.remove.map(String):[];
  const diskPi=readPi(),beforeLocal=readLocal(),pending=readPending();
  const beforePi=applyPendingValues(structuredClone(diskPi),pending);
  const nextPi=structuredClone(beforePi),nextLocal=structuredClone(beforeLocal),applied=[];
  for(const [key,raw] of Object.entries(patch)) {
   const spec=SCHEMA.get(key);if(!spec)throw fail(t('settings.error.unknownKey',{key}));
   const {value,error}=coerce(spec,raw);if(error)throw fail(t('settings.error.invalidValue',{key,message:error}));
   if(value===undefined)delKey(spec.owner==='piweb'?nextLocal:nextPi,key);else setKey(spec.owner==='piweb'?nextLocal:nextPi,key,value);
   applied.push(key);
  }
  for(const key of remove) {
   const spec=SCHEMA.get(key);if(!spec)throw fail(t('settings.error.unknownKey',{key}));
   delKey(spec.owner==='piweb'?nextLocal:nextPi,key);applied.push(key);
  }
  if(!applied.length)throw fail(t('settings.error.nothingToChange'));
  assertWritable?.(applied);
  if (body.base !== undefined) {
    if (!isPlainObject(body.base)) throw fail(t('settings.error.invalidBase'));
    const {flat: current} = exposedSettings(beforePi, beforeLocal);
    if (applied.some(key => !Object.hasOwn(body.base, key) || !sameValue(current[key] ?? null, body.base[key]))) {
      throw fail(t('settings.error.conflict'), 409);
    }
  }
  if (validateModel && applied.some(key => key === 'defaultProvider' || key === 'defaultModel')) {
    const {defaultProvider,defaultModel} = nextPi;
    if ((defaultProvider || defaultModel) && (!defaultProvider || !defaultModel || !validateModel(defaultProvider,defaultModel))) {
      throw fail(t('settings.invalidDefaultModel'));
    }
  }
  const piChanged = !sameValue(beforePi, nextPi);
  const localChanged = !sameValue(beforeLocal, nextLocal);
  const {flat: before} = exposedSettings(beforePi, beforeLocal);
  const {flat: after, values} = exposedSettings(nextPi, nextLocal);
  if (!piChanged && !localChanged) return {ok:true,applied,values,unchanged:true,piChanged,pendingPi:pendingKeys(pending).length > 0};

  const changes=[];
  const committedPending = [];
  let appliedPi = false;
  if (piChanged) {
    if (canChange()) {
      appliedPi = !sameValue(diskPi, nextPi);
      if (appliedPi) changes.push([piFile,nextPi]);
      committedPending.push(...pendingKeys(pending));
      if (committedPending.length) changes.push([pendingFile,{}]);
      for (const key of pendingKeys(pending)) delete pending[key];
    } else {
      if (!pendingFile) throw fail(t('settings.error.busy'),409);
      const disk = flattenPatch(diskPi), next = flattenPatch(nextPi);
      for (const key of applied.filter(key => SCHEMA.get(key).owner === 'pi')) {
        if (sameValue(disk[key], next[key])) delete pending[key];
        else pending[key] = Object.hasOwn(next,key) ? {value:next[key]} : {remove:true};
      }
      changes.push([pendingFile,pending]);
    }
  }
  if (localChanged) changes.push([localFile,nextLocal]);
  persist(changes);
  const changed = [...new Set(applied)].filter(key => !sameValue(before[key], after[key]));
  const viewPreferences = changed.some(key => SCHEMA.get(key)?.view)
    ? Object.fromEntries(SETTINGS.filter(spec => spec.view).map(spec => [spec.key, after[spec.key] ?? spec.default]))
    : null;
  const pendingPi = pendingKeys(pending).length > 0;
  onChanged({ applied: appliedPi ? [...new Set([...changed, ...committedPending])] : changed, piChanged: appliedPi, viewPreferences, ...(pendingFile ? {pendingPi} : {}) });
  return {ok:true,applied,values,piChanged:appliedPi,pendingPi};
 }
 function applyPending() {
   if (!pendingFile || !canChange()) return;
   const pending = readPending();
   const keys = pendingKeys(pending);
   if (!keys.length) return;
   const disk = readPi();
   const next = applyPendingValues(structuredClone(disk),pending);
   const piChanged = !sameValue(disk,next);
   persist([...(piChanged ? [[piFile,next]] : []), [pendingFile,{}]]);
   onChanged({applied:keys,piChanged,viewPreferences:null,pendingPi:false});
 }
 function deviceId() {
  const values=readPi();if(values.deviceId)return values.deviceId;
  const id=crypto.randomUUID();values.deviceId=id;
  try {persist([[piFile,values]]);} catch {}
  return id;
 }
 return Object.freeze({readPi,readLocal,payload,save,applyPending,advancedValues,deviceId});
}
