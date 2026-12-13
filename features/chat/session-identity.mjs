export const sessionIdentityType = 'PiWeb-chat-management';

export function readSessionIdentity(manager) {
  const entry = manager.getEntries().findLast(item => item.type === 'custom' && item.customType === sessionIdentityType);
  const { name, prompt, avatar, userMember } = entry?.data || {};
  return structuredClone(Object.fromEntries(Object.entries({ name, prompt, avatar, userMember })
    .filter(([, value]) => value !== undefined)));
}
