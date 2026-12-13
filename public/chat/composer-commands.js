import { readApiJson } from '../core/api-json.js';
import { t } from '../../shared/i18n.js';
import { PiUI } from '../core/ui-common.js';
import { PiChatRules } from '../../shared/chat-rules.js';

// Owns the slash-command completion menu, thinking selector, and builtin command runner.
export function createComposerCommands({
  input,
  cmdEl,
  composer,
  session,
  request,
  data,
  dataScope,
  capabilities,
  panels,
  actions,
}) {
  const { escape: esc } = PiUI;
  const { place: placePanel, forget: forgetPanel } = panels;
  const { status: setStatus, activity: setAIStatus, resize: resizeInput } = actions;

  let commands = [];
  let open = false;
  let selected = 0;
  let filtered = [];

  const SOURCE_LABEL = {
    builtin: t('cmd.source.builtin'),
    extension: t('cmd.source.extension'),
    skill: t('cmd.source.skill'),
    prompt: t('cmd.source.prompt'),
  };
  const THINK_LEVELS = PiChatRules.thinkingLevels;

  async function loadCommands() {
    if (!capabilities.commands) { commands = []; return; }
    try { commands = (await data.read('commands', { scope: dataScope() })).commands || []; }
    catch (error) { if (error.name !== 'AbortError') commands = []; }
  }

  function match(query) {
    const lower = query.toLowerCase();
    const hit = query ? commands.filter(c => c.name.toLowerCase().includes(lower)) : commands;
    return hit.slice(0, 60);
  }

  // An uploaded file arrives as an absolute path, which starts with "/" like a command but
  // ends in folders: a path is text to send, never a command to complete or run.
  const isPathToken = token => token.includes('/');
  function query() {
    const value = input.value;
    const caret = input.selectionStart ?? 0;
    if (caret !== (input.selectionEnd ?? caret)) return null;
    const before = value.slice(0, caret);
    if (!before.startsWith('/')) return null;
    const first = before.split(/\s/)[0];
    if (first !== before || isPathToken(first.slice(1))) return null;
    return { q: before.slice(1), len: before.length };
  }

  function close() {
    forgetPanel(cmdEl);
    open = false;
    cmdEl.hidden = true;
    cmdEl.innerHTML = '';
  }

  function render() {
    const q = query();
    if (!q) return close();
    filtered = match(q.q);
    selected = Math.min(selected, Math.max(0, filtered.length - 1));
    cmdEl.innerHTML = '';
    if (!filtered.length) {
      const empty = document.createElement('div');
      empty.className = 'none';
      empty.textContent = q.q ? t('cmd.noSuch', { q: q.q }) : t('cmd.none');
      cmdEl.appendChild(empty);
    } else {
      filtered.forEach((c, i) => {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'item' + (i === selected ? ' sel' : '');
        button.setAttribute('role', 'option');
        button.innerHTML = `<span class="cmd">/${esc(c.name)}${c.argumentHint ? ` <span class="hint">${esc(c.argumentHint)}</span>` : ''}</span>` +
          `<span class="label">${esc(c.description || '')}</span>` +
          `<span class="src">${SOURCE_LABEL[c.source] || ''}</span>`;
        button.onmousedown = e => e.preventDefault();
        button.onclick = () => pick(i, true);
        cmdEl.appendChild(button);
      });
    }
    cmdEl.hidden = false;
    placePanel(cmdEl, composer, { above: true, matchWidth: true });
    open = true;
    const sel = cmdEl.querySelector('.item.sel');
    if (sel) sel.scrollIntoView({ block: 'nearest' });
  }

  function pick(index, use) {
    const cmd = filtered[index];
    if (!cmd) return;
    const q = query();
    if (!q) return close();
    const rest = input.value.slice(q.len);
    input.value = '/' + cmd.name + rest;
    input.setSelectionRange(input.value.length, input.value.length);
    resizeInput();
    if (use) { close(); input.focus(); }
    else render();
  }

  function openThinkingMenu(levels) {
    const list = levels && levels.length ? levels : THINK_LEVELS;
    filtered = list.map(l => ({ name: `thinking ${l}`, description: l, source: 'builtin', thinking: l }));
    cmdEl.innerHTML = '';
    filtered.forEach(c => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'item';
      button.innerHTML = `<span class="cmd">/${esc(c.name)}</span><span class="label">${esc(t('cmd.thinkingLevel'))}</span><span class="src">${esc(t('cmd.pick'))}</span>`;
      button.onmousedown = e => e.preventDefault();
      button.onclick = () => { close(); runBuiltin(`/thinking ${c.thinking}`); };
      cmdEl.appendChild(button);
    });
    cmdEl.hidden = false;
    placePanel(cmdEl, composer, { above: true, matchWidth: true });
    open = true;
  }

  async function runBuiltin(text) {
    setAIStatus('executing');
    let result;
    try {
      result = await readApiJson(
        await request('/api/command', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text }) }),
        { validate: payload => typeof payload.command === 'string' }
      );
    } catch (error) {
      return setStatus('error', t('cmd.failed', { message: error?.message || error }));
    }
    if (result.send) return setStatus('error', t('error.unknownCommand'));
    if (result.copy) { try { await navigator.clipboard.writeText(result.copy); } catch {} }
    if (result.text) setStatus('notice', result.text);
    else if (result.error) setStatus('error', result.error);
    else setAIStatus(session.streaming() ? 'running' : 'idle');

    if (result.open === 'model') actions.openModel(result.query);
    else if (result.open === 'thinking') openThinkingMenu(result.levels);
    else if (result.open === 'tree') actions.openTree();
    else if (result.open === 'settings') actions.openSettings();
    else if (result.open === 'new') actions.newSession();
    else if (result.open === 'resume') document.body.classList.add('nav');
    else if (result.open === 'reload') { await loadCommands(); await actions.loadModels(); setStatus('notice', t('cmd.reloaded')); }
    return result;
  }

  function route(text) {
    const matched = /^\/([^\s]+)/.exec(text);
    if (!matched || isPathToken(matched[1])) return 'send';
    const command = commands.find(c => c.name === matched[1]);
    if (command?.source === 'extension') return 'server';
    return command?.source === 'builtin' ? 'builtin' : 'send';
  }

  function handleKeydown(event) {
    if (!open) return false;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const count = filtered.length;
      if (count) { selected = (selected + (event.key === 'ArrowDown' ? 1 : count - 1)) % count; render(); }
      return true;
    }
    if (event.key === 'Tab') {
      event.preventDefault();
      if (filtered.length) pick(selected, true);
      return true;
    }
    if (event.key === 'Enter' && !event.shiftKey) {
      if (filtered.length && !input.value.slice(0, input.selectionStart ?? 0).includes(' ')) {
        event.preventDefault();
        pick(selected, true);
        return true;
      }
    }
    if (event.key === 'Escape') {
      event.preventDefault();
      close();
      return true;
    }
    return false;
  }

  function onInput() {
    selected = 0;
    render();
  }

  return Object.freeze({ load: loadCommands, close, render, route, runBuiltin, handleKeydown, onInput });
}
