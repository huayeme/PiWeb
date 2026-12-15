import assert from 'node:assert/strict';
import test from 'node:test';
import { addQuoteButton } from '../public/chat/chat-messages.js';
import { t as i18n } from '../shared/i18n.js';

globalThis.document = {createElement:() => ({})};

function fixture() {
  const notices = [], quotes = [];
  let focused = 0;
  const browser = {streaming:true, turn:null};
  const options = {
    session:{archived:() => false, streaming:() => browser.streaming},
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
  live.setText('Final reply');
  live.click();
  const notice = {kind:'notice', text:i18n('chat.replyNotFinished')};
  assert.deepEqual(notices, [notice, notice]);
  assert.deepEqual(quotes, []);
  assert.equal(focusCount(), 0);

  browser.streaming = false;
  live.click();
  assert.deepEqual(quotes, ['Final reply']);
  assert.equal(focusCount(), 1);
});

test('a reply that has finished without content keeps the empty-content notice', () => {
  const {browser, reply, notices} = fixture();
  const empty = reply();
  browser.turn = empty;
  browser.streaming = false;
  empty.click();
  assert.deepEqual(notices, [{kind:'notice', text:i18n('chat.nothingToQuote')}]);
});

test('a new reply does not block quoting a finished reply', () => {
  const {browser, reply, notices, quotes} = fixture();
  const previous = reply('Previous reply');
  browser.turn = reply();
  previous.click();
  assert.deepEqual(notices, []);
  assert.deepEqual(quotes, ['Previous reply']);
});
