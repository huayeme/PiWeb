import { expectApiJson } from '../core/api-json.js';
import { PiUserMember } from '../core/member-identity.js';
import { PiChatRules } from '../../shared/chat-rules.js';
import { t } from '../../shared/i18n.js';
import { avatarFileTypes, cropAvatar } from '../core/avatar-image.js';

const endpoint = '/api/account';
const rules = PiChatRules.avatar;
const formatLabel = rules.formats.map(({label}) => label).join(t('common.listSep'));
const invalidAvatar = () => t('account.invalidAvatar', {maxMiB:rules.maxMiB, formats:formatLabel});
const profileResponse = data => typeof data.name === 'string';

export function createAccountSettings({ui, request, rows}) {
  const c = ui.components;
  let saved = PiUserMember.get(), avatar = saved.avatar;
  let busy = false, version = 0;

  const preview = c.avatar({name:saved.name, src:avatar});
  preview.root.classList.add('account-avatar-preview');
  const fileInput = ui.element('input');
  fileInput.type = 'file';
  fileInput.accept = avatarFileTypes.join(',');
  fileInput.hidden = true;
  const pick = c.button(t('account.pickAvatar'), {onClick:() => fileInput.click()});
  const clear = c.button(t('account.clearAvatar'), {onClick:() => void save(() => '', avatarRow)});
  const avatarRow = c.field(t('account.avatar'), {inline:true, control:c.toolbar(pick, clear), associate:'group', kind:'operation'});
  avatarRow.head.classList.add('account-avatar-row', 'chat-management-avatar');
  avatarRow.label.before(preview.root);
  avatarRow.item.append(fileInput);

  const nameInput = c.input({label:t('account.name'), value:saved.name});
  nameInput.classList.add('account-name-input');
  nameInput.maxLength = PiChatRules.memberNameLength;
  nameInput.autocomplete = 'off';
  const nameRow = c.field(t('account.name'), {inline:true, control:nameInput, associate:true, kind:'preference'});
  nameRow.item.classList.add('account-name-row');
  nameRow.item.dataset.settingAliases = t('account.displayName');
  const showAvatar = c.toggle({label:t('account.showAvatar'), checked:!saved.hidden, onChange:() => void save(undefined, showAvatarRow)});
  const showAvatarRow = c.field(t('account.showAvatar'), {inline:true, control:showAvatar, associate:true, kind:'preference'});
  rows.append(avatarRow.item, nameRow.item, showAvatarRow.item);

  const draft = () => ({name:nameInput.value.trim(), avatar, hidden:showAvatar.getAttribute('aria-checked') !== 'true'});
  const changed = next => next.name !== saved.name || next.avatar !== saved.avatar || next.hidden !== saved.hidden;

  function paintPreview() {
    preview.set({name:nameInput.value.trim() || t('chat.userName'), src:avatar});
  }

  function syncControls() {
    pick.disabled = nameInput.disabled = showAvatar.disabled = busy;
    clear.disabled = busy || !avatar;
    paintPreview();
  }

  function showSaved() {
    nameInput.value = saved.name;
    avatar = saved.avatar;
    showAvatar.setChecked(!saved.hidden);
    syncControls();
  }

  function apply(profile) {
    PiUserMember.set(profile);
    saved = PiUserMember.get();
    showSaved();
  }

  async function save(prepareAvatar = undefined, row = nameRow) {
    if (busy || (!prepareAvatar && !changed(draft()))) return;
    if (!draft().name) {
      showSaved();
      nameRow.setError(t('account.nameRequired'), {field:false});
      return;
    }
    row.setError();
    const focus = document.activeElement;
    busy = true;
    version++;
    syncControls();
    try {
      if (prepareAvatar) avatar = await prepareAvatar();
      const next = draft();
      if (!changed(next)) return;
      paintPreview();
      const response = await request(endpoint, {
        method:'POST', headers:{'content-type':'application/json'}, body:JSON.stringify(next),
      });
      apply(await expectApiJson(response, {fallback:'account.saveFailed', validate:profileResponse}));
    } catch (error) {
      showSaved();
      row.setError(error.message, {field:false});
    } finally {
      busy = false;
      syncControls();
      if (focus instanceof HTMLElement && rows.contains(focus) && document.activeElement === document.body) {
        (focus === clear && clear.disabled ? pick : focus).focus({preventScroll:true});
      }
    }
  }

  nameInput.oninput = () => { nameRow.setError(); paintPreview(); };
  nameInput.onchange = () => void save();
  nameInput.onkeydown = event => {
    if (event.key !== 'Enter' || event.isComposing || event.keyCode === 229) return;
    event.preventDefault();
    void save();
  };
  fileInput.onchange = () => {
    const file = fileInput.files[0];
    fileInput.value = '';
    if (file) void save(() => cropAvatar(file, invalidAvatar), avatarRow);
  };
  showSaved();

  async function load() {
    if (busy || changed(draft())) return;
    saved = PiUserMember.get();
    showSaved();
    const reading = ++version;
    try {
      const result = await request(endpoint, {cache:'no-store'});
      const profile = await expectApiJson(result, {validate:profileResponse});
      if (reading === version && rows.isConnected && !changed(draft())) apply(profile);
    } catch {
      // The active session's member remains available if the settings read fails.
    }
  }

  return {load};
}
