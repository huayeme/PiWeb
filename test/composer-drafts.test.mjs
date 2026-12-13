import assert from 'node:assert/strict';
import test from 'node:test';
import { createComposerDrafts, isPlainTextDraft, steeringText } from '../public/chat/composer-drafts.js';
import { createComposerRecovery } from '../public/chat/composer-recovery.js';
import { PiChatOutbox } from '../public/core/chat-outbox.js';

const target = {sessionId:'session', workspaceId:'workspace'};
const otherWorkspace = {...target, workspaceId:'another-workspace'};
const otherSession = {...target, sessionId:'another-session'};

function tabStorage(reject = () => false) {
  const entries = new Map();
  return {
    getItem:key => entries.get(key) ?? null,
    setItem(key, value) {
      if (reject(value)) throw new Error('quota');
      entries.set(key, value);
    },
    removeItem:key => entries.delete(key),
  };
}

test('switching and refreshing restore text, quotes, mentions, and ready attachments by workspace and session', () => {
  const options = {key:'drafts', storage:tabStorage()};
  const drafts = createComposerDrafts(options);
  const quote = {text:'a previous message'};
  const mentions = [{name:'notes', path:'/notes'}];
  const image = {kind:'image', name:'image', data:'abc', mimeType:'image/png', state:'ready'};
  drafts.update(target, {text:'first text', quote, mentions, attachments:[image, {kind:'file', state:'preparing'}]});
  drafts.updateText(otherWorkspace, 'other workspace');
  drafts.updateText(otherSession, 'other session');
  drafts.flush();

  const restored = createComposerDrafts(options);
  const row = restored.read(target);
  assert.equal(row.text, 'first text');
  assert.deepEqual(row.quote, quote);
  assert.deepEqual(row.mentions, mentions);
  assert.deepEqual(row.attachments, [image]);
  assert.equal(row.incomplete, true);
  assert.equal(restored.read(otherWorkspace).text, 'other workspace');
  assert.equal(restored.read(otherWorkspace).incomplete, false);
  assert.equal(restored.read(otherSession).text, 'other session');
  restored.clear();
  restored.updateText(target, 'late input');
  assert.deepEqual(createComposerDrafts(options).list(target.workspaceId), []);
});

test('upload completion affects its original draft and cannot replace an attachment removed during upload', async () => {
  const options = {key:'drafts', storage:tabStorage()};
  const drafts = createComposerDrafts(options);
  const original = {name:'old attachment', state:'preparing', controller:new AbortController()};
  const upload = Promise.withResolvers();
  const completion = upload.promise.then(path => drafts.replaceAttachment(target, original, {kind:'file', path, state:'ready'}));
  drafts.update(target, {attachments:[original]});
  drafts.updateText(otherWorkspace, 'keep this text');
  upload.resolve('/uploaded');
  assert.equal(await completion, true);
  assert.equal(drafts.read(target).attachments[0].path, '/uploaded');
  assert.deepEqual(drafts.read(otherWorkspace).attachments, []);

  const removed = {name:'same name', state:'preparing', controller:new AbortController()};
  const replacement = {...removed, controller:new AbortController()};
  const late = Promise.withResolvers();
  const lateCompletion = late.promise.then(path => drafts.replaceAttachment(target, removed, {kind:'file', path, state:'ready'}));
  drafts.update(target, {attachments:[removed]});
  drafts.discard(target);
  assert.equal(removed.controller.signal.aborted, true);
  drafts.update(target, {attachments:[replacement]});
  late.resolve('/removed');
  assert.equal(await lateCompletion, false);
  assert.equal(drafts.read(target).attachments[0], replacement);
  drafts.clear();
  assert.equal(replacement.controller.signal.aborted, true);
  assert.equal(drafts.replaceAttachment(target, replacement, {state:'ready'}), false);
});

