
(() => {
 window.PiChatManagement={create({request,session,changed}){
 const $=id=>document.getElementById(id),esc=PiUI.attribute,avatarRules=PiChatRules.avatar;
 const avatarTypes=avatarRules.formats.map(format=>format.mime);
 const thinkingLabels={off:t('manage.thinking.off'),minimal:t('manage.thinking.minimal'),low:t('manage.thinking.low'),medium:t('manage.thinking.medium'),high:t('manage.thinking.high'),xhigh:t('manage.thinking.xhigh'),max:t('manage.thinking.max')};
 const toolLabels={none:t('manage.tools.none'),read:t('manage.tools.read'),write:t('manage.tools.write')};
 const avatarFormats=avatarRules.formats.map(format=>format.label).reduce((list,label,index,formats)=>list+(index?(index===formats.length-1?t('common.or'):t('common.listSep')):'')+label,'');
 const invalidAvatar=()=>t('manage.invalidAvatar',{maxMiB:avatarRules.maxMiB,formats:avatarFormats});

 const c=PiUI.components;
 const view=c.modal({title:t('manage.title'),footer:true,onClose:close,dismissOnBackdrop:true,className:'settings-detail-sheet'});
 const panel=view.dialog;panel.id='member-panel';view.close.id='close-panel';document.body.append(panel);
 const form=PiUI.element('form','ui-preferences ui-preferences-flat settings-content settings-form-content');form.id='member-editor';
 const section=(title,group)=>{const block=c.section(t(title));block.append(group);return block;};
 const page=(...sections)=>{const content=PiUI.element('div','settings-page');content.append(...sections);form.append(content);return content;};
 const action=(label,id)=>{const button=c.button(t(label));button.id=id;return button;};
 const memberList=PiUI.element('div');memberList.id='member-list';memberList.setAttribute('role','group');memberList.setAttribute('aria-label',t('manage.member'));memberList.tabIndex=0;
 const profile=c.group();
 const profilePage=page(c.group(memberList),section('manage.identity',profile));
 const avatarPreview=PiUI.element('span');avatarPreview.id='member-avatar-preview';
 const avatarInput=PiUI.element('input');avatarInput.id='member-avatar-file';avatarInput.type='file';avatarInput.accept=avatarTypes.join(',');avatarInput.hidden=true;
 const avatarControls=c.toolbar(action('manage.pickAvatar','pick-member-avatar'),action('manage.clearAvatar','clear-member-avatar'));
 const avatarRow=c.field(t('manage.memberAvatar'),{inline:true,control:avatarControls});
 avatarRow.label.before(avatarPreview);avatarRow.head.classList.add('chat-management-avatar');avatarRow.item.append(avatarInput);
 profile.append(avatarRow.item);
 const agent=c.group();
 const agentPage=page(agent);
 const sessionActions=c.group(
   c.field(t('manage.context'),{inline:true,control:action('manage.compactNow','compact-chat')}).item,
   c.field(t('manage.export'),{inline:true,control:c.toolbar(action('manage.exportMd','export-chat-md'),action('manage.exportJson','export-chat-json'))}).item,
 );
 const sessionPage=page(sessionActions);

 const makeControl=(tag,className,id,label)=>{const node=PiUI.element(tag,className);node.id=id;node.setAttribute('aria-label',label);return node;};
 const nameControl=makeControl('input','txt','member-name',t('manage.name'));nameControl.maxLength=PiChatRules.memberNameLength;
 const promptControl=makeControl('textarea','ta','member-prompt',t('manage.prompt'));promptControl.rows=4;promptControl.maxLength=PiChatRules.promptLength;
 const modelControl=makeControl('select','sel','member-model',t('manage.model'));
 const thinkingControl=makeControl('select','sel','member-thinking',t('manage.thinking'));
 for(const value of PiChatRules.thinkingLevels){const option=PiUI.element('option','',thinkingLabels[value]);option.value=value;thinkingControl.append(option);}
 const toolsControl=makeControl('select','sel','member-tools',t('manage.tools'));
 for(const value of PiChatRules.tools){const option=PiUI.element('option','',toolLabels[value]);option.value=value;toolsControl.append(option);}
 profile.append(c.field(t('manage.name'),{inline:true,control:nameControl}).item);
 const visibilityControl=c.toggle({label:t('manage.showAvatar')});
 visibilityControl.id='member-show-avatar';
 const visibility=c.field(t('manage.showAvatar'),{inline:true,control:visibilityControl}).item;
 profile.append(visibility);
 for(const [label,control] of [[t('manage.model'),modelControl],[t('manage.thinking'),thinkingControl],[t('manage.tools'),toolsControl]])agent.append(c.field(label,{inline:true,control}).item);
 agent.append(c.field(t('manage.prompt'),{control:promptControl}).item);
 view.body.append(form);PiUI.enhanceSelects(form);PiUI.syncSelects(form);
 view.foot.innerHTML=`<span id="saved" class="foot-note" role="status"></span><button class="ui-button" id="cancel-chat-management" type="button">${esc(t('common.cancel'))}</button><button class="ui-button ui-primary" type="submit" form="member-editor">${esc(t('common.save'))}</button>`;
 const button=document.createElement('button');button.type='button';button.id='open-chat-management';button.className='ghost';button.innerHTML=PiUI.icons.groupManage;button.title=button.ariaLabel=t('manage.title');button.setAttribute('aria-controls','member-panel');button.setAttribute('aria-expanded','false');
 const tree=$('treePreviewToggle'),actions=document.createElement('div');actions.className='conversation-actions';tree.before(actions);if(document.body.classList.contains('chat-only'))actions.append(button);actions.append(tree);
 let editing='ai';
 function renderMembers(){memberList.replaceChildren();for(const [id,data] of [['user',userMember],['ai',aiDraft]]){const item=document.createElement('button');item.type='button';item.className='member-item';item.dataset.memberId=id;item.setAttribute('aria-pressed',String(editing===id));const picture=document.createElement('span');picture.className='member-avatar';picture.setAttribute('aria-hidden','true');if(data.avatar){const image=document.createElement('img');image.src=data.avatar;image.alt='';picture.append(image);}else picture.textContent=(data.name||(id==='ai'?'AI':t('chat.userName'))).slice(0,1);const name=document.createElement('span');name.textContent=data.name||(id==='ai'?'AI':t('chat.userName'));item.append(picture,name);item.disabled=busy||loading||session.archived();item.onclick=()=>{if(editing===id)return;capture();editing=id;editMember();memberList.querySelector('[aria-pressed="true"]')?.focus({preventScroll:true});};memberList.append(item);}}
 const normalizeMember=value=>({name:value?.name||t('chat.userName'),avatar:value?.avatar||'',hidden:value?.hidden===true});
 let userMember=normalizeMember(),aiDraft={};
 const keys=['name','prompt','model','thinking','tools'];let avatar='',baseline='',bound='',busy=false,loading=false;
 const navigator=c.settingsNavigator({...view,pages:[
   {title:'manage.member',icon:'groupManage',content:profilePage},
   {title:'manage.agentSettings',icon:'grid',content:agentPage},
   {title:'manage.session',icon:'history',content:sessionPage},
 ],onSelect:({content})=>{if(content===agentPage&&editing==='user'){capture();editing='ai';editMember();}}});
 function capture(){if(editing==='user')userMember={name:$('member-name').value,avatar,hidden:!$('member-show-avatar').checked};else aiDraft={...Object.fromEntries(keys.map(k=>[k,$('member-'+k).value])),avatar};}
 function editMember(){const human=editing==='user',data=human?userMember:aiDraft;for(const key of keys)$('member-'+key).value=data[key]||'';avatar=data.avatar||'';visibility.hidden=!human;$('member-show-avatar').checked=!data.hidden;paintAvatar();renderMembers();PiUI.syncSelects(form);}
 const draft=()=>{capture();return {...aiDraft,userMember};};
 const dirty=()=>baseline&&JSON.stringify(draft())!==baseline;
 const call=async(data)=>{const response=await request('/api/chat-management',data?{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(data)}:{});const result=await response.json();if(!response.ok)throw new Error(result.error||t('data.readFailed'));return result;};
 const lock=()=>{for(const el of form.elements)el.disabled=busy||loading||session.archived();$('cancel-chat-management').disabled=busy||loading||session.archived();$('close-panel').disabled=busy;navigator.setDisabled(busy||loading);};
 let closing=false,invoker=button;
 async function close(){if(busy||closing)return false;if(dirty()){closing=true;const abandon=await PiUI.confirm(t('manage.discardTitle'),t('manage.discardBody'),t('manage.discardOk'),{danger:true});closing=false;if(!abandon)return false;}$('member-panel').close();button.setAttribute('aria-expanded','false');baseline='';const focusTarget=document.body.classList.contains('chat-only') ? button : (matchMedia('(max-width:820px)').matches ? $('nav') : invoker.isConnected && invoker.getClientRects().length ? invoker : ($('nav').getClientRects().length ? $('nav') : $('sideToggle')));focusTarget.focus();return true;}
 function paintAvatar(){const node=$('member-avatar-preview');node.replaceChildren();if(avatar){const img=document.createElement('img');img.src=avatar;img.alt=t('manage.memberAvatar');node.append(img);}else node.textContent=$('member-name').value.slice(0,1)||"AI";}
 async function open(trigger=button){if($('member-panel').open)return;bound=session.id();if(!bound)return;invoker=trigger;baseline='';navigator.reset({showDetail:false});view.open();button.setAttribute('aria-expanded','true');loading=true;lock();$('saved').textContent=t('manage.loading');$('close-panel').focus();try{const [data,models]=await Promise.all([call(),request('/api/models').then(r=>{if(!r.ok)throw new Error(t('manage.modelsFailed'));return r.json();})]);if(bound!==session.id())throw new Error(t('error.sessionChangedShort'));const items=Array.isArray(models)?models:models.models||[];$('member-model').innerHTML=items.length?items.map(m=>`<option value="${esc(m.provider+'/'+m.id)}">${esc(m.name||m.id)}</option>`).join(''):`<option value="" selected>${esc(t('model.none'))}</option>`;for(const key of keys)$('member-'+key).value=data[key]||'';avatar=data.avatar||'';aiDraft={...data};userMember=normalizeMember(data.userMember);editing='ai';editMember();paintAvatar();baseline=JSON.stringify(draft());$('saved').textContent='';}catch(e){$('saved').textContent=e.message;}finally{loading=false;lock();}}
 async function run(action){if(busy||loading)return;if(bound!==session.id()){$('saved').textContent=t('manage.sessionChangedReopen');return;}busy=true;lock();$('saved').textContent='';try{await action();}catch(e){$('saved').textContent=e.message;}finally{busy=false;lock();}}
 button.onclick=()=>open();$('cancel-chat-management').onclick=close;
 $('member-editor').onsubmit=e=>{e.preventDefault();void run(async()=>{await call(draft());renderMembers();baseline=JSON.stringify(draft());PiUI.showNotice(t('manage.saved'));await changed();});};
 $('compact-chat').onclick=()=>void run(async()=>{
   const button=$('compact-chat');button.textContent=t('manage.compacting');
   try{await call({action:'compact'});PiUI.showNotice(t('manage.compacted'));await changed();}
   finally{button.textContent=t('manage.compactNow');}
 });
 for(const format of ['md','json'])$('export-chat-'+format).onclick=()=>void run(async()=>{const data=await call({action:'export',format});const url=URL.createObjectURL(new Blob([data.text],{type:data.mime})),a=document.createElement('a');a.href=url;a.download=($('member-name').value||t('manage.sessionFile')).replace(/[\/\\:*?"<>|]/g,'_')+'.'+data.extension;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);});
 $('pick-member-avatar').onclick=()=>$('member-avatar-file').click();$('clear-member-avatar').onclick=()=>{avatar='';paintAvatar();};$('member-name').oninput=paintAvatar;
 $('member-avatar-file').onchange=async()=>{const file=$('member-avatar-file').files[0];$('member-avatar-file').value='';if(!file)return;try{if(!avatarTypes.includes(file.type)||file.size>avatarRules.maxMiB*1024*1024)throw new Error(invalidAvatar());const bitmap=await createImageBitmap(file),canvas=document.createElement('canvas'),side=Math.min(bitmap.width,bitmap.height);canvas.width=canvas.height=avatarRules.outputSide;canvas.getContext('2d').drawImage(bitmap,(bitmap.width-side)/2,(bitmap.height-side)/2,side,side,0,0,avatarRules.outputSide,avatarRules.outputSide);bitmap.close();avatar=canvas.toDataURL(avatarRules.outputMime);paintAvatar();}catch(e){$('saved').textContent=e.message;}};
 window.addEventListener('beforeunload',e=>{if(dirty()){e.preventDefault();e.returnValue='';}});
 return {open,canClose:async()=>!dirty()||await PiUI.confirm(t('manage.discardTitle'),t('manage.discardBody'),t('manage.discardOk'),{danger:true})};
 }};
})();
