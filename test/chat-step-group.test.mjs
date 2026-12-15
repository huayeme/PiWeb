import assert from 'node:assert/strict';
import test from 'node:test';
import { t as i18n } from '../shared/i18n.js';

class MockElement {
  constructor(tag) {
    this.tagName = tag.toUpperCase();
    this.children = [];
    this.parentNode = null;
    this.dataset = {};
    this.attributes = new Map();
    this.listeners = new Map();
    this.hidden = false;
    this.disabled = false;
    this.open = false;
    this._className = '';
    this._text = '';
    this.classList = {
      add: (...names) => {
        const set = new Set(this._className.split(/\s+/).filter(Boolean));
        for (const n of names) set.add(n);
        this._className = [...set].join(' ');
      },
      remove: (...names) => {
        const set = new Set(this._className.split(/\s+/).filter(Boolean));
        for (const n of names) set.delete(n);
        this._className = [...set].join(' ');
      },
      toggle: (name, force) => {
        const has = this.classList.contains(name);
        const next = force === undefined ? !has : Boolean(force);
        if (next) this.classList.add(name);
        else this.classList.remove(name);
        return next;
      },
      contains: (name) => this._className.split(/\s+/).includes(name),
    };
  }
  get className() { return this._className; }
  set className(v) { this._className = String(v || ''); }
  get isConnected() {
    let cur = this;
    while (cur) {
      if (cur._isRoot) return true;
      cur = cur.parentNode;
    }
    return false;
  }
  get firstChild() { return this.children[0] || null; }
  get textContent() {
    if (!this.children.length) return this._text;
    return this.children.map(c => typeof c === 'string' ? c : c.textContent).join('');
  }
  set textContent(v) {
    this.children = [];
    this._text = String(v ?? '');
  }
  set innerHTML(html) {
    this.children = [];
    this._text = '';
    const src = String(html || '');
    const root = this;
    const stack = [root];
    const tokenRe = /<\/?([a-zA-Z0-9-]+)([^>]*)>|([^<]+)/g;
    let match;
    while ((match = tokenRe.exec(src))) {
      if (match[3] !== undefined) {
        const text = match[3];
        if (text && stack.at(-1)) stack.at(-1)._text += text;
        continue;
      }
      const raw = match[0];
      const tag = match[1].toLowerCase();
      const attrs = match[2] || '';
      if (raw.startsWith('</')) {
        if (stack.length > 1) stack.pop();
        continue;
      }
      const el = new MockElement(tag);
      for (const attr of attrs.matchAll(/([a-zA-Z0-9-:]+)(?:="([^"]*)")?/g)) {
        const [, k, val = ''] = attr;
        if (k === 'class') el.className = val;
        else if (k === 'hidden') el.hidden = true;
        else if (k.startsWith('data-')) {
          const camel = k.slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase());
          el.dataset[camel] = val;
        } else el.attributes.set(k, val);
      }
      stack.at(-1).appendChild(el);
      const selfClosing = raw.endsWith('/>') || ['img', 'br', 'hr', 'input', 'path', 'circle', 'rect'].includes(tag);
      if (!selfClosing) stack.push(el);
    }
  }
  appendChild(child) {
    if (typeof child === 'string') { this._text += child; return child; }
    child.parentNode = this;
    this.children.push(child);
    return child;
  }
  append(...nodes) { for (const n of nodes) this.appendChild(n); }
  prepend(...nodes) {
    for (let i = nodes.length - 1; i >= 0; i--) {
      const n = nodes[i];
      if (typeof n !== 'string') n.parentNode = this;
      this.children.unshift(n);
    }
  }
  insertBefore(node, ref) {
    const idx = this.children.indexOf(ref);
    node.parentNode = this;
    if (idx < 0) this.children.push(node);
    else this.children.splice(idx, 0, node);
    return node;
  }
  insertAdjacentHTML(_pos, html) {
    const tmp = new MockElement('div');
    tmp.innerHTML = html;
    for (const c of tmp.children) this.appendChild(c);
  }
  remove() {
    if (!this.parentNode) return;
    const idx = this.parentNode.children.indexOf(this);
    if (idx >= 0) this.parentNode.children.splice(idx, 1);
    this.parentNode = null;
  }
  setAttribute(k, v) { this.attributes.set(k, String(v)); }
  getAttribute(k) { return this.attributes.get(k) ?? null; }
  toggleAttribute(name, force) {
    const present = this.attributes.has(name);
    const next = force === undefined ? !present : Boolean(force);
    if (next && !present) this.attributes.set(name, '');
    if (!next) this.attributes.delete(name);
    return next;
  }
  addEventListener(type, fn) {
    if (!this.listeners.has(type)) this.listeners.set(type, []);
    this.listeners.get(type).push(fn);
  }
  dispatchClick() {
    for (const fn of this.listeners.get('click') || []) fn({ target: this, stopPropagation() {}, preventDefault() {} });
  }
  matches(selector) {
    return selector.split(',').some(sel => this._matchesSimple(sel.trim()));
  }
  _matchesSimple(sel) {
    const s = sel.replace(/^:scope\s*>\s*/, '');
    let rest = s;
    const tagMatch = rest.match(/^[a-zA-Z0-9-]+/);
    if (tagMatch) {
      if (this.tagName !== tagMatch[0].toUpperCase()) return false;
      rest = rest.slice(tagMatch[0].length);
    }
    for (const m of rest.matchAll(/\.([a-zA-Z0-9_-]+)/g)) {
      if (!this.classList.contains(m[1])) return false;
    }
    for (const m of rest.matchAll(/\[([a-zA-Z0-9_-]+)(?:="([^"]*)")?\]/g)) {
      const [, attr, val] = m;
      if (attr.startsWith('data-')) {
        const camel = attr.slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase());
        if (val === undefined ? !(camel in this.dataset) : this.dataset[camel] !== val) return false;
      } else if (val !== undefined && this.getAttribute(attr) !== val) return false;
    }
    return true;
  }
  closest(selector) {
    let cur = this;
    while (cur) {
      if (cur.matches(selector)) return cur;
      cur = cur.parentNode;
    }
    return null;
  }
  querySelectorAll(selector) {
    if (selector.startsWith(':scope > ')) {
      const parts = selector.slice(':scope > '.length).split(' > ');
      let layer = this.children.filter(c => c instanceof MockElement);
      for (let i = 0; i < parts.length; i++) {
        const part = parts[i];
        const spaceParts = part.split(/\s+/);
        if (spaceParts.length === 1) {
          layer = layer.filter(c => c.matches(part));
          if (i < parts.length - 1) layer = layer.flatMap(c => c.children.filter(x => x instanceof MockElement));
        } else {
          layer = layer.filter(c => c.matches(spaceParts[0]));
          for (const desc of spaceParts.slice(1)) {
            layer = layer.flatMap(c => c.querySelectorAll(desc));
          }
        }
      }
      return layer;
    }
    const out = [];
    const walk = (node) => {
      for (const child of node.children) {
        if (!(child instanceof MockElement)) continue;
        if (child.matches(selector)) out.push(child);
        walk(child);
      }
    };
    walk(this);
    return out;
  }
  querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }
}

