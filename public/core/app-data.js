import { t } from '../../shared/i18n.js';

export const PiData = (() => {
  function create({fetch: transport, routes = {}, trace}) {
    const requests = new Map(), values = new Map(), tasks = new Map();
    const revisions = new Map();
    const metrics = {requests:0,merged:0,cacheHits:0,bytes:0,durationMs:0,reads:[]};
    const version = name => revisions.get(name) || 0;
    function read(name, {scope='',url=routes[name],fresh=true,retain=name!=='state'} = {}) {
      if (!url) return Promise.reject(new Error(`Unknown data resource: ${name}`));
      const key=JSON.stringify([name,scope,url]),revision=version(name);
      const cached=values.get(key);
      if (!fresh && cached?.revision===revision) {metrics.cacheHits++;return Promise.resolve(cached.value);}
      const active=requests.get(key);
      if (active?.revision===revision) {metrics.merged++;return active.promise;}
      const controller=new AbortController(),record={name,revision,controller};
      metrics.requests++;
      record.promise=(async()=>{
        const started=Date.now();
        const requestId=globalThis.crypto?.randomUUID?.() || Math.random().toString(36).slice(2);
        let received=0,lastChunk=started,maxGap=0,timer;
        const report=(stage,extra={})=>{
          if(name!=='state' || !trace) return;
          try { trace({stage,requestId,durationMs:Date.now()-started,bytes:received,maxGapMs:maxGap,...extra}); } catch {}
        };
        report('start');
        if(name==='state' && trace) timer=setInterval(()=>report('waiting',{idleMs:Date.now()-lastChunk}),5000);
        try {
        const response=await transport(url,{signal:controller.signal});
        const headersMs=Date.now()-started;
        report('headers',{status:response.status,encoding:response.headers?.get('content-encoding') || '',serverId:response.headers?.get('x-pi-request-id') || ''});
        let value,bytes=0;
        if (typeof response.text==='function') {
          let text;
          if(name==='state' && trace && response.body?.getReader) {
            const reader=response.body.getReader(),decoder=new TextDecoder(),parts=[];
            try {
              while(true) {
                const {done,value:chunk}=await reader.read();
                if(done) break;
                const now=Date.now(); maxGap=Math.max(maxGap,now-lastChunk);lastChunk=now;
                received+=chunk.byteLength;
                if(parts.length===0) report('first-byte');
                parts.push(decoder.decode(chunk,{stream:true}));
              }
              parts.push(decoder.decode());text=parts.join('');
            } finally {reader.releaseLock();}
          } else text=await response.text();
          report('body-end');
          const parseStarted=Date.now();
          bytes=new TextEncoder().encode(text).byteLength;
          value=JSON.parse(text);
          report('parsed',{parseMs:Date.now()-parseStarted});
        } else value=await response.json();
        const durationMs=Date.now()-started;
        metrics.bytes+=bytes;metrics.durationMs+=durationMs;
        const timing={headersMs,bodyMs:durationMs-headersMs};
        if (typeof performance!=='undefined' && typeof location!=='undefined') {
          const resource=performance.getEntriesByName(new URL(url,location.href).href).at(-1);
          if (resource?.requestStart>0) {
            timing.preRequestMs=resource.requestStart-resource.startTime;
            timing.ttfbMs=resource.responseStart-resource.requestStart;
            timing.downloadMs=resource.responseEnd-resource.responseStart;
            timing.transferBytes=resource.encodedBodySize;
            timing.protocol=resource.nextHopProtocol;
            for(const entry of resource.serverTiming || [])if(['access','session','app'].includes(entry.name))timing[entry.name+'Ms']=entry.duration;
          }
        }
        metrics.reads.push({name,scope,bytes,durationMs,status:response.status,...timing});
        if(metrics.reads.length>100)metrics.reads.shift();
        if (!response.ok) throw Object.assign(new Error(value.error||t('data.readFailed')),{status:response.status});
        if (version(name)!==revision) throw Object.assign(new Error(t('data.updated')),{name:'AbortError'});
        if (retain) {
          values.set(key,{name,revision,value});
          if (values.size>32) values.delete(values.keys().next().value);
        }
        report('complete',{...timing,bytes});
        return value;
        } catch(error) {report('error',{error:error.name});throw error;}
        finally {if(timer) clearInterval(timer);}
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
      if(tasks.has(key)){metrics.merged++;return tasks.get(key);}
      const promise=Promise.resolve().then(work).finally(()=>{if(tasks.get(key)===promise)tasks.delete(key);});
      tasks.set(key,promise);return promise;
    }
    return {read,invalidate,run,metrics};
  }

  function fingerprint(value) {
    const text = JSON.stringify(value);
    let a = 2166136261, b = 5381;
    for (let i=0;i<text.length;i++) { const n=text.charCodeAt(i); a=Math.imul(a^n,16777619); b=Math.imul(b,33)^n; }
    return `${text.length}:${a >>> 0}:${b >>> 0}`;
  }
  return {create,fingerprint};
})();
