import { t } from '../../shared/i18n.js';

export const PiPanelBridge = (() => {
  const namespace='pi-panel', version=1, embedded=window.parent!==window;
  const newId=()=>globalThis.crypto?.randomUUID?.() || 'panel-'+Date.now().toString(36)+'-'+Math.random().toString(36).slice(2);
  const panelId=new URLSearchParams(location.search).get('panel') || newId();
  const hostHandlers=new Map(), clientHandlers=new Map(), pending=new Map();
  let identify, hostInstalled=false, readyResolve;
  let state={restoring:true,sides:{},active:null};
  const ready=new Promise(resolve=>readyResolve=resolve);
  if(!embedded) {state.restoring=false;readyResolve();}
  const envelope=(type,name,data,id)=>({namespace,version,type,name,data,id});
  const send=(target,message)=>target.postMessage(message,location.origin);
  const valid=message=>message?.namespace===namespace && message.version===version && ['event','request','response'].includes(message.type) && typeof message.name==='string';
  function receiveState(value) {
    state=value;
    if(value.appearance)for(const key of ['theme','style']) {
      if(value.appearance[key]) {if(document.documentElement.dataset[key]!==value.appearance[key])document.documentElement.dataset[key]=value.appearance[key];}
      else if(document.documentElement.dataset[key]!==undefined)delete document.documentElement.dataset[key];
    }
    if(!value.restoring)readyResolve();
    window.dispatchEvent(new Event('workbenchresize'));
  }
  clientHandlers.set('host-state',receiveState);
  clientHandlers.set('resize',()=>window.dispatchEvent(new Event('workbenchresize')));
  async function dispatch(handlers,message,source,reply) {
    const handler=handlers.get(message.name);
    if(message.type==='event') { if(handler)try{await handler(message.data,source);}catch(error){console.error("[panel-bridge]",error);} return; }
    if(message.type!=='request')return;
    try {
      if(!handler)throw new Error(t('panel.unsupported')+message.name);
      const data=await handler(message.data,source);
      reply({...envelope('response',message.name,data,message.id),ok:true});
    }catch(error){reply({...envelope('response',message.name,null,message.id),ok:false,error:error.message});}
  }
  function response(message,source) {
    const record=pending.get(message.id);
    if(!record || record.source!==source || record.name!==message.name)return;
    pending.delete(message.id);clearTimeout(record.timer);
    if(message.ok)record.resolve(message.data);else record.reject(new Error(message.error||t('panel.failed')));
  }
  window.addEventListener('message',event=>{
    if(event.origin!==location.origin || !valid(event.data))return;
    const message=event.data;
    if(embedded) {
      if(event.source!==window.parent)return;
      if(message.type==='response')response(message,event.source);
      else void dispatch(clientHandlers,message,null,value=>send(event.source,value));
    } else if(hostInstalled) {
      const panel=identify(event.source);
      if(!panel)return;
      if(message.type==='response')response(message,event.source);
      else void dispatch(hostHandlers,message,panel,value=>send(event.source,value));
    }
  });
  function requestTo(target,handlers,name,data,source) {
    if(!target)return Promise.resolve().then(()=>{
      const handler=handlers.get(name);if(!handler)throw new Error(t('panel.unsupported')+name);
      return handler(data,source);
    });
    const id=newId();
    return new Promise((resolve,reject)=>{
      const timer=setTimeout(()=>{pending.delete(id);reject(new Error(t('panel.timeout')));},name==='can-close'?120000:5000);
      pending.set(id,{source:target,name,resolve,reject,timer});
      try { send(target,envelope('request',name,data,id)); }
      catch(error) {clearTimeout(timer);pending.delete(id);reject(error);}
    });
  }
  function notify(name,data) {
    if(embedded)send(window.parent,envelope('event',name,data));
    else void dispatch(hostHandlers,envelope('event',name,data),'chat',()=>{});
  }
  const bridge={embedded,panelId,newId,get hosted(){return embedded||hostInstalled;},get state(){return state;},ready,
    notify,request:(name,data)=>requestTo(embedded?window.parent:null,hostHandlers,name,data,'chat'),
    handle:(name,handler)=>clientHandlers.set(name,handler),
    onHost:(name,handler)=>hostHandlers.set(name,handler),
    installHost(resolvePanel){identify=resolvePanel;hostInstalled=true;},
    requestClient:(target,name,data)=>requestTo(target,clientHandlers,name,data,null),
    notifyClient(target,name,data){if(target)send(target,envelope('event',name,data));else void dispatch(clientHandlers,envelope('event',name,data),null,()=>{});},
    publish(value,targets=[]){receiveState(value);for(const target of targets)send(target,envelope('event','host-state',value));},
  };
  if(embedded || new URLSearchParams(location.search).has('chatOnly'))document.body.classList.add('chat-only');
  if(embedded) {
    for(const name of ['pointerdown','focusin'])document.addEventListener(name,()=>notify('panel-focus'),true);
    window.addEventListener('load',()=>notify('panel-ready'));
  }
  return bridge;
})();
