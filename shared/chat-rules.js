export const PiChatRules = (() => {
  const escaped=value=>value.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
  const avatar=Object.freeze({
      formats:Object.freeze([Object.freeze({mime:'image/png',label:'PNG'}),Object.freeze({mime:'image/jpeg',label:'JPEG'}),Object.freeze({mime:'image/webp',label:'WebP'})]),
      maxMiB:10,outputSide:128,outputMime:'image/png',
    });
  return Object.freeze({
    webCommands:Object.freeze(['settings','model','thinking','copy','name','session','new','resume','reload','tree','compact','export']),
    toolModes:Object.freeze(['inherit','disabled','readonly','writable','custom']),
    toolNamePattern:/^[A-Za-z0-9_.:][A-Za-z0-9_.:-]{0,127}$/,
    exportFormats:Object.freeze(['md','json','html','jsonl','pdf']),
    avatar,
    userAvatarPattern:new RegExp('^data:(?:'+avatar.formats.map(f=>escaped(f.mime)).join('|')+');base64,[A-Za-z0-9+/=]+$'),
    sessionNameLength: 200,
    workspaceNameLength: 80,
    memberNameLength: 24,
    userAvatarLength: 260000,
    aiName: 'AI',
    thinkingLevels: Object.freeze(['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max']),
    history: Object.freeze({rounds:8, maxRounds:20, fillRounds:4}),
    workspaceHistoryPreview: 4,
    workspaceFileLimit: 200,
    sessionListLimit: 200,
    sessionTitleLength: 60,
    maxPromptJsonBytes: 30 * 1024 * 1024,
  });
})();
