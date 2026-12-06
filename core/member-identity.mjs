import { PiChatRules as chatRules } from '../public/chat/chat-rules.js';

export function validUserMember(member){return member&&typeof member.name==='string'&&member.name.trim().length>0&&member.name.length<=chatRules.memberNameLength&&typeof member.avatar==='string'&&member.avatar.length<=chatRules.userAvatarLength&&(!member.avatar||chatRules.userAvatarPattern.test(member.avatar))&&(member.hidden===undefined||typeof member.hidden==='boolean');}
