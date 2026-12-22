import {
  createSearchHighlighter,
  openGlobalSearchDialog,
} from '../../components/index.js';
import { searchableSettings } from './settings-index.js';

export function mountSearch({
  mobile, side, sidebar, chatBody, workspaces, sessionMeta, exampleTurns, selectSession, settings,
}) {
  function runGlobalSearch(rawQuery) {
    const q = rawQuery.trim().toLowerCase();
    if (!q) return [{ label: '最近对话', items: workspaces.current.sessions
      .map((item, idx) => ({ type: 'session', idx, title: item.title, meta: sessionMeta(item), archived: item.archived }))
      .filter(item => !item.archived) }];
    const words = q.split(/\s+/);
    const matchText = text => words.every(w => text.toLowerCase().includes(w));

    // 对话和搜索共用当前轮次，分支的输入草稿不算已发送消息。
    const sessions = workspaces.current.sessions.map((s, idx) => {
      const turns = s.importPreview ? [] : s.turns ?? exampleTurns(s);
      const detail = s.role === '助手' ? turns[0].question : s.detail ?? turns.at(-1)?.question ?? '';
      return { ...s, idx, turns, detail };
    }).filter(s => !mobile || !s.archived);
    // 只在实际命中的分组展示；摘要命中且没有对应消息时，保留会话入口。
    const titleHits = [];
    const msgHits = [];
    for (const s of sessions) {
      const titleMatch = matchText(s.title);
      const before = msgHits.length;
      for (const [turnIndex, turn] of s.turns.entries()) {
        for (const [role, title] of [['用户', turn.question], ['助手', turn.answer || turn.summary]]) {
          if (!title || !matchText(title) || (titleMatch && title === s.title)) continue;
          msgHits.push({ type: 'message', idx: s.idx, turnIndex, title, role, query: q,
            detail: mobile ? (role === '用户' ? '提问 · ' : '回复 · ') + s.title : s.title,
            meta: mobile ? undefined : role });
        }
      }
      if (titleMatch || (before === msgHits.length && matchText(`${s.title} ${s.detail}`))) {
        titleHits.push({ type: 'session', idx: s.idx, title: s.title,
          detail: s.detail === s.title ? '' : s.detail, meta: sessionMeta(s) });
      }
    }

    const settingHits = mobile ? [] : searchableSettings
      .filter(s => matchText(s.title))
      .slice(0, 6)
      .map(s => ({ type: 'setting', ...s }));

    return [
      { label: '对话', icon: 'chat', items: titleHits },
      { label: '消息内容', icon: 'fileText', items: msgHits },
      { label: '系统设置', icon: 'settings', items: settingHits },
    ];
  }

  async function handleGlobalSearchSelect(item) {
    if (item.type === 'session' || item.type === 'message') {
      const target = workspaces.current.sessions[item.idx];
      if (!target) return;
      selectSession(target);
      if (item.type === 'message') {
        const selector = (item.role || target.role) === '助手' ? '.pv-msg-ai' : '.pv-msg-user';
        const message = chatBody.querySelectorAll(selector)[item.turnIndex];
        const text = message?.querySelector(':scope > span, :scope > p');
        const mark = text && !text.childElementCount && createSearchHighlighter(item.query)(text);
        const targetNode = mark || message;
        if (targetNode) {
          chatBody.scrollTop += targetNode.getBoundingClientRect().top - chatBody.getBoundingClientRect().top
            - (chatBody.clientHeight - targetNode.offsetHeight) / 2;
        }
      }
    } else if (item.type === 'setting') {
      if (!await settings.openSettingsCategory(item.catId, item.page)) return;
      settings.revealSetting(item);
    }
  }

  const triggerGlobalSearch = () => {
    let untrack;
    const dialog = openGlobalSearchDialog({
      title: '全局搜索',
      placeholder: mobile ? '搜索对话或消息…' : '搜索对话、消息或设置…',
      search: runGlobalSearch,
      onSelect: handleGlobalSearchSelect,
      onClose: () => untrack?.(),
    });
    if (mobile) untrack = mobile.trackSearch(dialog);
  };

  document.addEventListener('keydown', event => {
    if (event.defaultPrevented || event.isComposing) return;
    if (!(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey) return;
    if (event.key.toLowerCase() !== 'k') return;
    if (document.querySelector('.ui-backdrop') || (mobile && !side.hidden)) return;
    if (!mobile) sidebar.close();
    event.preventDefault();
    triggerGlobalSearch();
  });
  return triggerGlobalSearch;
}
