import { t } from '../../shared/i18n.js';
import { PiToast } from './toast.js';

export const PiUI = (() => {
const svg = (body, { size = 24, stroke = '1.65', cls = '' } = {}) =>
  `<svg${cls ? ` class="${cls}"` : ''} viewBox="0 0 ${size} ${size}" fill="none" stroke="currentColor" stroke-width="${stroke}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
const iconSVG = (path, opts) => svg(`<path d="${path}"/>`, opts);
const ICON = {
  disclosure: svg('<path d="m4.5 2.5 3.5 3.5-3.5 3.5"/>', { size: 12, stroke: '1.6' }),
  moreCircle: svg('<circle cx="12" cy="12" r="9"/><g fill="currentColor" stroke="none"><circle cx="8" cy="12" r="1.15"/><circle cx="12" cy="12" r="1.15"/><circle cx="16" cy="12" r="1.15"/></g>'),
  more: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><circle cx="5.5" cy="12" r="1.35"/><circle cx="12" cy="12" r="1.35"/><circle cx="18.5" cy="12" r="1.35"/></svg>',
  moreVertical: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><circle cx="12" cy="5.5" r="1.35"/><circle cx="12" cy="12" r="1.35"/><circle cx="12" cy="18.5" r="1.35"/></svg>',
  delete: iconSVG('M3 6h18M8 6V4.5A1.5 1.5 0 0 1 9.5 3h5A1.5 1.5 0 0 1 16 4.5V6M5 6l1 13a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2l1-13M10 10.5v6M14 10.5v6'),
  folder: iconSVG('M3 7a2 2 0 0 1 2-2h4.2a2 2 0 0 1 1.6.8l1.2 1.6a1 1 0 0 0 .8.4H19a2 2 0 0 1 2 2V17a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7Z'),
  file: iconSVG('M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9l-6-6ZM14 3v6h6M8 13h8M8 17h5'),
  grid: svg('<rect x="3.5" y="3.5" width="7" height="7" rx="1.5"/><rect x="13.5" y="3.5" width="7" height="7" rx="1.5"/><rect x="3.5" y="13.5" width="7" height="7" rx="1.5"/><rect x="13.5" y="13.5" width="7" height="7" rx="1.5"/>'),
  search: svg('<circle cx="11" cy="11" r="7.5"/><path d="m20.5 20.5-4.2-4.2"/>'),
  chevronLeft: iconSVG('m14.5 6-6 6 6 6'),
  chevronRight: iconSVG('m9.5 6 6 6-6 6'),
  chevronDown: iconSVG('m6 9.5 6 6 6-6'),
  download: iconSVG('M12 4v11m0 0-4-4m4 4 4-4M4 17v1a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-1'),
  compact: iconSVG('M4 12h16M12 3.5V9m-3-2.5L12 9l3-2.5M12 20.5V15m-3 2.5L12 15l3 2.5'),
  upload: iconSVG('M12 15V4m0 0-4 4m4-4 4 4M4 17v1a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-1'),
  check: iconSVG('m5 12.5 4.5 4.5L19 7'),
  info: svg('<circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8h.01"/>'),
  alert: svg('<circle cx="12" cy="12" r="9"/><path d="M12 8v4.5M12 16h.01"/>'),
  shieldCheck: iconSVG('M12 21s7.5-3.5 7.5-9.5V5.5L12 3 4.5 5.5v6C4.5 17.5 12 21 12 21Zm-3-9 2 2 4-4'),
  package: iconSVG('m12 3 8 4.5v9L12 21l-8-4.5v-9L12 3Zm-8 4.5L12 12l8-4.5M12 12v9M8 5.25l8 4.5'),
  eye: svg('<path d="M2.5 12s3.5-6.5 9.5-6.5S21.5 12 21.5 12s-3.5 6.5-9.5 6.5S2.5 12 2.5 12Z"/><circle cx="12" cy="12" r="3"/>'),
  eyeOff: svg('<path d="M10.6 5.6A9.8 9.8 0 0 1 12 5.5c6 0 9.5 6.5 9.5 6.5a16.8 16.8 0 0 1-2.6 3.5M14.1 14.1a3 3 0 0 1-4.2-4.2M6.7 7.1A16.5 16.5 0 0 0 2.5 12s3.5 6.5 9.5 6.5c1.5 0 2.9-.4 4.1-1"/><path d="m3 3 18 18"/>'),
  groupManage: svg('<circle cx="9" cy="8" r="3"/><path d="M3 19.5a6 6 0 0 1 12 0M16 5.5a2.7 2.7 0 0 1 0 5M18 14a4.5 4.5 0 0 1 3 4.5v1"/>'),
  history: iconSVG('M3.5 12a8.5 8.5 0 1 0 2.5-6M3.5 4.5V8h3.5M12 7.5V12l3 1.8'),
  archive: svg('<rect x="3" y="4" width="18" height="4.5" rx="1.5"/><path d="M5 8.5V18a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8.5M10 13h4"/>'),
  restore: svg('<rect x="3" y="4" width="18" height="4.5" rx="1.5"/><path d="M5 8.5V18a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8.5M12 16.5v-5m-2.5 2.5L12 11.5l2.5 2.5"/>'),
  rename: iconSVG('M12 4H6a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-6M18.4 3.6a2.1 2.1 0 1 1 3 3L12 16l-4 1 1-4 9.4-9.4Z'),
  star: iconSVG('M12 3.5l2.6 5.3 5.9.8-4.2 4.1 1 5.8-5.3-2.8-5.3 2.8 1-5.8-4.2-4.1 5.9-.8L12 3.5Z'),
  swap: iconSVG('M4 8h16m-3.5-3.5L20 8l-3.5 3.5M20 16H4m3.5-3.5L4 16l3.5 3.5'),
  workspaceSwitch: iconSVG('M4 8h16m-3.5-3.5L20 8l-3.5 3.5M20 16H4m3.5-3.5L4 16l3.5 3.5'),
  workspaceSettings: svg('<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.6 1.6 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.6 1.6 0 0 0-1.8-.3 1.6 1.6 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.6 1.6 0 0 0-1-1.5 1.6 1.6 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.6 1.6 0 0 0 .3-1.8 1.6 1.6 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.6 1.6 0 0 0 1.5-1 1.6 1.6 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.6 1.6 0 0 0 1.8.3h.1a1.6 1.6 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.6 1.6 0 0 0 1 1.5 1.6 1.6 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.6 1.6 0 0 0-.3 1.8v.1a1.6 1.6 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.6 1.6 0 0 0-1.5 1Z"/>'),
  bubble: iconSVG('M7 4h10a4 4 0 0 1 4 4v6.5a4 4 0 0 1-4 4H9.5L5 21l1-3.5A4 4 0 0 1 3 14.5V8a4 4 0 0 1 4-4Z'),
  bare: iconSVG('M4 6.5h12M4 12h16M4 17.5h10'),
  sidebar: svg('<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M9 4v16"/>'),
  split: svg('<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M12 4v16"/>'),
  terminal: svg('<rect x="3" y="4" width="18" height="16" rx="2"/><path d="m7.5 9.5 3 2.5-3 2.5M12.5 14.5h4"/>'),
  connection: iconSVG('M10 13a4.5 4.5 0 0 0 6.4 0l2.1-2.1a4.5 4.5 0 0 0-6.4-6.4L10.8 5.8M14 11a4.5 4.5 0 0 0-6.4 0l-2.1 2.1a4.5 4.5 0 0 0 6.4 6.4l1.3-1.3'),
  settings: svg('<path d="M3 7h4.5M12.5 7H21M3 17h9.5M17.5 17H21"/><circle cx="10" cy="7" r="2.5"/><circle cx="15" cy="17" r="2.5"/>'),
  logout: iconSVG('M9 4H6a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h3M15.5 16l4-4-4-4M19.5 12H9'),
  copy: svg('<rect x="8.5" y="8.5" width="12" height="12" rx="2"/><path d="M5.5 15.5a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2"/>'),
  quote: iconSVG('M7 18.5H5.5a2.5 2.5 0 0 1-2.5-2.5V6.5A2.5 2.5 0 0 1 5.5 4h13A2.5 2.5 0 0 1 21 6.5V16a2.5 2.5 0 0 1-2.5 2.5H11l-4 2.5v-2.5ZM8.5 8.5v3h2M13.5 8.5v3h2'),
  retry: iconSVG('M20 4.5v5h-5M19.5 9.5a8 8 0 1 0 1 6.5'),
  fork: svg('<circle cx="6.5" cy="6" r="2.25"/><circle cx="17.5" cy="6" r="2.25"/><circle cx="12" cy="18" r="2.25"/><path d="M17.5 8.25V10a2 2 0 0 1-2 2h-7a2 2 0 0 1-2-2V8.25M12 12v3.75"/>'),
  tree: svg('<rect x="9" y="3.5" width="6" height="5" rx="1.5"/><path d="M12 8.5v3.5M6 15.5V14a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v1.5"/><rect x="3" y="15.5" width="6" height="5" rx="1.5"/><rect x="15" y="15.5" width="6" height="5" rx="1.5"/>'),
  close: iconSVG('M6 6l12 12M18 6 6 18'),
  plus: iconSVG('M12 5v14M5 12h14'),
  minus: iconSVG('M5 12h14'),
  pi: iconSVG('M4.5 6h15M8.5 6v12.5M16 6v9.5a2.5 2.5 0 0 0 3 2.4'),
  systemTheme: svg('<rect x="3" y="4" width="18" height="12.5" rx="2"/><path d="M12 16.5V20M8 20h8"/>'),
  image: svg('<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="8.5" cy="9.5" r="1.5"/><path d="m4 17.5 4.8-4.5a2 2 0 0 1 2.8 0L16 17.5"/>'),
  paperclip: iconSVG('m20 11.2-7.8 7.8a4.6 4.6 0 0 1-6.5-6.5l8-8a3.1 3.1 0 0 1 4.4 4.4l-7.8 7.8a1.6 1.6 0 0 1-2.2-2.2l7-7'),
  emoji: svg('<circle cx="12" cy="12" r="9"/><path d="M8.5 14.2a4.3 4.3 0 0 0 7 0"/><g fill="currentColor" stroke="none"><circle cx="9.2" cy="9.8" r="1.15"/><circle cx="14.8" cy="9.8" r="1.15"/></g>'),
  mic: svg('<rect x="9" y="3" width="6" height="10.5" rx="3"/><path d="M5.5 11.5a6.5 6.5 0 0 0 13 0M12 18v3M9 21h6"/>'),
  caret: iconSVG('m6 9.5 6 6 6-6', { stroke: '1.9' }),
  user: svg('<circle cx="12" cy="8" r="3.5"/><path d="M5 20a7 7 0 0 1 14 0"/>'),
  done: iconSVG('m5 12.5 4.5 4.5L19 7', { stroke: '1.9' }),
  tick: iconSVG('m5 12.5 4.5 4.5L19 7', { stroke: '1.9', cls: 'tick' }),
};
const esc = (s) => String(s).replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" }[c]));
const attribute = value => esc(value).replace(/"/g, '&quot;');
const shortPath = (p) => String(p || "").replace(/^(?:\/(?:home|Users)\/[^/]+|[A-Za-z]:\\Users\\[^\\]+)/i, "~");

// Overlays share background isolation and focus restoration without native dialogs.
const FOCUSABLE='a[href],button,input,select,textarea,summary,[tabindex]';
const tabbableItems = root => [...root.querySelectorAll(FOCUSABLE)].filter(el =>
  el.tabIndex >= 0 && !el.matches(':disabled') && !el.closest('[inert]') &&
  el.getClientRects().length && getComputedStyle(el).visibility === 'visible');
function trapFocus(root,event){
  const items=tabbableItems(root),active=document.activeElement;
  const direction=event.shiftKey?Node.DOCUMENT_POSITION_FOLLOWING:Node.DOCUMENT_POSITION_PRECEDING;
  // A programmatically focused heading or dialog can also be a tab boundary.
  if(root.contains(active) && items.some(el=>el.compareDocumentPosition(active)&direction))return;
  event.preventDefault();
  (event.shiftKey?items.at(-1):items[0])?.focus();
}
const overlays = [], isolated = new Set(); // Only undo inert attributes owned here.
function syncOverlayBackground(){
  const top=overlays.at(-1)?.back;
  for(const node of isolated){
    if(!top || node===top || node.parentElement!==document.body){node.inert=false;isolated.delete(node);}
  }
  if(top)for(const node of document.body.children){
    if(node!==top&&!node.inert){node.inert=true;isolated.add(node);}
  }
  document.body.classList.toggle('sheet-open',!!top);
}
let overlayObserver;
function restoreFocus(target, allowTemporaryTabIndex=false){
  if(!target?.isConnected || target.closest('[inert]') || !target.getClientRects().length) return false;
  const temporary=allowTemporaryTabIndex&&target.tabIndex<0&&!target.hasAttribute('tabindex');
  if(temporary)target.tabIndex=-1;
  target.focus({preventScroll:true});
  const focused=document.activeElement===target;
  if(temporary){
    const cleanup=()=>{if(target.getAttribute('tabindex')==='-1')target.removeAttribute('tabindex');};
    if(focused)target.addEventListener('blur',cleanup,{once:true});else cleanup();
  }
  return focused;
}
function activateOverlay(back, focus, fallback){
  const active=document.activeElement;
  const previous=active===document.body?null:active;
  const scope=previous?.closest('[role="dialog"],main');
  closeSelect();
  document.body.append(back);
  back.hidden=false;
  const entry={back,focus};
  overlays.push(entry);
  overlayObserver ??= new MutationObserver(syncOverlayBackground);
  overlayObserver.observe(document.body,{childList:true});
  syncOverlayBackground();
  restoreFocus(focus);
  return (remove=false)=>{
    const index=overlays.indexOf(entry);
    if(index<0)return false;
    const wasTop=index===overlays.length-1;
    overlays.splice(index,1);
    if(remove)back.remove();else back.hidden=true;
    syncOverlayBackground();
    if(!overlays.length)overlayObserver.disconnect();
    if(wasTop&&!restoreFocus(previous)){
      const top=overlays.at(-1);
      const candidates=top?[scope?.querySelector('.sheet-title,h1,h2'),top.focus]
        :[fallback?.(),scope?.querySelector('h1,h2'),scope,document.querySelector('main'),document.querySelector('header'),document.body];
      candidates.some(target=>restoreFocus(target,true));
    }
    return true;
  };
}
function showOverlay(back,{focus=null,onEscape=null,dismissOnBackdrop=false}={}){
  const deactivate=activateOverlay(back,focus||back.querySelector('[autofocus]')||back);
  const close=()=>deactivate(true);
  const escape=()=>(onEscape||close)();
  back.addEventListener('keydown',event=>{
    if(event.key==='Escape'){event.preventDefault();event.stopPropagation();escape();}
    else if(event.key==='Tab')trapFocus(back,event);
  });
  if(dismissOnBackdrop)back.addEventListener('mousedown',event=>{if(event.target===back)escape();});
  return {close};
}

function decision({title, tip='', okText=t('ui.ok'), danger=false, value, notice=false, cancelText=t('ui.cancel')}) {
  return new Promise(resolve=>{
    const dialog=element('div','modal-back'+(danger?' danger-confirm':''));
    dialog.setAttribute('role','dialog');dialog.setAttribute('aria-modal','true');dialog.setAttribute('aria-label',title);dialog.tabIndex=-1;
    const content=tip||value!==undefined?`<div class="modal-content"><p class="tip">${tip}</p></div>`:'';
    dialog.innerHTML=`<form class="modal"><h3>${esc(title)}</h3>${content}</form>`;
    const cancelButton=components.button(cancelText);
    const okButton=components.button(okText,{kind:'primary',type:'submit'});
    const acts=element('div','modal-acts ui-toolbar ui-actions-end');
    acts.append(cancelButton,okButton);
    dialog.querySelector('form').append(acts);
    if(notice)cancelButton.hidden=true;
    let input;
    if(value!==undefined){input=document.createElement('input');input.className='txt';input.value=String(value);input.setAttribute('aria-label',title);dialog.querySelector('.modal-content').append(input);}
    let lifecycle=null,settled=false;
    const finish=result=>{if(settled)return;settled=true;lifecycle.close();resolve(result);};
    dialog.querySelector('form').onsubmit=event=>{event.preventDefault();finish(input?input.value:true);};
    cancelButton.onclick=()=>finish(input?null:false);
    lifecycle=showOverlay(dialog,{focus:input||(danger?cancelButton:okButton),onEscape:()=>finish(input?null:false),dismissOnBackdrop:true});
    input?.select();
  });
}
function askConfirm(title,tip,okText,options={}){return decision({title,tip,okText,...options});}
function askPrompt(title,value=''){return decision({title,value});}
function confirmText(message,{title=t('ui.confirmTitle'),okText=t('ui.ok'),danger=false,cancelText}={}){return askConfirm(title,esc(message),okText,{danger,cancelText});}

function element(tag, cls, text) {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text != null) node.textContent = text;
  return node;
}
function aiStatus(event) {
  if (event.type === 'tool_execution_start') return t('activity.executing');
  if (event.type === 'message_update') {
    const type = event.assistantMessageEvent?.type || '';
    if (type.startsWith('thinking_')) return t('activity.thinking');
    if (type.startsWith('text_')) return t('activity.output');
  }
  return null;
}
function viewImage(source) {
  const viewer = element('div', 'chat-image-viewer');
  viewer.setAttribute('role', 'dialog'); viewer.setAttribute('aria-modal', 'true');
  viewer.setAttribute('aria-label', t('ui.imageAlt')); viewer.tabIndex = -1;
  const image = document.createElement('img'); image.src = source; image.alt = t('ui.imageAlt');
  const close = document.createElement('button'); close.type = 'button';
  close.className = 'ghost'; close.setAttribute('aria-label', t('ui.closeImage')); close.innerHTML = ICON.close;
  let lifecycle = null;
  close.onclick = () => lifecycle.close();
  viewer.append(image, close);
  lifecycle = showOverlay(viewer, {focus:close, onEscape:() => lifecycle.close(), dismissOnBackdrop:true});
}

// Every short notice goes through the global queue; controls that show results inline must not use it.
function showNotice(text, options) {
  return PiToast.show(text, options);
}
let openSelect=null;
const selectParts=new WeakMap();
function closeSelect(){
  if(!openSelect)return;
  const {button,menu,modal,onModalClose}=openSelect;
  openSelect=null;
  modal?.removeEventListener('close',onModalClose);
  menu.remove();
  button.setAttribute('aria-expanded','false');
}
// Keyboard resize and pan can change the visible rectangle without resizing the layout viewport.
function visibleViewport(){
  const view=window.visualViewport, root=document.documentElement;
  return {left:view?.offsetLeft ?? 0,top:view?.offsetTop ?? 0,width:view?.width ?? root.clientWidth,height:view?.height ?? root.clientHeight};
}
function placeSelect(state, view){
  const {button,menu}=state;
  const rect=button.getBoundingClientRect(),gap=6,margin=8;
  const right=view.left+view.width,bottom=view.top+view.height;
  if(!button.isConnected || !menu.isConnected || !rect.width || !rect.height ||
    rect.bottom<=view.top || rect.top>=bottom || rect.right<=view.left || rect.left>=right){closeSelect();return false;}
  menu.style.maxWidth=`${Math.max(1,view.width-2*margin)}px`;
  menu.style.width=`${Math.max(rect.width,200)}px`;
  const above=rect.top-view.top-gap-margin,below=bottom-rect.bottom-gap-margin;
  const natural=menu.scrollHeight+menu.offsetHeight-menu.clientHeight;
  const upwards=natural>below && above>below;
  const height=Math.floor(Math.min(upwards?above:below,480,view.height*.6));
  if(height<1){closeSelect();return false;}
  menu.style.maxHeight=`${height}px`;
  menu.style.left=`${Math.max(view.left+margin,Math.min(rect.left,right-menu.offsetWidth-margin))}px`;
  menu.style.top=`${upwards?rect.top-gap-menu.offsetHeight:rect.bottom+gap}px`;
  state.rect=rect;
  return true;
}
function syncViewport(){
  const view=visibleViewport(),style=document.documentElement.style;
  for(const [name,value] of Object.entries(view))style.setProperty(`--view-${name}`,`${value}px`);
  if(openSelect)placeSelect(openSelect,view);
}
function syncGuidedField(field, input) {
  if (!field || !input || field.dataset.guidedBound) return;
  field.dataset.guidedBound = '1';
  const sync = () => { field.dataset.filled = input.value.length > 0 ? 'true' : 'false'; };
  input.addEventListener('input', sync);
  input.addEventListener('change', sync);
  input.form?.addEventListener('reset', () => queueMicrotask(sync));
  sync();
}
function initialize() {
  if (initialized) return;
  initialized = true;
  for (const button of document.querySelectorAll('[data-ui-icon]')) {
    button.innerHTML = ICON[button.dataset.uiIcon];
  }
  for (const field of document.querySelectorAll('.ui-guided-field')) {
    syncGuidedField(field, field.querySelector('input,textarea'));
  }
  document.addEventListener('pointerdown',event=>{if(openSelect&&!openSelect.menu.contains(event.target)&&!openSelect.button.contains(event.target))closeSelect();},true);
  document.addEventListener('keydown',event=>{if(openSelect&&event.key==='Escape'){event.preventDefault();event.stopPropagation();const button=openSelect.button;closeSelect();button.focus();}},true);
  document.addEventListener('click', event => {
    const image = event.target.closest?.('img.output-image');
    if (!image) return;
    event.preventDefault();
    viewImage(image.currentSrc || image.src);
  });
  window.addEventListener('resize',syncViewport);
  window.visualViewport?.addEventListener('resize',syncViewport);
  window.visualViewport?.addEventListener('scroll',syncViewport);
  syncViewport();
  document.addEventListener('scroll',event=>{if(!openSelect||openSelect.menu.contains(event.target))return;const rect=openSelect.button.getBoundingClientRect();if(Math.abs(rect.top-openSelect.rect.top)<1&&Math.abs(rect.left-openSelect.rect.left)<1)return;closeSelect();},true);
}
let initialized = false;
function enhanceSelect(select){
  if(select.dataset.enhanced)return;select.dataset.enhanced='1';
  const button=document.createElement('button');button.type='button';button.className='sel custom-sel';
  if(select.classList.contains('ui-toolbar-kit-select'))button.classList.add('ui-toolbar-kit-select');
  button.setAttribute('aria-haspopup','listbox');button.setAttribute('aria-expanded','false');button.setAttribute('aria-label',select.getAttribute('aria-label')||'');
  const label=element('span');button.append(label);
  const sync=()=>{const option=select.selectedOptions[0];label.textContent=option?option.textContent:'';button.disabled=select.disabled;button.hidden=select.hidden;};
  sync();
  const observer=new MutationObserver(sync);observer.observe(select,{childList:true,subtree:true,attributes:true,attributeFilter:['disabled','hidden']});
  selectParts.set(select,{button,sync});
  if(select.parentNode)select.after(button);select.classList.add('native-select');
  button.onclick=()=>{
    if(openSelect&&openSelect.button===button){closeSelect();return;}
    closeSelect();
    const menu=document.createElement('div');menu.className='menu dd';menu.setAttribute('role','listbox');menu.tabIndex=-1;
    const options=[...select.options];
    for(const option of options){
      const item=document.createElement('button');item.type='button';item.className='item';item.setAttribute('role','option');
      item.setAttribute('aria-checked',String(option.selected));item.disabled=option.disabled;
      item.innerHTML = `${ICON.tick}<span class="label"></span>`;
      item.querySelector('.label').textContent=option.textContent;
      item.onclick=()=>{select.value=option.value;select.dispatchEvent(new Event('change',{bubbles:true}));closeSelect();button.focus();sync();};
      menu.append(item);
    }
    const modal=button.closest('[role="dialog"]');
    (modal||document.body).append(menu);
    if(modal&&typeof menu.showPopover==='function'){
      // Keep focus within the dialog while escaping its clipping region.
      menu.setAttribute('popover','manual');
      menu.showPopover();
    }
    menu.onkeydown=event=>{const items=[...menu.querySelectorAll('.item:not(:disabled)')],index=items.indexOf(document.activeElement);if(event.key==='ArrowDown'){event.preventDefault();(items[index+1]||items[0])?.focus();}else if(event.key==='ArrowUp'){event.preventDefault();(items[index-1]||items.at(-1))?.focus();}};
    const state={button,menu,modal,onModalClose:closeSelect};
    openSelect=state;
    if(!placeSelect(state,visibleViewport()))return;
    modal?.addEventListener('close',state.onModalClose,{once:true});
    button.setAttribute('aria-expanded','true');
    requestAnimationFrame(()=>menu.classList.add('on'));
    (menu.querySelector('[aria-checked="true"]')||menu.firstElementChild)?.focus({preventScroll:true});
  };
  button.onkeydown=event=>{if(['ArrowDown','ArrowUp'].includes(event.key)){event.preventDefault();button.click();}};
  return button;
}
function enhanceSelects(root=document){for(const select of root.querySelectorAll('select.sel:not([data-enhanced])'))enhanceSelect(select);}
function syncSelects(root=document){for(const select of root.querySelectorAll('select.sel[data-enhanced]'))selectParts.get(select)?.sync();}

function createSelectManager() {
  return ({label, options, value, onChange}) => {
    const select=element('select','sel');
    select.setAttribute('aria-label',label||t('ui.select'));
    options.forEach((option,index)=>{const node=element('option','',option.text);node.value=String(index);select.append(node);});
    select.value=String(options.findIndex(option=>Object.is(option.value,value)));
    select.onchange=()=>onChange?.(options[Number(select.value)]?.value);
    const button=enhanceSelect(select);
    if(select.selectedIndex<0)button.firstElementChild.textContent=String(value??t('ui.notSet'));
    return button;
  };
}

function canSegment(options) {
  return options.length > 0 && options.length <= 4 && options.every(option =>
    [...String(option.text).normalize('NFC')].reduce((length, character) =>
      length + (/\p{Mark}/u.test(character) ? 0 : character.codePointAt(0) <= 127 ? 1 : 2), 0) <= 12);
}

const components = Object.freeze({
  listToolbar({title='', count='', options=[], value, onChange, actions=[]}={}) {
    const root=element('div','ui-toolbar-kit'),head=element('div','ui-toolbar-kit-head');
    const heading=element('h2','',title),counter=element('span','ui-toolbar-kit-count',count);
    const actionBox=element('div','ui-toolbar-kit-actions');actionBox.append(...actions);
    head.append(heading,counter,actionBox);
    const controls=element('div','ui-toolbar-kit-controls');
    if(options.length){
      controls.append(canSegment(options)
        ? components.segmented({label:t('ui.viewOf',{title}),options,value,onChange})
        : createSelectManager()({label:t('ui.viewOf',{title}),options,value,onChange}));
    }
    root.append(head,controls);return {root,head,heading,counter,actions:actionBox,controls};
  },
  select({label='', options=[], value, onChange}={}) {
    const select=element('select','sel ui-toolbar-kit-select');select.setAttribute('aria-label',label||t('ui.select'));
    for(const item of options){const option=element('option','',item.text);option.value=item.value;select.append(option);}
    if(value!==undefined)select.value=value;
    select.onchange=()=>onChange?.(select.value);return select;
  },
  // One avatar: an optional image over a fallback of initials or a glyph. The caller
  // supplies the skin through className; the image/fallback lifecycle lives here.
  avatar({name='', src='', glyph=null, className=''}={}) {
    const root=element('span','ui-avatar'+(className?' '+className:''));
    root.setAttribute('aria-hidden','true');
    const image=element('img','ui-avatar-image');image.alt='';
    const fallback=element('span','ui-avatar-fallback');
    root.append(image,fallback);
    const initial=()=>[...String(name||'')][0]||'';
    image.onload=()=>{image.hidden=false;fallback.hidden=true;root.classList.add('avatar-ready');};
    image.onerror=()=>{image.hidden=true;fallback.hidden=false;root.classList.remove('avatar-ready');};
    function set(next={}){
      if('name' in next)name=next.name;
      if('glyph' in next)glyph=next.glyph;
      if(glyph!=null)fallback.innerHTML=glyph;else fallback.textContent=initial();
      image.alt=name;
      if(next.src){
        if(image.getAttribute('src')!==next.src)image.src=next.src;
        image.hidden=true;fallback.hidden=false;root.classList.remove('avatar-ready');
        if(image.complete&&image.naturalWidth>0){image.hidden=false;fallback.hidden=true;root.classList.add('avatar-ready');}
      }else{
        image.removeAttribute('src');image.hidden=true;fallback.hidden=false;root.classList.remove('avatar-ready');
      }
    }
    set({src});
    return {root,set};
  },
  // The one search box: glyph, clear button, and styling all live here, so every
  // caller renders the same control no matter its container.
  searchField({placeholder=t('ui.search'), label=placeholder, value='', onChange}={}) {
    const root=element('div','ui-search-field'),input=element('input');
    input.type='search';input.placeholder=placeholder;input.value=value;input.setAttribute('aria-label',label);
    const glyph=element('span','ui-search-glyph');glyph.innerHTML=ICON.search;glyph.setAttribute('aria-hidden','true');
    const clear=element('button','ui-icon ui-search-clear');clear.type='button';clear.hidden=!input.value;
    clear.title=t('ui.clearSearch');clear.setAttribute('aria-label',clear.title);clear.innerHTML=ICON.close;
    const clearValue=()=>{input.value='';input.dispatchEvent(new Event('input',{bubbles:true}));};
    input.addEventListener('input',()=>{clear.hidden=!input.value;onChange?.(input.value);});
    clear.onclick=()=>{input.focus();clearValue();};
    root.append(glyph,input,clear);return {root,input,clearValue};
  },
  button(label, {kind='secondary', onClick, disabled=false, type='button', title=''}={}) {
    const button=element('button', 'ui-button'+(kind==='primary'?' ui-primary primary':kind==='danger'?' ui-danger danger':''), label);
    button.type=type; button.disabled=disabled;
    if(title)button.title=button.ariaLabel=title;
    if(onClick)button.addEventListener('click',onClick);
    return button;
  },
  input({label='', value='', multiline=false, placeholder=''}={}) {
    const input=element(multiline?'textarea':'input',multiline?'ta':'txt');
    if(!multiline)input.type='text';
    input.value=value; input.placeholder=placeholder;
    if(label)input.setAttribute('aria-label',label);
    return input;
  },
  guidedField(input, {id, hint, example, control=input}={}) {
    if(!hint&&!example)return control;
    const field=element('div','ui-guided-field'), guide=element('div','ui-field-guide');
    guide.id=id;
    if(hint)guide.append(element('div','ui-field-hint',hint));
    if(example){
      const sample=element('div','ui-field-example');
      sample.append(element('span','',t('ui.fieldExample')),element('code','',example));
      guide.append(sample);
    }
    input.setAttribute('aria-describedby',[id,input.getAttribute('aria-describedby')].filter(Boolean).join(' '));
    field.append(guide,control);
    syncGuidedField(field, input);
    return field;
  },
  passwordToggle(input) {
    if (input.dataset.pwToggle) return input.parentElement;
    input.dataset.pwToggle = '1';
    const wrap = element('span', 'input-wrap');
    const button = element('button', 'ui-icon pw-toggle');
    button.type = 'button';
    button.setAttribute('aria-pressed', 'false');
    button.innerHTML = `<span class="pw-eye">${ICON.eye}</span><span class="pw-eye-off">${ICON.eyeOff}</span>`;
    const show = value => {
      input.type = value ? 'text' : 'password';
      button.setAttribute('aria-pressed', String(value));
      button.setAttribute('aria-label', t(value ? 'site.hidePassword' : 'site.showPassword'));
    };
    if (input.parentNode) input.before(wrap);
    wrap.append(input, button);
    show(false);
    button.onclick = () => show(input.type === 'password');
    input.form?.addEventListener('reset', () => show(false));
    return wrap;
  },
  toggle({label, checked=false, onChange}={}) {
    const button=element('button','sw'); button.type='button';
    button.setAttribute('role','switch');button.setAttribute('aria-label',label||t('ui.switch'));
    button.setAttribute('aria-checked',String(checked));button.append(element('i'));
    Object.defineProperty(button,'checked',{get:()=>button.getAttribute('aria-checked')==='true',set:value=>button.setAttribute('aria-checked',String(Boolean(value)))});
    button.onclick=()=>{const value=button.getAttribute('aria-checked')!=='true';button.setAttribute('aria-checked',String(value));onChange?.(value);};
    return button;
  },
  canSegment,
  segmented({label, options=[], value, onChange, disabled=false, readOnly=false}={}) {
    const group=element('div','ui-segmented');
    group.setAttribute('role','radiogroup');group.setAttribute('aria-label',label||t('ui.options'));
    let current=value;
    const buttons=options.map(option=>{
      const button=element('button','',option.text);button.type='button';
      button.setAttribute('role','radio');button.disabled=disabled||!!option.disabled;
      if(option.reason)button.title=option.reason;
      button.onclick=()=>{
        if(button.disabled||readOnly||Object.is(current,option.value))return;
        group.value=option.value;onChange?.(option.value);
      };
      group.append(button);return button;
    });
    const paint=()=>{
      let entry=buttons.findIndex((button,index)=>!button.disabled&&Object.is(options[index].value,current));
      if(entry<0)entry=buttons.findIndex(button=>!button.disabled);
      buttons.forEach((button,index)=>{
        button.setAttribute('aria-checked',String(Object.is(options[index].value,current)));
        button.tabIndex=index===entry?0:-1;
      });
    };
    Object.defineProperty(group,'value',{get:()=>current,set:value=>{current=value;paint();}});
    group.setAttribute('aria-disabled',String(disabled));
    group.setAttribute('aria-readonly',String(readOnly));
    group.onkeydown=event=>{
      if(!['ArrowLeft','ArrowRight','ArrowUp','ArrowDown','Home','End'].includes(event.key))return;
      const enabled=buttons.filter(button=>!button.disabled);
      if(!enabled.length)return;
      event.preventDefault();
      const index=enabled.indexOf(document.activeElement);
      const next=event.key==='Home'?enabled[0]:event.key==='End'?enabled.at(-1):
        enabled[(index+(event.key==='ArrowLeft'||event.key==='ArrowUp'?-1:1)+enabled.length)%enabled.length];
      next.focus();next.click();
    };
    paint();return group;
  },
  stepper({label, value, min, max, step=1, fallback=0, onChange}={}) {
    const box=element('div','step'),input=element('input');input.type='number';input.inputMode='numeric';input.value=value??'';input.placeholder=t('ui.notSet');input.step=String(step);input.setAttribute('aria-label',label||t('ui.number'));
    if(min!==undefined)input.min=String(min);if(max!==undefined)input.max=String(max);
    const apply=value=>{if(value!==undefined){if(min!==undefined)value=Math.max(min,value);if(max!==undefined)value=Math.min(max,value);}input.value=value??'';onChange?.(value);};
    const make=(direction,icon,text)=>{const button=element('button');button.type='button';button.innerHTML=icon;button.setAttribute('aria-label',text+(label||t('ui.number')));button.onclick=()=>apply(Number(input.value||fallback)+direction*step);return button;};
    input.onchange=()=>{if(input.value===''||input.validity.badInput)apply(undefined);else if(Number.isFinite(input.valueAsNumber))apply(input.valueAsNumber);};
    box.append(make(-1,ICON.minus,t('ui.decrease')),input,make(1,ICON.plus,t('ui.increase')));return box;
  },
  chips({label, options=[], values=[], onChange}={}) {
    const group=element('div','chips'),selected=new Set(values);group.setAttribute('role','group');group.setAttribute('aria-label',label||t('ui.multi'));
    for(const option of options){const button=element('button','chip',option);button.type='button';const paint=()=>{button.classList.toggle('on',selected.has(option));button.setAttribute('aria-pressed',String(selected.has(option)));};paint();button.onclick=()=>{selected.has(option)?selected.delete(option):selected.add(option);paint();onChange?.([...selected]);};group.append(button);}
    return group;
  },
  section(title, {note=''}={}) {
    const section=element('section','set-sec'),head=element('div','set-sec-head');
    head.append(element('h3','st',title));if(note)head.append(element('span','sn',note));
    section.append(head);return section;
  },
  groupFields(root) {
    const sections=[...(root.matches?.('.set-sec')?[root]:[]),...root.querySelectorAll('.set-sec')];
    for(const section of sections){
      let group=null;
      for(const child of [...section.children]){
        if(!child.classList.contains('set-item')){group=null;continue;}
        if(!group){group=element('div','set-group');child.before(group);}
        group.append(child);
      }
    }
    return root;
  },
  group(...items) { const group=element('div','set-group');group.append(...items);return group; },
  toolbar(...items) { const row=element('div','set-acts ui-toolbar');row.append(...items);return row; },
  stack(...items) { const stack=element('div','ui-stack');stack.append(...items);return stack; },
  formGrid(...items) { const grid=element('div','ui-form-grid');grid.append(...items);return grid; },
  field(label, {control, description='', inline=false}={}) {
    const item=element('div','set-item'),head=element('div','set-head');
    const text=element('div','set-label',label),ctl=element('div','set-ctl');
    head.append(text);item.append(head);
    (inline?head:item).append(ctl);if(control)ctl.append(control);
    if(description)item.append(element('div','set-desc',description));
    return {item,head,label:text,control:ctl};
  },
  sheet({title, search=false, onClose, className=''}={}) {
    const back=element('div','sheet-back'),sheet=element('div','sheet ui-scope');
    if(className)sheet.classList.add(...className.split(/\s+/).filter(Boolean));
    sheet.setAttribute('role','dialog');sheet.setAttribute('aria-modal','true');sheet.setAttribute('aria-label',title||'');
    const head=element('div','sheet-head'),close=element('button','x ui-icon');close.type='button';
    close.title=t('ui.close');close.setAttribute('aria-label',t('ui.close'));close.innerHTML=ICON.close;
    head.append(element('h2','sheet-title',title),close);sheet.append(head);
    let searchInput=null;
    if(search){
      const row=element('div','sheet-search'),field=components.searchField({label:t('ui.searchSettings')});
      searchInput=field.input;searchInput.spellcheck=false;
      row.append(field.root);sheet.append(row);
    }
    const body=element('div','sheet-body'),foot=element('div','sheet-foot');sheet.append(body,foot);back.append(sheet);
    const dismiss=()=>onClose?.();close.onclick=dismiss;back.onclick=event=>{if(event.target===back)dismiss();};
    back.addEventListener('keydown',event=>{
      if(event.defaultPrevented)return;
      if(event.key==='Escape'){event.preventDefault();event.stopPropagation();dismiss();}
      else if(event.key==='Tab')trapFocus(sheet,event);
    });
    return {back,sheet,body,foot,search:searchInput,open:options=>activateOverlay(back,options.focus,options.fallback)};
  },
  settingsNavigator({dialog, head, body, pages, onSelect}) {
    const compact = matchMedia('(max-width:760px)');
    const layout = element('div', 'settings-layout');
    const sidebar = element('div', 'settings-sidebar');
    const nav = element('nav', 'settings-nav');
    nav.setAttribute('aria-label', t('settings.categories'));
    sidebar.append(nav);
    layout.append(sidebar, body);
    head.after(layout);
    dialog.classList.add('settings-navigator');

    const title = head.querySelector('.sheet-title');
    const detail = element('span', 'settings-detail-title');
    detail.tabIndex = -1;
    title.replaceChildren(element('span', 'settings-window-title', title.textContent), detail);
    const back = element('button', 'ui-icon settings-back');
    back.type = 'button';
    back.ariaLabel = back.title = t('common.back');
    back.innerHTML = ICON.chevronLeft;
    head.prepend(back);

    const buttons = new Map();
    let selected;
    function syncCurrentPage() {
      const current = !compact.matches || layout.classList.contains('settings-detail') ? selected : null;
      for (const [item, button] of buttons) {
        if (item === current) button.setAttribute('aria-current', 'page');
        else button.removeAttribute('aria-current');
      }
    }
    function select(page, {showDetail = true, focus = false} = {}) {
      selected = page;
      detail.textContent = t(page.title);
      for (const item of buttons.keys()) item.content.hidden = item !== page;
      layout.classList.toggle('settings-detail', showDetail);
      syncCurrentPage();
      onSelect?.(page);
      body.scrollTop = 0;
      if (focus && compact.matches) (showDetail ? detail : buttons.get(page)).focus({preventScroll:true});
    }
    for (const page of pages) {
      const button = element('button', 'settings-nav-item ui-nav-row');
      button.type = 'button';
      const icon = element('span', 'settings-nav-icon');
      icon.innerHTML = ICON[page.icon];
      const arrow = element('span', 'settings-nav-arrow');
      arrow.innerHTML = ICON.chevronRight;
      button.append(icon, element('span', '', t(page.title)), arrow);
      button.onclick = () => select(page, {focus:true});
      buttons.set(page, button);
      nav.append(button);
    }
    back.onclick = () => {
      layout.classList.remove('settings-detail');
      syncCurrentPage();
      buttons.get(selected)?.focus({preventScroll:true});
    };
    dialog.addEventListener('keydown', event => {
      if (event.key !== 'Escape' || !compact.matches || !layout.classList.contains('settings-detail')) return;
      event.preventDefault();
      back.click();
    });
    function reset(options) {
      compact.addEventListener('change', syncCurrentPage);
      select(pages[0], options);
    }
    dialog.addEventListener('close', () => compact.removeEventListener('change', syncCurrentPage));
    reset({showDetail:false});
    return {
      reset,
      setDisabled: value => { for (const button of buttons.values()) button.disabled = value; },
    };
  },
  modal({title='', label='', className='', sheet=true, footer=false, onClose, dismissOnBackdrop=false}={}) {
    const back=element('div','sheet-back');back.hidden=true;
    const dialog=element('div',(sheet?'sheet ':'ui-dialog ')+'ui-scope'+(className?' '+className:''));
    dialog.setAttribute('role','dialog');dialog.setAttribute('aria-modal','true');dialog.setAttribute('aria-label',label||title);dialog.tabIndex=-1;
    back.append(dialog);
    const head=element('div','sheet-head'),heading=element('h2','sheet-title',title);
    heading.tabIndex=-1;
    const close=element('button','x ui-icon');close.type='button';close.title=t('ui.close');close.setAttribute('aria-label',t('ui.close'));close.innerHTML=ICON.close;
    head.append(heading,close);
    const body=element('div','sheet-body'),foot=element('div','sheet-foot');
    dialog.append(head,body);if(footer)dialog.append(foot);
    let deactivate=null;
    const requestClose=()=>{if(onClose)onClose();else dialog.close();};
    const closeDialog=()=>{
      if(!deactivate?.())return false;
      deactivate=null;
      dialog.dispatchEvent(new Event('close'));
      return true;
    };
    Object.defineProperty(dialog,'open',{get:()=>back.isConnected&&!back.hidden});
    dialog.close=closeDialog;
    close.onclick=requestClose;
    back.addEventListener('keydown',event=>{
      if(back.hidden)return;
      if(event.key==='Escape'){if(event.defaultPrevented)return;event.preventDefault();event.stopPropagation();requestClose();}
      else if(event.key==='Tab')trapFocus(dialog,event);
    });
    if(dismissOnBackdrop)back.addEventListener('mousedown',event=>{if(event.target===back&&!back.hidden)requestClose();});
    return {dialog,back,head,heading,body,foot,close,open(){if(!back.hidden)return;deactivate=activateOverlay(back,dialog.querySelector('[autofocus]')||heading);}};
  }
});
return {initialize,createSelectManager,components,enhanceSelect,enhanceSelects,syncSelects,icons:ICON,escape:esc,attribute,shortPath,aiStatus,viewImage,showNotice,confirm:askConfirm,confirmText,prompt:askPrompt,element,passwordToggle:components.passwordToggle};

})();
