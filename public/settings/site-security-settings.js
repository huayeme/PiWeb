import { t } from '../../shared/i18n.js';

export function openPasswordSettings({ui, request, host, onClose}) {
  const { button, field, group, input, section } = ui.components;
  const view = host.push({title:t('site.changePassword'), canClose:() => !save.disabled, onClose, instant:true});
  const form = ui.element('form', 'ui-preferences settings-content settings-form-content settings-password-form');
  form.id = 'site-password-form';
  form.method = 'post';
  const currentGroup = group();
  const replacementGroup = group();
  const replacement = section(t('site.passwordReplacement'));
  replacement.append(replacementGroup);

  function addPassword(target, key, autocomplete) {
    const control = input({ label: t(key) });
    control.type = 'password';
    control.autocomplete = autocomplete;
    control.required = true;
    const { item } = field(t(key), { inline: true, control: ui.passwordToggle(control) });
    target.append(item);
    return { control, item };
  }

  const { control: current } = addPassword(currentGroup, 'site.currentPassword', 'current-password');
  const { control: next } = addPassword(replacementGroup, 'site.newPassword', 'new-password');
  const { control: confirm, item: confirmRow } = addPassword(replacementGroup, 'site.confirmPassword', 'new-password');
  const mismatch = ui.element('p', 'set-err', t('site.passwordMismatch'));
  mismatch.id = 'site-password-mismatch';
  mismatch.hidden = true;
  confirm.setAttribute('aria-describedby', mismatch.id);
  confirmRow.append(mismatch);
  const save = button(t('common.save'), { kind: 'primary', type: 'submit' });
  save.setAttribute('form', form.id);
  const foot = ui.element('div', 'sheet-foot');
  foot.append(ui.element('span', 'foot-note'), save);
  view.el.append(foot);
  form.append(currentGroup, replacement);
  view.body.append(form);
  current.focus({preventScroll:true});

  function close() {
    if (save.disabled) return false;
    return view.close();
  }

  function clearMismatch() {
    mismatch.hidden = true;
    confirm.removeAttribute('aria-invalid');
  }
  for (const control of [next, confirm]) {
    control.oninput = () => { if (next.value === confirm.value) clearMismatch(); };
  }
  form.onsubmit = async event => {
    event.preventDefault();
    if (save.disabled) return;
    if (next.value !== confirm.value) {
      mismatch.hidden = false;
      confirm.setAttribute('aria-invalid', 'true');
      confirm.focus();
      return;
    }
    clearMismatch();
    save.disabled = true;
    save.textContent = t('site.saving');
    try {
      const result = await request('/api/password', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ currentPassword: current.value, newPassword: next.value }),
      });
      if (result.ok) {
        form.reset();
        save.disabled = false;
        ui.showNotice(t('site.changed'), { level: 'success' });
        return;
      }
      const key = { 400: 'site.passwordRules', 401: 'site.badPassword', 429: 'site.rateLimited' }[result.status] || 'site.tryAgain';
      ui.showNotice(t(key, { seconds: result.headers.get('retry-after') || '60' }), { level: 'error' });
    } catch {
      ui.showNotice(t('site.tryAgain'), { level: 'error' });
    } finally {
      save.disabled = false;
      save.textContent = t('common.save');
    }
  };
  return close;
}
