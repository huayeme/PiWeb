import fs from 'node:fs/promises';
import { createLogger } from '../../core/logger.mjs';

const log = createLogger('client-diagnostics');
const events = new Set(['sse-open','sse-error','reload-request','snapshot-read','render-start','render-end','render-skipped','reload-error']);
export function createClientDiagnostics(file) {
  let queue = Promise.resolve();
  return async function(req,res) {
    let body='',bytes=0;
    for await (const chunk of req) { bytes+=chunk.length; if(bytes>16384){res.writeHead(413).end();return;} body+=chunk; }
    let input;try{input=JSON.parse(body);}catch{res.writeHead(400).end();return;}
    if(!Array.isArray(input.events)||input.events.length>30){res.writeHead(400).end();return;}
    const rows=input.events.filter(e=>e&&events.has(e.event)).map(e=>{
      const row={receivedAt:new Date().toISOString(),event:e.event};
      for(const key of ['monoMs','durationMs','version','sequence','readyState','rows'])if(Number.isFinite(e[key]))row[key]=Math.round(e[key]);
      return row;
    });
    if(rows.length) {
      queue=queue.then(async()=>{
        const size=await fs.stat(file).then(s=>s.size).catch(()=>0);
        if(size>2*1024*1024)await fs.rename(file,file+'.1').catch(()=>{});
        await fs.appendFile(file,rows.map(row=>JSON.stringify(row)).join('\n')+'\n',{mode:0o600});
      }).catch(error=>log.error('write-failed', { message: error.message }));
      await queue;
    }
    res.writeHead(204).end();
  };
}
