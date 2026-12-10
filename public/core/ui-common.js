import { t } from '../../shared/i18n.js';
import { PiToast } from './toast.js';

export const PiUI = (() => {
const svg = (body, { size = 20, stroke = '1.5', cls = '' } = {}) =>
  `<svg${cls ? ` class="${cls}"` : ''} viewBox="0 0 ${size} ${size}" fill="none" stroke="currentColor" stroke-width="${stroke}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
const iconSVG = (path, opts) => svg(`<path d="${path}"/>`, opts);
const ICON = {
  disclosure: svg('<path d="m7.5 5 5 5-5 5"/>', { stroke: '1.6' }),
  moreCircle: svg('<circle cx="10" cy="10" r="7"/><g fill="currentColor" stroke="none"><circle cx="6.8" cy="10" r="1"/><circle cx="10" cy="10" r="1"/><circle cx="13.2" cy="10" r="1"/></g>'),
  more: '<svg viewBox="0 0 20 20" fill="currentColor" aria-hidden="true"><circle cx="4.5" cy="10" r="1.25"/><circle cx="10" cy="10" r="1.25"/><circle cx="15.5" cy="10" r="1.25"/></svg>',
  moreVertical: '<svg viewBox="0 0 20 20" fill="currentColor" aria-hidden="true"><circle cx="10" cy="4.5" r="1.25"/><circle cx="10" cy="10" r="1.25"/><circle cx="10" cy="15.5" r="1.25"/></svg>',
  delete: iconSVG('M3.5 5.5h13M7.5 5.5V4a1 1 0 0 1 1-1h3a1 1 0 0 1 1 1v1.5M5 5.5l.8 10a1.8 1.8 0 0 0 1.8 1.5h4.8a1.8 1.8 0 0 0 1.8-1.5l.8-10M8.5 9v4.5M11.5 9v4.5'),
  folder: iconSVG('M3 6a1.8 1.8 0 0 1 1.8-1.8h3.4l1.5 1.8h5.5A1.8 1.8 0 0 1 17 7.8v6.4a1.8 1.8 0 0 1-1.8 1.8H4.8A1.8 1.8 0 0 1 3 14.2V6Z'),
  file: iconSVG('M11.5 3H5.8A1.8 1.8 0 0 0 4 4.8v10.4A1.8 1.8 0 0 0 5.8 17h8.4a1.8 1.8 0 0 0 1.8-1.8V7.5L11.5 3ZM11.5 3v4.5H16M7.5 11h5M7.5 14h3.5'),
  grid: svg('<rect x="3.5" y="3.5" width="5.5" height="5.5" rx="1.4"/><rect x="11" y="3.5" width="5.5" height="5.5" rx="1.4"/><rect x="3.5" y="11" width="5.5" height="5.5" rx="1.4"/><rect x="11" y="11" width="5.5" height="5.5" rx="1.4"/>'),
  search: svg('<circle cx="9" cy="9" r="5.5"/><path d="m16.5 16.5-3.6-3.6"/>'),
  chevronLeft: iconSVG('m12 5-5 5 5 5'),
  chevronRight: iconSVG('m8 5 5 5-5 5'),
  chevronDown: iconSVG('m5.5 8 4.5 4.5L14.5 8'),
  download: iconSVG('M10 3.5v9m0 0-3.2-3.2M10 12.5l3.2-3.2M4 14.5v1a1.5 1.5 0 0 0 1.5 1.5h9a1.5 1.5 0 0 0 1.5-1.5v-1'),
  compact: iconSVG('M3.5 10h13M10 3v4.5M7.5 5.2 10 7.5l2.5-2.3M10 17v-4.5M7.5 14.8 10 12.5l2.5 2.3'),
  upload: iconSVG('M10 12.5v-9m0 0-3.2 3.2M10 3.5l3.2 3.2M4 14.5v1a1.5 1.5 0 0 0 1.5 1.5h9a1.5 1.5 0 0 0 1.5-1.5v-1'),
  check: iconSVG('m4.5 10.5 3.5 3.5 7.5-8'),
  info: svg('<circle cx="10" cy="10" r="7"/><path d="M10 9.5v4M10 6.8h.01"/>'),
  alert: svg('<circle cx="10" cy="10" r="7"/><path d="M10 6.5v4M10 13.5h.01"/>'),
  shieldCheck: iconSVG('M10 17.5s6-2.8 6-7.8V5L10 2.8 4 5v4.7c0 5 6 7.8 6 7.8Zm-2.4-7.5 1.7 1.7 3.3-3.4'),
  package: iconSVG('m10 3 6.5 3.6v6.8L10 17l-6.5-3.6V6.6L10 3Zm-6.5 3.6L10 10.2l6.5-3.6M10 10.2V17'),
  eye: svg('<path d="M2.5 10s2.8-5 7.5-5 7.5 5 7.5 5-2.8 5-7.5 5-7.5-5-7.5-5Z"/><circle cx="10" cy="10" r="2.3"/>'),
  eyeOff: svg('<path d="M8.8 5.1A7.6 7.6 0 0 1 10 5c4.7 0 7.5 5 7.5 5a13 13 0 0 1-2.2 2.8M11.6 11.6a2.3 2.3 0 0 1-3.2-3.2M5.7 6.3A13 13 0 0 0 2.5 10s2.8 5 7.5 5c1.2 0 2.3-.3 3.2-.8"/><path d="m3 3 14 14"/>'),
  groupManage: svg('<circle cx="7.5" cy="7" r="2.5"/><path d="M3 16a4.5 4.5 0 0 1 9 0M13.5 5a2.2 2.2 0 0 1 0 4M14.5 12a3.5 3.5 0 0 1 2.5 3.5V16"/>'),
  history: iconSVG('M3.5 10a6.5 6.5 0 1 0 1.9-4.6M3.5 3.8V7h3.2M10 6.5V10l2.4 1.4'),
  archive: svg('<rect x="3" y="3.5" width="14" height="3.5" rx="1.2"/><path d="M4.5 7v7.5a2 2 0 0 0 2 2h7a2 2 0 0 0 2-2V7M8.5 10.5h3"/>'),
  restore: svg('<rect x="3" y="3.5" width="14" height="3.5" rx="1.2"/><path d="M4.5 7v7.5a2 2 0 0 0 2 2h7a2 2 0 0 0 2-2V7M10 13.5V9.5m-2 2 2-2 2 2"/>'),
  rename: iconSVG('M10 4H5a1.8 1.8 0 0 0-1.8 1.8v9.4A1.8 1.8 0 0 0 5 17h9.4a1.8 1.8 0 0 0 1.8-1.8V10M14.8 3.6a1.7 1.7 0 1 1 2.4 2.4L10 13.2l-3 .7.7-3 7.1-7.3Z'),
  star: iconSVG('M10 3.2l2.1 4.2 4.7.7-3.4 3.3.8 4.6-4.2-2.2-4.2 2.2.8-4.6-3.4-3.3 4.7-.7L10 3.2Z'),
  swap: iconSVG('M3.5 7h13m-3-3 3 3-3 3M16.5 13h-13m3-3-3 3 3 3'),
  workspaceSwitch: iconSVG('M3.5 7h13m-3-3 3 3-3 3M16.5 13h-13m3-3-3 3 3 3'),
  workspaceSettings: svg('<circle cx="10" cy="10" r="2.5"/><path d="M10 3v1.5M10 15.5V17M3 10h1.5M15.5 10H17M5 5l1.1 1.1M13.9 13.9 15 15M15 5l-1.1 1.1M6.1 13.9 5 15"/><circle cx="10" cy="10" r="5.2"/>'),
  bubble: iconSVG('M6 4h8a3 3 0 0 1 3 3v5a3 3 0 0 1-3 3H8.5L5 17.5V15a3 3 0 0 1-2-2.8V7a3 3 0 0 1 3-3Z'),
  bare: iconSVG('M3.5 6h9.5M3.5 10h13M3.5 14h8'),
  sidebar: svg('<rect x="3" y="3.5" width="14" height="13" rx="2"/><path d="M7.5 3.5v13"/>'),
  split: svg('<rect x="3" y="3.5" width="14" height="13" rx="2"/><path d="M10 3.5v13"/>'),
  terminal: svg('<rect x="3" y="3.5" width="14" height="13" rx="2"/><path d="m6.5 8 2.2 2-2.2 2M10.5 12h3"/>'),
  connection: iconSVG('M8.5 11.5a3.5 3.5 0 0 0 5 0l1.8-1.8a3.5 3.5 0 0 0-5-5L9 6M11.5 8.5a3.5 3.5 0 0 0-5 0L4.7 10.3a3.5 3.5 0 0 0 5 5L11 14'),
  settings: svg('<path d="M3 6.5h3.5M10.5 6.5H17M3 13.5h6.5M13.5 13.5H17"/><circle cx="8.5" cy="6.5" r="2"/><circle cx="11.5" cy="13.5" r="2"/>'),
  logout: iconSVG('M7.5 3.5H5a1.5 1.5 0 0 0-1.5 1.5v10A1.5 1.5 0 0 0 5 16.5h2.5M13 13l3.5-3L13 7M16.5 10H8'),
  copy: svg('<rect x="7" y="7" width="9.5" height="9.5" rx="1.8"/><path d="M4.8 13a1.5 1.5 0 0 1-1.3-1.5v-6A2 2 0 0 1 5.5 3.5h6A1.5 1.5 0 0 1 13 4.8"/>'),
  quote: iconSVG('M5.5 15H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2H9.5L6 17.5V15ZM6.5 8h7M6.5 11h4.5'),
  retry: iconSVG('M16.5 4v4h-4M16 8a6.2 6.2 0 1 0 .5 4.8'),
  fork: svg('<circle cx="5.5" cy="5.5" r="1.8"/><circle cx="14.5" cy="5.5" r="1.8"/><circle cx="10" cy="14.5" r="1.8"/><path d="M14.5 7.3V8.5a1.5 1.5 0 0 1-1.5 1.5H7a1.5 1.5 0 0 1-1.5-1.5V7.3M10 10v2.7"/>'),
  tree: svg('<rect x="7.5" y="3" width="5" height="4" rx="1.2"/><path d="M10 7v3M5.5 13v-1.5A1.5 1.5 0 0 1 7 10h6a1.5 1.5 0 0 1 1.5 1.5V13"/><rect x="3" y="13" width="5" height="4" rx="1.2"/><rect x="12" y="13" width="5" height="4" rx="1.2"/>'),
  close: iconSVG('M5.5 5.5l9 9M14.5 5.5l-9 9'),
  plus: iconSVG('M10 4.5v11M4.5 10h11'),
  minus: iconSVG('M4.5 10h11'),
  pi: iconSVG('M4 5.5h12M7.5 5.5v9.5M13.5 5.5v7.5a2 2 0 0 0 2.2 2'),
  systemTheme: svg('<rect x="3" y="3.5" width="14" height="10" rx="2"/><path d="M10 13.5v3M7 16.5h6"/>'),
  image: svg('<rect x="3" y="3.5" width="14" height="13" rx="2"/><circle cx="7.2" cy="7.8" r="1.2"/><path d="m3.8 14.5 3.7-3.5a1.5 1.5 0 0 1 2.1 0l3.9 3.5"/>'),
  paperclip: iconSVG('m16.2 9.5-6.2 6.2a3.7 3.7 0 0 1-5.2-5.2l6.4-6.4a2.5 2.5 0 0 1 3.5 3.5l-6.2 6.2a1.3 1.3 0 0 1-1.8-1.8l5.5-5.5'),
  emoji: svg('<circle cx="10" cy="10" r="7"/><path d="M7.2 11.8a3.4 3.4 0 0 0 5.6 0"/><g fill="currentColor" stroke="none"><circle cx="7.8" cy="8.3" r="1"/><circle cx="12.2" cy="8.3" r="1"/></g>'),
  mic: svg('<rect x="7.5" y="3" width="5" height="8" rx="2.5"/><path d="M5 9.5a5 5 0 0 0 10 0M10 14.5V17M7.5 17h5"/>'),
  caret: iconSVG('m6 8 4 4 4-4', { stroke: '1.6' }),
  user: svg('<circle cx="10" cy="6.8" r="3"/><path d="M4 16.5a6 6 0 0 1 12 0"/>'),
  done: iconSVG('m4.5 10.5 3.5 3.5 7.5-8', { stroke: '1.6' }),
  tick: iconSVG('m4.5 10.5 3.5 3.5 7.5-8', { stroke: '1.6', cls: 'tick' }),
};
const esc = (s) => String(s).replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" }[c]));
const attribute = value => esc(value).replace(/"/g, '&quot;');
const shortPath = (p) => String(p || "").replace(/^(?:\/(?:home|Users)\/[^/]+|[A-Za-z]:[\\/]+Users[\\/][^\\/]+)/i, "~");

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
