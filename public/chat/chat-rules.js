export const PiChatRules = (() => {
  const escaped=value=>value.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
  const avatar=Object.freeze({
      formats:Object.freeze([Object.freeze({mime:'image/png',label:'PNG'}),Object.freeze({mime:'image/jpeg',label:'JPEG'}),Object.freeze({mime:'image/webp',label:'WebP'})]),
      maxMiB:10,outputSide:128,outputMime:'image/png',
    });
  return Object.freeze({
    avatar,
    aiAvatarPattern:new RegExp('^data:'+escaped(avatar.outputMime)+';base64,[A-Za-z0-9+/=]+$'),
    userAvatarPattern:new RegExp('^data:(?:'+avatar.formats.map(f=>escaped(f.mime)).join('|')+');base64,[A-Za-z0-9+/=]+$'),
    defaultTools:'write',
    sessionNameLength: 200,
    workspaceNameLength: 80,
    memberNameLength: 24,
    promptLength: 30000,
    aiAvatarLength: 300000,
    userAvatarLength: 260000,
    aiName: 'AI',
    defaultThinking: 'low',
    tools: Object.freeze(['none', 'read', 'write']),
    thinkingLevels: Object.freeze(['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max']),
    history: Object.freeze({rounds:8, maxRounds:20, fillRounds:4}),
    workspaceHistoryPreview: 4,
    workspaceFileLimit: 200,
    sessionListLimit: 200,
    sessionTitleLength: 60,
  });
})();