test('draft quota fallback preserves editable text, quotes, mentions and uploaded paths', () => {
  let warnings = 0;
  const options = {key:'drafts', storage:tabStorage(data => data.includes('payload')), warn:() => warnings++};
  const drafts = createComposerDrafts(options);
  const file = {kind:'file', name:'file', path:'/uploaded', state:'ready'};
  const image = {kind:'image', name:'image', data:'payload', mimeType:'image/png', state:'ready'};
  drafts.update(target, {text:'editable', quote:{text:'quoted', images:[image]}, mentions:[{name:'notes'}], attachments:[file, image]});
  drafts.flush();
  assert.equal(warnings, 1);
  assert.deepEqual(drafts.read(target).attachments, [file, image]);
  const row = createComposerDrafts(options).read(target);
  assert.equal(row.text, 'editable');
  assert.deepEqual(row.quote, {text:'quoted', images:[]});
  assert.deepEqual(row.mentions, [{name:'notes'}]);
  assert.deepEqual(row.attachments, [file]);
  assert.equal(row.incomplete, true);
  drafts.clear();
});

test('recovery moves a local draft to an empty session in the same workspace and persists the move', () => {
  const options = {key:'drafts', storage:tabStorage()};
  const drafts = createComposerDrafts(options);
  const content = {
    text:'unsent',
    quote:{text:'quoted'},
    mentions:[{name:'notes', path:'/notes'}],
    attachments:[{kind:'file', name:'attachment', path:'/uploaded', state:'ready'}],
  };
  drafts.update(target, content);
  drafts.updateText(otherSession, 'new typing');
  assert.equal(drafts.canRecover(target), true);
  assert.equal(drafts.recover(target, target), false);
  assert.equal(drafts.recover(target, otherWorkspace), false);
  assert.equal(drafts.recover(target, otherSession), false);
  assert.equal(drafts.read(otherSession).text, 'new typing');
  assert.equal(drafts.read(target).text, content.text);

  drafts.discard(otherSession);
  assert.equal(drafts.recover(target, otherSession), true);
  assert.equal(drafts.canRecover(target), false);
  const restored = createComposerDrafts(options);
  assert.equal(restored.read(target).text, '');
  const {text, quote, mentions, attachments} = restored.read(otherSession);
  assert.deepEqual({text, quote, mentions, attachments}, content);
  restored.clear();
});

test('recovery leaves drafts with an unconfirmed steer or unfinished attachment in place', () => {
  const drafts = createComposerDrafts({key:'drafts', storage:tabStorage()});
  const text = 'unsent';
  drafts.updateText(target, '   ');
  assert.equal(drafts.canRecover(target), false);
  drafts.updateText(target, text);
  drafts.beginSteer(target, 'request');
  assert.equal(drafts.canRecover(target), false);
  assert.equal(drafts.recover(target, otherSession), false);
  drafts.settleSteer({...target, id:'request', state:'failed'});
  for (const state of ['preparing', 'failed']) {
    drafts.update(target, {attachments:[{kind:'file', state}]});
    assert.equal(drafts.canRecover(target), false);
    assert.equal(drafts.recover(target, otherSession), false);
    assert.equal(drafts.read(target).text, text);
    assert.equal(drafts.read(otherSession).text, '');
  }
  drafts.clear();
});

test('supplemental instructions accept only plain text', () => {
  const plain = {text:'  Use the test table.  ', quote:null, mentions:[], attachments:[]};
  assert.equal(steeringText(plain), 'Use the test table.');
  assert.equal(steeringText({...plain, text:'   '}), '');
  assert.equal(steeringText({...plain, text:'  /settings'}), null);
  assert.equal(steeringText({...plain, text:'Look at @notes'}), null);
  assert.equal(steeringText({...plain, quote:{text:'quoted'}}), null);
  assert.equal(steeringText({...plain, mentions:[{name:'notes'}]}), null);
  assert.equal(steeringText({...plain, attachments:[{kind:'file'}]}), null);
});

