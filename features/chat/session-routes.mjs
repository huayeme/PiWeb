import { t } from '../../core/i18n.mjs';
import {retryTarget} from './retry-target.mjs';
import {configuredModel} from './session-models.mjs';

export function createSessionRoutes({tasks,host,managers,directory,create,archived,emit}) {
 const accepted=new Map();
 const fail=(message,status=409)=>{throw Object.assign(new Error(message),{status});};
 const current=record=>{try{host.assertLive(record);}catch(e){e.status??=409;throw e;}};
 function remember(key){if(!key)return;accepted.set(key,true);if(accepted.size>2000)accepted.delete(accepted.keys().next().value);}
 async function send(record,load,panel,ack) {
  let release,agent,handedOff=false,key;
  try {
   current(record);

   if(!tasks.busy(record))release=tasks.begin(record,'navigation');
   const body=structuredClone(await load());
   const requestId=typeof body.requestId==='string'&&/^[a-zA-Z0-9-]{16,80}$/.test(body.requestId)?body.requestId:null;
   key=requestId?`${panel||''}:${requestId}`:null;
   if(key&&accepted.has(key)){ack({ok:true});return;}
   current(record);
   if(!release)fail(t('error.conversationBusy'));
   const check=()=>{current(record);tasks.assertPermit(record,release,'navigation');};
   check();tasks.claim(record,release,'navigation');
   const locked=await archived(record.session.sessionId);check();
   if(locked)fail(t('error.archivedNoSend'),403);
   // A reply needs a model; without one the kernel would only fail later, mid-request.
   if(!configuredModel(record.session))fail(t('error.noModel'),409);
   if(!host.isSelected(record)||body.sessionId&&body.sessionId!==record.session.sessionId)fail(t('error.sessionChangedNotSent'));
   let text=String(body.message||'');
   let images=(Array.isArray(body.images)?body.images:[]).filter(i=>i&&typeof i.data==='string'&&/^image\//.test(String(i.mimeType||''))).map(i=>({type:'image',data:i.data,mimeType:i.mimeType}));
   if(!body.retryEntryId&&!text.trim()&&!images.length)fail(t('error.emptyMessage'),400);
   const manager=record.session.sessionManager;
   let target,move=false;
   if(body.retryEntryId){
    let retry;try{retry=retryTarget(manager,body.retryEntryId);}catch(e){e.status=400;throw e;}
    ({text,images}=structuredClone(retry));target=retry.parentId;move=true;
   } else if(body.branchLeafId){
    const entry=manager.getEntry(body.branchLeafId);
    if(!entry||manager.getEntries().some(e=>e.parentId===entry.id))fail(t('error.routeUpdated'));
    target=entry.id;move=target!==manager.getLeafId();
   }
   let destination=record;
   if(move){
    const copy=managers.open(manager.getSessionFile(),directory,manager.getCwd());
    if(target)copy.branch(target);else copy.resetLeaf();
    agent=await create(copy,manager.getCwd());check();
    if(!host.isSelected(record))fail(t('error.sessionChangedNotSent'));
    try {host.publish(agent,{branchChanged:true});} finally {handedOff=host.selected()?.session===agent;}
    if(!handedOff)fail(t('error.routeHandoffFailed'));
    destination=host.selected();current(destination);
   }

   const message={role:'user',content:text,images,timestamp:Date.now(),requestId};
   release();release=tasks.beginPrompt(destination,message);remember(key);
   try {
    emit(destination,{kind:'user',message});
    emit(destination,{kind:'streaming',value:true});ack({ok:true});
   } catch(e){if(key)accepted.delete(key);throw e;}
   const permit=release;release=null;
   void Promise.resolve().then(()=>{current(destination);return tasks.prompt(destination,permit,text,images.length?{images}:undefined);})
    .catch(e=>emit(destination,{kind:'error',message:e?.message||String(e)}))
    .finally(()=>{permit();emit(destination,{kind:'streaming',value:false});emit(destination,{kind:'done'});});
  } finally {
   try{if(agent&&!handedOff)agent.dispose?.();}finally{release?.();}
  }
 }
 async function navigate(record,load) {
  current(record);const release=tasks.begin(record,'navigation');
  const check=()=>{current(record);tasks.assertPermit(record,release,'navigation');if(!host.isSelected(record))fail(t('error.sessionChangedRetry'));};
  try {
   const input=structuredClone(await load());check();
   const locked=await archived(record.session.sessionId);check();
   if(locked)fail(t('error.archivedReadOnly'),403);
   if(input.sessionId!==record.session.sessionId)fail(t('error.sessionChangedRetry'));
   if(!record.session.sessionManager.getEntry(input.entryId))fail(t('error.entryMissing'),404);
   const result=await tasks.navigate(record,release,input.entryId,{summarize:false});check();
   if(result.cancelled||result.aborted)fail(t('error.switchCancelled'));
   tasks.live(record,null);emit(record,{kind:'reset'});
   return structuredClone({ok:true,editorText:result.editorText});
  } finally {release();}
 }
 return Object.freeze({send,navigate});
}
