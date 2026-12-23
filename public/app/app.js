import {
  closeMenu,
  createActionBar,
  createAttachmentBar,
  createButton,
  createEmptyState,
  createIconButton,
  createSettingRow,
  el,
  iconEl,
  openConfirmDialog,
  openPopoverMenu,
  showToast,
} from '../components/index.js';
import { layoutPrompt, layoutReplyTemplate } from './features/templates.js';
import { openHistory } from './features/history.js';
import { openSessionSettings } from './features/prompts.js';
import { createWorkspaceStore } from './features/workspace.js';
import { landscape } from './data/landscape.js';
import { copyText } from './features/clipboard.js';
import { mountSearch } from './features/search.js';
import { createSettings } from './features/settings.js';
import { archiveEntry, importEntry } from './features/settings-index.js';

const root = document.documentElement;

export function mountApp(app, layout, compact) {
  const mobile = root.hasAttribute('data-mobile') ? layout : null;
  const blank = { mode: 'empty' };
  let activeSession = blank;
  let sidebar;
  const profileState = { displayName: 'Huaye', customAvatar: false };
  const appearance = { greet: true, thinking: true, tools: 'collapsed' };
  const model = { selected: 'deepseek/deepseek-chat' };
  let selectedThinking = { value: 'high', label: '高' };

  const frame = el('div', 'pv-app-frame');

  // Sidebar
  const side = el('aside', 'pv-side');
  const sideHead = el('div', 'ui-topbar pv-side-head');
  const collapseSideBtn = createIconButton('sidebar', {
    label: '收起侧栏',
  });
  function confirmDiscardChanges() {
    return new Promise(resolve => {
      openConfirmDialog({
        title: '放弃未保存的更改？',
        description: '离开后当前页面尚未保存的修改将丢失。',
        confirmLabel: '放弃更改',
        cancelLabel: '继续编辑',
        tone: 'danger',
        onConfirm: () => resolve(true),
        onCancel: () => resolve(false),
      });
    });
  }

  const workspaceName = el('span', 'pv-side-name t-heading');
  const workspaces = createWorkspaceStore({
    onRename: syncWorkspaceName,
    onSwitch() {
      syncWorkspaceName();
      renderSessions();
      startBlankChat();
    },
  });
  function syncWorkspaceName() {
    workspaceName.title = workspaceName.textContent = workspaces.current.name;
  }
  syncWorkspaceName();
  sideHead.append(workspaceName, collapseSideBtn);

  const newBtn = createButton('新建对话', { icon: 'newChat', onClick: startBlankChat });
  newBtn.classList.add('pv-side-new');
  function startBlankChat() {
    selectSession(mobile ? blank : null);
  }

  const sideList = el('div', 'pv-side-list');
  const sessionViews = new Map();
  let historyView;
  let syncComposer;

  // 每条对话独立演示回复。切到别处继续计时，停止后不再触发完成提醒。
  function setGeneration(item, state) {
    clearTimeout(item.replyTimer);
    item.generation = state;
    item.unread = state === 'done' && item !== activeSession;
    item.time = '刚刚';
    const turn = item.turns?.at(-1);
    if (turn?.pending && state !== 'running') {
      turn.pending = false;
      turn.answer = state === 'stopped' ? '已停止' : '尚未连接模型服务，消息仅保留在本页。';
    }
    if (state === 'running') {
      item.replyTimer = setTimeout(() => setGeneration(item, 'done'), 6000);
    }
    syncSessionActivity(item);
  }

  // 压缩只演示状态，不改动对话内容，也不生成新消息或未读提醒。
  function startCompaction(item, instructions = '') {
    if (item.archived || item.generation === 'running' || item.compaction) return false;
    if (item.mode === 'empty') {
      showToast('当前对话无需压缩');
      return false;
    }
    if (item !== activeSession) selectSession(item);
    item.compaction = {
      instructions,
      timer: setTimeout(() => finishCompaction(item), 6000),
    };
    syncSessionActivity(item);
    showToast('正在压缩上下文');
    return true;
  }

  function finishCompaction(item, stopped = false) {
    clearTimeout(item.compaction.timer);
    item.compaction = null;
    syncSessionActivity(item);
    showToast(stopped ? '已停止压缩' : '上下文已压缩', stopped ? 'info' : 'success');
  }

  function syncSessionActivity(item) {
    sessionViews.get(item)?.();
    if (item === activeSession) syncComposer();
  }

  function sessionMeta(item) {
    if (item.compaction) return '压缩中';
    if (item.generation === 'running') return '生成中';
    if (item.generation === 'stopped') return '已停止';
    return item.time;
  }

  function selectSession(item) {
    if (!mobile || !settingsModal?.root.isConnected) sidebar.close();
    const previous = activeSession;
    activeSession = item ?? { mode: 'empty' };
    activeSession.unread = false;
    sessionViews.get(previous)?.();
    sessionViews.get(activeSession)?.();
    historyView?.syncCurrent();
    renderAppFrame();
    // 首屏保留运行中的样例，首次打开后开始模拟完成。
    if (activeSession.generation === 'running' && !activeSession.replyTimer) {
      setGeneration(activeSession, 'running');
    }
  }

  function renderSessions() {
    sessionViews.clear();
    sideList.replaceChildren();
    const visible = workspaces.current.sessions.filter(item => !item.archived);
    const favorites = visible.filter(item => item.starred);
    const recent = visible.filter(item => !item.starred);
    function group(label, items) {
      sideList.append(el('div', 'pv-side-group ui-section-head t-group', label));
      items.forEach(appendSession);
    }
    if (favorites.length) group('收藏', favorites);
    if (recent.length || !favorites.length) group('最近', recent);
  }

  const branchSuffix = / · 分支\d+$/;

  function setSessionTitle(node, text) {
    node.title = text;
    const base = text.replace(branchSuffix, '');
    if (base === text) {
      node.textContent = text;
      return;
    }
    // 标题过长时只省略原名，保留分支编号。
    const line = el('span', 'pv-branch-title');
    line.append(el('span', '', base), text.slice(base.length));
    node.replaceChildren(line);
  }

  function renameSession(item, title) {
    const input = el('input', 'pv-sess-title t-body');
    input.ariaLabel = '对话名称';
    input.value = item.title;
    input.onclick = event => event.stopPropagation();
    input.onkeydown = event => {
      if (event.isComposing) return;
      if (event.key === 'Escape') input.value = item.title;
      if (event.key === 'Enter' || event.key === 'Escape') {
        event.preventDefault();
        input.blur();
        title.focus({ preventScroll: true });
      }
    };
    input.onblur = () => {
      item.title = input.value.trim() || item.title;
      setSessionTitle(title, item.title);
      input.replaceWith(title);
      if (activeSession === item) setSessionTitle(chatTitle, item.title);
    };
    title.replaceWith(input);
    input.select();
  }


  function renderPrivacy(content) {
    const workspace = workspaces.current;
    const picker = el('input');
    picker.type = 'file';
    picker.accept = '.jsonl,application/x-ndjson';
    picker.hidden = true;
    picker.onchange = () => {
      const file = picker.files[0];
      picker.value = '';
      if (!file || workspace !== workspaces.current) return;
      if (!/\.jsonl$/i.test(file.name)) return showToast('请选择 Pi JSONL 文件', 'error');

      // 仅用文件名展示导入后的对话位置，不读取、上传或保存文件。
      workspace.sessions.unshift({
        title: file.name.slice(0, -6).trim() || file.name,
        time: '刚刚', mode: 'chat', importPreview: true, detail: '导入预览', message: '',
      });
      renderSessions();
      showToast('已将对话预览添加到「' + workspace.name + '」', 'success');
    };
    const choose = createButton('选择文件', { onClick: () => picker.click() });
    const importRow = createSettingRow(importEntry.title, choose);
    importRow.append(picker);
    const rows = [
      createSettingRow(archiveEntry.title, createButton('管理', { onClick: showHistory })),
      importRow,
    ];
    if (mobile) {
      const section = el('div', 'ui-section');
      section.append(...rows);
      content.append(section);
    } else content.append(...rows);
  }

  function showHistory() {
    historyView = openHistory(settingsModal, {
      title: archiveEntry.title,
      workspace: workspaces.current,
      createRow: createSessionRow,
      onLeave() { historyView = null; },
      onOpen(item) {
        selectSession(item);
        settings.closeToChat();
      },
      onRestore: items => setArchived(items, false),
      onDelete: deleteSessions,
      onExport: (trigger, items) => openPopoverMenu({
        trigger, above: true, groups: [{ items: exportOptions }],
        onSelect: option => previewExport(option, items.length),
      }),
    });
  }

  function setArchived(items, archived) {
    for (const item of items) item.archived = archived;
    if (items.includes(activeSession)) syncReadOnly();
    renderSessions();
    if (archived) historyView?.renderList();
  }

  function deleteSessions(items, onDeleted) {
    const workspace = workspaces.current;
    const single = items.length === 1;
    const subject = single ? '「' + items[0].title + '」' : '选中的 ' + items.length + ' 条对话';
    const dialog = openConfirmDialog({
      title: single ? '删除此对话？' : '删除 ' + items.length + ' 条对话？',
      description: single ? '将删除' + subject + '的全部本地消息记录，此操作不可撤销。' : '删除后，所选对话的消息记录将无法恢复。',
      confirmLabel: '删除',
      onCancel: () => sidebar.setConfirmDialog?.(null),
      onConfirm() {
        sidebar.setConfirmDialog?.(null);
        const removed = new Set(items);
        workspace.sessions = workspace.sessions.filter(item => !removed.has(item));
        renderSessions();
        if (removed.has(activeSession)) startBlankChat();
        if (settingsModal?.getActive() === 'workspace') settingsModal.refresh();
        onDeleted?.();
        showToast('已删除' + subject, 'success');
      },
    });
    sidebar.setConfirmDialog?.(dialog);
  }

  const exportOptions = ['Markdown', 'JSON', 'HTML', 'JSONL', 'PDF'].map(value => ({
    value, label: '导出 ' + value, icon: 'download',
  }));
  function previewExport({ value }, count = 1) {
    showToast('导出预览 · ' + value + (count > 1 ? ' · ' + count + ' 条对话' : ''));
  }

  function openSessionMenu(item, trigger, title) {
    openPopoverMenu({
      trigger,
      groups: [
        { items: [
          { value: 'rename', label: '重命名', icon: 'edit' },
          { value: 'star', label: item.starred ? '取消收藏' : '收藏', icon: 'star' },
          ...mobile ? [] : [
            { value: 'settings', label: '对话设置', icon: 'settings' },
            { value: 'compact', label: '压缩上下文', icon: 'minimize' },
          ],
        ] },
        ...mobile ? [] : [{ dividerBefore: true, items: exportOptions }],
        { dividerBefore: true, items: [
          ...mobile ? [] : [{ value: 'archive', label: '归档', icon: 'archive' }],
          { value: 'delete', label: '删除对话', icon: 'trash' },
        ] },
      ],
      onSelect(option) {
        const { value } = option;
        if (value === 'rename') return queueMicrotask(() => renameSession(item, title));
        if (value === 'settings') return openSessionSettings(item, confirmDiscardChanges);
        if (value === 'compact') return startCompaction(item);
        if (value === 'delete') return deleteSessions([item]);
        if (value === 'archive') return setArchived([item], true);
        if (value !== 'star') return previewExport(option);
        item.starred = !item.starred;
        renderSessions();
      },
    });
  }

  function createSessionRow(item, tag = 'div') {
    const root = el(tag, 'pv-sess ui-option');
    const main = el('span', 'pv-sess-main');
    // 侧栏标题旁另有菜单，归档页则让整行成为一个按钮或复选框标签。
    const title = el(tag === 'div' ? 'button' : 'span', 'pv-sess-title t-body');
    const opener = tag === 'div' ? title : root;
    if (tag !== 'label') opener.type = 'button';
    const time = el('span', 'pv-sess-time t-meta');
    main.append(title, time);
    root.append(main);

    function sync() {
      if (tag !== 'label') {
        root.classList.toggle('active', activeSession === item);
        opener.setAttribute('aria-current', String(activeSession === item));
      }
      setSessionTitle(title, item.title);
      time.textContent = item.generation === 'running' ? '刚刚' : sessionMeta(item);
    }
    return { root, title, sync };
  }

  function appendSession(item) {
    const { root: row, title, sync } = createSessionRow(item);
    row.onclick = () => {
      // 点回当前会话只收起抽屉，保留阅读位置和正在编辑的内容。
      if (item === activeSession && (mobile || sidebar.open)) return sidebar.close();
      selectSession(item);
    };

    const acts = el('div', 'pv-sess-acts');
    const more = createIconButton('moreHorizontal', {
      label: '更多操作', size: 'sm',
      onClick(event) {
        event.stopPropagation();
        openSessionMenu(item, more, title);
      },
    });
    const moreIcon = more.firstElementChild;
    more.setAttribute('aria-haspopup', 'listbox');
    more.setAttribute('aria-expanded', 'false');
    more.onkeydown = event => {
      if (event.key !== 'Escape' || more.ariaExpanded !== 'true') return;
      // 收起菜单后将焦点交还会话标题。
      closeMenu();
      title.focus({ preventScroll: true });
    };
    function syncRow() {
      sync();
      const compacting = Boolean(item.compaction);
      const running = item.generation === 'running' || compacting;
      acts.replaceChildren();
      if (running) {
        const spinner = el('span', 'ui-spinner');
        spinner.setAttribute('role', 'img');
        spinner.ariaLabel = compacting ? '压缩中' : '运行中';
        acts.append(spinner);
        return;
      }
      const dot = item.unread ? el('span', 'ui-dot accent') : null;
      if (dot) {
        dot.setAttribute('role', 'img');
        dot.ariaLabel = '未读';
        if (mobile) return acts.append(dot);
      }
      // 桌面未读点沿用菜单按钮的触控区域，悬停时不更换图标。
      more.replaceChildren(dot ?? moreIcon);
      more.title = more.ariaLabel = dot ? '未读，更多操作' : '更多操作';
      acts.append(more);
    }
    sessionViews.set(item, syncRow);
    syncRow();
    row.append(acts);
    sideList.append(row);
  }
  renderSessions();

  function confirmLogout() {
    const fromSidebar = !settingsModal.root.isConnected;
    const clearDialog = () => { if (fromSidebar) sidebar.setConfirmDialog?.(null); };
    const dialog = openConfirmDialog({
      title: '退出站点？',
      description: '退出后需要重新输入访问密码才能继续使用。',
      confirmLabel: '退出站点',
      tone: 'danger',
      onCancel: clearDialog,
      onConfirm() {
        clearDialog();
        if (settingsModal.getActive() === 'security') settingsModal.refresh();
        showToast('已退出站点');
      },
    });
    if (fromSidebar) sidebar.setConfirmDialog?.(dialog);
  }

  const sideFoot = el('div', 'pv-side-foot');
  const sideAvatar = el('span', 'pv-avatar');
  sideAvatar.setAttribute('aria-hidden', 'true');
  const sideUser = el('span', 'pv-side-user');
  function syncProfile(avatar) {
    const { displayName, customAvatar } = profileState;
    sideUser.title = sideUser.textContent = displayName;
    sideAvatar.textContent = Array.from(displayName)[0].toUpperCase();
    sideAvatar.classList.toggle('photo', customAvatar);
    if (avatar) {
      avatar.textContent = sideAvatar.textContent;
      avatar.className = sideAvatar.className;
    }
  }
  syncProfile();
  sideFoot.append(sideAvatar, sideUser);
  sideFoot.append(createIconButton('settings', {
    label: '系统设置', onClick: () => openSettingsCategory(),
  }));
  sideFoot.append(createIconButton('logout', { label: '退出站点', onClick: confirmLogout }));
  side.append(sideHead, newBtn, sideList, sideFoot);

  // Chat pane
  const pane = el('div', 'pv-chat-pane');
  const chatTop = el('div', 'ui-topbar pv-chat-top');
  const chatTopLeft = el('div', 'pv-chat-top-left');
  const chatTopRight = el('div', 'pv-chat-top-right');
  const expandSideBtn = createIconButton('sidebar', {
    label: '展开侧栏',
  });
  expandSideBtn.hidden = true;
  const chatTitle = el('span', 't-heading', '新对话');
  chatTopLeft.append(expandSideBtn, chatTitle);

  const globalSearchBtn = createIconButton('search', {
    label: mobile ? '搜索对话或消息' : '全局搜索 (Ctrl+K)',
    onClick: () => triggerGlobalSearch(),
  });
  globalSearchBtn.setAttribute('aria-haspopup', 'dialog');
  globalSearchBtn.setAttribute('aria-keyshortcuts', 'Control+K Meta+K');
  chatTopRight.append(globalSearchBtn);

  chatTop.append(chatTopLeft, chatTopRight);


  const chatBody = el('div', 'pv-chat-body');
  const chatFoot = el('div', 'pv-chat-foot');
  // 引用或附件撑高输入区时，只让原本停在底部的对话跟随。
  let chatHeight = 0;
  new ResizeObserver(() => {
    const height = chatBody.clientHeight;
    if (height < chatHeight && chatBody.scrollHeight - chatBody.scrollTop <= chatHeight + 1) {
      chatBody.scrollTop = chatBody.scrollHeight;
    }
    chatHeight = height;
  }).observe(chatBody);

  const quoteBar = el('div', 'ui-alert-bar');
  quoteBar.setAttribute('role', 'group');
  quoteBar.ariaLabel = '引用消息';
  const quoteContent = el('div', 'ui-alert-bar-text');
  const quoteText = el('span', 't-caption');
  quoteText.setAttribute('aria-live', 'polite');
  quoteContent.append(iconEl('quote'), quoteText);
  quoteBar.append(quoteContent, createIconButton('close', { label: '取消引用', onClick: () => setQuote('') }));

  function syncQuote() {
    const text = activeSession.quoteDraft || '';
    quoteBar.hidden = !text;
    quoteText.title = quoteText.textContent = text;
  }

  function setQuote(text) {
    if (activeSession.archived) return;
    activeSession.quoteDraft = text.replace(/\s+/g, ' ').trim();
    syncQuote();
    chatFoot.querySelector('textarea')?.focus({ preventScroll: true });
  }

  const writableActions = [];
  const idleActions = [];
  let closePromptEditor;

  function openPromptEditor(message, text, trigger, turn) {
    closePromptEditor?.();
    const previousScroll = chatBody.scrollTop;
    const atBottom = chatBody.scrollHeight - chatBody.clientHeight - previousScroll <= 1;
    const editor = el('div', 'ui-section');
    const input = el('textarea', 'ui-textarea');
    input.ariaLabel = '编辑提问';
    input.rows = 3;
    input.value = text.textContent;

    function close(restoreFocus = false) {
      editor.replaceWith(message);
      closePromptEditor = null;
      chatBody.scrollTop = atBottom ? chatBody.scrollHeight : previousScroll;
      if (restoreFocus) trigger.focus({ preventScroll: true });
    }

    const cancel = createButton('取消', { onClick: () => close(true) });
    const send = createButton('发送', {
      variant: 'primary', disabled: true,
      onClick() {
        // 只修改这条对话里的提问，不发送请求。
        turn.question = input.value.trim();
        text.textContent = turn.question;
        close(true);
      },
    });
    input.oninput = () => {
      const value = input.value.trim();
      send.disabled = !value || value === text.textContent;
    };
    editor.onkeydown = event => {
      if (event.key !== 'Escape' || event.isComposing) return;
      event.preventDefault();
      close(true);
    };
    editor.append(input, createActionBar({ right: [cancel, send] }));
    closePromptEditor = close;
    message.replaceWith(editor);
    input.focus({ preventScroll: true });
    input.setSelectionRange(input.value.length, input.value.length);
    if (atBottom) chatBody.scrollTop = chatBody.scrollHeight;
    editor.scrollIntoView({ block: 'nearest', container: 'nearest', behavior: 'instant' });
  }

  function forkFromPrompt(turn) {
    const source = activeSession;
    const index = source.turns.indexOf(turn);
    if (index < 0 || source.archived || source.compaction || source.generation === 'running') return;

    const sessions = workspaces.current.sessions;
    const base = chatTitle.textContent.replace(branchSuffix, '');
    const titles = new Set(sessions.map(item => item.title));
    let n = 1;
    while (titles.has(`${base} · 分支${n}`)) n++;
    const title = `${base} · 分支${n}`;

    // 只保留提问之前的完整轮次，选中的问题作为新对话的未发送草稿。
    const turns = structuredClone(source.turns.slice(0, index));
    const branch = {
      title, time: '刚刚', mode: 'chat', turns, messageDraft: turn.question,
      prompt: structuredClone(source.prompt), tools: structuredClone(source.tools),
    };
    sessions.unshift(branch);
    renderSessions();
    selectSession(branch);
    sideList.querySelector('.pv-sess.active')?.scrollIntoView({ block: 'nearest', container: 'nearest' });
    const input = chatFoot.querySelector('textarea');
    input.focus({ preventScroll: true });
    input.setSelectionRange(input.value.length, input.value.length);
  }

  layoutPrompt.querySelector('img').src = 'data:image/svg+xml,' + encodeURIComponent(landscape);
  layoutPrompt.querySelector('.ui-alert-bar-text').prepend(iconEl('quote'));
  layoutPrompt.querySelector('.ui-attachment:last-child').prepend(iconEl('fileText', 'ui-attachment-icon'));

  function messageText(parts) {
    return parts.filter(part => !part.matches('details'))
      .map(part => (part.querySelector('pre') || part).innerText).join('\n\n');
  }

  function addCodeHeader(code, language, onClick = event => copyText(code.querySelector('pre').textContent, { button: event.currentTarget })) {
    const header = el('div', 'pv-code-head');
    const copy = createIconButton('copy', { label: '复制代码', size: 'sm', onClick });
    header.append(el('span', 't-caption', language), copy);
    code.prepend(header);
  }

  function layoutReply() {
    const reply = layoutReplyTemplate.content.cloneNode(true);
    addCodeHeader(reply.querySelector('.pv-code'), 'CSS');
    return reply.children;
  }

  function appendTurn(stream, turn, ...content) {
    const user = el('div', 'pv-msg-user t-body');
    const promptText = el('span', '', turn.question);
    const promptActions = el('div', 'pv-msg-actions');
    const quotePrompt = createIconButton('quote', {
      label: '引用提问', size: 'sm', onClick: () => setQuote(promptText.textContent),
    });
    const editPrompt = createIconButton('edit', {
      label: '编辑提问', size: 'sm', onClick: () => openPromptEditor(user, promptText, editPrompt, turn),
    });
    const forkPrompt = createIconButton('fork', {
      label: '从此提问创建分支', size: 'sm', onClick: () => forkFromPrompt(turn),
    });
    promptActions.append(createIconButton('copy', { label: '复制提问', size: 'sm', onClick: e => copyText(promptText.textContent, { button: e.currentTarget }) }), quotePrompt, editPrompt, forkPrompt);
    user.append(promptText, promptActions);

    const reply = el('div', 'pv-msg-ai');
    const replyActions = el('div', 'pv-msg-actions');
    const quoteReply = createIconButton('quote', {
      label: '引用回复', size: 'sm',
      onClick: () => setQuote(messageText(content)),
    });
    const regenerateReply = createIconButton('refresh', {
      label: '重新生成回复', size: 'sm', onClick: () => showToast('重新生成回复'),
    });
    const forkReply = createIconButton('fork', { label: '从此回复创建分支', size: 'sm' });
    replyActions.append(
      createIconButton('copy', { label: '复制回复', size: 'sm', onClick: e => copyText(messageText(content), { button: e.currentTarget }) }),
      quoteReply, regenerateReply, forkReply,
    );
    reply.append(...content, replyActions);
    const prompt = turn.layout ? layoutPrompt.cloneNode(true) : user;
    if (turn.layout) prompt.append(user);
    if (turn.quote) {
      const quote = el('div', 'ui-alert-bar');
      quote.append(iconEl('quote'), el('span', 'ui-alert-bar-text t-caption', turn.quote));
      user.prepend(quote);
    }
    stream.append(prompt, reply);
    writableActions.push(quotePrompt, editPrompt, forkPrompt, quoteReply, regenerateReply, forkReply);
    idleActions.push(editPrompt, forkPrompt, regenerateReply, forkReply);
    return replyActions;
  }

  function syncReadOnly() {
    if (activeSession.archived) closePromptEditor?.();
    chatFoot.hidden = activeSession.mode === 'empty' || !!activeSession.archived;
    for (const button of writableActions) button.hidden = !!activeSession.archived;
  }
  pane.append(chatTop, chatBody, chatFoot);
  frame.append(side, pane);
  sidebar = layout.mountSidebar({ compact, frame, side, pane, expand: expandSideBtn, collapse: collapseSideBtn });
  app.append(frame);

  function syncAppearance() {
    const greeting = chatBody.querySelector('.pv-greeting');
    if (greeting) greeting.hidden = !appearance.greet;
    const thinking = chatBody.querySelector('[data-thinking]');
    if (thinking) thinking.hidden = !appearance.thinking;
  }

  function setToolStatus(details, status) {
    details.classList.toggle('running', status === 'running');
    details.classList.toggle('error', status === 'error');
    const meta = details.querySelector('.ui-details-meta');
    meta.hidden = !status;
    if (status === 'running') {
      meta.replaceChildren(el('span', 'ui-spinner'), el('span', '', '执行中…'));
    } else {
      meta.textContent = { error: '失败', done: '已完成', stopped: '已停止' }[status] || '';
    }
  }

  function makeToolBlock({ name, target, status = '', body = '', open = false }) {
    const details = el('details', 'ui-details');
    if (!name) details.dataset.thinking = '';
    details.open = name ? appearance.tools === 'expanded' : open;
    const sum = el('summary');
    sum.append(iconEl('chevronRight', 'ui-details-chev'));
    if (name) sum.append(el('span', 'ui-details-badge', name));
    sum.append(el('span', '', target));

    sum.append(el('span', 'ui-details-meta'));
    details.append(sum, el('div', 'ui-details-body', body));
    setToolStatus(details, status);
    return details;
  }

  // 输入框会随切换对话重建，附件和已解码的缩略图只留在本页对应的草稿中。
  const attachmentDrafts = new WeakMap();

  // 在已有会话中追加本地轮次，与示例共用生成、停止、未读与检索流程。
  function appendDraft(source, attachments) {
    const sessions = workspaces.current.sessions;
    const names = Array.from(attachments.root.querySelectorAll('.ui-attachment-name'), node => node.textContent);
    const question = [...names, source.messageDraft?.trim()].filter(Boolean).join('\n');
    if (!question) return;
    const item = source.mode === 'empty' ? { title: question.slice(0, 32), mode: 'chat', turns: [] } : source;
    item.turns ??= exampleTurns(item);
    item.turns.push({ question, quote: source.quoteDraft, pending: true, answer: '正在生成…' });
    source.messageDraft = source.quoteDraft = '';
    attachments.clear();
    const index = sessions.indexOf(item);
    if (index >= 0) sessions.splice(index, 1);
    sessions.unshift(item);
    item.mode = 'chat';
    item.time = '刚刚';
    renderSessions();
    selectSession(item);
    setGeneration(item, 'running');
    chatBody.scrollTop = chatBody.scrollHeight;
  }

  function buildComposer(syncReply) {
    const item = activeSession;
    const box = el('div', 'pv-composer');
    const ta = document.createElement('textarea');
    ta.rows = 1;
    ta.ariaLabel = '输入消息';
    ta.placeholder = item.mode === 'empty' ? (mobile ? '发消息…' : '输入消息，或将文件拖到这里…') : '继续提问…';
    ta.value = item.messageDraft ?? '';
    ta.oninput = () => { item.messageDraft = ta.value; syncSendState(); };

    const bar = el('div', 'pv-composer-bar');
    const left = el('div', 'pv-composer-left');

    if (!attachmentDrafts.has(item)) attachmentDrafts.set(item, createAttachmentBar({ above: true }));
    const attachments = attachmentDrafts.get(item);
    attachments.root.oninput = () => {
      syncSendState();
      ta.focus({ preventScroll: true });
    };
    box.onpaste = event => {
      if (item.archived || !event.clipboardData) return;
      const images = Array.from(event.clipboardData.files).filter(file => file.type.startsWith('image/'));
      if (!images.length) return;
      event.preventDefault();
      attachments.addFiles(images);
    };
    pane.ondragover = event => {
      if (!event.dataTransfer.types.includes('Files')) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = item.archived ? 'none' : 'copy';
      box.classList.toggle('dragover', !item.archived);
    };
    pane.ondragleave = event => {
      if (!pane.contains(event.relatedTarget)) box.classList.remove('dragover');
    };
    pane.ondrop = event => {
      box.classList.remove('dragover');
      if (!event.dataTransfer.types.includes('Files')) return;
      event.preventDefault();
      if (item.archived) return;
      const files = Array.from(event.dataTransfer.items)
        .filter(entry => entry.kind === 'file' && !entry.webkitGetAsEntry?.()?.isDirectory)
        .map(entry => entry.getAsFile()).filter(Boolean);
      if (files.length) attachments.addFiles(files);
    };

    const pill = el('div', 'ui-model-pill');

    const modelBtn = el('button', 'ui-model-btn');
    modelBtn.type = 'button';
    modelBtn.setAttribute('aria-expanded', 'false');
    const modelLabel = el('span');
    modelBtn.title = '选择模型';
    modelBtn.setAttribute('aria-haspopup', 'listbox');
    modelBtn.append(modelLabel, iconEl('chevronDown'));
    modelBtn.onclick = () => {
      const groups = modelGroups();
      if (!groups.length) return openSettingsCategory?.('models');
      openPopoverMenu({
        trigger: modelBtn,
        searchable: true,
        searchPlaceholder: '搜索模型…',
        above: true,
        value: model.selected,
        groups,
        onSelect(item) {
          model.selected = item.value;
          modelLabel.textContent = item.label;
        },
      });
    };

    const thinkBtn = el('button', 'ui-thinking-btn');
    const thinkLabel = el('span', '', selectedThinking.label);
    thinkBtn.title = '思考等级';
    thinkBtn.setAttribute('aria-haspopup', 'listbox');
    thinkBtn.append(thinkLabel, iconEl('chevronDown'));
    thinkBtn.type = 'button';
    thinkBtn.setAttribute('aria-expanded', 'false');
    thinkBtn.onclick = () => {
      openPopoverMenu({
        trigger: thinkBtn,
        above: true,
        value: selectedThinking.value,
        groups: [{
          items: [
            { value: 'off', label: '关闭' },
            { value: 'low', label: '低' },
            { value: 'medium', label: '中' },
            { value: 'high', label: '高' },
            { value: 'xhigh', label: '超高' },
          ],
        }],
        onSelect(item) {
          selectedThinking = item;
          thinkLabel.textContent = item.label;
        },
      });
    };

    pill.append(modelBtn, thinkBtn);
    left.append(attachments.addButton, pill);

    const right = el('div', 'pv-composer-right');
    const sendBtn = createIconButton('send', { label: '发送' });
    sendBtn.classList.add('pv-send');
    function syncSendState() {
      sendBtn.disabled = !item.compaction && item.generation !== 'running' && !ta.value.trim() && attachments.root.hidden;
    }
    syncComposer = () => {
      const compacting = Boolean(item.compaction);
      const running = item.generation === 'running' || compacting;
      if (running) closePromptEditor?.();
      for (const button of idleActions) button.disabled = running;
      sendBtn.title = sendBtn.ariaLabel = compacting ? '停止压缩' : running ? '停止' : '发送';
      sendBtn.replaceChildren(iconEl(running ? 'stop' : 'send'));
      syncSendState();
      syncReply?.(item.generation);
    };

    function submitCompaction() {
      const match = /^\/compact(?:\s+([\s\S]*))?$/.exec(ta.value.trim());
      if (!match) return false;
      if (startCompaction(item, match[1])) ta.value = item.messageDraft = '';
      return true;
    }
    ta.onkeydown = event => {
      if (event.key !== 'Enter' || event.isComposing || event.shiftKey || event.ctrlKey || event.metaKey || event.altKey) return;
      if (submitCompaction()) event.preventDefault();
    };
    sendBtn.onclick = () => {
      if (item.compaction) return finishCompaction(item, true);
      if (item.generation !== 'running' && submitCompaction()) return;
      if (item.generation === 'running') return setGeneration(item, 'stopped');
      appendDraft(item, attachments);
    };
    syncComposer();
    right.append(createIconButton('mic', { label: '语音输入' }), sendBtn);

    bar.append(left, right);
    box.append(attachments.root, ta, bar);
    return box;
  }

  function renderAppFrame() {
    const { mode } = activeSession;
    closePromptEditor = null;
    writableActions.length = 0;
    idleActions.length = 0;
    chatBody.replaceChildren();
    chatFoot.replaceChildren(quoteBar);
    syncQuote();

    if (mode === 'empty') {
      setSessionTitle(chatTitle, '新对话');
      chatBody.className = 'pv-chat-body empty-mode';
      chatBody.append(el('h2', 'pv-greeting t-title', '今天想聊点什么？'), buildComposer());
    } else if (activeSession.importPreview) {
      setSessionTitle(chatTitle, activeSession.title);
      chatBody.className = 'pv-chat-body empty-mode';
      chatBody.append(createEmptyState({ title: '仅记录文件名，未读取文件内容' }));
      chatFoot.append(buildComposer());
    } else {
      const live = mode === 'streaming';
      setSessionTitle(chatTitle, activeSession.title || (live ? '生成与异常' : '对话流'));
      chatBody.className = 'pv-chat-body';

      const stream = el('div', 'pv-stream');
      const turns = activeSession.turns ??= exampleTurns(activeSession);
      let syncReply;
      for (const turn of turns) {
        if (turn.pending) {
          const answer = el('p', 't-body', turn.answer);
          const actions = appendTurn(stream, turn, answer);
          syncReply = () => { answer.textContent = turn.answer; actions.hidden = !!turn.pending; };
        } else if (turn.live) {
          const sync = appendLiveExample(stream, turn);
          if (turn === turns.at(-1)) syncReply = sync;
          else sync('done');
        } else if (turn.config) appendConfigTurn(stream, turn);
        else if (turn.layout) appendTurn(stream, turn, ...layoutReply());
        else appendTurn(stream, turn, el('p', 't-body', turn.answer));
      }
      chatBody.append(stream);
      chatFoot.append(buildComposer(syncReply));
    }
    syncReadOnly();
    syncAppearance();
    syncModel();
    chatHeight = chatBody.clientHeight;
    chatBody.scrollTop = mode === 'chat' ? chatBody.scrollHeight : 0;
  }

  const configAnswer = '已经更新默认监听配置，首次启动时会自动在项目根目录生成配置文件：';
  function exampleTurns(item) {
    if (item.mode === 'streaming') {
      return [{ question: item.message || '运行一下本地测试，看看鉴权接口有没有问题。', live: true }];
    }
    if (item.role === '助手') return [{ question: item.detail, answer: item.message }];
    return [
      { question: item.message || '帮我把默认端口改成 5600，监听 127.0.0.1。', config: true, summary: configAnswer },
      { question: '登录页怎么排才能让表单不挡住插画？', answer: layoutPrompt.querySelector('.ui-alert-bar-text').textContent },
      { question: '用这张图，左右两栏的宽度怎么设？给我一段 CSS。', layout: true, summary: layoutReplyTemplate.content.querySelector('p').textContent },
    ];
  }

  function appendConfigTurn(stream, turn) {
    const think = makeToolBlock({
      name: '',
      target: '思考过程',
      status: '',
      body: '1. 先读取 server.mjs 确认当前默认监听端口与环境变量。\n2. 检查配置结构，保持只监听 127.0.0.1 并更新默认端口为 5600。',
      open: false,
    });
    const readTool = makeToolBlock({
      name: 'read',
      target: 'server.mjs',
      status: 'done',
      body: 'const HOST = process.env.HOST || "127.0.0.1";\nconst PORT = Number(process.env.PORT || 5599);',
      open: false,
    });
    const editTool = makeToolBlock({
      name: 'edit',
      target: 'piweb.config.json',
      status: 'done',
      body: '{\n  "host": "127.0.0.1",\n  "port": 5600\n}',
      open: true,
    });

    const answer = el('p', 't-body', configAnswer);
    const code = el('div', 'pv-code');
    addCodeHeader(code, 'JSON');
    code.append(el('pre', '', '{\n  "host": "127.0.0.1",\n  "port": 5600,\n  "secureCookies": false,\n  "trustedProxies": []\n}'));

    appendTurn(stream, turn, think, readTool, editTool, answer, code);
  }

  function appendLiveExample(stream, turn) {
    const liveThink = makeToolBlock({
      name: '',
      target: '思考过程',
      body: '先检查环境配置文件是否存在，再运行接口测试脚本验证登录态校验逻辑…',
      open: true,
    });
    const errTool = makeToolBlock({
      name: 'read',
      target: '.env',
      status: 'error',
      body: 'Error: ENOENT: no such file or directory, open "./data/workspace/.env"',
      open: true,
    });
    const runTool = makeToolBlock({
      name: 'bash',
      target: 'npm test',
      body: '> piweb@0.1.0 test\n> node --test tests/auth.test.mjs\n\n✔ POST /api/auth/login rejects invalid password (18ms)',
      open: true,
    });

    const liveText = el('p', 't-body');
    const actions = appendTurn(stream, turn, liveThink, errTool, runTool, liveText);
    return function syncReply(generation) {
      actions.hidden = generation === 'running';
      setToolStatus(liveThink, generation);
      setToolStatus(runTool, generation);
      liveText.textContent = '工作区内没有 .env 文件，这符合数据目录隔离规则。已完成首条登录校验用例。';
      if (generation === 'running') liveText.append('测试正在继续运行', el('span', 'pv-cursor'));
    };
  }

  const settings = createSettings({
    app, mobile, frame, chatBody, workspaces, model, profileState, appearance,
    syncProfile, syncAppearance, confirmDiscardChanges, confirmLogout, renderPrivacy, showHistory,
  });
  const { settingsModal, openSettingsCategory, modelGroups, syncModel } = settings;
  const triggerGlobalSearch = mountSearch({
    mobile, side, sidebar, chatBody, workspaces, sessionMeta, exampleTurns, selectSession, settings,
  });
  renderAppFrame();
}
