import {
  createActionBar, createButton, createFormSection, createIconButton, createReadOnlyText,
  createSwitch, createSwitchRow, el, openConfirmDialog, showToast,
} from './ui/components.js';

function renderPromptInput(body, label, draft, { rows, onChange }) {
  const input = el('textarea', 'ui-textarea');
  input.ariaLabel = label;
  input.rows = rows;
  input.maxLength = 100000;
  input.value = draft.body;
  input.disabled = !draft.enabled;
  input.oninput = () => {
    draft.body = input.value;
    onChange?.();
  };
  const toggle = createSwitch({
    label: '启用' + label, checked: draft.enabled,
    onChange(enabled) {
      draft.enabled = enabled;
      input.disabled = !enabled;
      onChange?.();
    },
  });
  const section = createFormSection(label, { actions: toggle.root });
  section.append(input);
  body.append(section);
  return draft.enabled ? input : toggle.input;
}

function renderProjectPrompt(body, draft, sources) {
  const preview = createFormSection('提示词预览');
  const output = createReadOnlyText({ label: '提示词预览' });
  preview.append(output);

  function updatePreview() {
    const parts = [
      draft.enabled && draft.body.trim(),
      ...sources.filter(file => draft.files[file.path]).map(file => file.text),
    ];
    output.textContent = parts.filter(Boolean).join('\n') || '暂无内容';
  }

  renderPromptInput(body, '项目指令', draft, { rows: 3, onChange: updatePreview });
  for (const [index, file] of sources.entries()) {
    const label = '使用' + file.label;
    const content = createReadOnlyText({ label: file.label + ' 正文（只读）', text: file.text });
    content.id = 'workspace-prompt-file-' + index;
    content.hidden = !draft.files[file.path];
    const include = createSwitch({
      label,
      checked: draft.files[file.path],
      onChange(value) {
        draft.files[file.path] = value;
        content.hidden = !value;
        updatePreview();
      },
    });
    include.input.setAttribute('aria-controls', content.id);
    const section = createFormSection(label, { actions: include.root });
    section.append(content);
    body.append(section);
  }
  body.append(preview);
  updatePreview();
}

export function openPromptPage(modal, prompt, sources) {
  const title = sources ? '项目提示词' : '系统提示词';
  const draft = structuredClone(prompt);
  modal.pushSubpage({
    title,
    isDirty: () => JSON.stringify(draft) !== JSON.stringify(prompt),
    render(body, ctx) {
      if (sources) renderProjectPrompt(body, draft, sources);
      else renderPromptInput(body, '系统指令', draft, { rows: 16 });

      const reset = createButton('重置', {
        variant: 'danger',
        onClick: () => openConfirmDialog({
          title: '重置' + title + '？', confirmLabel: '重置',
          description: sources
            ? '清空并启用项目指令。' + (sources.length ? '恢复使用当前目录的 AGENTS.md，上级目录的开关保持不变。' : '')
            : '清空并启用系统指令。',
          onConfirm() {
            prompt.enabled = true;
            prompt.body = '';
            if (sources) {
              prompt.files = { ...draft.files };
              for (const file of sources) {
                if (!file.parent) prompt.files[file.path] = true;
              }
            }
            ctx.back();
            showToast(title + '已重置', 'success');
          },
        }),
      });
      const save = createButton('保存', {
        variant: 'primary',
        onClick() {
          Object.assign(prompt, draft);
          ctx.back();
          showToast(title + '已保存', 'success');
        },
      });
      body.append(createActionBar({ right: [reset, save] }));
    },
  });
}

// Pi 1.8.0 docs/cli.md#tools，含两个默认关闭的内置扩展工具。状态仅在本页预览中有效。
const toolCatalog = [
  { name: 'read', description: '读取文本文件或查看图片。', defaultEnabled: true },
  { name: 'edit', description: '替换文件中指定的文本。', defaultEnabled: true },
  { name: 'write', description: '新建文件或覆盖已有文件的全部内容。', defaultEnabled: true },
  { name: 'bash', description: '在当前工作目录中运行 Bash 命令。', defaultEnabled: true },
  { name: 'powershell', description: '在 Windows 上运行 PowerShell 命令。', defaultEnabled: false },
  { name: 'grep', description: '搜索文件内容，显示匹配的文本和行号。', defaultEnabled: false },
  { name: 'find', description: '按文件名或路径查找文件。', defaultEnabled: false },
  { name: 'ls', description: '列出目录中的文件和子目录。', defaultEnabled: false },
  { name: 'codemode', description: '用 JavaScript 脚本组合调用多个工具。', defaultEnabled: false },
  { name: 'tool_search', description: '查找尚未加载的工具，供后续调用。', defaultEnabled: false },
];
const defaultTools = Object.fromEntries(toolCatalog.map(tool => [tool.name, tool.defaultEnabled]));

export function openSessionSettings(item, confirmDiscard) {
  const previousFocus = document.activeElement;
  const backdrop = el('div', 'ui-backdrop');
  const dialog = el('div', 'ui-modal');
  dialog.tabIndex = -1;
  dialog.setAttribute('role', 'dialog');
  dialog.setAttribute('aria-modal', 'true');
  dialog.ariaLabel = '会话设置';
  const head = el('div', 'ui-modal-head');
  const left = el('div', 'ui-modal-head-left');
  left.append(el('h3', 't-heading', '会话设置'));
  const scope = el('span', 't-caption', item.title);
  scope.title = item.title;
  left.append(scope);
  const right = el('div', 'ui-modal-head-right');
  const close = createIconButton('close', { label: '关闭会话设置', onClick: requestClose });
  right.append(close);
  head.append(left, right);
  const body = el('div', 'ui-modal-subpage-body');

  const initial = {
    prompt: item.prompt ?? { enabled: true, body: '' },
    tools: item.tools ?? defaultTools,
  };
  const draft = structuredClone(initial);
  const field = renderPromptInput(body, '会话提示词', draft.prompt, { rows: 3 });
  const tools = createFormSection('工具');
  for (const { name, description } of toolCatalog) {
    const row = createSwitchRow(name, {
      description,
      checked: draft.tools[name],
      onChange(enabled) { draft.tools[name] = enabled; },
    });
    tools.append(row.root);
  }
  body.append(tools);

  const cancel = createButton('取消', { onClick: requestClose });
  const save = createButton('保存', {
    variant: 'primary',
    onClick() {
      item.prompt = draft.prompt;
      item.tools = draft.tools;
      dismiss();
      showToast('会话设置已保存', 'success');
    },
  });
  body.append(createActionBar({ right: [cancel, save] }));

  function dismiss() {
    backdrop.remove();
    if (previousFocus?.isConnected) previousFocus.focus({ preventScroll: true });
  }

  async function requestClose() {
    if (JSON.stringify(draft) !== JSON.stringify(initial) && !await confirmDiscard()) return;
    dismiss();
  }

  backdrop.onpointerdown = event => {
    if (event.target !== backdrop) return;
    event.preventDefault();
    requestClose();
  };
  dialog.onkeydown = event => {
    if (event.isComposing) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      requestClose();
    }
    if (event.key === 'Tab' && (event.shiftKey ? event.target === close || event.target === dialog : event.target === save)) {
      event.preventDefault();
      (event.shiftKey ? save : close).focus();
    }
  };
  dialog.append(head, body);
  backdrop.append(dialog);
  document.body.append(backdrop);
  field.focus({ preventScroll: true });
}
