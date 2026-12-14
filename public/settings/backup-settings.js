import {t} from '../../shared/i18n.js';
import {apiAcknowledged, expectApiJson} from '../core/api-json.js';

const route = '/api/settings/backups';
const date = value => new Date(value).toLocaleString();

export function createBackupSettings({ui, request}) {
  const c = ui.components;
  const button = c.button(t('backup.open'), {onClick:open});
  function open() {
    const panel = c.modal({title:t('backup.title'), className:'settings-detail-sheet', onClose:() => {
      if (!busyRestore) panel.dialog.close();
    }});
    const notice = ui.element('p', 'set-note');
    notice.setAttribute('role', 'status');
    const download = ui.element('a', 'ui-button', t('backup.download'));
    download.href = route + '/export';
    const file = ui.element('input');
    file.type = 'file';
    file.accept = '.piweb-backup,application/octet-stream';
    file.hidden = true;
    const importBackup = c.button(t('backup.import'), {onClick:() => file.click()});
    const auto = ui.element('input');
    auto.type = 'checkbox';
    const days = c.input({label:t('backup.days')});
    days.type = 'number'; days.min = '1';
    const keep = c.input({label:t('backup.keep')});
    keep.type = 'number'; keep.min = '1';
    const directory = c.input({label:t('backup.directory')});
    const refresh = c.button(t('update.refresh'), {onClick:() => void load()});
    const form = ui.element('form', 'ui-preferences');
    const save = c.button(t('common.save'), {kind:'primary', type:'submit', disabled:true});
    const fields = [[t('backup.auto'), auto], [t('backup.days'), days], [t('backup.keep'), keep], [t('backup.directory'), directory]];
    form.append(...fields.map(([label, control]) => c.field(label, {control, inline:true}).item), c.toolbar(save));
    const preview = ui.element('section');
    const linkFields = new Map();
    let setting, staged, busyRestore = false, busySettings = false;
    const apply = c.button(t('backup.confirmRestore'), {kind:'danger', onClick:() => void restore()});
    apply.hidden = true;
    panel.body.append(ui.element('p', 'set-note', t('backup.scope')), c.toolbar(download, importBackup, refresh),
      file, form, preview, apply, notice);
    panel.dialog.addEventListener('close', () => { panel.back.remove(); button.focus(); }, {once:true});

    function sync() {
      auto.disabled = days.disabled = keep.disabled = directory.disabled = busySettings || !setting;
      save.disabled = busySettings || !setting || (auto.checked === setting.enabled &&
        Number(days.value) === setting.days && Number(keep.value) === setting.keep && directory.value.trim() === setting.directory);
      importBackup.disabled = busyRestore || !!setting?.pending;
      apply.disabled = busyRestore || !!setting?.pending;
    }

    async function load() {
      try {
        setting = await expectApiJson(await request(route, {cache:'no-store'}));
        auto.checked = setting.enabled;
        days.value = String(setting.days);
        keep.value = String(setting.keep);
        directory.value = setting.directory;
        directory.placeholder = setting.defaultDirectory;
        notice.textContent = setting.pending ? t('backup.pending') : setting.restoreError ?? setting.backupError ??
          (setting.lastBackup ? t('backup.lastSuccess', {date:date(setting.lastBackup)}) : '');
      } catch (error) { notice.textContent = error.message; }
      finally { sync(); }
    }
    form.addEventListener('input', sync);
    form.onsubmit = async event => {
      event.preventDefault();
      if (save.disabled) return;
      busySettings = true;
      sync();
      try {
        await expectApiJson(await request(route, {method:'POST', headers:{'content-type':'application/json'},
          body:JSON.stringify({enabled:auto.checked, days:days.valueAsNumber, keep:keep.valueAsNumber, directory:directory.value.trim()})}),
          {validate:apiAcknowledged});
        await load();
      } catch (error) { notice.textContent = error.message; }
      finally { busySettings = false; sync(); }
    };

    file.onchange = async () => {
      const source = file.files[0];
      file.value = '';
      if (!source || busyRestore) return;
      busyRestore = true;
      staged = null;
      apply.hidden = true;
      linkFields.clear();
      preview.replaceChildren();
      notice.textContent = t('common.loading');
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
        notice.textContent = '';
      } catch (error) { notice.textContent = error.message; }
      finally { busyRestore = false; sync(); }
    };

    async function restore() {
      if (!staged || busyRestore || setting?.pending) return;
      busyRestore = true;
      sync();
      try {
        if (!await ui.confirmText(t('backup.restoreConfirm'), {title:t('backup.confirmRestore'), okText:t('backup.confirmRestore'), danger:true})) return;
        const links = Object.fromEntries([...linkFields].map(([dir, control]) => [dir, control.value.trim()]).filter(([, value]) => value));
        const result = await expectApiJson(await request(route + '/restore', {method:'POST',
          headers:{'content-type':'application/json'}, body:JSON.stringify({id:staged.id, links})}), {validate:apiAcknowledged});
        setting = {...setting, pending:true};
        apply.hidden = true;
        notice.textContent = t(result.restarting ? 'backup.restarting' : 'backup.pending');
      } catch (error) { notice.textContent = error.message; }
      finally { busyRestore = false; sync(); }
    }
    panel.open();
    void load();
  }
  return {row:c.field(t('backup.title'), {control:button, inline:true}).item};
}
