import { apiAcknowledged, expectApiJson } from '../core/api-json.js';
import { PiI18n, t } from '../../shared/i18n.js';
import { PiUI } from '../core/ui-common.js';
import { PiChatRules } from '../../shared/chat-rules.js';

export function positionActionMenu(trigger, menu) {
  const anchor = trigger.getBoundingClientRect();
  const viewport = window.visualViewport;
  const left = viewport?.offsetLeft ?? 0;
  const top = viewport?.offsetTop ?? 0;
  const width = viewport?.width ?? innerWidth;
  const height = viewport?.height ?? innerHeight;
  const gap = 6;
  const margin = 8;
  const below = top + height - anchor.bottom - gap - margin;
  const above = anchor.top - top - gap - margin;
  const openBelow = below >= 280 || below >= above;
  const coords = {
    left: anchor.left,
    'view-left': left + margin,
    'view-right': left + width - margin,
    'view-width': Math.max(0, width - margin * 2),
    top: openBelow ? anchor.bottom + gap : null,
    bottom: openBelow ? null : innerHeight - anchor.top + gap,
    space: Math.max(0, openBelow ? below : above),
  };
  for (const [name, value] of Object.entries(coords)) {
    menu.style.setProperty(`--action-menu-${name}`, value === null ? 'auto' : `${value}px`);
  }
}

export function anchorMenu(trigger, menu) {
  trigger.popoverTargetElement = menu;
  menu.addEventListener('beforetoggle', event => {
    if (event.newState === 'open') positionActionMenu(trigger, menu);
  });
}

function relativeTime(stamp) {
  const diff = (Date.now() - stamp) / 1000;
  if (diff < 60) return t('time.justNow');
  if (diff < 3600) return t('time.minutesAgo', { n: Math.floor(diff / 60) });
  if (diff < 86400) return t('time.hoursAgo', { n: Math.floor(diff / 3600) });
  if (diff < 7 * 86400) return t('time.daysAgo', { n: Math.floor(diff / 86400) });
  return new Date(stamp).toLocaleDateString(PiI18n.locale, { month: 'numeric', day: 'numeric' });
}

