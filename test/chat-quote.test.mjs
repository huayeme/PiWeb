import assert from 'node:assert/strict';
import test from 'node:test';
import '../shared/i18n.js';
import { addQuoteButton } from '../public/chat/chat-messages.js';

globalThis.PiUI = {icons:{quote:''}};
globalThis.document = {createElement:() => ({})};

function fixture() {
  const notices = [], quotes = [];
  let focused = 0;
  const browser = {treeBrowsing:false, streaming:true, turn:null};
  const options = {
    session:{archived:() => false, browsing:() => browser.treeBrowsing, streaming:() => browser.streaming},
    activeReply:() => browser.turn?.el,
    status:(kind, text) => notices.push({kind, text}),
    quote:({text}) => { quotes.push(text); focused++; },
  };
  function reply(text = '') {
    const el = {classList:{contains:() => false}, querySelectorAll:selector =>
      selector === '.body > .part' && text ? [{quoteText:text}] : []};
    let button;
    addQuoteButton(el, {insertBefore:child => { button = child; }, querySelector:() => ({})}, options);
    return {el, click:() => button.onclick(), setText:value => { text = value; }};
  }
  return {browser, reply, notices, quotes, focusCount:() => focused};
}

test('quoting the live reply waits for completion even after text arrives', () => {
  const {browser, reply, notices, quotes, focusCount} = fixture();
  const live = reply();
  browser.turn = live;
  live.click();
  live.setText('最终回复');
  live.click();
  const notice = {kind:'notice', text:'当前回复尚未完成，请在生成结束后引用。'};
  assert.deepEqual(notices, [notice, notice]);
  assert.deepEqual(quotes, []);
  assert.equal(focusCount(), 0);

  browser.streaming = false;
  live.click();
  assert.deepEqual(quotes, ['最终回复']);
  assert.equal(focusCount(), 1);
});

test('a reply that has finished without content keeps the empty-content notice', () => {
  const {browser, reply, notices} = fixture();
  const empty = reply();
  browser.turn = empty;
  browser.streaming = false;
  empty.click();
  assert.deepEqual(notices, [{kind:'notice', text:'此消息无可引用的内容'}]);
});

test('a new reply does not block quoting a finished or previewed reply', () => {
  const {browser, reply, notices, quotes} = fixture();
  const previous = reply('历史回复');
  browser.turn = reply();
  previous.click();
  browser.treeBrowsing = true;
  browser.turn = previous;
  previous.click();
  assert.deepEqual(notices, []);
  assert.deepEqual(quotes, ['历史回复', '历史回复']);
});
