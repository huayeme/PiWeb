import { t } from '../../shared/i18n.js';
import { PiUI } from './ui-common.js';

export const PiUserMember = (() => {
 let member={name:t('chat.userName'),avatar:''};
 function paint(who){
  who.style.display=member.hidden?'none':'';who.title=member.name||t('chat.userName');
  let image=who.querySelector('img[data-member-avatar]');
  if(!member.avatar){image?.remove();who.classList.remove('avatar-ready');}
  else {if(!image){image=document.createElement('img');image.dataset.memberAvatar='true';image.alt=member.name;image.className='avatar-picture';image.onload=()=>who.classList.add('avatar-ready');image.onerror=()=>who.classList.remove('avatar-ready');who.prepend(image);}if(image.getAttribute('src')!==member.avatar)image.src=member.avatar;}
  const body=who.parentElement?.querySelector('.body');if(body){let label=body.querySelector(':scope > .speaker-name[data-human-member]');if(member.name&&member.name!==t('chat.userName')){if(!label){label=document.createElement('div');label.className='speaker-name';label.dataset.humanMember='true';body.prepend(label);}if(label.textContent!==member.name)label.textContent=member.name;}else label?.remove();}
 }
 const accountName=document.getElementById('sidebarAccountName');
 const accountHost=document.querySelector('.sidebar-account-avatar');
 const account=accountHost?PiUI.components.avatar({}):null;
 accountHost?.append(account.root);
 function paintAccount(){
  const name=member.name||t('chat.userName');
  accountName.textContent=accountName.title=name;
  account?.set({name,src:member.avatar||''});
 }
 function get(){return {name:member.name||t('chat.userName'),avatar:member.avatar||'',hidden:member.hidden===true};}
 function set(value){member=value?{name:value.name||t('chat.userName'),avatar:value.avatar||'',hidden:value.hidden===true}:{name:t('chat.userName'),avatar:'',hidden:false};paintAccount();document.querySelectorAll('.msg.user .who').forEach(paint);}
 new MutationObserver(records=>{for(const record of records)for(const node of record.addedNodes){if(node.nodeType!==1)continue;if(node.matches('.msg.user .who'))paint(node);node.querySelectorAll('.msg.user .who').forEach(paint);}}).observe(document.body,{childList:true,subtree:true});
 return {get,set};
})();