export function createSessionRowBuilder({
  ui,
  request,
  openSession,
  closeNav,
  onArchive,
  onSessionSettings,
  onSessionCompact,
  onSessionExport,
  refreshAll,
  setStatus,
}) {
  const { escape: esc } = ui;

  return function buildSessionRow(session) {
    const button = document.createElement('button');
    button.className = 'sess ui-nav-row';
    button.dataset.sessionId = session.id;
    button.title = session.title || t('session.untitled');
    if (session.current) button.setAttribute('aria-current', 'true');
    button.innerHTML = `<div class="t"><span class="session-title">${esc(session.title || t('session.untitled'))}</span></div>
        <div class="s"><span>${esc(relativeTime(session.modified))}</span><i>·</i><span>${esc(t('session.messageCount', { n: session.messageCount }))}</span></div>`;
    const select = () => openSession(session);
    button.onclick = select;

    const row = document.createElement('div');
    row.className = 'session-row';
    row.append(button);

    if (session.running) {
      const indicator = ui.element('span', 'session-busy');
      indicator.setAttribute('role', 'img');
      indicator.ariaLabel = t('session.running');
      row.append(indicator);
      return row;
    }

    const archiveBtn = document.createElement('button');
    archiveBtn.type = 'button';
    archiveBtn.className = 'session-archive-action ui-icon';
    archiveBtn.title = archiveBtn.ariaLabel = session.archived ? t('session.unarchive') : t('session.archive');
    archiveBtn.innerHTML = session.archived ? ui.icons.restore : ui.icons.archive;
    archiveBtn.disabled = !!session.running;
    archiveBtn.onclick = async () => {
      archiveBtn.disabled = true;
      try {
        const response = await request('/api/session/archive', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ id: session.id, archived: !session.archived }),
        });
        await expectApiJson(response, { fallback: 'session.archiveFailed', validate: apiAcknowledged });
        onArchive(session.id, !session.archived);
        await refreshAll();
      } catch (error) {
        archiveBtn.disabled = !!session.running;
        setStatus('error', error.message);
      }
    };
    const starBtn = document.createElement('button');
    starBtn.type = 'button';
    starBtn.className = 'session-star-action ui-icon';
    const paintStar = () => {
      starBtn.title = starBtn.ariaLabel = session.starred ? t('session.unstar') : t('session.star');
      starBtn.setAttribute('aria-pressed', String(!!session.starred));
    };
    starBtn.innerHTML = ui.icons.star;
    paintStar();
    starBtn.onclick = async () => {
      starBtn.disabled = true;
      try {
        const response = await request('/api/session/star', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ id: session.id, starred: !session.starred }),
        });
        const result = await expectApiJson(response, {
          fallback: 'session.starFailed',
          validate: data => apiAcknowledged(data) && typeof data.starred === 'boolean',
        });
        session.starred = result.starred;
        paintStar();
        await refreshAll();
      } catch (error) {
        setStatus('error', error.message);
      } finally {
        starBtn.disabled = false;
      }
    };

    const renameBtn = document.createElement('button');
    renameBtn.type = 'button';
    renameBtn.className = 'session-rename-action ui-icon';
    renameBtn.title = renameBtn.ariaLabel = t('session.rename');
    renameBtn.innerHTML = ui.icons.rename;
    renameBtn.onclick = async () => {
      const input = await PiUI.prompt(t('session.newName'), session.title || '');
      if (input === null) return;
      const name = input.trim();
      if (!name || name.length > PiChatRules.sessionNameLength) {
        setStatus('error', t('common.nameError', { limit: PiChatRules.sessionNameLength }));
        return;
      }
      renameBtn.disabled = true;
      try {
        const response = await request('/api/session/rename', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ id: session.id, name }),
        });
        await expectApiJson(response, { fallback: 'session.renameFailed', validate: apiAcknowledged });
        await refreshAll();
      } catch (error) {
        setStatus('error', error.message);
      } finally {
        renameBtn.disabled = false;
      }
    };

    const menu = document.createElement('div');
    menu.className = 'session-menu';
    menu.setAttribute('popover', 'auto');
    const trigger = ui.element('button', 'session-more ui-icon');
    trigger.type = 'button';
    trigger.title = trigger.ariaLabel = t('sidebar.sessionActions', { title: session.title || t('session.untitled') });
    trigger.innerHTML = ui.icons.more;

    const settingsBtn = ui.element('button', 'session-settings-action');
    settingsBtn.type = 'button';
    settingsBtn.title = settingsBtn.ariaLabel = t('sidebar.sessionSettings');
    settingsBtn.innerHTML = ui.icons.workspaceSettings;
    settingsBtn.onclick = async () => {
      if (session.current) closeNav();
      if (session.current || await select()) onSessionSettings?.(session.id, trigger);
    };

    const compactBtn = ui.element('button', 'session-compact-action');
    compactBtn.type = 'button';
    compactBtn.title = compactBtn.ariaLabel = t('manage.compact');
    compactBtn.innerHTML = ui.icons.compact;
    compactBtn.onclick = async () => {
      if (session.current) closeNav();
      if (session.current || await select()) await onSessionCompact?.(session.id);
    };

    const makeExport = (format, labelKey) => {
      const btn = ui.element('button', `session-export-${format}-action`);
      btn.type = 'button';
      btn.title = btn.ariaLabel = t(labelKey);
      btn.innerHTML = ui.icons.download;
      btn.onclick = async () => {
        if (session.current) closeNav();
        if (session.current || await select()) await onSessionExport?.(session.id, format, session.title || '');
      };
      return btn;
    };

    const exportMd = makeExport('md', 'manage.exportMd');
    const exportJson = makeExport('json', 'manage.exportJson');
    if (session.archived) row.append(archiveBtn);
    const menuItems = session.archived ? [exportMd, exportJson] :
      [settingsBtn, renameBtn, starBtn, null, compactBtn, exportMd, exportJson, null, archiveBtn];
    for (const item of menuItems) {
      if (!item) {
        const sep = ui.element('div', 'session-menu-sep');
        sep.setAttribute('role', 'separator');
        menu.append(sep);
        continue;
      }
      const label = ui.element('span', '', item.title);
      item.classList.remove('ui-icon');
      item.append(label);
      item.addEventListener('click', () => menu.hidePopover(), { capture: true });
      menu.append(item);
    }
    anchorMenu(trigger, menu);
    row.append(trigger, menu);
    return row;
  };
}
