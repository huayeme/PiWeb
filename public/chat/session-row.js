import { apiAcknowledged, expectApiJson } from '../core/api-json.js';
import { PiI18n, t } from '../../shared/i18n.js';
import { PiChatRules } from '../../shared/chat-rules.js';
import { placeAnchoredPanel } from '../core/viewport-layout.js';
import { restoreFocus } from '../core/overlay.js';
import { listRow } from '../core/list-row.js';

const anchors = new WeakMap();
let listening = false;
let repositionFrame = 0;
let menuNumber = 0;

function anchorVisible(trigger) {
  if (!trigger || trigger.closest('[inert]')) return false;
  const scroll = trigger.closest('#sessions,.sheet-body');
  if (!scroll) return true;
  const rect = trigger.getBoundingClientRect();
  const bounds = scroll.getBoundingClientRect();
  return rect.bottom > bounds.top && rect.top < bounds.bottom;
}

function positionActionMenu(trigger, menu) {
  if (anchorVisible(trigger) && placeAnchoredPanel(menu, trigger, {maxHeight:'100dvh'})) {
    menu.removeAttribute('data-positioning');
    return true;
  }
  menu.hidePopover();
  restoreFocus(trigger);
  return false;
}

function scheduleMenus(event) {
  const open = [...document.querySelectorAll('.session-menu:popover-open')];
  if (!open.length || repositionFrame || (event.type === 'scroll' && open.includes(event.target))) return;
  repositionFrame = requestAnimationFrame(() => {
    repositionFrame = 0;
    for (const menu of open) {
      if (menu.matches(':popover-open')) positionActionMenu(anchors.get(menu), menu);
    }
  });
}

export function anchorMenu(trigger, menu) {
  anchors.set(menu, trigger);
  trigger.popoverTargetElement = menu;
  trigger.setAttribute('aria-controls', menu.id ||= `sessionActionMenu${++menuNumber}`);
  menu.addEventListener('beforetoggle', event => {
    if (event.newState === 'open') menu.setAttribute('data-positioning', '');
  });
  menu.addEventListener('toggle', () => {
    if (!menu.matches(':popover-open') || !positionActionMenu(trigger, menu)) return;
    if (document.activeElement === trigger || document.activeElement === document.body) {
      restoreFocus(menu.querySelector('button:not(:disabled)'));
    }
  });
  if (listening) return;
  listening = true;
  addEventListener('resize', scheduleMenus);
  addEventListener('workbenchresize', scheduleMenus);
  document.addEventListener('scroll', scheduleMenus, true);
  window.visualViewport?.addEventListener('resize', scheduleMenus);
  window.visualViewport?.addEventListener('scroll', scheduleMenus);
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
  onArchive,
  onSessionAction,
  refreshAll,
  setStatus,
}) {
  return function buildSessionRow(session) {
    const title = session.title || t('session.untitled');
    const detail = ui.element('span', 'session-meta');
    const dot = ui.element('span', 'session-meta-dot', '·');
    dot.setAttribute('aria-hidden', 'true');
    detail.append(ui.element('span', '', relativeTime(session.modified)), dot,
      ui.element('span', '', t('session.messageCount', { n: session.messageCount })));
    const {button, heading, label} = listRow({title:session.draft || session.hasDraft ? t('draft.label') + ' · ' + title : title,
      detail, className:'sess'});
    label.classList.add('session-title');
    button.dataset.sessionId = session.id;
    button.title = title;
    if (session.current) button.setAttribute('aria-current', 'true');
    if (session.unread) {
      const indicator = ui.element('span', 'session-unread');
      indicator.setAttribute('role', 'img');
      indicator.ariaLabel = t('session.unread');
      heading.prepend(indicator);
    }
    button.onclick = () => openSession(session);

    const row = document.createElement('div');
    row.className = 'session-row ui-list-entry';
    const tail = ui.element('div', 'ui-list-tail');
    row.append(button, tail);

    if (session.running) {
      const indicator = ui.element('span', 'session-busy');
      indicator.setAttribute('role', 'img');
      indicator.ariaLabel = t('session.running');
      tail.append(indicator);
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
      const label = t(session.starred ? 'session.unstar' : 'session.star');
      starBtn.title = starBtn.ariaLabel = label;
      const caption = starBtn.querySelector('.session-menu-label');
      if (caption) caption.textContent = label;
      ui.components.paintStar(starBtn, session.starred);
    };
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
      const input = await ui.prompt(t('session.newName'), session.title || '');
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

    const buttonFor = (action, label, icon) => {
      const item = ui.element('button', `session-${action}-action`);
      item.type = 'button';
      item.title = item.ariaLabel = t(label);
      item.innerHTML = icon;
      item.onclick = () => void onSessionAction(action, session, trigger);
      return item;
    };
    const exports = [buttonFor('md', 'session.exportMarkdown', ui.icons.download), buttonFor('json', 'session.exportJson', ui.icons.download),
      buttonFor('html', 'session.exportHtml', ui.icons.download), buttonFor('jsonl', 'session.exportJsonl', ui.icons.download),
      buttonFor('pdf', 'session.exportPdf', ui.icons.download)];
    const settings = buttonFor('settings', 'session.settings', ui.icons.workspaceSettings);
    const copySettings = buttonFor('copy-settings', 'session.copySettings', ui.icons.plus);
    const items = session.draft ? [settings] : session.archived ? exports : [settings, copySettings, renameBtn, starBtn, null,
      buttonFor('compact', 'session.compact', ui.icons.compact), ...exports, null, archiveBtn];
    if (session.archived) tail.append(archiveBtn);
    for (const item of items) {
      if (!item) {
        const separator = ui.element('div', 'session-menu-sep');
        separator.setAttribute('role', 'separator');
        menu.append(separator);
        continue;
      }
      const label = ui.element('span', 'session-menu-label', item.title);
      item.classList.remove('ui-icon');
      item.append(label);
      item.addEventListener('click', () => {
        menu.hidePopover();
        restoreFocus(trigger);
      }, { capture: true });
      menu.append(item);
    }
    anchorMenu(trigger, menu);
    tail.append(trigger, menu);
    return row;
  };
}
