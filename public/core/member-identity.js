import { t } from '../../shared/i18n.js';
import { PiUI } from './ui-common.js';

export const PiUserMember = (() => {
  let member = { name: t('chat.userName'), avatar: '', hidden: false };

  function paint(who) {
    if (!who) return;
    who.hidden = member.hidden;
    who.closest('.msg.user')?.toggleAttribute('data-avatar-hidden', member.hidden);
    who.title = member.name || t('chat.userName');
    let image = who.querySelector('img[data-member-avatar]');
    if (!member.avatar) {
      image?.remove();
      who.classList.remove('avatar-ready');
    } else {
      if (!image) {
        image = document.createElement('img');
        image.dataset.memberAvatar = 'true';
        image.className = 'avatar-picture';
        image.onload = () => who.classList.add('avatar-ready');
        image.onerror = () => who.classList.remove('avatar-ready');
        who.prepend(image);
      }
      image.alt = member.name;
      if (image.getAttribute('src') !== member.avatar) image.src = member.avatar;
    }
    who.parentElement?.querySelector('.body > .speaker-name[data-human-member]')?.remove();
  }

  const accountName = typeof document !== 'undefined' && typeof document.getElementById === 'function'
    ? document.getElementById('sidebarAccountName')
    : null;
  const accountHost = typeof document !== 'undefined' && typeof document.querySelector === 'function'
    ? document.querySelector('.sidebar-account-avatar')
    : null;
  const account = accountHost ? PiUI.components.avatar({}) : null;
  accountHost?.append(account.root);

  function paintAccount() {
    const name = member.name || t('chat.userName');
    if (accountName) accountName.textContent = accountName.title = name;
    account?.set({ name, src: member.avatar || '' });
  }

  function get() {
    return {
      name: member.name || t('chat.userName'),
      avatar: member.avatar || '',
      hidden: member.hidden === true,
    };
  }

  function set(value) {
    member = value
      ? { name: value.name || t('chat.userName'), avatar: value.avatar || '', hidden: value.hidden === true }
      : { name: t('chat.userName'), avatar: '', hidden: false };
    paintAccount();
    document?.querySelectorAll?.('.msg.user .who').forEach(paint);
  }

  return { get, set, paint };
})();
