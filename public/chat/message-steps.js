import { t } from '../../shared/i18n.js';
import { PiMessageContent } from '../../shared/message-content.js';
import { PiUI } from '../core/ui-common.js';

export function createMessageSteps({
  stream,
  tools,
  ensureTurn,
  closeText,
  isStreaming,
  pendingThinking,
  queuePaint,
  schedule,
  attachmentStrip,
}) {
  const { resultParts } = PiMessageContent;
  const { icons: ICON, escape: esc } = PiUI;
  const showThinking = () => document.documentElement.dataset.showThinking !== 'false';
  const expandThinking = () => document.documentElement.dataset.expandThinking === 'true';
  const expandTools = () => document.documentElement.dataset.toolPanelDefault === 'expanded';
  const toggledSteps = new WeakSet();
  const forcedGroups = new WeakSet();

  const brief = (_name, args) => {
    const a = args || {};
    const value = a.command || a.path || a.file_path || a.pattern || a.url || '';
    const formatted = !a.command && (a.path || a.file_path) ? PiUI.shortPath(value) : String(value);
    return formatted.slice(0, 120);
  };

  function ensureStepGroup(b) {
    if (b.stepGroup?.isConnected) return b.stepGroup;
    const group = document.createElement('details');
    group.className = 'step-group';
    group.dataset.mode = 'empty';
    group.hidden = true;
    group.innerHTML = `<summary class="step-group-summary"><span class="step-group-label"><span class="step-running-dot" aria-hidden="true"></span><span class="step-group-status"></span><span class="step-group-sep" aria-hidden="true" hidden> · </span><span class="step-group-errors" hidden><span class="step-error-dot" aria-hidden="true"></span><span class="step-error-text"></span></span></span><span class="step-group-chevron" aria-hidden="true">${ICON.chevronDown}</span></summary><div class="step-group-items"></div>`;
    group.querySelector('.step-group-summary').addEventListener('click', () => { toggledSteps.add(group); });
    b.body.appendChild(group);
    b.stepGroup = group;
    return group;
  }

  function syncStepGroup(group) {
    if (!group) return;
    const itemsBox = group.querySelector(':scope > .step-group-items');
    if (!itemsBox) return;
    const items = [...itemsBox.querySelectorAll(':scope > details')];
    const visible = items.filter(item => !item.classList.contains('thinking') || showThinking());
    const errors = visible.filter(item => item.dataset.stepError === 'true').length;
    const running = [...visible].reverse().find(item => item.dataset.stepStatus === 'running') || null;
    group.hidden = visible.length === 0;
    if (visible.length === 0) {
      group.dataset.mode = 'empty';
    } else if (visible.length === 1) {
      group.dataset.mode = 'single';
      group.open = true;
    } else {
      const wasGroup = group.dataset.mode === 'group';
      group.dataset.mode = 'group';
      if (!wasGroup && !toggledSteps.has(group) && !forcedGroups.has(group)) {
        group.open = expandTools() || (expandThinking() && visible.some(item => item.classList.contains('thinking')));
      }
    }
    group.dataset.running = running ? 'true' : 'false';
    const statusEl = group.querySelector(':scope > .step-group-summary .step-group-status');
    const sepEl = group.querySelector(':scope > .step-group-summary .step-group-sep');
    const errWrap = group.querySelector(':scope > .step-group-summary .step-group-errors');
    const errText = group.querySelector(':scope > .step-group-summary .step-error-text');
    if (statusEl) {
      if (running) {
        statusEl.textContent = running.dataset.toolName
          ? (visible.length > 1
            ? t('chat.stepsRunningCount', { n: visible.length, name: running.dataset.toolName })
            : t('chat.stepsRunning', { name: running.dataset.toolName }))
          : t('chat.stepsThinking');
      } else {
        statusEl.textContent = t('chat.stepsDone', { n: visible.length });
      }
    }
    if (sepEl) sepEl.hidden = errors === 0;
    if (errWrap) errWrap.hidden = errors === 0;
    if (errText) errText.textContent = errors ? t('chat.stepsErrors', { n: errors }) : '';
  }

  function finalizeStepGroup(group) {
    if (!group) return;
    for (const item of group.querySelectorAll(':scope > .step-group-items > details[data-step-status="running"]')) {
      item.dataset.stepStatus = 'done';
    }
    syncStepGroup(group);
  }

  function closeStepGroup(b) {
    if (!b?.stepGroup) return;
    finalizeStepGroup(b.stepGroup);
    b.stepGroup = null;
  }

  function syncAllStepGroups() {
    const expanded = expandTools();
    for (const group of stream.querySelectorAll('details.step-group')) {
      syncStepGroup(group);
      if (group.dataset.mode === 'group' && !toggledSteps.has(group) && !forcedGroups.has(group)) {
        group.open = expanded || (showThinking() && expandThinking() && !!group.querySelector('details.thinking'));
      }
      for (const item of group.querySelectorAll('details.thinking')) if (!toggledSteps.has(item)) item.open = expandThinking();
      for (const item of group.querySelectorAll(':scope > .step-group-items > details.tool-call')) {
        if (!toggledSteps.has(item) && item.dataset.toolName !== 'image') item.open = expanded;
      }
    }
  }

  new MutationObserver(() => syncAllStepGroups()).observe(document.documentElement, {
    attributes: true,
    attributeFilter: ['data-show-thinking', 'data-tool-panel-default', 'data-expand-thinking'],
  });

  function addToolCall(call) {
    const b = ensureTurn();
    closeText(b);
    if (b.think && b.think.dataset.stepStatus === 'running') {
      b.think.dataset.stepStatus = 'done';
    }
    if (tools.has(call.id)) {
      const el = tools.get(call.id);
      el.querySelector('.brief').textContent = brief(call.name, call.arguments);
      el.querySelector('pre code').textContent = JSON.stringify(call.arguments || {}, null, 2);
      syncStepGroup(el.closest('details.step-group'));
      return el;
    }
    const group = ensureStepGroup(b);
    const el = document.createElement('details');
    el.className = 'tool-call';
    el.open = expandTools();
    el.dataset.toolName = call.name;
    el.dataset.stepStatus = isStreaming() ? 'running' : 'done';
    el.innerHTML = `<summary><span class="step-item-chevron" aria-hidden="true">${ICON.chevronRight}</span><span class="badge">${esc(call.name)}</span><span class="brief">${esc(brief(call.name, call.arguments))}</span></summary>
      <pre><code>${esc(JSON.stringify(call.arguments, null, 2))}</code></pre>`;
    el.querySelector('summary').addEventListener('click', () => { toggledSteps.add(el); });
    group.querySelector(':scope > .step-group-items').appendChild(el);
    syncStepGroup(group);
    b.el.hidden = false;
    tools.set(call.id, el);
    schedule();
    return el;
  }

  function addThinking(b, text) {
    if (!b.think) {
      closeText(b);
      const group = ensureStepGroup(b);
      b.think = document.createElement('details');
      b.think.className = 'thinking';
      b.think.open = expandThinking();
      b.think.dataset.stepStatus = isStreaming() ? 'running' : 'done';
      b.think.innerHTML = `<summary><span class="step-item-chevron" aria-hidden="true">${ICON.chevronRight}</span><span class="badge badge-think">${esc(t('chat.thinking'))}</span></summary><div class="think-body"></div>`;
      b.think.querySelector('summary').addEventListener('click', () => toggledSteps.add(b.think));
      group.querySelector(':scope > .step-group-items').appendChild(b.think);
      syncStepGroup(group);
      b.el.hidden = false;
      b.thinkText = '';
    }
    b.thinkText += text;
    pendingThinking.set(b.think.querySelector('.think-body'), b.thinkText);
    queuePaint();
  }

  function appendToCall(callId, text, isError, prefix, images = []) {
    const el = tools.get(callId);
    if (!el) return;
    el.dataset.stepStatus = isError ? 'error' : 'done';
    if (isError) {
      el.dataset.stepError = 'true';
      const summary = el.querySelector('summary');
      if (summary && !summary.querySelector('.err')) {
        summary.insertAdjacentHTML('beforeend', ` <span class="err">${PiUI.icons.alert}<span>${esc(t('chat.errorMark'))}</span></span>`);
      }
    }
    const pre = document.createElement('pre');
    const code = document.createElement('code');
    code.textContent = (prefix || '') + String(text || '');
    pre.appendChild(code);
    el.appendChild(pre);
    if (images.length) {
      el.appendChild(attachmentStrip(images));
      if (el.dataset.toolName === 'image') {
        el.open = true;
        const group = el.closest('details.step-group');
        if (group) { forcedGroups.add(group); group.open = true; }
      }
    }
    syncStepGroup(el.closest('details.step-group'));
    schedule();
    return el;
  }

  const resultText = result => resultParts(result).filter(c => c.type === 'text').map(c => c.text).join('\n');
  const resultImages = result => resultParts(result).filter(c => c.type === 'image');

  return Object.freeze({
    addThinking,
    addToolCall,
    appendToCall,
    closeStepGroup,
    finalizeStepGroup,
    resultImages,
    resultText,
    syncStepGroup,
  });
}
