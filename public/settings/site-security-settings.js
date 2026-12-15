import { t } from '../../shared/i18n.js';

export function openPasswordSettings({ui, request, host, invoker}) {
  const c = ui.components;
  const title = t('site.changePassword');
  let busy = false;
  const view = host.push({title, footer:true, invoker, getExitState:() => ({busy, labels:dirty() ? [title] : []})});
  const form = ui.element('form', 'ui-preferences settings-content settings-password-form ui-edit-surface');
  form.id = 'site-password-form';
  form.method = 'post';
  const currentGroup = c.group();
  const replacementGroup = c.group();
  const replacement = c.section(t('site.passwordReplacement'));
  replacement.append(replacementGroup);
  const failure = c.notice('', {tone:'error'});
  failure.tabIndex = -1;

  function addPassword(target, key, autocomplete) {
    const control = c.input({label:t(key)});
    control.type = 'password';
    control.autocomplete = autocomplete;
    control.required = true;
    const wrap = c.passwordToggle(control);
    const field = c.field(t(key), {inline:true, control:wrap, associate:true, kind:'preference'});
    target.append(field.item);
    return {control, toggle:wrap.querySelector('button'), setError:field.setError};
  }

  const current = addPassword(currentGroup, 'site.currentPassword', 'current-password');
  const next = addPassword(replacementGroup, 'site.newPassword', 'new-password');
  const confirm = addPassword(replacementGroup, 'site.confirmPassword', 'new-password');
  const fields = [current, next, confirm];
  const dirty = () => fields.some(({control}) => control.value !== '');
  const save = c.button(t('common.save'), {kind:'primary', type:'submit', touch:true});
  save.setAttribute('form', form.id);
  const cancel = c.button(t('ui.cancel'), {touch:true, onClick:() => void view.close()});
  const state = c.notice();
  const bar = ui.element('div', 'ui-edit-footer');
  bar.append(state, c.toolbar(cancel, save));
  view.foot.classList.add('settings-page-footer');
  view.foot.append(bar);
  form.append(currentGroup, replacement, failure);
  view.body.append(form);

  function sync() {
    const text = busy ? t('site.saving') : dirty() ? t('settings.unsavedDraft') : '';
    if (state.textContent !== text) state.textContent = text;
    state.hidden = !text;
    save.setAttribute('aria-busy', String(busy));
    save.disabled = busy || !dirty();
    cancel.disabled = busy;
    for (const {control, toggle} of fields) control.disabled = toggle.disabled = busy;
  }
  function report(message = '') {
    failure.textContent = message;
    failure.hidden = !message;
  }
  form.addEventListener('input', event => {
    if (event.target === current.control) current.setError();
    if (next.control.value === confirm.control.value) confirm.setError();
    report();
    sync();
  });
  form.onsubmit = async event => {
    event.preventDefault();
    if (save.disabled) return;
    current.setError();
    report();
    if (next.control.value !== confirm.control.value) {
      confirm.setError(t('site.passwordMismatch'));
      confirm.control.focus();
      return;
    }
    confirm.setError();
    for (const {control, toggle} of fields) if (control.type === 'text') toggle.click();
    const hadFocus = view.el.contains(document.activeElement);
    busy = true;
    sync();
    try {
      const result = await request('/api/password', {
        method:'POST', headers:{'content-type':'application/json'},
        body:JSON.stringify({currentPassword:current.control.value, newPassword:next.control.value}),
      });
      if (result.ok) {
        form.reset();
        ui.showNotice(t('site.changed'), {level:'success'});
      } else if (result.status === 401) current.setError(t('site.badPassword'));
      else {
        const key = {400:'site.passwordRules', 429:'site.rateLimited'}[result.status] || 'site.tryAgain';
        report(t(key, {seconds:result.headers.get('retry-after') || '60'}));
      }
    } catch {
      report(t('site.tryAgain'));
    } finally {
      busy = false;
      sync();
      if (hadFocus && document.activeElement === document.body) (failure.hidden ? current.control : failure).focus();
    }
  };
  sync();
  current.control.focus({preventScroll:true});
}