const observers = [];
globalThis.MutationObserver = class {
  constructor(cb) { this.cb = cb; observers.push(this); }
  observe(target, opts) { this.target = target; this.opts = opts; }
  trigger() { this.cb([]); }
};
globalThis.window = { addEventListener() {} };
globalThis.NodeFilter = { SHOW_TEXT: 4 };
globalThis.document = {
  documentElement: new MockElement('html'),
  body: new MockElement('body'),
  createElement: (tag) => new MockElement(tag),
  createTreeWalker: () => ({ nextNode: () => false }),
  addEventListener() {},
  querySelectorAll: () => [],
};

const realSetInterval = globalThis.setInterval;
globalThis.setInterval = (...args) => realSetInterval(...args).unref();
const { createChatMessages } = await import('../public/chat/chat-messages.js');

function createHarness() {
  document.documentElement.dataset.showThinking = 'true';
  const stream = new MockElement('div');
  stream._isRoot = true;
  const totalEl = new MockElement('button');
  const chat = createChatMessages({
    stream,
    totalEl,
    katex: null,
    session: { id: () => 's1', workspaceId: () => '', archived: () => false, streaming: () => chat.streaming },
    viewport: { scroll() {}, schedule() {}, hidden: () => false, restoring: () => false },
    panels: { place() {}, forget() {} },
    actions: { activity() {}, settled() {}, status() {}, quote() {}, fork() {} },
  });
  return { stream, chat };
}

