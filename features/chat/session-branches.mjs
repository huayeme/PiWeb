import { t } from '../../core/i18n.mjs';
import { PiChatRules as chatRules } from '../../shared/chat-rules.js';
import { managementType, savedManagement } from './session-configuration.mjs';

// A copy of a conversation would otherwise carry the same name and read the same in the sidebar,
// so a branch is named after its source with a suffix, numbered when that name is already taken.
// Forking a branch again must not pile the suffix up: （分支）（分支）.
function branchBase(manager) {
  const saved = manager.getSessionName?.();
  if (saved) return saved.replace(/\s*（分支(?: \d+)?）$/, '');
  const first = manager.getBranch().find(e => e.type === 'message' && e.message.role === 'user')?.message.content;
  const text = typeof first === 'string' ? first : (first || []).filter(c => c.type === 'text').map(c => c.text).join(' ');
  return String(text || '').replace(/\s+/g, ' ').trim();
}

export function createSessionBranches({tasks,host,managers,directory,create,archived,existingNames=null}) {
 const fail=(message,status)=>{throw Object.assign(new Error(message),{status});};
 async function fork(record,load) {
  const current=()=>{try{host.assertLive(record);}catch(error){error.status??=409;throw error;}};
  current();
  const release=tasks.begin(record,'branch');
  let agent,handedOff=false;
  const timings={};let phase=performance.now();
  const mark=name=>{const now=performance.now();timings[name]=Math.round(now-phase);phase=now;};
  const check=()=>{current();tasks.assertPermit(record,release,'branch');};
  try {
   tasks.claim(record,release,'branch');
   const input=await load();check();
   if(input.sessionId!==record.session.sessionId)fail(t('error.sessionChangedRefresh'),409);
   const locked=await archived(record.session.sessionId);check();
   if(locked)fail(t('branch.archived'),403);
   const source=record.session.sessionManager;
   const entry=source.getBranch().find(e=>e.id===input.entryId);
   if(!entry||entry.type!=='message'||!['user','assistant'].includes(entry.message.role))fail(t('branch.onlyMessage'),400);
   const isUser=entry.message.role==='user',target=isUser?entry.parentId:entry.id;
   const content=structuredClone(entry.message.content);
   const file=source.getSessionFile(),cwd=source.getCwd();
   mark('validateMs');
   const manager=target?managers.open(file,directory,cwd):managers.create(cwd,directory);
   if(target)manager.createBranchedSession(target);else manager.newSession({parentSession:file});
   const identity = savedManagement(record.session);
   if (Object.keys(identity).length) manager.appendCustomEntry(managementType, identity);
   mark('branchMs');
   agent=await create(manager,cwd);check();
   mark('sessionInitMs');
   const base=(branchBase(source)||t('session.untitled')).slice(0,Math.max(1,chatRules.sessionNameLength-12));
   let name=base+t('branch.nameSuffix');
   if(existingNames){
     const taken=new Set(await existingNames(cwd).catch(()=>[]));
    for(let n=2;taken.has(name);n++)name=base+t('branch.nameSuffixN',{n});
   }
   try{agent.setSessionName(name);}catch{}
   mark('nameMs');

   if(host.isSelected(record)){host.publish(agent);handedOff=true;}
   else {agent.dispose?.();agent=null;fail(t('branch.savedNotOpened'),409);}
   mark('switchMs');
   return {ok:true,timings,text:!isUser?'':typeof content==='string'?content:content.filter(c=>c.type==='text').map(c=>c.text).join('\n'),
    images:isUser&&Array.isArray(content)?content.filter(c=>c.type==='image').map(({data,mimeType})=>({data,mimeType})):[]};
  } finally {
   try {if(agent&&!handedOff)agent.dispose?.();}finally{release();}
  }
 }
 return Object.freeze({fork});
}
