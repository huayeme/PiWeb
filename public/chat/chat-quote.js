export const PiChatQuote = (() => {
 const header='[Quoted message',images='; images',unit=' images',end=']',current='[Current message]';
 const escaped=value=>value.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
 return Object.freeze({
  pattern:new RegExp('^'+escaped(header)+'(?:'+escaped(images)+'(\\d+)'+escaped(unit)+')?'+escaped(end)+'\\n((?:>[^\\n]*(?:\\n|$))+)\\n'+escaped(current)+'\\n([\\s\\S]*)$'),
  format:(quote,count,message)=>header+(count?images+count+unit:'')+end+'\n'+quote.split('\n').map(line=>'> '+line).join('\n')+'\n\n'+current+'\n'+message,
 });
})();
