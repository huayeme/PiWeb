import { expectApiJson } from './api-json.js';
import { t } from '../../shared/i18n.js';

export const PiData = (() => {
  function create({fetch: transport, routes = {}}) {
    const requests = new Map(), values = new Map(), tasks = new Map();
    const revisions = new Map();
    const version = name => revisions.get(name) || 0;
    function read(name, {scope='',url=routes[name],fresh=true,retain=name!=='state'} = {}) {
      if (!url) return Promise.reject(new Error(`Unknown data resource: ${name}`));
      const key=JSON.stringify([name,scope,url]),revision=version(name);
      const cached=values.get(key);
      if (!fresh && cached?.revision===revision) return Promise.resolve(cached.value);
      const active=requests.get(key);
      if (active?.revision===revision) return active.promise;
      const controller=new AbortController(),record={name,revision,controller};
      record.promise=(async()=>{
        const response=await transport(url,{signal:controller.signal});
        const value=await expectApiJson(response);
        if (version(name)!==revision) throw Object.assign(new Error(t('data.updated')),{name:'AbortError'});
        if (retain) {
          values.set(key,{name,revision,value});
          if (values.size>32) values.delete(values.keys().next().value);
        }
        return value;
      })().finally(()=>{if(requests.get(key)===record)requests.delete(key);});
      requests.set(key,record);return record.promise;
    }
    function invalidate(names=Object.keys(routes)) {
      const affected=new Set(names);
      for(const name of affected)revisions.set(name,version(name)+1);
      for(const [key,record] of requests)if(affected.has(record.name)){record.controller.abort();requests.delete(key);}
      for(const [key,record] of values)if(affected.has(record.name))values.delete(key);
    }
    function run(name,scope,work) {
      const key=JSON.stringify([name,scope,version(name)]);
      if(tasks.has(key))return tasks.get(key);
      const promise=Promise.resolve().then(work).finally(()=>{if(tasks.get(key)===promise)tasks.delete(key);});
      tasks.set(key,promise);return promise;
    }
    return {read,invalidate,run,revision:version};
  }

  function fingerprint(value) {
    const text = JSON.stringify(value);
    let a = 2166136261, b = 5381;
    for (let i=0;i<text.length;i++) { const n=text.charCodeAt(i); a=Math.imul(a^n,16777619); b=Math.imul(b,33)^n; }
    return `${text.length}:${a >>> 0}:${b >>> 0}`;
  }
  return {create,fingerprint};
})();
