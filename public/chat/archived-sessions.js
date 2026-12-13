import { t } from '../../shared/i18n.js';
import { restoreFocus } from '../core/overlay.js';

export function openArchivedSessions({ui, data, workspaceId, trigger, sessionRow}) {
  const c = ui.components;
  const view = c.modal({title:t('history.title'), className:'history-dialog'});
  const {dialog, body} = view;
  body.classList.add('ui-stack');
  const list = ui.element('div', 'history-list');
  const feedback = ui.element('div', 'history-feedback');
  body.append(list, feedback);
  let version = 0, offset = null, depth = 0;

  async function load(append = false) {
    const token = ++version;
    const active = () => dialog.open && version === token;
    const params = new URLSearchParams({workspace:workspaceId, archived:'1'});
    if (append) params.set('offset', String(offset));
    else if (depth) params.set('limit', String(depth));
    const previous = document.activeElement;
    const rowId = previous?.closest('.session-row')?.querySelector('.sess')?.getAttribute('data-session-id');
    const fromMore = feedback.contains(previous);
    const loading = ui.element('p', 'dir-empty', t('history.reading'));
    loading.setAttribute('role', 'status');
    feedback.replaceChildren(loading);
    try {
      const result = await data.read('dirs', {url:'/api/dirs?' + params});
      if (!active()) return;
      const workspace = result.dirs.find(dir => dir.id === workspaceId && dir.current);
      const previousIds = new Set(append ? [...list.querySelectorAll('.sess')].map(row => row.dataset.sessionId) : []);
      const rows = (workspace?.sessions || []).filter(session => !previousIds.has(session.id)).map(sessionRow);
      if (append) list.append(...rows);
      else list.replaceChildren(...rows);
      if (!list.childElementCount) list.append(ui.element('p', 'dir-empty', t('history.noneArchived')));
      offset = workspace?.nextOffset;
      depth = offset ?? list.querySelectorAll('.sess').length;
      feedback.replaceChildren();
      if (offset != null) {
        const more = c.button(t('history.loadMore'), {onClick:() => load(true)});
        more.classList.add('history-more');
        feedback.append(more);
        if (fromMore && document.activeElement === document.body) restoreFocus(more);
      }
      if (rowId && !previous.isConnected && document.activeElement === document.body) {
        const sameRow = [...list.querySelectorAll('.sess')].find(row => row.dataset.sessionId === rowId);
        restoreFocus(sameRow || list.querySelector('.sess') || view.close);
      } else if (fromMore && document.activeElement === document.body) {
        restoreFocus(rows[0]?.querySelector('.sess') || view.close);
      }
    } catch (error) {
      if (!active()) return;
      const message = ui.element('p', '', error.message || t('history.readFailed'));
      message.setAttribute('role', 'alert');
      const retry = c.button(t('common.retry'), {onClick:() => load(append)});
      const failure = ui.element('div', 'ui-error');
      failure.append(message, retry);
      feedback.replaceChildren(failure);
      if (fromMore && document.activeElement === document.body) restoreFocus(retry);
    }
  }

  dialog.addEventListener('close', () => {
    version++;
    view.back.remove();
    restoreFocus(trigger);
  }, {once:true});
  view.open();
  void load();
  return {dialog, refresh:() => load()};
}
