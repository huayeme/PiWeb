import { t } from '../../core/i18n.mjs';

export function createChatTasks() {
 const states=new WeakMap();
 const permits=new WeakMap();
 const state=record=>{const value=states.get(record);if(!value)throw new Error(t('error.sessionNotRegistered'));return value;};
 function attach(record) {
  const value={lease:null,liveMessage:null,agentRunning:false};states.set(record,value);
  Object.defineProperties(record,{
   streaming:{enumerable:true,get:()=>value.agentRunning || value.lease?.kind === 'prompt'},
   liveMessage:{enumerable:true,get:()=>value.liveMessage === null ? null : structuredClone(value.liveMessage)},
  });
  return record;
 }
 function busy(record){return !!state(record).lease||record.session.isIdle===false;}
 function begin(record,kind='prompt'){
  const value=state(record);
  if(busy(record))throw Object.assign(new Error(t('error.conversationBusy')),{status:409,code:'TASK_BUSY'});
  const lease={kind, session:record.session, started:false, cancelled:false};value.lease=lease;
  const release=()=>{if(value.lease===lease)value.lease=null;};
  permits.set(release,{record,lease});
  return release;
 }
 const beginPrompt = record => begin(record, 'prompt');
 function assertPermit(record,permit,kind) {
  const granted=permits.get(permit),value=state(record);
  if(!granted||granted.record!==record||granted.lease!==value.lease||value.lease.kind!==kind||record.session!==granted.lease.session)
   throw new Error(t('error.taskTicketInvalid'));
 }
 function claim(record,permit,kind){
  assertPermit(record,permit,kind);
  const lease=state(record).lease;
  if(lease.started)throw new Error(t('error.taskAlreadyStarted'));
  lease.started=true;
 }
 function cancelled(record, permit) {
  const granted = permits.get(permit);
  return granted?.record === record && !!granted.lease.cancelled;
 }
 function prompt(record,permit,text,options) {
  claim(record,permit,'prompt');
  if (cancelled(record, permit)) throw new Error(t('chat.stopped'));
  return record.session.prompt(text, {
   ...options,
   preflightResult(result) {
    options?.preflightResult?.(result);
    if (result === 'started' && cancelled(record, permit)) void record.session.abort().catch(() => {});
   },
  });
 }

 function live(record,message){state(record).liveMessage=message;}
 function agentEvent(record, event) {
  const before = record.streaming;
  if (event.type === 'agent_start') state(record).agentRunning = true;
  else if (event.type === 'agent_settled') state(record).agentRunning = false;
  return before !== record.streaming;
 }
 async function stop(record) {
  const lease = state(record).lease;
  if (lease) lease.cancelled = true;
  if (lease?.kind === 'fork') state(record).lease = null;
  record.session.abortCompaction?.();
  await record.session.abort();
 }
 return Object.freeze({attach,busy,begin,beginPrompt,cancelled,assertPermit,claim,prompt,live,agentEvent,stop});
}
