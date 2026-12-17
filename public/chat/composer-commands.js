import { PiChatRules } from '../../shared/chat-rules.js';
import { readApiJson } from '../core/api-json.js';
import { t } from '../../shared/i18n.js';
import { PiUI } from '../core/ui-common.js';

export function thinkingLevelLabel(level) {
  const key = `session.thinking.${level}`;
  const label = t(key);
  return label === key ? level : label;
}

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
  const { status: setStatus, activity: setAIStatus } = actions;
  const thinkingTrigger = /** @type {HTMLButtonElement} */ (document.querySelector('#thinkingLevel'));
  const thinkingMenu = /** @type {HTMLElement} */ (document.querySelector('#thinkingMenu'));

  let commands = [];
  let commandScope;
  let open = false;
  let selected = 0;
  let filtered = [];
  let thinkingReturn = null, thinkingVersion = 0;

  const SOURCE_LABEL = {
    builtin: t('cmd.source.builtin'),
    extension: t('cmd.source.extension'),
    skill: t('cmd.source.skill'),
    prompt: t('cmd.source.prompt'),
  };

  let commandRequestVersion = 0;
  async function loadCommands() {
    if (!capabilities.commands) { commands = []; return; }
    const version = ++commandRequestVersion;
    const scope = dataScope();
    try {
      const result = await data.read('commands', {scope});
      if (version === commandRequestVersion && scope === dataScope()) {
        commands = result.commands || [];
        commandScope = scope;
      }
    } catch (error) {
      if (version === commandRequestVersion && scope === dataScope() && error.name !== 'AbortError') commands = [];
    }
  }

  function match(query) {
    if (commandScope !== dataScope()) return [];
    const lower = query.toLowerCase();
    const hit = query ? commands.filter(c => c.name.toLowerCase().includes(lower)) : commands;
    return hit.slice(0, 60);
  }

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
    ++thinkingVersion;
    closeThinkingMenu();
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
      empty.textContent = q?.q ? t('cmd.noSuch', { q: q.q }) : t('cmd.none');
      cmdEl.appendChild(empty);
    } else {
      filtered.forEach((c, i) => {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'item';
        button.setAttribute('role', 'option');
        button.setAttribute('aria-selected', String(i === selected));
        button.innerHTML = `<span class="cmd">/${esc(c.name)}${c.argumentHint ? ` <span class="hint">${esc(c.argumentHint)}</span>` : ''}</span>` +
          `<span class="label">${esc(c.description || '')}</span>` +
          `<span class="src">${SOURCE_LABEL[c.source] || ''}</span>`;
        button.onmousedown = e => e.preventDefault();
        button.onclick = () => pick(i);
        cmdEl.appendChild(button);
      });
    }
    cmdEl.hidden = false;
    placePanel(cmdEl, composer, { above: true, matchWidth: true });
    open = true;
    const sel = cmdEl.querySelector('.item[aria-selected="true"]');
    if (sel) sel.scrollIntoView({ block: 'nearest' });
  }

  function pick(index) {
    const cmd = filtered[index];
    if (!cmd) return;
    const q = query();
    if (!q) return close();
    const rest = input.value.slice(q.len);
    input.value = '/' + cmd.name + rest;
    input.setSelectionRange(input.value.length, input.value.length);
    input.dispatchEvent(new Event('input', {bubbles:true}));
    close();
    input.focus();
  }

  function openThinkingMenu(levels, fromThinkingButton) {
    close();
    const useTrigger = !thinkingTrigger.hidden;
    thinkingReturn = useTrigger && fromThinkingButton ? thinkingTrigger : input;
    const scope = dataScope();
    const options = (levels || []).map(level => {
      const option = document.createElement('button');
      option.type = 'button';
      option.className = 'item';
      option.tabIndex = -1;
      option.setAttribute('role', 'option');
      option.setAttribute('aria-selected', String(level === thinkingTrigger.dataset.level));
      option.innerHTML = PiUI.icons.tick;
      option.append(document.createTextNode(thinkingLevelLabel(level)));
      option.onclick = () => {
        closeThinkingMenu(true);
        if (scope === dataScope() && !session.streaming() && !session.archived() && !session.loading()) {
          void runBuiltin('/thinking ' + level);
        }
      };
      return option;
    });
    if (options.length) thinkingMenu.append(...options);
    else thinkingMenu.append(PiUI.element('div', 'none', t('cmd.none')));
    thinkingMenu.hidden = false;
    thinkingTrigger.setAttribute('aria-expanded', 'true');
    placePanel(thinkingMenu, useTrigger ? thinkingTrigger : composer, {
      above:true, align:'start',
    });
    const current = options.find(option => option.getAttribute('aria-selected') === 'true') || options[0];
    if (current) current.tabIndex = 0;
    (current || thinkingMenu).focus({preventScroll:true});
  }

  function closeThinkingMenu(restore = false) {
    if (thinkingMenu.hidden) return;
    forgetPanel(thinkingMenu);
    thinkingMenu.hidden = true;
    thinkingMenu.replaceChildren();
    thinkingTrigger.setAttribute('aria-expanded', 'false');
    if (restore) thinkingReturn?.focus({preventScroll:true});
    thinkingReturn = null;
  }

  thinkingMenu.addEventListener('keydown', event => {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      closeThinkingMenu(true);
      return;
    }
    const items = [...thinkingMenu.querySelectorAll('button')];
    if (!items.length || !['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) return;
    const current = items.indexOf(/** @type {HTMLButtonElement} */ (document.activeElement));
    let next = 0;
    if (event.key === 'End') next = items.length - 1;
    if (event.key === 'ArrowUp') next = (current + items.length - 1) % items.length;
    if (event.key === 'ArrowDown') next = (current + 1) % items.length;
    event.preventDefault();
    if (current >= 0) items[current].tabIndex = -1;
    items[next].tabIndex = 0;
    items[next].focus();
  });
  thinkingMenu.addEventListener('focusout', event => {
    const next = event.relatedTarget;
    if (!next || next === thinkingTrigger || thinkingMenu.contains(/** @type {Node} */ (next))) return;
    closeThinkingMenu();
  });
  document.addEventListener('pointerdown', event => {
    const target = /** @type {Node|null} */ (event.target);
    if (!thinkingMenu.hidden && !thinkingTrigger.contains(target) && !thinkingMenu.contains(target)) {
      closeThinkingMenu();
    }
  });

  async function runBuiltin(text, {fromThinkingButton = false} = {}) {
    const scope = dataScope();
    const menuVersion = text.trim() === '/thinking' ? ++thinkingVersion : thinkingVersion;
    setAIStatus('executing');
    let result;
    try {
      result = await readApiJson(
        await request('/api/command', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text }) }),
        { validate: payload => typeof payload.command === 'string' }
      );
    } catch (error) {
      if (scope !== dataScope()) return;
      setAIStatus(session.streaming() ? 'running' : 'idle');
      return setStatus('error', t('cmd.failed', { message: error?.message || error }));
    }
    if (scope !== dataScope()) return;
    setAIStatus(session.streaming() ? 'running' : 'idle');
    if (result.send) return setStatus('error', t('error.unknownCommand'));
    if (result.copy) { try { await navigator.clipboard.writeText(result.copy); } catch {} }
    if (result.text) setStatus('notice', result.text);
    else if (result.error) setStatus('error', result.error);

    if (result.command === 'thinking' || result.command === 'model') void loadCommands();
    if (result.open === 'model') actions.openModel(result.query);
    else if (result.open === 'thinking') {
      if (menuVersion === thinkingVersion && !session.streaming() && !session.archived() && !session.loading() &&
          !document.body.classList.contains('sheet-open')) openThinkingMenu(result.levels, fromThinkingButton);
    }
    else if (result.open === 'settings') actions.openSettings();
    else if (result.open === 'new') actions.newSession();
    else if (result.open === 'resume') document.body.classList.add('nav');
    else if (result.open === 'tree') actions.openTree();
    else if (result.open === 'reload') { await loadCommands(); await actions.loadModels(); setStatus('notice', t('cmd.reloaded')); }
    if (result.download && result.download.sessionId === session.id()) {
      await actions.downloadSession(result.download, session.workspaceId());
    }
    return result;
  }

  function route(text) {
    const matched = /^\/([^\s]+)/.exec(text);
    if (!matched || isPathToken(matched[1])) return 'send';
    const name = matched[1];
    if (PiChatRules.webCommands.includes(name)) return 'builtin';
    const command = commandScope === dataScope() && commands.find(c => c.name === name);
    if (command?.source === 'extension') return 'server';
    return 'send';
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
      if (filtered.length) pick(selected);
      return true;
    }
    if (event.key === 'Enter' && !event.shiftKey) {
      const q = query();
      if (filtered.length && q && q.q !== filtered[selected].name) {
        event.preventDefault();
        pick(selected);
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
    ++thinkingVersion;
    closeThinkingMenu();
    selected = 0;
    render();
  }

  return Object.freeze({ load: loadCommands, close, route, runBuiltin, handleKeydown, onInput });
}
