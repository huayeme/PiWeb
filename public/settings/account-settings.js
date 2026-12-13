import { expectApiJson } from '../core/api-json.js';
import { PiUserMember } from '../core/member-identity.js';
import { PiChatRules } from '../../shared/chat-rules.js';
import { t } from '../../shared/i18n.js';

const endpoint = '/api/account';
const rules = PiChatRules.avatar;
const types = rules.formats.map(({mime}) => mime);
const formatLabel = rules.formats.map(({label}) => label).join(t('common.listSep'));
const invalidAvatar = () => t('account.invalidAvatar', {maxMiB:rules.maxMiB, formats:formatLabel});
const profileResponse = data => typeof data.name === 'string';

async function cropAvatar(file) {
  if (!types.includes(file.type) || file.size > rules.maxMiB * 1024 * 1024) throw new Error(invalidAvatar());
  let bitmap;
  try {
    bitmap = await createImageBitmap(file);
    const canvas = document.createElement('canvas');
    const side = Math.min(bitmap.width, bitmap.height);
    canvas.width = canvas.height = rules.outputSide;
    canvas.getContext('2d').drawImage(bitmap, (bitmap.width-side)/2, (bitmap.height-side)/2, side, side,
      0, 0, rules.outputSide, rules.outputSide);
    return canvas.toDataURL(rules.outputMime);
  } catch {
    throw new Error(invalidAvatar());
  } finally {
    bitmap?.close();
  }
}

export function createAccountSettings({ui, request}) {
  const c = ui.components;
  const section = c.section(t('account.profile'));
  let saved = PiUserMember.get(), avatar = saved.avatar;
  let busy = false, version = 0;

  const preview = c.avatar({name:saved.name, src:avatar});
  preview.root.classList.add('account-avatar-preview');
  const fileInput = ui.element('input');
  fileInput.type = 'file';
  fileInput.accept = types.join(',');
  fileInput.hidden = true;
  const pick = c.button(t('account.pickAvatar'), {onClick:() => fileInput.click()});
  const clear = c.button(t('account.clearAvatar'), {onClick:() => void save(() => '')});
  const avatarRow = c.field(t('account.avatar'), {inline:true, control:c.toolbar(pick, clear)});
  avatarRow.head.classList.add('account-avatar-row');
  avatarRow.label.before(preview.root);
  avatarRow.item.append(fileInput);

  const nameInput = c.input({label:t('account.name'), value:saved.name});
  nameInput.classList.add('account-name-input');
  nameInput.maxLength = PiChatRules.memberNameLength;
  nameInput.autocomplete = 'off';
  const nameRow = c.field(t('account.name'), {inline:true, control:nameInput});
  nameRow.item.classList.add('account-name-row');
  const showAvatar = c.switch(t('account.showAvatar'));
  const showAvatarRow = c.field(t('account.showAvatar'), {inline:true, control:showAvatar.control});
  section.append(c.group(avatarRow.item, nameRow.item, showAvatarRow.item));

  const draft = () => ({name:nameInput.value.trim(), avatar, hidden:!showAvatar.input.checked});
  const changed = next => next.name !== saved.name || next.avatar !== saved.avatar || next.hidden !== saved.hidden;

  function paintPreview() {
    preview.set({name:nameInput.value.trim() || t('chat.userName'), src:avatar});
  }

  function syncControls() {
    pick.disabled = nameInput.disabled = showAvatar.input.disabled = busy;
    clear.disabled = busy || !avatar;
    paintPreview();
  }

  function showSaved() {
    nameInput.value = saved.name;
    avatar = saved.avatar;
    showAvatar.input.checked = !saved.hidden;
    syncControls();
  }

  function apply(profile) {
    PiUserMember.set(profile);
    saved = PiUserMember.get();
    showSaved();
  }

  async function save(prepareAvatar = undefined) {
    if (busy || (!prepareAvatar && !changed(draft()))) return;
    if (!draft().name) {
      showSaved();
      ui.showNotice(t('account.nameRequired'), {level:'error'});
      return;
    }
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
      ui.showNotice(t('account.saved'), {level:'success'});
    } catch (error) {
      showSaved();
      ui.showNotice(error.message, {level:'error'});
    } finally {
      busy = false;
      syncControls();
      if (focus instanceof HTMLElement && section.contains(focus) && document.activeElement === document.body) {
        (focus === clear && clear.disabled ? pick : focus).focus({preventScroll:true});
      }
    }
  }

  nameInput.oninput = paintPreview;
  nameInput.onchange = () => void save();
  nameInput.onkeydown = event => {
    if (event.key !== 'Enter' || event.isComposing) return;
    event.preventDefault();
    void save();
  };
  showAvatar.input.onchange = () => void save();
  fileInput.onchange = () => {
    const file = fileInput.files[0];
    fileInput.value = '';
    if (file) void save(() => cropAvatar(file));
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
      if (reading === version && section.isConnected && !changed(draft())) apply(profile);
    } catch {
      // The active session's member remains available if the settings read fails.
    }
  }

  return {section, load};
}
