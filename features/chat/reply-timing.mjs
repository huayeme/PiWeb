import fs from 'node:fs';
import path from 'node:path';
import {createHash, randomUUID} from 'node:crypto';
import { renameSyncWithRetry } from '../../core/json-store.mjs';

function location(manager, entry) {
  const file=manager?.getSessionFile?.();
  if (!file || entry?.type!=='message' || entry.message?.role!=='assistant') return null;
  const key=createHash('sha256').update(JSON.stringify([entry.id,entry.message])).digest('hex');
  return path.join(path.dirname(file),'.reply-timing',key+'.json');
}
function valid(data) {
  return data?.version===1 && Number.isFinite(data.replyStartedAt) && Number.isFinite(data.replyEndedAt)
    && data.replyStartedAt>0 && data.replyEndedAt>=data.replyStartedAt;
}
export function projectReplyTiming(manager, entry) {
  try {
    const file=location(manager,entry);if(!file)return {};
    const data=JSON.parse(fs.readFileSync(file,'utf8'));if(!valid(data))return {};
    return {replyStartedAt:data.replyStartedAt,replyEndedAt:data.replyEndedAt,durationMs:data.replyEndedAt-data.replyStartedAt};
  } catch { return {}; }
}
export function createReplyTiming(manager, {io=fs,onError=_error=>{}}={}) {
  let startedAt;const pending=new Map();
  function flush() {
    if(!pending.size)return;
    const entries=manager?.getEntries?.()||[];
    for(const [message,data] of pending) {
      const entry=entries.find(entry=>entry.type==='message'&&entry.message===message);
      if(!entry)continue;
      pending.delete(message);
      const file=location(manager,entry);if(!file||!valid(data))continue;
      const temp=file+'.'+randomUUID()+'.tmp';
      try {
        io.mkdirSync(path.dirname(file), { recursive: true });
        io.writeFileSync(temp, JSON.stringify(data), { flag: 'wx' });
        renameSyncWithRetry(temp, file, { rename: io.renameSync.bind(io) });
      }
      catch(error){try{io.unlinkSync(temp);}catch{}try{onError(error);}catch{}}
    }
  }
  return {
    event(event) {
      flush();
      if(event.type==='agent_start') {pending.clear();startedAt=Date.now();}
      if(event.type==='message_end'&&event.message?.role==='assistant') {
        const data={version:1,replyStartedAt:startedAt,replyEndedAt:Date.now()};
        if(!valid(data))return event;
        pending.set(event.message,data);
        return {...event,message:{...event.message,replyStartedAt:data.replyStartedAt,replyEndedAt:data.replyEndedAt,durationMs:data.replyEndedAt-data.replyStartedAt}};
      }
      if(event.type==='agent_end'){pending.clear();startedAt=undefined;}
      return event;
    },
  };
}
