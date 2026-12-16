import {t} from '../../shared/i18n.js';
import {confirmSettingsDiscard, settingsEditor} from './settings-drafts.js';
import {apiAcknowledged, expectApiJson} from '../core/api-json.js';
import {mountSettingsSections} from './settings-page-host.js';

const route = '/api/settings/backups';
const date = value => new Date(value).toLocaleString();

export function createBackupSettings({ui, request, openPage}) {
  const c = ui.components;
  const button = c.button(t('backup.open'), {onClick:open});
  button.setAttribute('aria-haspopup', 'dialog');
  let active;
  function open() {
    if (active) return;
    const reader = new AbortController();
    const panel = openPage({title:t('backup.title'), instant:true, canClose, onClose:() => {
      reader.abort();
      navigation.dispose();
      active = null;
    }});
    const restoreNotice = ui.element('p', 'set-note settings-editor-feedback');
    restoreNotice.setAttribute('role', 'status');
    const backupStatus = ui.element('p', 'set-note settings-editor-feedback');
    backupStatus.setAttribute('role', 'status');
    const download = ui.element('a', 'ui-button', t('backup.download'));
    download.href = route + '/export';
    const file = ui.element('input');
    file.type = 'file';
    file.accept = '.piweb-backup,application/octet-stream';
    file.hidden = true;
    const importBackup = c.button(t('backup.import'), {onClick:() => file.click()});
    const {input:auto, control:autoSwitch} = c.switch(t('backup.auto'));
    const days = c.input({label:t('backup.days')});
    days.type = 'number'; days.min = '1';
    const keep = c.input({label:t('backup.keep')});
    keep.type = 'number'; keep.min = '1';
    const directory = c.input({label:t('backup.directory')});
    directory.classList.add('backup-directory');
    const refresh = ui.element('button', 'ui-icon');
    refresh.type = 'button';
    refresh.title = refresh.ariaLabel = t('backup.refresh');
    refresh.innerHTML = ui.icons.retry;
    refresh.onclick = () => void reload();
    panel.closeButton.before(refresh);
    const {form, row, save, actions, feedback} = settingsEditor(ui, t('settings.saveBackupPlan'));
    form.classList.add('backup-plan');
    const scheduleFields = c.group(row(t('backup.days'), days), row(t('backup.keep'), keep), row(t('backup.directory'), directory));
    form.append(c.group(row(t('backup.auto'), autoSwitch)), scheduleFields, actions, feedback);
    const manual = c.section(t('backup.manual'));
    manual.querySelector('.set-sec-head').append(c.toolbar(download));
    manual.append(ui.element('p', 'set-note', t('backup.scope')));
    const schedule = c.section(t('backup.schedule'));
    schedule.append(form, backupStatus);
    const restoration = c.section(t('backup.restoreSection'));
    const preview = ui.element('div', 'backup-restore-preview');
    const linkFields = new Map();
    let setting, staged, busyRestore = false, busySettings = false, deciding = false, discardConfirmed = false;
    const apply = c.button(t('backup.confirmRestore'), {kind:'danger', onClick:() => void restore()});
    apply.hidden = true;
    const restoreActions = c.toolbar(apply);
    restoreActions.classList.add('ui-actions-end');
    restoration.querySelector('.set-sec-head').append(c.toolbar(importBackup));
    restoration.append(file, preview, restoreActions, restoreNotice);
    const content = ui.element('div', 'settings-content settings-detail-content ui-preferences ui-preferences-flat');
    content.append(manual, schedule, restoration);
    const navigation = mountSettingsSections(ui, panel, [
      {id:'backup-manual', name:t('backup.manual'), page:manual, icon:ui.icons.download},
      {id:'backup-schedule', name:t('backup.schedule'), page:schedule, icon:ui.icons.history},
      {id:'backup-restore', name:t('backup.restoreSection'), page:restoration, icon:ui.icons.restore},
    ], {content});
    const values = () => ({enabled:auto.checked, days:days.valueAsNumber, keep:keep.valueAsNumber, directory:directory.value.trim()});
    const dirty = () => !!setting && Object.entries(values()).some(([key, value]) => value !== setting[key]);
    const hasLinks = () => [...linkFields.values()].some(input => input.value.trim());
    const dirtyLabels = () => [...(dirty() ? [t('backup.schedule')] : []), ...(hasLinks() ? [t('backup.restoreSection')] : [])];
    const isBusy = () => busyRestore || busySettings || deciding;
    active = {dirtyLabels, isBusy};

    function sync() {
      actions.hidden = !dirty();
      auto.disabled = days.disabled = keep.disabled = directory.disabled = busySettings || busyRestore || deciding;
      refresh.setAttribute('aria-busy', String(busySettings));
      refresh.setAttribute('aria-disabled', String(busySettings || busyRestore || deciding));
      if (!setting) auto.disabled = days.disabled = keep.disabled = directory.disabled = true;
      save.disabled = busySettings || busyRestore || deciding || !dirty();
      importBackup.disabled = apply.disabled = !setting || busyRestore || busySettings || deciding || !!setting.pending;
    }

    function canClose() {
      if (discardConfirmed) return true;
      if (isBusy()) return false;
      const labels = dirtyLabels();
      if (!labels.length) return true;
      deciding = true;
      void confirmSettingsDiscard(ui, labels).then(allowed => {
        if (!allowed) return;
        discardConfirmed = true;
        panel.close();
      }).finally(() => { deciding = discardConfirmed = false; });
      return false;
    }

    function showPlan() {
      auto.checked = setting.enabled;
      days.value = String(setting.days);
      keep.value = String(setting.keep);
      directory.value = setting.directory;
      directory.placeholder = setting.defaultDirectory;
    }

    async function read() {
      const value = await expectApiJson(await request(route, {cache:'no-store', signal:reader.signal}));
      if (!panel.el.isConnected) return;
      setting = value;
      showPlan();
      backupStatus.textContent = setting.backupError ??
        (setting.lastBackup ? t('backup.lastSuccess', {date:date(setting.lastBackup)}) : '');
      if (setting.pending || setting.restoreError) restoreNotice.textContent = setting.pending ? t('backup.pending') : setting.restoreError;
    }

    async function reload() {
      if (busySettings || busyRestore || deciding || !panel.el.isConnected) return;
      busySettings = true;
      sync();
      try {
        if (!await confirmSettingsDiscard(ui, dirty() ? [t('backup.schedule')] : [], {closing:false})) return;
        if (!panel.el.isConnected) return;
        await read();
        if (panel.el.isConnected) feedback.textContent = '';
      } catch (error) {
        if (!panel.el.isConnected || reader.signal.aborted) return;
        feedback.textContent = error.message;
        if (!setting) restoreNotice.textContent = error.message;
      }
      finally { busySettings = false; sync(); }
    }
    form.addEventListener('input', sync);
    form.onsubmit = async event => {
      event.preventDefault();
      if (save.disabled) return;
      busySettings = true;
      sync();
      try {
        const plan = values();
        await expectApiJson(await request(route, {method:'POST', headers:{'content-type':'application/json'},
          body:JSON.stringify(plan)}), {validate:apiAcknowledged});
        setting = {...setting, ...plan};
        directory.value = plan.directory;
        feedback.textContent = '';
        await read().catch(error => { feedback.textContent = error.message; });
        ui.showNotice(t('maintenance.saved'), {level:'success'});
      } catch (error) { feedback.textContent = error.message; }
      finally { busySettings = false; sync(); }
    };

    file.onchange = async () => {
      const source = file.files[0];
      file.value = '';
      if (!source || busyRestore || busySettings || deciding || !setting || setting.pending) return;
      busyRestore = true;
      sync();
      if (hasLinks() && !await confirmSettingsDiscard(ui, [t('backup.restoreSection')], {closing:false})) {
        busyRestore = false;
        sync();
        return;
      }
      staged = null;
      apply.hidden = true;
      linkFields.clear();
      preview.replaceChildren();
      restoreNotice.textContent = t('common.loading');
      sync();
      try {
        staged = await expectApiJson(await request(route + '/stage', {
          method:'POST', headers:{'content-type':'application/octet-stream'}, body:source,
        }));
        const conflictCount = staged.files.filter(item => item.conflict).length;
        preview.append(ui.element('p', 'set-note', t('backup.preview', {
          version:staged.version, date:date(staged.createdAt), files:staged.files.length, conflicts:conflictCount,
        })));
        const included = ui.element('details', 'prompt-source');
        const records = ui.element('ul');
        for (const item of staged.files.filter(item => !item.name.startsWith('sessions/'))) {
          records.append(ui.element('li', '', item.conflict ? t('backup.replacedFile', {name:item.name}) : item.name));
        }
        const conversations = staged.files.filter(item => item.name.startsWith('sessions/'));
        records.append(ui.element('li', '', t('backup.conversations', {
          count:conversations.length, conflicts:conversations.filter(item => item.conflict).length,
        })));
        included.append(ui.element('summary', '', t('backup.included')), records);
        preview.append(included);
        if (staged.missingDirectories.length) {
          preview.append(ui.element('p', 'set-note', t('backup.missingDirectories')));
          for (const dir of staged.missingDirectories) {
            const control = c.input({label:dir});
            control.placeholder = t('backup.linkDirectory');
            linkFields.set(dir, control);
            preview.append(c.field(dir, {control}).item);
          }
        }
        apply.hidden = false;
        restoreNotice.textContent = '';
      } catch (error) { restoreNotice.textContent = error.message; }
      finally { busyRestore = false; sync(); }
    };

    async function restore() {
      if (!staged || apply.disabled) return;
      busyRestore = true;
      sync();
      try {
        if (!await confirmSettingsDiscard(ui, dirty() ? [t('backup.schedule')] : [], {closing:false})) return;
        if (!await ui.confirmText(t('backup.restoreConfirm'), {title:t('backup.confirmRestore'), okText:t('backup.confirmRestore'), danger:true})) return;
        const links = Object.fromEntries([...linkFields].map(([dir, control]) => [dir, control.value.trim()]).filter(([, value]) => value));
        const result = await expectApiJson(await request(route + '/restore', {method:'POST',
          headers:{'content-type':'application/json'}, body:JSON.stringify({id:staged.id, links})}), {validate:apiAcknowledged});
        setting = {...setting, pending:true};
        showPlan();
        feedback.textContent = '';
        staged = null;
        linkFields.clear();
        preview.replaceChildren();
        apply.hidden = true;
        restoreNotice.textContent = t(result.restarting ? 'backup.restarting' : 'backup.pending');
      } catch (error) { restoreNotice.textContent = error.message; }
      finally { busyRestore = false; sync(); }
    }
    void reload();
  }
  return {row:c.field(t('backup.title'), {control:button, inline:true}).item,
    dirtyLabels:() => active?.dirtyLabels() ?? [], isBusy:() => !!active?.isBusy()};
}