test('merges consecutive tool calls and interleaved thinking into one collapsed step group with error count', () => {
  const { stream, chat } = createHarness();
  chat.replaceHistory({
    messages: [
      {
        role: 'assistant',
        entryId: 'e1',
        content: [
          { type: 'thinking', thinking: 'first thought' },
          { type: 'toolCall', id: 'c1', name: 'bash', arguments: { command: 'ls' } },
        ],
      },
      {
        role: 'assistant',
        entryId: 'e2',
        content: [
          { type: 'thinking', thinking: 'second thought' },
          { type: 'toolCall', id: 'c2', name: 'bash', arguments: { command: 'git commit' } },
          { type: 'text', text: 'Everything is ready.' },
        ],
      },
    ],
    toolResults: [
      { toolCallId: 'c1', entryId: 'r1', isError: false, content: [{ type: 'text', text: 'ok' }] },
      { toolCallId: 'c2', entryId: 'r2', isError: true, content: [{ type: 'text', text: 'failed' }] },
    ],
  });

  const groups = stream.querySelectorAll('details.step-group');
  assert.equal(groups.length, 1);
  const group = groups[0];
  assert.equal(group.dataset.mode, 'group');
  assert.equal(group.open, false);
  assert.equal(group.querySelector('.step-group-status').textContent, i18n('chat.stepsDone', {n:4}));
  assert.equal(group.querySelector('.step-group-errors').hidden, false);
  assert.equal(group.querySelector('.step-error-text').textContent, i18n('chat.stepsErrors', {n:1}));
});

test('keeps a single tool call in single mode and splits groups across visible text', () => {
  const { stream, chat } = createHarness();
  chat.replaceHistory({
    messages: [
      {
        role: 'assistant',
        entryId: 'e1',
        content: [
          { type: 'toolCall', id: 'c1', name: 'bash', arguments: { command: 'pwd' } },
          { type: 'text', text: 'I will check the directory first.' },
          { type: 'toolCall', id: 'c2', name: 'bash', arguments: { command: 'git status' } },
          { type: 'toolCall', id: 'c3', name: 'bash', arguments: { command: 'git diff' } },
        ],
      },
    ],
    toolResults: [
      { toolCallId: 'c1', isError: false, content: [{ type: 'text', text: '/app' }] },
      { toolCallId: 'c2', isError: false, content: [{ type: 'text', text: 'clean' }] },
      { toolCallId: 'c3', isError: false, content: [{ type: 'text', text: '' }] },
    ],
  });

  const groups = stream.querySelectorAll('details.step-group');
  assert.equal(groups.length, 2);
  assert.equal(groups[0].dataset.mode, 'single');
  assert.equal(groups[0].open, true);
  assert.equal(groups[1].dataset.mode, 'group');
  assert.equal(groups[1].open, false);
  assert.equal(groups[1].querySelector('.step-group-status').textContent, i18n('chat.stepsDone', {n:2}));
});

test('updates step count and mode when data-show-thinking toggles', () => {
  const { stream, chat } = createHarness();
  chat.replaceHistory({
    messages: [
      {
        role: 'assistant',
        entryId: 'e1',
        content: [
          { type: 'thinking', thinking: 'hmm' },
          { type: 'toolCall', id: 'c1', name: 'bash', arguments: { command: 'echo 1' } },
        ],
      },
    ],
    toolResults: [{ toolCallId: 'c1', isError: false, content: [{ type: 'text', text: '1' }] }],
  });

  const group = stream.querySelector('details.step-group');
  assert.equal(group.dataset.mode, 'group');
  assert.equal(group.querySelector('.step-group-status').textContent, i18n('chat.stepsDone', {n:2}));

  document.documentElement.dataset.showThinking = 'false';
  for (const obs of observers) if (obs.target === document.documentElement) obs.trigger();

  assert.equal(group.dataset.mode, 'single');
  assert.equal(group.open, true);
});

test('shows running state during streaming, respects manual expand, and auto-opens image tool', () => {
  const { stream, chat } = createHarness();
  chat.setStreaming(true);
  chat.handleEvent({ type: 'tool_execution_start', toolCallId: 't1', toolName: 'bash', args: { command: 'ls' } });
  chat.handleEvent({ type: 'tool_execution_end', toolCallId: 't1', isError: false, result: { content: [{ type: 'text', text: 'a' }] } });
  chat.handleEvent({ type: 'tool_execution_start', toolCallId: 't2', toolName: 'image', args: { path: 'a.png' } });

  const group = stream.querySelector('details.step-group');
  assert.equal(group.dataset.mode, 'group');
  assert.equal(group.dataset.running, 'true');
  assert.equal(group.querySelector('.step-group-status').textContent, i18n('chat.stepsRunningCount', {n:2, name:'image'}));
  assert.equal(group.open, false);

  chat.handleEvent({
    type: 'tool_execution_end',
    toolCallId: 't2',
    isError: false,
    result: { content: [{ type: 'image', mimeType: 'image/png', data: 'abc' }] },
  });
  assert.equal(group.open, true);

  chat.setStreaming(false);
  assert.equal(group.dataset.running, 'false');
  assert.equal(group.querySelector('.step-group-status').textContent, i18n('chat.stepsDone', {n:2}));
});