test('ordinary text keeps its provenance when attachment references are folded into the request', () => {
  const plain = {text:'Read this.', quote:null, mentions:[], attachments:[], incomplete:false, preparedText:false};
  assert.equal(isPlainTextDraft(plain), true);
  for (const patch of [
    {text:'/summary'}, {quote:{text:'quoted'}}, {mentions:[{name:'notes'}]},
    {attachments:[{kind:'file', path:'/uploads/table.xlsx'}]}, {attachments:[{kind:'image'}]},
    {incomplete:true}, {preparedText:true},
  ]) assert.equal(isPlainTextDraft({...plain, ...patch}), false);
  assert.equal(isPlainTextDraft({...plain, preparedText:true}, true), true);

  const storage = tabStorage();
  const {preparedText:_, ...legacy} = plain;
  storage.setItem('drafts', JSON.stringify([{id:target.sessionId, workspaceId:target.workspaceId, ...legacy}]));
  const resumed = createComposerDrafts({key:'drafts', storage}).read(target);
  assert.equal(isPlainTextDraft(resumed), false);
});

test('incomplete attachment notices do not keep an empty row in the draft list', () => {
  const options = {key:'drafts', storage:tabStorage()};
  const original = createComposerDrafts(options);
  original.update(target, {attachments:[{kind:'file', state:'preparing'}]});
  original.update(otherSession, {text:'partial input', incomplete:true});
  original.flush();

  const restored = createComposerDrafts(options);
  assert.deepEqual(restored.list(target.workspaceId).map(item => item.id), [otherSession.sessionId]);
  assert.equal(restored.warnIncomplete(target), true);
  assert.equal(restored.warnIncomplete(target), false);
  restored.updateText(otherSession, '');
  restored.flush();
  assert.deepEqual(createComposerDrafts(options).list(target.workspaceId), []);
});

test('expired conversations recover one draft or outbox message at a time without resending', () => {
  const storage = tabStorage();
  const options = {key:'drafts', storage};
  const drafts = createComposerDrafts(options);
  const outbox = PiChatOutbox.create({storage, storageKey:'outbox', request:assert.fail});
  const recovery = createComposerRecovery({drafts, delivery:outbox});
  const item = {id:'failed', ...target, text:'Read file\n/uploads/table.xlsx', images:[], state:'failed', timestamp:1};
  const uncertain = {...item, id:'unknown', text:'A second question', state:'unknown', timestamp:2,
    missingImages:1, images:[{data:'abc', mimeType:'image/png'}]};
  outbox.track(item);
  outbox.track(uncertain);
  outbox.track({...item, ...otherWorkspace, id:'other-workspace'});
  outbox.track({...item, id:'pending', state:'sending'});
  drafts.updateText(target, 'Unsent text');
  const choices = recovery.choices(target);
  assert.deepEqual(choices.map(choice => choice.state), ['unsent', 'unknown', 'failed']);

  drafts.updateText(otherSession, 'Keep the newer input');
  assert.equal(recovery.move(target, otherSession, choices[1]), false);
  assert.equal(recovery.move(target, otherWorkspace, choices[1]), false);
  assert.equal(drafts.read(otherSession).text, 'Keep the newer input');
  assert.equal(outbox.get(uncertain.id, target.sessionId, target.workspaceId), uncertain);

  drafts.discard(otherSession);
  assert.equal(recovery.move(target, otherSession, choices[1]), true);
  const restored = createComposerDrafts(options).read(otherSession);
  assert.equal(restored.text, uncertain.text);
  assert.equal(restored.attachments[0].data, 'abc');
  assert.equal(restored.incomplete, true);
  assert.equal(restored.preparedText, true);
  assert.equal(outbox.get(uncertain.id, target.sessionId, target.workspaceId), undefined);
  assert.equal(outbox.receive({requestId:uncertain.id, status:'accepted'}, target.sessionId, target.workspaceId), false);
  assert.equal(outbox.get(item.id, target.sessionId, target.workspaceId), item);
  assert.equal(drafts.read(target).text, 'Unsent text');

  outbox.receive({requestId:item.id, status:'accepted'}, target.sessionId, target.workspaceId);
  assert.equal(recovery.move(target, {...target, sessionId:'third-session'}, choices[2]), false);
  assert.equal(recovery.move(target, {...target, sessionId:'third-session'}, choices[0]), true);
});

