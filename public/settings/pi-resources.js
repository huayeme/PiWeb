import { t } from '../../shared/i18n.js';
import { apiAcknowledged, expectApiJson } from '../core/api-json.js';
import { PiUI as ui } from '../core/ui-common.js';
import { PiSettingsPresentation } from './settings-presentation.js';

export function piResourcesPage({ request, global = false }) {
  const c = ui.components;
  const route = global ? '/api/pi-resources' : '/api/workspace/pi-resources';
  const page = ui.element('div', 'ui-preferences settings-content');
  const rows = c.group();
  const status = ui.element('p', 'set-note');
  status.setAttribute('role', 'status');
  const refresh = c.button(t('resources.scan'), { onClick: () => void load() });
  const reload = c.button(t('resources.reload'), { onClick: () => void mutate({action:'reload'}) });
  page.append(ui.element('p', 'set-note settings-scope-note', t(global ? 'settings.scope.piGlobal' : 'settings.scope.workspace')),
    c.toolbar(refresh, reload), status, rows);
  let busy = false;

  const call = async (options, validate) => expectApiJson(await request(route, options), { validate });

  async function mutate(body, confirmation) {
    if (busy) return;
    busy = true;
    rows.inert = true;
    refresh.disabled = true;
    reload.disabled = true;
    let saved = false;
    try {
      const removal = ['delete','remove-package'].includes(body.action);
      if (confirmation && !await ui.confirmText(confirmation, {
        title: t(body.action === 'remove-package' ? 'resources.removePackage' : removal ? 'resources.delete' : 'resources.trust'),
        danger: removal,
      })) return;
      await call({ method:'POST', headers:{'content-type':'application/json'}, body:JSON.stringify(body) }, apiAcknowledged);
      saved = true;
    } catch (error) { status.textContent = error.message; }
    finally {
      busy = false;
      rows.inert = false;
      refresh.disabled = false;
      reload.disabled = false;
    }
    if (saved) await load(t('resources.saved'));
  }

  function render(data) {
    rows.replaceChildren();
    if (!global) {
      const choices = [];
      if (data.trustOverride !== true) choices.push(c.button(t('resources.trust'), {
        onClick: () => void mutate({ action:'trust', value:true }, t('resources.trustConfirm')),
      }));
      if (data.trustOverride !== false) choices.push(c.button(t('resources.block'), {
        onClick: () => void mutate({ action:'trust', value:false }),
      }));
      if (data.trustOverride !== null) choices.push(c.button(t('resources.inherit'), {
        onClick: () => void mutate({ action:'trust', value:null }),
      }));
      rows.append(c.field(t(data.trusted ? 'resources.trusted' : 'resources.blocked'), {
        description:t(`resources.trustSource.${data.trustSource}`), control:c.toolbar(...choices),
      }).item);
    }
    if (!global && data.lastLoadedAt) {
      rows.append(c.field(t('resources.lastLoaded'), {
        description:new Date(data.lastLoadedAt).toLocaleString(),
      }).item);
    }
    if (!data.resources.length) rows.append(c.field(t('resources.empty')).item);
    for (const resource of data.resources) {
      const { kind, path, enabled, inherited, preference, blocked, loaded, deletable } = resource;
      const labels = [t(kind === 'skills' ? 'resources.skill' : 'resources.extension')];
      if (inherited) labels.push(t('settings.scope.piGlobal'));
      labels.push(t(blocked ? 'resources.blocked' : !enabled ? 'common.off' :
        loaded ? 'resources.loaded' : global ? 'common.on' : 'resources.awaitingLoad'));
      const buttons = [c.button(t(enabled ? 'resources.disable' : 'resources.enable'), {
        onClick: () => void mutate({ action:enabled ? 'disable' : 'enable', kind, path }),
      })];
      if (preference !== null) buttons.push(c.button(t('resources.inherit'), {
        onClick: () => void mutate({ action:'inherit', kind, path }),
      }));
      if (deletable) buttons.push(c.button(t('resources.delete'), {
        kind:'danger', onClick: () => void mutate({ action:'delete', kind, path }, t('resources.deleteConfirm', {path})),
      }));
      const item = c.field(path, { description:labels.join(' · '), control:c.toolbar(...buttons) }).item;
      rows.append(item);
    }
    for (const issue of data.issues || []) {
      rows.append(c.field(issue.path || t('resources.title'), { description:issue.message }).item);
    }
    if (data.packages?.length) {
      const packages = c.section(t('resources.packages'));
      const group = c.group();
      for (const pkg of data.packages) {
        const remove = pkg.removable ? c.button(t('resources.removePackage'), {
          kind:'danger',
          onClick: () => void mutate({action:'remove-package', source:pkg.source}, t('resources.removePackageConfirm', {source:pkg.source})),
        }) : undefined;
        const description = t(pkg.scope === 'user' ? 'settings.scope.piGlobal' : 'settings.scope.workspace');
        group.append(c.field(pkg.source, {description, control:remove}).item);
      }
      packages.append(group);
      rows.append(packages);
    }
    if (data.effective?.length) {
      const effective = c.section(t('resources.effective'));
      const group = c.group();
      for (const setting of PiSettingsPresentation.decorate({settings:data.effective}).settings) {
        const {key, source, value, label, labels} = setting;
        const shown = value === null ? t('resources.unset') : typeof value === 'object' ? JSON.stringify(value) :
          labels?.[String(value)] || (typeof value === 'boolean' ? t(value ? 'common.on' : 'common.off') : String(value));
        group.append(c.field(label || key, {
          description:t(`resources.source.${source}`),
          control:ui.element('span','set-note resource-value', shown),
        }).item);
      }
      effective.append(group);
      rows.append(effective);
    }
  }

  async function load(message = '') {
    if (busy) return;
    busy = true;
    rows.inert = true;
    refresh.disabled = true;
    reload.disabled = true;
    status.textContent = t('resources.scanning');
    try {
      const data = await call(undefined, value => Array.isArray(value.resources));
      render(data);
      status.textContent = message;
    } catch (error) { status.textContent = error.message; }
    finally {
      busy = false;
      rows.inert = false;
      refresh.disabled = false;
      reload.disabled = false;
    }
  }

  return { page, load, busy:() => busy };
}
