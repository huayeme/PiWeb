import { t } from '../../core/i18n.mjs';

export function createChatTasks() {
 const states=new WeakMap();
 const permits=new WeakMap();
 const state=record=>{const value=states.get(record);if(!value)throw new Error(t('error.sessionNotRegistered'));return value;};
 function attach(record) {
  const value={lease:null,liveMessage:null};states.set(record,value);
  Object.defineProperties(record,{
   streaming:{enumerable:true,get:()=>!!value.lease&&value.lease.kind!=='navigation'},
   treeNavigating:{enumerable:true,get:()=>value.lease?.kind==='navigation'},
   liveMessage:{enumerable:true,get:()=>value.liveMessage === null ? null : structuredClone(value.liveMessage)},
   pendingPrompt:{get:()=>value.lease?.pendingPrompt ?? null},
  });
  return record;
 }
 function busy(record){return !!state(record).lease||record.session.isIdle===false;}
 function begin(record,kind='prompt',pendingPrompt=null){
  const value=state(record);
  if(busy(record))throw Object.assign(new Error(t('error.conversationBusy')),{status:409,code:'TASK_BUSY'});
  const lease={kind,session:record.session,started:false,pendingPrompt};value.lease=lease;
  const release=()=>{if(value.lease===lease)value.lease=null;};
  permits.set(release,{record,lease});
  return release;
 }
 function beginPrompt(record,message){
  return begin(record,'prompt',{after:record.session.sessionManager.getLeafId(),message});
 }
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
 function execute(record,permit,kind,method,args) {
  const granted=permits.get(permit),value=state(record);
  if(!granted||granted.record!==record||granted.lease!==value.lease||value.lease.kind!==kind)
   throw new Error(t('error.taskTicketInvalid'));
  const lease=value.lease;
  if(lease.started)throw new Error(t('error.taskAlreadyStarted'));
  if(record.session!==lease.session)throw new Error(t('error.sessionReplaced'));
  lease.started=true;
  return lease.session[method](...args);
 }
 const prompt=(record,permit,text,options)=>execute(record,permit,'prompt','prompt',[text,options]);
 const compactError = error => /Nothing to compact/i.test(error?.message || '')
   ? Object.assign(new Error(t('manage.nothingToCompact')), {status:409, code:'COMPACT_UNNECESSARY'}) : error;
 const compact=async (record,permit,instructions)=>{try{return await execute(record,permit,'compaction','compact',[instructions]);}catch(error){throw compactError(error);}};
 const navigate=(record,permit,entryId,options)=>execute(record,permit,'navigation','navigateTree',[entryId,options]);
 function live(record,message){state(record).liveMessage=message;}
 async function stop(record,{compaction=false}={}) {
  if(state(record).lease?.kind==='branch')state(record).lease=null;
  if(compaction)record.session.abortCompaction?.();
  await record.session.abort();
 }
 // Stop a scheduled prompt only while its exact lease still owns the session.
 function stopOwned(record,permit){
  assertPermit(record,permit,'prompt');
  return record.session.abort();
 }
 return Object.freeze({attach,busy,begin,beginPrompt,assertPermit,claim,prompt,compact,navigate,live,stop,stopOwned});
}
