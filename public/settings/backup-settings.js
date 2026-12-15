import {t} from '../../shared/i18n.js';
import {confirmSettingsDiscard, settingsEditor} from './settings-drafts.js';
import {apiAcknowledged, expectApiJson} from '../core/api-json.js';
import {restoreFocus} from '../core/overlay.js';
import {settingsNavigationRow} from './provider-row.js';

const route = '/api/settings/backups';
const date = value => new Date(value).toLocaleString();

export function createBackupSettings({ui, request, getHost}) {
  const c = ui.components;
  const row = settingsNavigationRow(ui, {name:t('backup.title'), aliases:t('backup.open'), onClick:open});
  function open(invoker) {
    const host = getHost();
    if (!host) return;
    const panel = host.push({title:t('backup.title'), invoker, getExitState});
    const restoreNotice = c.notice();
    const restoreFailure = c.notice('', {tone:'error'});
    restoreFailure.tabIndex = -1;
    const backupStatus = c.notice();
    const backupFailure = c.notice('', {tone:'error'});
    function showNotice(node, message = '') {
      node.textContent = message;
      node.hidden = !message;
    }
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
    const refresh = c.button(t('backup.reloadPlan'), {onClick:() => void reload()});
    const {form, row, save, actions, feedback, setError, syncActions} = settingsEditor(ui, t('settings.saveBackupPlan'), {grouped:true});
    feedback.tabIndex = -1;
    const scheduleFields = c.group(row(t('backup.days'), days), row(t('backup.keep'), keep), row(t('backup.directory'), directory));
    form.append(c.group(row(t('backup.auto'), autoSwitch)), scheduleFields, actions, feedback);
    const manual = c.section(t('backup.manual'));
    manual.append(ui.element('p', 'set-note', t('backup.scope')), c.toolbar(download));
    const schedule = c.section(t('backup.schedule'));
    schedule.querySelector('.set-sec-head').append(c.toolbar(refresh));
    schedule.append(form, backupStatus, backupFailure);
    const restoration = c.section(t('backup.restoreSection'));
    const preview = ui.element('div', 'backup-restore-preview');
    preview.tabIndex = -1;
    const linkFields = new Map();
    let setting, staged, busyRestore = false, busySettings = false, savingPlan = false;
    const apply = c.button(t('backup.confirmRestore'), {kind:'danger-solid', onClick:() => void restore()});
    const restoreActions = c.toolbar(apply);
    restoreActions.hidden = true;
    restoration.append(c.toolbar(importBackup), file, preview, restoreActions, restoreNotice, restoreFailure);
    const content = ui.element('div', 'settings-content settings-detail-content ui-preferences ui-edit-surface');
    content.append(manual, schedule, restoration);
    panel.body.append(content);
    const values = () => ({enabled:auto.checked, days:days.valueAsNumber, keep:keep.valueAsNumber, directory:directory.value.trim()});
    const dirty = () => !!setting && Object.entries(values()).some(([key, value]) => value !== setting[key]);
    const hasLinks = () => [...linkFields.values()].some(input => input.value.trim());
    function getExitState() {
      return {busy:busyRestore || busySettings,
        labels:[...(dirty() ? [t('backup.schedule')] : []), ...(staged ? [t('backup.restoreSection')] : [])]};
    }

    function sync() {
      const busy = busySettings || busyRestore;
      refresh.disabled = busy;
      auto.disabled = days.disabled = keep.disabled = directory.disabled = busy || !setting;
      syncActions({dirty:dirty(), busy, saving:savingPlan});
      importBackup.disabled = busy || !setting || !!setting.pending;
      apply.disabled = importBackup.disabled || !staged;
      for (const input of linkFields.values()) input.disabled = busy;
    }

    function showPlan() {
      auto.checked = setting.enabled;
      days.value = String(setting.days);
      keep.value = String(setting.keep);
      directory.value = setting.directory;
      directory.placeholder = setting.defaultDirectory;
    }

    async function read() {
      setting = await expectApiJson(await request(route, {cache:'no-store'}));
      showPlan();
      showNotice(backupFailure, setting.backupError ?? '');
      showNotice(backupStatus, setting.lastBackup ? t('backup.lastSuccess', {date:date(setting.lastBackup)}) : '');
      if (setting.pending) showNotice(restoreNotice, t('backup.pending'));
      if (setting.restoreError) showNotice(restoreFailure, setting.restoreError);
    }

    async function reload() {
      if (busySettings || busyRestore) return;
      const hadFocus = document.activeElement === refresh;
      busySettings = true;
      sync();
      try {
        if (!await confirmSettingsDiscard(ui, dirty() ? [t('backup.schedule')] : [], {closing:false})) return;
        if (!setting) showNotice(backupStatus, t('common.loading'));
        await read();
        setError();
      } catch (error) {
        if (!setting) showNotice(backupStatus);
        setError(error.message);
      } finally {
        busySettings = false;
        sync();
        if (hadFocus && document.activeElement === document.body) restoreFocus(feedback.hidden ? refresh : feedback);
      }
    }
    form.addEventListener('input', sync);
    form.addEventListener('change', sync);
    form.onsubmit = async event => {
      event.preventDefault();
      if (save.disabled) return;
      const hadFocus = form.contains(document.activeElement);
      busySettings = savingPlan = true;
      setError();
      sync();
      try {
        const plan = values();
        await expectApiJson(await request(route, {method:'POST', headers:{'content-type':'application/json'},
          body:JSON.stringify(plan)}), {validate:apiAcknowledged});
        setting = {...setting, ...plan};
        directory.value = plan.directory;
        await read().catch(error => { setError(error.message); });
        ui.showNotice(t('maintenance.saved'), {level:'success'});
      } catch (error) { setError(error.message); }
      finally {
        busySettings = savingPlan = false;
        sync();
        if (hadFocus && document.activeElement === document.body) restoreFocus(feedback.hidden ? auto : feedback);
      }
    };

    file.onchange = async () => {
      const source = file.files[0];
      file.value = '';
      if (!source || busyRestore || busySettings || !setting || setting.pending) return;
      const hadFocus = document.activeElement === importBackup;
      busyRestore = true;
      sync();
      if (hasLinks() && !await confirmSettingsDiscard(ui, [t('backup.restoreSection')], {closing:false})) {
        busyRestore = false;
        sync();
        if (hadFocus && document.activeElement === document.body) restoreFocus(importBackup);
        return;
      }
      staged = null;
      restoreActions.hidden = true;
      linkFields.clear();
      preview.replaceChildren();
      showNotice(restoreNotice, t('common.loading'));
      showNotice(restoreFailure);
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
            linkFields.set(dir, control);
            preview.append(c.field(dir, {control, associate:true, kind:'editor', description:t('backup.linkDirectory')}).item);
          }
        }
        restoreActions.hidden = false;
      } catch (error) {
        staged = null;
        linkFields.clear();
        preview.replaceChildren();
        showNotice(restoreFailure, error.message);
      }
      finally {
        showNotice(restoreNotice);
        busyRestore = false;
        sync();
        if (hadFocus && [importBackup, document.body].includes(document.activeElement)) restoreFocus(staged ? preview : restoreFailure);
      }
    };

    async function restore() {
      if (!staged || apply.disabled) return;
      const hadFocus = document.activeElement === apply;
      busyRestore = true;
      showNotice(restoreFailure);
      sync();
      try {
        if (!await confirmSettingsDiscard(ui, dirty() ? [t('backup.schedule')] : [], {closing:false})) return;
        if (!await ui.confirmText(t('backup.restoreConfirm'), {title:t('backup.confirmRestore'), okText:t('backup.confirmRestore'), danger:true})) return;
        const links = Object.fromEntries([...linkFields].map(([dir, control]) => [dir, control.value.trim()]).filter(([, value]) => value));
        showNotice(restoreNotice, t('backup.submitting'));
        const result = await expectApiJson(await request(route + '/restore', {method:'POST',
          headers:{'content-type':'application/json'}, body:JSON.stringify({id:staged.id, links})}), {validate:apiAcknowledged});
        setting = {...setting, pending:true};
        showPlan();
        setError();
        staged = null;
        linkFields.clear();
        preview.replaceChildren();
        restoreActions.hidden = true;
        showNotice(restoreNotice, t(result.restarting ? 'backup.restarting' : 'backup.pending'));
      } catch (error) {
        showNotice(restoreNotice);
        showNotice(restoreFailure, error.message);
      } finally {
        busyRestore = false;
        sync();
        if (hadFocus && document.activeElement === document.body) {
          restoreFocus(!restoreFailure.hidden ? restoreFailure : staged ? apply : panel.heading);
        }
      }
    }
    void reload();
  }
  return {row};
}
