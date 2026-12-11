import { expectApiJson } from '../core/api-json.js';
import { t } from '../../shared/i18n.js';
import { PiUserMember } from '../core/member-identity.js';
import { PiChatRules } from '../../shared/chat-rules.js';

export function appendAccountSettings(group, { ui, request: chatFetch }) {
  const avatarRules = PiChatRules.avatar;
  const avatarTypes = avatarRules.formats.map(format => format.mime);
  const avatarFormats = avatarRules.formats.map(format => format.label).reduce(
    (list, label, index, formats) => list + (index ? (index === formats.length - 1 ? t('common.or') : t('common.listSep')) : '') + label,
    '',
  );
  const invalidAvatar = () => t('manage.invalidAvatar', { maxMiB: avatarRules.maxMiB, formats: avatarFormats });

  let saved = PiUserMember.get();
  let avatar = saved.avatar || '';
  let savingAccount = false;

  const avatarWidget = ui.components.avatar({ name: saved.name, src: avatar });
  avatarWidget.root.classList.add('account-avatar-preview');
  const fileInput = ui.element('input');
  fileInput.type = 'file';
  fileInput.accept = avatarTypes.join(',');
  fileInput.hidden = true;
  const pickBtn = ui.components.button(t('manage.pickAvatar'));
  const clearBtn = ui.components.button(t('manage.clearAvatar'));
  const avatarRow = ui.components.field(t('account.avatar'), { inline: true, control: ui.components.toolbar(pickBtn, clearBtn) });
  avatarRow.label.before(avatarWidget.root);
  avatarRow.head.classList.add('chat-management-avatar');
  avatarRow.item.append(fileInput);
  avatarRow.item.dataset.text = [t('settings.page.account'), t('account.profile'), t('account.avatar'), pickBtn.textContent, clearBtn.textContent].join(' ');

  const nameInput = ui.components.input({ label: t('account.name'), value: saved.name });
  nameInput.classList.add('account-name-input');
  nameInput.maxLength = PiChatRules.memberNameLength;
  nameInput.autocomplete = 'off';
  const nameRow = ui.components.field(t('account.name'), { inline: true, control: nameInput });
  nameRow.item.classList.add('settings-inline-row');
  nameRow.item.dataset.text = [t('settings.page.account'), t('account.profile'), t('account.name')].join(' ');

  const showAvatarToggle = ui.components.toggle({ label: t('account.showAvatar'), checked: !saved.hidden, onChange: () => void persistAccount() });
  const showAvatarRow = ui.components.field(t('account.showAvatar'), { inline: true, control: showAvatarToggle });
  showAvatarRow.item.classList.add('settings-inline-row');
  showAvatarRow.item.dataset.text = [t('settings.page.account'), t('account.profile'), t('account.showAvatar')].join(' ');

  const status = ui.element('p', 'set-err');
  status.setAttribute('role', 'status');
  status.hidden = true;
  nameRow.item.append(status);

  group.append(avatarRow.item, nameRow.item, showAvatarRow.item);

  const currentDraft = () => ({ name: nameInput.value.trim(), avatar, hidden: !showAvatarToggle.checked });
  const isDirty = () => {
    const next = currentDraft();
    return next.name !== saved.name || next.avatar !== saved.avatar || next.hidden !== saved.hidden;
  };
  const showError = message => {
    status.textContent = '';
    status.hidden = true;
    if (message) ui.showNotice(message, { level: 'error' });
  };
  const paintPreview = () => avatarWidget.set({ name: nameInput.value.trim() || t('chat.userName'), src: avatar });
  const syncState = () => {
    paintPreview();
    const busy = savingAccount;
    pickBtn.disabled = nameInput.disabled = showAvatarToggle.disabled = busy;
    clearBtn.disabled = busy || !avatar;
  };
  const applyProfile = profile => {
    saved = { name: profile.name || t('chat.userName'), avatar: profile.avatar || '', hidden: profile.hidden === true };
    avatar = saved.avatar;
    nameInput.value = saved.name;
    showAvatarToggle.checked = !saved.hidden;
    PiUserMember.set(saved);
    syncState();
  };

  async function persistAccount() {
    if (savingAccount || !isDirty()) return;
    const next = currentDraft();
    if (!next.name) {
      nameInput.value = saved.name;
      syncState();
      return;
    }
    savingAccount = true;
    showError('');
    syncState();
    try {
      const response = await chatFetch('/api/account', {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(next),
      });
      const updated = await expectApiJson(response, { fallback: 'account.saveFailed', validate: data => typeof data?.name === 'string' });
      applyProfile(updated);
      ui.showNotice(t('manage.saved'), { level: 'success' });
    } catch (error) {
      applyProfile(saved);
      showError(error.message);
    } finally {
      savingAccount = false;
      syncState();
    }
  }

  pickBtn.onclick = () => fileInput.click();
  clearBtn.onclick = () => { avatar = ''; showError(''); void persistAccount(); };
  nameInput.oninput = () => { showError(''); paintPreview(); };
  nameInput.onchange = () => void persistAccount();
  fileInput.onchange = async () => {
    const file = fileInput.files[0];
    fileInput.value = '';
    if (!file) return;
    try {
      if (!avatarTypes.includes(file.type) || file.size > avatarRules.maxMiB * 1024 * 1024) throw new Error(invalidAvatar());
      const bitmap = await createImageBitmap(file);
      const canvas = document.createElement('canvas');
      const side = Math.min(bitmap.width, bitmap.height);
      canvas.width = canvas.height = avatarRules.outputSide;
      canvas.getContext('2d').drawImage(
        bitmap,
        (bitmap.width - side) / 2,
        (bitmap.height - side) / 2,
        side,
        side,
        0,
        0,
        avatarRules.outputSide,
        avatarRules.outputSide,
      );
      bitmap.close();
      avatar = canvas.toDataURL(avatarRules.outputMime);
      showError('');
      await persistAccount();
    } catch (error) { showError(error.message); }
  };

  syncState();
  void chatFetch('/api/account', { cache: 'no-store' })
    .then(response => (response.ok ? expectApiJson(response, { validate: data => typeof data?.name === 'string' }) : null))
    .then(profile => { if (profile && group.isConnected && !isDirty()) applyProfile(profile); })
    .catch(() => {});
}