test('outbox recovery keeps the source when the destination cannot be saved', () => {
  const drafts = createComposerDrafts({key:'drafts', storage:tabStorage(() => true)});
  const outbox = PiChatOutbox.create({request:assert.fail});
  const recovery = createComposerRecovery({drafts, delivery:outbox});
  const item = {id:'failed', ...target, text:'Still available', images:[], state:'failed', timestamp:1};
  outbox.track(item);
  assert.equal(recovery.move(target, otherSession, recovery.choices(target)[0]), false);
  assert.equal(outbox.get(item.id, target.sessionId, target.workspaceId), item);
  assert.equal(drafts.read(otherSession).text, '');
});

test('steer receipt keeps the draft until Pi confirms and does not overwrite newer typing', async () => {
  const drafts = createComposerDrafts({key:'drafts', storage:tabStorage()});
  drafts.updateText(target, 'a supplement');
  const item = {...target, id:'request', runId:'run', steer:true, text:'a supplement', images:[], state:'sending'};
  const outbox = PiChatOutbox.create({
    changed:delivery => drafts.settleSteer(delivery),
    request:async (path, {body}) => {
      assert.equal(path, '/api/prompt');
      assert.deepEqual(JSON.parse(body), {message:'a supplement', steer:true, runId:'run', sessionId:'session', requestId:'request'});
      return Response.json({ok:true, requestId:item.id, status:'received'});
    },
  });
  assert.equal(drafts.beginSteer(target, item.id), true);
  outbox.track(item);
  assert.equal(await outbox.deliver(item), true);
  assert.equal(drafts.read(target).text, 'a supplement');
  assert.equal(outbox.busy(target.sessionId, target.workspaceId), true);
  assert.equal(await outbox.deliver(item), false);
  assert.equal(drafts.beginSteer(target, 'duplicate'), false);
  drafts.updateText(target, 'new typing');
  outbox.receive({requestId:item.id, status:'accepted'}, target.sessionId, target.workspaceId);
  assert.equal(drafts.read(target).text, 'new typing');
  drafts.clear();
});

test('known steer failure releases the editable draft while uncertain delivery survives refresh', async () => {
  const storage = tabStorage();
  const options = {key:'drafts', storage};
  let drafts = createComposerDrafts(options);
  drafts.updateText(target, 'keep this instruction');
  const item = {...target, id:'request', runId:'run', steer:true, text:'keep this instruction', images:[], state:'sending'};
  const outbox = PiChatOutbox.create({
    storage, storageKey:'outbox', changed:delivery => drafts.settleSteer(delivery),
    request:async () => { throw new TypeError('offline'); },
  });
  drafts.beginSteer(target, item.id);
  outbox.track(item);
  assert.equal(await outbox.deliver(item), false);
  assert.equal(item.state, 'unknown');
  assert.equal(await outbox.deliver(item), false);
  drafts = createComposerDrafts(options);
  assert.equal(drafts.read(target).text, item.text);
  assert.equal(drafts.beginSteer(target, 'duplicate'), false);
  assert.equal(outbox.receive({requestId:item.id, status:'failed'}, target.sessionId, otherWorkspace.workspaceId), false);
  outbox.receive({requestId:item.id, status:'failed'}, target.sessionId, target.workspaceId);
  assert.equal(drafts.read(target).steerId, null);
  assert.equal(drafts.read(target).text, item.text);
  assert.equal(drafts.beginSteer(target, 'second-request'), true);
  assert.equal(drafts.settleSteer({...item, id:'second-request', state:'accepted'}), true);
  assert.equal(drafts.read(target).text, '');
  drafts.clear();
});

