import { t } from '../../core/i18n.mjs';
import {retryTarget} from './retry-target.mjs';
import {configuredModel} from './session-models.mjs';

export function createSessionRoutes({tasks,host,managers,directory,create,archived,emit}) {
 const accepted=new Map();
 const fail=(message,status=409)=>{throw Object.assign(new Error(message),{status});};
 const current=record=>{try{host.assertLive(record);}catch(e){e.status??=409;throw e;}};
 function remember(key){if(!key)return;accepted.set(key,true);if(accepted.size>2000)accepted.delete(accepted.keys().next().value);}
 const promptRequestId = body => typeof body.requestId === 'string' && /^[a-zA-Z0-9-]{16,80}$/.test(body.requestId)
   ? body.requestId : null;

 function planPrompt(body, manager) {
   let text = String(body.message || '');
   let images = (Array.isArray(body.images) ? body.images : [])
     .filter(image => image && typeof image.data === 'string' && /^image\//.test(String(image.mimeType || '')))
     .map(({data, mimeType}) => ({type:'image', data, mimeType}));
   if (!body.retryEntryId && !text.trim() && !images.length) fail(t('error.emptyMessage'), 400);

   let branch = null;
   if (body.retryEntryId) {
     let retry;
     try { retry = retryTarget(manager, body.retryEntryId); }
     catch (error) { error.status = 400; throw error; }
     ({text, images} = structuredClone(retry));
     branch = {parentId:retry.parentId, retry:true};
   } else if (body.branchLeafId) {
     const entry = manager.getEntry(body.branchLeafId);
     if (!entry || manager.getEntries().some(child => child.parentId === entry.id)) fail(t('error.routeUpdated'));
     if (entry.id !== manager.getLeafId()) branch = {parentId:entry.id};
   }
   return {text, images, branch};
 }

 function branchCopy(manager, {parentId}) {
   const copy = managers.open(manager.getSessionFile(), directory, manager.getCwd());
   if (parentId) copy.branch(parentId);
   else copy.resetLeaf();
   return copy;
 }

 function queuePrompt(record, {text, images}, requestId, key, ack) {
   const message = {role:'user', content:text, images, timestamp:Date.now(), requestId};
   const releasePrompt = tasks.beginPrompt(record, message);
   try {
     remember(key);
     emit(record, {kind:'user', message});
     emit(record, {kind:'streaming', value:true});
     ack({ok:true});
   } catch (error) {
     if (key) accepted.delete(key);
     releasePrompt();
     throw error;
   }

   void Promise.resolve().then(() => {
     current(record);
     return tasks.prompt(record, releasePrompt, text, images.length ? {images} : undefined);
   }).catch(error => emit(record, {kind:'error', message:error?.message || String(error)}))
     .finally(() => {
       releasePrompt();
       emit(record, {kind:'streaming', value:false});
       emit(record, {kind:'done'});
     });
 }

 async function send(record, load, panel, ack) {
   current(record);
   // Reserve before reading the body, but still acknowledge a duplicate while the original runs.
   const releaseNavigation = tasks.busy(record) ? null : tasks.begin(record, 'navigation');
   let branchAgent, branchPublished = false;
   try {
     const body = structuredClone(await load());
     const requestId = promptRequestId(body);
     const key = requestId ? `${panel || ''}:${requestId}` : null;
     if (key && accepted.has(key)) { ack({ok:true}); return; }
     current(record);
     if (!releaseNavigation) fail(t('error.conversationBusy'));
     const checkNavigation = () => {
       current(record);
       tasks.assertPermit(record, releaseNavigation, 'navigation');
     };
     checkNavigation();
     tasks.claim(record, releaseNavigation, 'navigation');
     const locked = await archived(record.session.sessionId);
     checkNavigation();
     if (locked) fail(t('error.archivedNoSend'), 403);
      const unavailable = record.session.unavailableModel;
      if (unavailable) fail(t('model.explicitUnavailable', { model: `${unavailable.provider}/${unavailable.id}` }), 409);
      if (!configuredModel(record.session)) fail(t('error.noModel'), 409);
     if (!host.isSelected(record) || (body.sessionId && body.sessionId !== record.session.sessionId)) fail(t('error.sessionChangedNotSent'));

     const manager = record.session.sessionManager;
     const prompt = planPrompt(body, manager);
     let destination = record;
     if (prompt.branch) {
       branchAgent = await create(branchCopy(manager, prompt.branch), manager.getCwd(),
         prompt.branch.retry ? record.session : undefined, { retry:!!prompt.branch.retry });
       checkNavigation();
       if (!host.isSelected(record)) fail(t('error.sessionChangedNotSent'));
       if (!configuredModel(branchAgent)) {
         const model = branchAgent.unavailableModel;
         fail(model ? t('model.explicitUnavailable', {model:`${model.provider}/${model.id}`}) : t('error.noModel'));
       }
       try { host.publish(branchAgent, {branchChanged:true}); }
       finally { branchPublished = host.selected()?.session === branchAgent; }
       if (!branchPublished) fail(t('error.routeHandoffFailed'));
       destination = host.selected();
       current(destination);
     }

     releaseNavigation();
     queuePrompt(destination, prompt, requestId, key, ack);
   } finally {
     try {
       if (branchAgent && !branchPublished) {
         try { await branchAgent.shutdownExtensions?.('quit'); }
         finally { branchAgent.dispose?.(); }
       }
     }
     finally { releaseNavigation?.(); }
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