test('an acknowledged steer failure with details is definitive and has no outbox retry', async () => {
  const drafts = createComposerDrafts({key:'drafts', storage:tabStorage()});
  const item = {...target, id:'request', runId:'run', steer:true, text:'editable', images:[], state:'sending'};
  const outbox = PiChatOutbox.create({
    changed:delivery => drafts.settleSteer(delivery),
    request:async () => Response.json({ok:true, requestId:item.id, status:'failed', error:'run ended'}),
  });
  drafts.updateText(target, item.text);
  drafts.beginSteer(target, item.id);
  outbox.track(item);
  await outbox.deliver(item);
  assert.equal(item.state, 'failed');
  assert.equal(item.error, 'run ended');
  assert.equal(drafts.read(target).text, item.text);
  assert.equal(drafts.read(target).steerId, null);
  assert.equal(await outbox.deliver(item), false);
  drafts.clear();
});

test('after refresh uncertain steering can become a draft or be discarded without a late receipt clearing newer text', () => {
  const storage = tabStorage();
  const draftOptions = {key:'drafts', storage};
  const outboxOptions = {storage, storageKey:'outbox', request:assert.fail};
  const initialDrafts = createComposerDrafts(draftOptions);
  const original = {...target, id:'request', runId:'run', steer:true, text:'editable instruction', images:[], state:'received'};
  initialDrafts.updateText(target, original.text);
  initialDrafts.beginSteer(target, original.id);
  PiChatOutbox.create(outboxOptions).track(original);

  const drafts = createComposerDrafts(draftOptions);
  const outbox = PiChatOutbox.create({...outboxOptions, changed:item => drafts.settleSteer(item)});
  assert.equal(outbox.get(original.id, target.sessionId, target.workspaceId).state, 'unknown');
  assert.equal(outbox.abandonSteer(original.id, target.sessionId, target.workspaceId), true);
  assert.equal(drafts.releaseSteer(target, original.id), true);
  assert.equal(drafts.read(target).text, original.text);
  assert.equal(drafts.canRecover(target), true);
  drafts.updateText(target, 'a later draft');
  assert.equal(outbox.receive({requestId:original.id, status:'accepted'}, target.sessionId, target.workspaceId), false);
  assert.equal(drafts.settleSteer({...original, state:'accepted'}), false);
  assert.equal(drafts.read(target).text, 'a later draft');

  // A refresh between recording the intent and tracking the HTTP request leaves no outbox item.
  const nextId = 'request-no-outbox';
  const quote = {text:'keep this quote'};
  drafts.beginSteer(target, nextId);
  drafts.update(target, {quote});
  drafts.flush();
  const reloaded = createComposerDrafts(draftOptions);
  assert.equal(outbox.abandonSteer(nextId, target.sessionId, target.workspaceId), true);
  assert.equal(reloaded.releaseSteer(target, nextId, true), true);
  assert.equal(reloaded.read(target).text, '');
  assert.deepEqual(reloaded.read(target).quote, quote);
});

test('resolving one uncertain steer cannot release a newer send in the same conversation', async () => {
  const replies = [Promise.withResolvers(), Promise.withResolvers()];
  let calls = 0;
  const outbox = PiChatOutbox.create({request:() => replies[calls++].promise});
  const original = {...target, id:'first', runId:'run', steer:true, text:'first', images:[], state:'sending'};
  const next = {...original, id:'next', text:'next'};

  outbox.track(original);
  const firstSend = outbox.deliver(original);
  const abandon = () => outbox.abandonSteer(original.id, target.sessionId, target.workspaceId);
  assert.equal(abandon(), false);
  outbox.receive({requestId:original.id, status:'unknown'}, target.sessionId, target.workspaceId);
  assert.equal(abandon(), true);

  outbox.track(next);
  const secondSend = outbox.deliver(next);
  replies[0].resolve(Response.json({ok:true, requestId:original.id, status:'accepted'}));
  await firstSend;
  assert.equal(outbox.busy(target.sessionId, target.workspaceId), true);
  replies[1].resolve(Response.json({ok:true, requestId:next.id, status:'accepted'}));
  await secondSend;
  assert.equal(outbox.busy(target.sessionId, target.workspaceId), false);
  assert.equal(outbox.get(original.id, target.sessionId, target.workspaceId), undefined);
  assert.equal(next.state, 'accepted');
});
