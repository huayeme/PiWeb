import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { copyFile, mkdir, mkdtemp, readFile, rename, rm, symlink, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { crc32, deflateSync } from 'node:zlib';
import { t as i18n } from '../shared/i18n.js';

const root = fileURLToPath(new URL('..', import.meta.url));
const password = 'PiWebFixture!23';
const newPassword = 'PiWebFixture!45';

async function listen(t, server) {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => { server.closeAllConnections(); server.close(); });
  return `http://127.0.0.1:${server.address().port}`;
}

function browser(origin) {
  const cookies = new Map();
  let csrfCookie = null;
  return async (path, { data, method = data === undefined ? 'GET' : 'POST', csrf = true, headers = {} } = {}) => {
    const requestHeaders = new Headers(headers);
    requestHeaders.set('cookie', [...cookies].map(([name, value]) => `${name}=${value}`).join('; '));
    if (data !== undefined) requestHeaders.set('content-type', 'application/json');
    if (data !== undefined && csrf && csrfCookie && cookies.has(csrfCookie)) requestHeaders.set('x-csrf-token', cookies.get(csrfCookie));
    const response = await fetch(origin + path, {
      method, headers: requestHeaders,
      body: JSON.stringify(data), redirect: 'manual', signal: AbortSignal.timeout(15000),
    });
    const nextCsrfCookie = response.headers.get('x-pi-csrf-cookie');
    if (nextCsrfCookie) csrfCookie = nextCsrfCookie;
    for (const header of response.headers.getSetCookie()) {
      const eq = header.indexOf('=');
      cookies.set(header.slice(0, eq), header.slice(eq + 1).split(';', 1)[0]);
    }
    return response;
  };
}

const customFixtureKey = '!custom$fixture';
const agentFixtureSkill = 'agent-settings-user-fixture';

async function checkLocalReply(turn, send, readState, check) {
  try {
    assert.equal((await send()).ok, true);
    const body = await Promise.race([
      turn.request,
      delay(5000, null, {ref:false}).then(() => assert.fail('The local model did not receive the prompt.')),
    ]);
    await check(body);
  } finally { turn.finish(); }
  const timeout = Date.now() + 5000;
  do {
    const state = await readState();
    if (!state.streaming) {
      assert.match(JSON.stringify(state.messages.at(-1)), /"OK"/);
      return;
    }
    await delay(25);
  } while (Date.now() < timeout);
  assert.fail('The local model did not finish the reply.');
}

async function checkCustomProviderRoutes(request, { modelsPath, agent, provider, waitForModel }) {
  const endpoint = '/api/custom-providers';
  const defaults = '/api/settings/default-model';
  const headers = { 'x-chat-panel':'custom-model-route' };
  const authPath = join(agent, 'auth.json');
  const previousAuth = await readFile(authPath, 'utf8');
  const previousModels = await readFile(modelsPath, 'utf8');
  const requestJson = async (path, options, status = 200) => {
    const response = await request(path, options);
    const body = await response.text();
    assert.equal(response.status, status, body);
    assert.equal(body.includes(customFixtureKey), false);
    return JSON.parse(body);
  };
  const original = { provider:'fixture', id:'fixture-model' };
  const inputs = {
    name:'本地兼容服务商', baseUrl:provider + '/custom/v1/', api:'openai-completions',
    models:[{ id:'custom-fixture-model', name:'本地测试模型', input:['text', 'image'], contextWindow:65536, maxTokens:4096 }],
    apiKey:customFixtureKey,
  };
  const ready = await requestJson('/api/state', {headers});
  const initial = await requestJson('/api/models', {headers});
  assert.deepEqual(initial.models.filter(item => item.provider === 'fixture').map(item => item.id), [original.id]);
  assert.deepEqual(await requestJson(endpoint), {providers:[]});
  assert.equal((await request(endpoint, {data:inputs, csrf:false})).status, 403);
  const invalid = await requestJson(endpoint, {data:{...inputs,baseUrl:'https://user:secret@example.invalid/v1'}}, 400);
  assert.equal(invalid.field, 'baseUrl');
  assert.equal(await readFile(modelsPath, 'utf8'), previousModels);

  const created = await requestJson(endpoint, {data:inputs});
  assert.equal(created.pending, false);
  const [entry] = created.providers;
  assert.equal(entry.id, created.id);
  assert.match(entry.id, /^piweb-custom-/);
  assert.equal(entry.hasKey, true);
  assert.equal(Object.hasOwn(entry, 'apiKey'), false);
  assert.equal(entry.baseUrl, provider + '/custom/v1');
  assert.deepEqual(await requestJson(endpoint), {providers:[entry]});
  assert.equal((await request(endpoint, {method:'DELETE', data:{id:entry.id,revision:entry.revision}, csrf:false})).status, 403);
  const { providers:accountProviders } = await requestJson('/api/auth');
  assert.equal(accountProviders.some(item => item.id === entry.id), false);

  const data = { ...entry, name:'自定义测试服务商', models:[...entry.models, {id:'custom-second-model', reasoning:true}] };
  const { providers:[updated], pending } = await requestJson(endpoint, {data});
  assert.equal(pending, false);
  assert.notEqual(updated.revision, entry.revision);
  await requestJson(endpoint, {data}, 409);
  const changedFiles = await readFile(modelsPath, 'utf8');
  assert.equal((await requestJson(endpoint, {data:{...updated,api:'openai-responses'}}, 400)).field, 'apiKey');
  assert.equal(await readFile(modelsPath, 'utf8'), changedFiles);
  const listed = await requestJson('/api/models', {headers});
  const models = listed.models.filter(item => item.provider === entry.id);
  assert.deepEqual(models.map(item => [item.id, item.providerName]), updated.models.map(item => [item.id, updated.name]));
  assert.deepEqual(models[0].input, ['text', 'image']);
  assert.equal(models[0].contextWindow, 65536);
  assert.equal(models[1].reasoning, true);

  const model = { provider:entry.id, id:inputs.models[0].id };
  assert.ok((await requestJson(defaults)).models.some(item => item.provider === entry.id && item.providerName === updated.name));
  await requestJson(defaults, {data:model});
  assert.deepEqual((await requestJson(defaults)).current, {...model,providerName:updated.name});
  await requestJson('/api/model', {headers,data:model});
  const remove = {method:'DELETE', data:{id:updated.id,revision:updated.revision}};

  const usingModel = (path, check) => checkLocalReply(
    waitForModel(path),
    () => requestJson('/api/prompt', {headers,data:{sessionId:ready.sessionId,message:'Local model fixture',requestId:randomUUID()}}),
    () => requestJson('/api/state', {headers}), check,
  );

  await usingModel('/custom/v1/chat/completions', async requestBody => {
    assert.equal(requestBody.model, model.id);
    await requestJson(endpoint, remove, 409);
    await requestJson(endpoint, {data:{...updated,name:'Busy edit'}}, 409);
  });
  await requestJson('/api/model', {headers,data:original});
  await usingModel('/v1/chat/completions', async requestBody => {
    assert.equal(requestBody.model, original.id);
    const deleted = await requestJson(endpoint, remove);
    assert.deepEqual(deleted.providers, []);
    assert.equal(deleted.deleted, entry.id);
    assert.equal(deleted.pending, false);
    const defaultsAfter = await requestJson(defaults);
    assert.equal(defaultsAfter.models.some(item => item.provider === entry.id), false);
    assert.deepEqual(defaultsAfter.current, model);
    await requestJson(defaults, {data:original});
  });
  assert.equal((await requestJson('/api/models', {headers})).models.some(item => item.provider === entry.id), false);
  assert.deepEqual(JSON.parse(await readFile(modelsPath, 'utf8')), JSON.parse(previousModels));
  assert.equal(await readFile(authPath, 'utf8'), previousAuth);
}

function workspaceRequest(path, workspace) {
  const url = new URL(path, 'http://fixture');
  url.searchParams.set('workspace', workspace);
  return url.pathname + url.search;
}

async function checkAgentSettingsRoutes(request, {dir, agent, workspace, aId, bId, waitForModel}) {
  const skill = agentFixtureSkill;
  const extension = 'agent-settings-project-fixture';
  const projectExtensions = join(workspace, '.pi', 'extensions');
  const projectExtension = join(projectExtensions, extension + '.ts');
  await mkdir(projectExtensions, {recursive:true});
  await writeFile(projectExtension,
    `export default pi => pi.registerCommand("${extension}", {description:"Local test", handler:async () => {}});\n`);
  const settingsPath = join(agent, 'settings.json');
  const native = JSON.parse(await readFile(settingsPath, 'utf8'));
  const environment = '/api/settings/agent';
  const source = {'x-chat-panel':'agent-settings-first'};
  const target = {'x-chat-panel':'agent-settings-second'};
  async function json(path, id, headers, options = {}, status = 200) {
    const response = await request(workspaceRequest(path, id), {headers, ...options});
    const body = await response.text();
    assert.equal(response.status, status, body);
    return JSON.parse(body);
  }
  const readA = () => json(environment, aId, source);
  const readB = () => json(environment, bId, target);
  const postA = (data, status) => json(environment, aId, source, {data}, status);
  const postB = (data, status) => json(environment, bId, target, {data}, status);
  const commands = async (id, headers) => (await json('/api/commands', id, headers)).commands.map(item => item.name);
  const trust = value => json('/api/workspace/pi-resources', bId, target, {data:{action:'trust',value}});
  const tool = {kind:'tools',name:'read',enabled:false};
  const session = await json('/api/state', aId, source);
  await json('/api/state', bId, target);
  await trust(false);
  assert.equal((await request(environment, {headers:source})).status, 404);
  await json(environment, aId, source, {data:tool, csrf:false}, 403);
  await json(environment, bId, source, {}, 409);
  await json(environment, bId, source, {data:tool}, 409);
  assert.equal((await readB()).extensions.some(row => row.scope === 'project'), false);
  const projectToggle = {kind:'extensions',path:projectExtension,scope:'project',enabled:false};
  await postB(projectToggle, 404);

  await trust(true);
  const aCommands = await commands(aId, source);
  const bCommands = await commands(bId, target);
  assert.ok(aCommands.includes('skill:' + skill));
  assert.equal(aCommands.includes(extension), false);
  assert.ok(bCommands.includes(extension));
  const user = (await readA()).skills.find(row => row.name === skill);
  const project = (await readB()).extensions.find(row => row.scope === 'project' && row.path === projectExtension);
  assert.ok(user?.enabled && user.loaded);
  assert.ok(project?.enabled && project.loaded);
  const skillToggle = {kind:'skills',path:user.path,scope:'user',enabled:false};
  await postB({...projectToggle,path:join(dir,'outside.ts')}, 404);

  const usingModel = check => checkLocalReply(
    waitForModel('/v1/chat/completions'),
    () => json('/api/prompt', aId, source, {data:{sessionId:session.sessionId,message:'Agent settings fixture',requestId:randomUUID()}}),
    () => json('/api/state', aId, source), check,
  );
  await usingModel(async body => {
    assert.ok(body.tools.some(item => item.function.name === 'read'));
    await postA(tool, 409);
    await postA(skillToggle, 409);
    const updated = await postB(projectToggle);
    assert.equal(updated.extensions.find(row => row.path === project.path).enabled, false);
  });
  assert.equal((await commands(bId, target)).includes(extension), false);
  assert.equal((await readB()).extensions.find(row => row.path === project.path).loaded, false);
  await postA({...tool,name:'extension-tool'}, 400);
  assert.equal((await postA(tool)).tools.find(row => row.name === 'read').enabled, false);
  await usingModel(async body => {
    assert.equal(body.tools.some(item => item.function.name === 'read'), false);
    assert.ok(body.tools.some(item => item.function.name === 'write'));
  });
  await commands(bId, target);
  await postA(skillToggle);
  assert.equal((await commands(aId, source)).includes('skill:' + skill), false);
  assert.equal((await commands(bId, target)).includes('skill:' + skill), false);
  assert.equal((await json('/api/state', aId, source)).sessionId, session.sessionId);
  assert.deepEqual(JSON.parse(await readFile(settingsPath, 'utf8')), {...native, defaultTools:['-read']});
  const prefs = JSON.parse(await readFile(join(dir, 'config', 'pi-resources.json'), 'utf8'));
  assert.equal(prefs.global.skills[user.path], false);
  assert.deepEqual(prefs.workspaces[bId], {trust:true, extensions:{[project.path]:false}});
  assert.equal(prefs.workspaces[aId], undefined);
}

function testImage(width) {
  const chunk = (name, content) => {
    const tag = Buffer.from(name), header = Buffer.alloc(4), checksum = Buffer.alloc(4);
    header.writeUInt32BE(content.length);
    checksum.writeUInt32BE(crc32(content, crc32(tag)));
    return Buffer.concat([header, tag, content, checksum]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width);
  header.writeUInt32BE(2, 4);
  header[8] = 8;
  header[9] = 6;
  return Buffer.concat([
    Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', header),
    chunk('IDAT', deflateSync(Buffer.alloc((4 * width + 1) * 2))), chunk('IEND', Buffer.alloc(0)),
  ]).toString('base64');
}

async function checkConversationPreferences(t, request, {agent, workspace, aId, bId, waitForModel}) {
  const settings = '/api/settings';
  const before = {'x-chat-panel':'conversation-before'};
  const after = {'x-chat-panel':'conversation-after'};
  const project = {'x-chat-panel':'conversation-images'};
  const json = async (path, workspaceId, headers, data) => {
    const response = await request(workspaceRequest(path, workspaceId), {headers,data});
    const body = await response.text();
    assert.equal(response.status, 200, body);
    return JSON.parse(body);
  };
  const old = await json('/api/state', aId, before);
  const nativeFile = join(agent, 'settings.json');
  const nativeBefore = JSON.parse(await readFile(nativeFile, 'utf8'));
  assert.notEqual(old.thinkingLevel, 'low');
  assert.equal((await json(settings, aId, before, {defaultThinkingLevel:'low'})).values.defaultThinkingLevel, 'low');
  const created = await json('/api/new', aId, after, {workspaceId:aId});
  const fresh = await json('/api/state', aId, after);
  assert.equal(fresh.sessionId, created.sessionId);
  assert.equal(fresh.thinkingLevel, 'low');
  assert.equal((await json('/api/state', aId, before)).thinkingLevel, old.thinkingLevel);
  assert.equal((await json(settings, aId, after, {defaultThinkingLevel:null})).values.defaultThinkingLevel, null);
  assert.deepEqual(JSON.parse(await readFile(nativeFile, 'utf8')), nativeBefore);

  const projectSettings = join(workspace, '.pi', 'settings.json');
  await mkdir(join(workspace, '.pi'), {recursive:true});
  const previousProject = await readFile(projectSettings, 'utf8').catch(error => {
    if (error.code !== 'ENOENT') throw error;
    return null;
  });
  await writeFile(projectSettings, JSON.stringify({...JSON.parse(previousProject ?? '{}'), images:{autoResize:false}}));
  t.after(async () => {
    if (previousProject === null) await rm(projectSettings, {force:true});
    else await writeFile(projectSettings, previousProject);
  });
  const setTrust = value => json('/api/workspace/pi-resources', bId, project, {action:'trust',value});
  const image = {data:testImage(2100), mimeType:'image/png'};
  const original = 'data:image/png;base64,' + image.data;
  const imageAt = body => body.messages.filter(row => row.role === 'user').at(-1).content
    .find(part => part.type === 'image_url').image_url.url;
  const sendImage = (workspaceId, headers, check) => checkLocalReply(
    waitForModel('/v1/chat/completions'),
    () => json('/api/prompt', workspaceId, headers, {message:'Image resizing fixture', images:[image], requestId:randomUUID()}),
    () => json('/api/state', workspaceId, headers),
    body => check(imageAt(body)),
  );
  await json('/api/new', bId, project, {workspaceId:bId});
  await setTrust(false);
  assert.equal((await json(settings, bId, project)).effectiveImageAutoResize, true);
  await sendImage(bId, project, actual => assert.notEqual(actual, original));

  await setTrust(true);
  const projectView = await json(settings, bId, project);
  assert.equal(projectView.values.imageAutoResize, true);
  assert.equal(projectView.effectiveImageAutoResize, false);
  await sendImage(bId, project, actual => assert.equal(actual, original));

  const disabled = await json(settings, aId, after, {imageAutoResize:false});
  assert.equal(disabled.effectiveImageAutoResize, false);
  await sendImage(aId, after, actual => assert.equal(actual, original));
  assert.equal((await json('/api/state', aId, after)).thinkingLevel, 'low');
  await json(settings, aId, after, {imageAutoResize:true});
}

async function checkProjectPromptRoutes(t, request, {dir, aId, waitForModel}) {
  const parent = join(dir, 'project-prompt-fixture');
  const workspace = join(parent, 'project');
  const parentFile = join(parent, 'AGENTS.md');
  const projectFile = join(workspace, 'CLAUDE.md');
  const parentText = 'ParentPromptFixtureRule';
  const projectText = 'UpdatedProjectPromptFixtureRule';
  await mkdir(workspace, {recursive:true});
  await writeFile(parentFile, parentText);
  await writeFile(projectFile, 'Initial project fixture rule');
  const opened = await request('/api/dirs/add', {data:{dir:workspace}});
  assert.equal(opened.status, 200);
  const {workspaceId} = await opened.json();
  const headers = {'x-chat-panel':'project-prompt-test'};
  const other = {'x-chat-panel':'project-prompt-other'};
  const editor = workspaceRequest('/api/workspace/project-prompt', workspaceId);
  const preferences = workspaceRequest('/api/workspace/settings', workspaceId);
  const statePath = workspaceRequest('/api/state', workspaceId);
  const expectJson = async (path, options = {}, status = 200) => {
    const response = await request(path, {headers,...options});
    const body = await response.text();
    assert.equal(response.status, status, body);
    return JSON.parse(body);
  };
  const {values} = await expectJson('/api/settings');
  t.after(async () => {
    await request('/api/settings', {data:{readParentAgents:values.readParentAgents}});
  });
  await expectJson(editor, {}, 404);
  const state = await expectJson(statePath);
  await expectJson(workspaceRequest('/api/state', aId), {headers:other});
  await expectJson(editor, {headers:other}, 409);
  await expectJson('/api/workspace/project-prompt', {}, 404);
  const original = await expectJson(editor);
  assert.equal(original.editPath, projectFile);
  assert.equal(original.content, 'Initial project fixture rule');

  const update = {action:'save', revision:original.revision, content:projectText};
  await expectJson(editor, {data:update, csrf:false}, 403);
  await expectJson(editor, {data:{...update, path:parentFile}}, 400);
  await writeFile(projectFile, 'External editor update');
  await expectJson(editor, {data:update}, 409);
  assert.equal(await readFile(projectFile, 'utf8'), 'External editor update');
  const latest = await expectJson(editor);
  const saved = await expectJson(editor, {data:{...update,revision:latest.revision}});
  assert.equal(saved.content, projectText);
  assert.equal(await readFile(projectFile, 'utf8'), projectText);
  assert.equal(existsSync(join(workspace, 'AGENTS.md')), false);

  await expectJson('/api/settings', {data:{readParentAgents:false}});
  assert.deepEqual(await expectJson(preferences), {
    readParentAgents:false, readParentAgentsDefault:false, readParentAgentsOverride:null,
  });
  assert.equal((await expectJson(editor)).sources.some(item => item.path === parentFile), false);
  await expectJson(preferences, {data:{readParentAgents:'on'}}, 400);
  await expectJson(preferences, {data:{readParentAgents:true},headers:other}, 409);
  await expectJson(preferences, {data:{readParentAgents:true}});
  assert.equal((await expectJson(editor)).sources.some(item => item.path === parentFile && item.scope === 'parent'), true);

  async function checkReply(parentIncluded) {
    await checkLocalReply(waitForModel('/v1/chat/completions'),
      () => request(workspaceRequest('/api/prompt', workspaceId), {
        headers, data:{sessionId:state.sessionId, requestId:randomUUID(), message:'Check saved project instructions'},
      }),
      () => expectJson(statePath),
      body => {
        const messages = JSON.stringify(body.messages);
        assert.ok(messages.includes(projectText));
        assert.equal(messages.includes(parentText), parentIncluded);
      });
  }
  await checkReply(true);
  await expectJson(preferences, {data:{readParentAgents:null}});
  assert.deepEqual(await expectJson(preferences), {
    readParentAgents:false, readParentAgentsDefault:false, readParentAgentsOverride:null,
  });
  await checkReply(false);
  assert.equal((await expectJson(statePath)).sessionId, state.sessionId);
}

const workspaceIdPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

async function checkHistoryApis(t, request, {dir, workspace, aId, bId}) {
  const left = {'x-chat-panel':'workspace-a'};
  const right = {'x-chat-panel':'workspace-b'};
  const pathFor = (route, value) => workspaceRequest(route, value);
  const json = async (route, options = {}, status = 200, id = bId) => {
    const response = await request(pathFor(route, id), {headers:right, ...options});
    const body = await response.text();
    assert.equal(response.status, status, body);
    return JSON.parse(body);
  };
  const fixtures = Array.from({length:8}, (_, index) => 'batch-fixture-' + index);
  const files = fixtures.map(id => join(dir, 'sessions', id + '.jsonl'));
  t.after(async () => {
    for (const file of files) await rm(file, {force:true});
  });
  await Promise.all(fixtures.map((id, index) => {
    const entries = [
      {type:'session',version:3,id,cwd:workspace},
      {type:'session_info',id:'name',parentId:null,name:'Scope check searchable fixture ' + index},
      {type:'message',id:'prompt',parentId:'name',message:{role:'user',content:'Searchable fixture prompt'}},
      {type:'message',id:'unused',parentId:'prompt',message:{role:'assistant',content:[{type:'text',text:'stale branch'}]}},
      {type:'message',id:'reply',parentId:'prompt',message:{role:'assistant',content:[
        {type:'thinking',thinking:'hidden fixture thought'},{type:'text',text:'Visible fixture reply'},
      ]}},
    ];
    return writeFile(files[index], entries.map(entry => JSON.stringify(entry)).join('\n') + '\n');
  }));

  const search = '/api/sessions?q=';
  const batch = '/api/session/archive-batch';
  assert.deepEqual(await json(search + '%20%20'), {titles:[],messages:[]});
  const scoped = await json(search + 'scope-needle');
  assert.deepEqual(scoped.titles.map(row => row.id), ['search-b']);
  assert.deepEqual(scoped.messages.map(row => row.id), ['search-b']);
  await json(search + 'scope-needle', {headers:left}, 409);
  const opposite = await json(search + 'scope-needle', {headers:left}, 200, aId);
  assert.deepEqual(opposite.titles.map(row => row.id), ['search-a']);
  const acrossPages = await json(search + 'searchable%20fixture');
  assert.equal(acrossPages.titles.length, 6);
  assert.equal(acrossPages.messages.length, 6);
  assert.ok(acrossPages.messages.every(row => row.entryId === 'prompt'));
  const replies = await json(search + 'Visible%20fixture%20reply');
  assert.equal(replies.messages.length, 6);
  assert.ok(replies.messages.every(row => row.entryId === 'reply' && row.snippet === 'Visible fixture reply'));
  assert.deepEqual(await json(search + 'stale%20branch'), {titles:[],messages:[]});
  assert.deepEqual(await json(search + 'hidden%20fixture%20thought'), {titles:[],messages:[]});

  const protect = id => json('/api/session/star', {data:{id,starred:true}});
  await protect('search-b');
  const initial = await json(batch + '?keep=0');
  assert.equal(initial.total, fixtures.length);
  const submit = (revision, status, options) => json(batch, {data:{keep:0,revision}, ...options}, status);
  await submit(initial.revision, 403, {csrf:false});
  await submit(initial.revision, 409, {headers:left});
  await protect(fixtures[0]);
  await submit(initial.revision, 409);
  const refreshed = await json(batch + '?keep=0');
  assert.equal(refreshed.total, fixtures.length - 1);
  assert.deepEqual(await submit(refreshed.revision), {ok:true, archived:fixtures.length - 1, skipped:0});
  assert.deepEqual((await json(search + 'searchable%20fixture')).titles.map(row => row.id), [fixtures[0]]);
  const archived = (await json('/api/dirs?archived=1')).dirs[0].sessions;
  assert.ok(archived.some(session => session.id === fixtures[1]));
  const viewing = {'x-chat-panel':'viewing-archive','x-session-id':fixtures[1]};
  const state = await json('/api/state?rounds=1&from=reply', {headers:viewing});
  assert.equal(state.archived, true);
  assert.ok(state.messages.some(entry => entry.entryId === 'reply'));
  await json('/api/prompt', {headers:viewing, data:{sessionId:fixtures[1],message:'Not sent'}}, 403);
  await json('/api/session/archive', {data:{id:fixtures[1],archived:false}});
  assert.ok((await json(search + 'visible%20fixture%20reply')).messages.some(row => row.id === fixtures[1]));
  await json('/api/session/star', {data:{id:'search-b',starred:false}});
  await json('/api/session/star', {data:{id:fixtures[0],starred:false}});
}

async function checkWorkspaceRoutes(request, a, b, dir) {
  const source = { 'x-chat-panel': 'workspace-a' };
  const target = { 'x-chat-panel': 'workspace-b' };
  const state = async (workspace, headers) => {
    const response = await request(workspace == null ? '/api/state' : workspaceRequest('/api/state', workspace), { headers });
    assert.equal(response.status, 200);
    return response.json();
  };
  const initial = await state(null, source);
  const aId = initial.workspaceId;
  assert.match(aId, workspaceIdPattern);
  assert.ok(!JSON.stringify(initial).includes(a), 'state does not expose the working directory');
  assert.equal((await request(workspaceRequest('/api/state', a), { headers:source })).status, 404);
  assert.equal((await request(workspaceRequest('/api/state', b), { headers:target })).status, 404, 'an unregistered directory never falls back');
  const registered = await request(workspaceRequest('/api/dirs/add', aId), { headers:source, data:{dir:b} });
  assert.equal(registered.status, 200);
  const {workspaceId:bId} = await registered.json();
  assert.match(bId, workspaceIdPattern);
  assert.notEqual(bId, aId);
  assert.deepEqual(await (await request('/api/dirs/add', { data:{dir:b} })).json(), {ok:true,workspaceId:bId,dir:b});
  assert.equal((await state(aId, source)).sessionId, initial.sessionId);
  const events = new URL(workspaceRequest('/api/events', bId), 'http://fixture');
  events.searchParams.set('panel', target['x-chat-panel']);
  const stream = await request(events.pathname + events.search);
  assert.equal(stream.status, 200);
  const reader = stream.body.getReader();
  try {
    const decoder = new TextDecoder();
    let buffer = '';
    while (!buffer.includes('data: ') || !buffer.endsWith('\n\n')) {
      const chunk = await reader.read();
      assert.equal(chunk.done, false);
      buffer += decoder.decode(chunk.value, {stream:true});
    }
    const connection = JSON.parse(buffer.split('\n').find(line => line.startsWith('data: ')).slice(6));
    assert.equal(connection.kind, 'connection-state');
    assert.equal(connection.sessionId, null, 'connecting events does not attach another tab’s session');
  } finally { await reader.cancel(); }
  assert.equal((await state(bId, target)).workspaceId, bId);
  const missing = '00000000-0000-4000-8000-000000000000';
  assert.equal((await request(workspaceRequest('/api/state', missing), { headers:target })).status, 404);
  assert.equal((await request('/api/dir', { headers:source, data:{workspaceId:bId} })).status, 409);
  assert.equal((await request(workspaceRequest('/api/new', aId), { headers:source, data:{workspaceId:bId} })).status, 409);
  assert.equal((await request(workspaceRequest('/api/state', bId), { headers:source })).status, 409, 'a bound panel cannot change workspace by reusing its ID');
  assert.equal((await request(workspaceRequest('/api/state', bId), { headers:{'x-chat-panel':'wrong-session','x-session-id':initial.sessionId} })).status, 409);
  const aScope = { headers:source };
  const bScope = { headers:target };
  assert.equal((await request(workspaceRequest('/api/dirs/rename', bId), {...bScope,data:{workspaceId:bId,name:'Workspace B'}})).status, 200);
  await mkdir(join(dir, 'sessions'), {recursive:true});
  const fixtures = [['search-a', a], ['search-b', b], ['search-archived', b]];
  for (const [id, cwd] of fixtures) {
    const entries = [
      {type:'session', id, cwd},
      {type:'session_info', name:`scope-needle ${id}`},
      {type:'message', message:{role:'user', content:'scope-needle in a message'}},
    ];
    await writeFile(join(dir, 'sessions', `${id}.jsonl`), entries.map(entry => JSON.stringify(entry)).join('\n') + '\n');
  }
  const bookmarked = await state(aId, {'x-chat-panel':'bookmark-reopen','x-session-id':'search-a'});
  assert.equal(bookmarked.sessionId, 'search-a');
  assert.equal(bookmarked.workspaceId, aId);
  assert.equal((await request('/api/session/archive', {...aScope, data:{id:'search-archived', archived:true}})).status, 409);
  assert.equal((await request('/api/session/archive', {...bScope, data:{id:'search-archived', archived:true}})).status, 200);
  const policy = workspaceRequest('/api/workspace/pi-resources', bId);
  assert.equal((await request(policy, aScope)).status, 409);
  const setTrust = value => request(policy, {...bScope, data:{action:'trust', value}});
  assert.equal((await setTrust('false')).status, 400);
  assert.equal((await setTrust(false)).status, 200);
  assert.equal((await (await request(policy, bScope)).json()).trustOverride, false);
  assert.equal((await setTrust(null)).status, 200);
  assert.equal((await (await request(policy, bScope)).json()).trustOverride, null);
  assert.equal((await request(policy, {...bScope, data:{action:'delete'}})).status, 400);
  assert.equal((await request(workspaceRequest('/api/new', bId), {...bScope, data:{workspaceId:bId}})).status, 200);
  const session = await state(bId, target);
  for (const [id, dir, expected, headers] of [[aId, a, 'workspace', source], [bId, b, 'Workspace B', target]]) {
    const dirs = await (await request(workspaceRequest('/api/dirs', id), { headers })).json();
    assert.equal(dirs.current, id);
    const chosen = dirs.dirs.filter(dir => dir.current);
    assert.deepEqual(chosen.map(row => [row.id,row.dir,row.label]), [[id,dir,expected]]);
    if (id === bId) {
      assert.equal(chosen[0].sessions.find(row => row.id === session.sessionId), undefined, 'empty new chat is not persisted to sidebar');
      const summary = chosen[0].sessions.find(row => row.id === 'search-b');
      assert.equal(summary.workspaceId, bId);
      assert.equal(summary.path, undefined);
      assert.equal(summary.cwd, undefined);
    }
  }
  assert.equal((await (await request('/api/dirs')).json()).current, aId, 'registration does not change the default');
  return {aId, bId, sessionId:'search-b', emptySessionId:session.sessionId};
}

function workspaceChromium() {
  try {
    const { chromium } = createRequire(import.meta.url)('playwright');
    return existsSync(chromium.executablePath()) ? chromium : null;
  } catch (error) { if (error.code === 'MODULE_NOT_FOUND') return null; throw error; }
}

async function checkWorkspaceTabs(t, chromium, origin, a, aId, b, provider) {
  const engine = await chromium.launch();
  t.after(() => engine.close());
  const context = await engine.newContext({reducedMotion:'reduce'});
  context.setDefaultTimeout(10000);
  const left = await context.newPage();
  await left.clock.install();
  const input = page => page.locator('#input');
  const openWorkspacePicker = async page => {
    await page.locator('.workspace-switch').click();
    return page.locator('.sheet-back:not([hidden]) .workspace-picker[role="dialog"]');
  };
  const openWorkspaceSettings = async page => {
    await page.locator('.workspace-settings-trigger').click();
    return page.getByRole('dialog', {name:'工作区设置', exact:true});
  };
  const openWorkspace = async (page, dir) => {
    const picker = await openWorkspacePicker(page);
    await picker.getByRole('textbox', {name:'工作区路径'}).fill(dir);
    const [other, response] = await Promise.all([
      context.waitForEvent('page'),
      page.waitForResponse(res => new URL(res.url()).pathname === '/api/dirs/add' && res.ok()),
      page.getByRole('button', {name:'打开', exact:true}).click(),
    ]);
    return {other, workspaceId:(await response.json()).workspaceId};
  };
  const ready = async (page, dir, workspaceId) => {
    await page.bringToFront();
    await page.waitForFunction(({dir, workspaceId}) => new URL(location.href).searchParams.get('workspace') === workspaceId && !!window.chatSessionId &&
      document.querySelector('#workspace-info .dir-path')?.title === dir && !document.querySelector('#send').disabled, {dir,workspaceId});
    assert.ok(!decodeURIComponent(page.url()).includes(dir));
    return page.evaluate(() => window.chatSessionId);
  };
  const send = async (page, text, workspace, sessionId) => {
    await page.bringToFront();
    assert.equal(await input(page).inputValue(), text);
    const [response] = await Promise.all([
      page.waitForResponse(res => new URL(res.url()).pathname === '/api/prompt' && res.request().method() === 'POST'),
      page.locator('#send').click(),
    ]);
    assert.equal(response.status(), 200, await response.text());
    assert.equal(new URL(response.url()).searchParams.get('workspace'), workspace);
    assert.deepEqual(response.request().postDataJSON().sessionId, sessionId);
    await page.locator('.assistant .part').getByText('OK', {exact:true}).waitFor();
    await page.waitForFunction(() => document.querySelector('#status').dataset.state === 'idle');
  };
  await left.goto(origin + workspaceRequest('/', aId));
  assert.equal(new URL(left.url()).pathname, '/setup.html');
  assert.equal(new URL(left.url()).searchParams.get('workspace'), aId);
  await left.locator('#login-password').fill(password);
  await left.locator('#site-login .ui-primary').click();
  const leftId = await ready(left, a, aId);
  await left.goto(origin + workspaceRequest('/?session=' + leftId, aId));
  assert.equal(await ready(left, a, aId), leftId);
  await t.test('refresh reveals the shell together after the sidebar finishes', async () => {
    const dirsUrl = /\/api\/dirs(?:\?|$)/;
    let releaseDirs;
    const holdDirs = new Promise(resolve => { releaseDirs = resolve; });
    const delayDirs = async route => { await holdDirs; await route.continue(); };
    await left.route(dirsUrl, delayDirs);
    try {
      await left.reload({waitUntil:'domcontentloaded'});
      await left.locator('body.app-booting:not(.chat-loading) .chat-skeleton').waitFor();
      assert.equal(await left.locator('.sidebar-loading').isVisible(), true);
      assert.equal(await left.locator('.composer-input-skeleton').isVisible(), true);
      assert.equal(await left.locator('#input').isVisible(), false);
      assert.equal(await left.locator('#stream').isVisible(), false);
    } finally {
      releaseDirs();
      await left.locator('body:not(.app-booting)').waitFor();
      await left.unroute(dirsUrl, delayDirs);
    }
    assert.equal(await ready(left, a, aId), leftId);
    assert.equal(await left.locator('#input').isVisible(), true);
    assert.equal(await left.locator('#sessions').isVisible(), true);
  });
  await t.test('a directory mention highlights the full row including its browse action', async () => {
    const matcher = /\/api\/workspace-files(?:\?|$)/;
    const entries = [{name:'目录',relative:'folder',path:`${a}/folder`,directory:true}];
    const composer = input(left);
    await left.route(matcher, route => route.fulfill({json:{entries}}));
    try {
      await composer.fill('@');
      const selected = left.locator('#mentionMenu .mention-row:has([aria-selected="true"])');
      await selected.waitFor();
      const styles = await selected.evaluate(row => ({
        row:getComputedStyle(row).backgroundColor,
        option:getComputedStyle(row.querySelector('.item')).backgroundColor,
        hasBrowse:!!row.querySelector('.mention-browse'),
      }));
      assert.equal(styles.hasBrowse, true);
      assert.notEqual(styles.row, 'rgba(0, 0, 0, 0)');
      assert.equal(styles.option, 'rgba(0, 0, 0, 0)');
    } finally {
      await composer.fill('');
      await left.unroute(matcher);
    }
  });
  await t.test('phone header and composer follow the keyboard viewport', async () => {
    const viewport = left.viewportSize();
    const composer = input(left);
    const draft = '键盘弹起后\n继续输入';
    const checkViewport = async (height, top, event) => {
      const layout = await left.evaluate(({height, top, event}) => {
        const view = window.visualViewport;
        Object.defineProperties(view, {
          height: {value:height, configurable:true},
          offsetTop: {value:top, configurable:true},
        });
        view.dispatchEvent(new Event(event));
        const box = selector => document.querySelector(selector).getBoundingClientRect();
        return {headerTop:box('body > header').top, footerBottom:box('footer').bottom, chatHeight:box('#chat').height};
      }, {height, top, event});
      assert.equal(Math.round(layout.headerTop), top, 'header starts at the visible top');
      assert.equal(Math.round(layout.footerBottom), top + height, 'footer ends at the visible bottom');
      assert.ok(layout.chatHeight > 0, 'chat still has room to scroll');
    };
    await left.setViewportSize({width:390, height:760});
    try {
      await composer.fill(draft);
      await checkViewport(480, 0, 'resize');
      await checkViewport(480, 230, 'scroll');
      await checkViewport(760, 0, 'resize');
      assert.equal(await composer.inputValue(), draft);
      assert.equal(await composer.evaluate(el => el === document.activeElement), true);
    } finally {
      await left.evaluate(() => {
        delete window.visualViewport.height;
        delete window.visualViewport.offsetTop;
      });
      await composer.clear();
      await composer.blur();
      await left.setViewportSize(viewport);
    }
  });
  await t.test('workspace picker marks the current row and keeps the open action with its path', async () => {
    const picker = await openWorkspacePicker(left);
    const current = picker.locator('.workspace-picker-open[aria-current="true"]');
    await current.waitFor();
    assert.equal(await picker.locator('.workspace-trust, .workspace-rename').count(), 0);
    const styles = await current.evaluate(button => {
      const row = button.closest('.workspace-picker-row');
      const list = row.parentElement;
      return {button:getComputedStyle(button).backgroundColor, row:getComputedStyle(row).backgroundColor,
        divider:getComputedStyle(list.lastElementChild, '::before').content, border:getComputedStyle(list).borderTopWidth};
    });
    assert.equal(styles.button, 'rgba(0, 0, 0, 0)');
    assert.notEqual(styles.row, 'rgba(0, 0, 0, 0)');
    assert.equal(styles.divider, 'none');
    assert.equal(styles.border, '0px');
    assert.equal(await picker.locator('.sheet-foot').count(), 0);
    assert.equal(await picker.getByText('输入完整目录路径，在新标签页打开。', {exact:true}).count(), 0);
    const form = picker.getByRole('form', {name:'打开其他工作区'});
    const input = form.getByRole('textbox', {name:'工作区路径'});
    const open = form.getByRole('button', {name:'打开', exact:true});
    assert.equal(await input.getAttribute('placeholder'), '输入或选择目录路径');
    assert.equal(await form.textContent(), '打开');
    const checkAlignment = async () => {
      const field = await input.boundingBox(), button = await open.boundingBox();
      assert.ok(field && button);
      assert.equal(field.y, button.y);
      assert.equal(field.height, button.height);
    };
    await checkAlignment();
    const viewport = left.viewportSize();
    await left.setViewportSize({width:360, height:740});
    await left.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    assert.ok(await picker.locator('.sheet-body').evaluate(body => body.scrollWidth <= body.clientWidth));
    await checkAlignment();
    await left.setViewportSize(viewport);
    await picker.getByRole('button', {name:'关闭', exact:true}).click();

    const [policy, settings] = await Promise.all([
      left.waitForResponse(res => new URL(res.url()).pathname === '/api/workspace/pi-resources' && res.ok()),
      openWorkspaceSettings(left),
    ]);
    assert.equal(new URL(policy.url()).searchParams.get('workspace'), aId);
    assert.equal(await settings.locator('.workspace-directory').textContent(), a);
    await settings.locator('.workspace-rename').waitFor();
    await settings.getByRole('button', {name:'项目信任',exact:true}).click();
    await settings.locator('.workspace-trust [data-trust][aria-disabled="false"]').first().waitFor();
    await settings.getByRole('button', {name:'关闭', exact:true}).click();
  });

  await t.test('workspace picker validates before opening and toasts errors without a blank tab', async () => {
    const picker = await openWorkspacePicker(left);
    const field = picker.getByRole('textbox', {name:'工作区路径'});
    const missing = join(b, 'does-not-exist');
    const attempts = [];
    await left.exposeFunction('recordWorkspaceOpen', url => attempts.push(url));
    await left.evaluate(() => {
      const original = window.open;
      window.open = (url, ...args) => {
        void window.recordWorkspaceOpen(url);
        if (window.blockWorkspacePopup) { window.blockWorkspacePopup = false; return null; }
        return original.call(window, url, ...args);
      };
    });
    const open = picker.getByRole('button', {name:'打开', exact:true});
    const notice = left.locator('.toast-host .toast[data-level="error"]');
    await open.click();
    await notice.getByText('请输入工作区路径', {exact:true}).waitFor();
    await field.fill(missing);
    await field.press('Enter');
    const confirm = left.getByRole('dialog', {name:'新建目录'});
    await confirm.waitFor();
    await confirm.getByRole('button', {name:'取消', exact:true}).click();
    await confirm.waitFor({state:'detached'});
    assert.deepEqual(attempts, []);
    assert.equal(await field.inputValue(), missing);
    assert.equal(await field.evaluate(node => node === document.activeElement), true);
    assert.ok(await picker.isVisible());

    await left.evaluate(() => { window.blockWorkspacePopup = true; });
    await field.fill(b);
    await open.click();
    const fallback = picker.getByRole('button', {name:'在新标签页打开', exact:true});
    await fallback.waitFor();
    await notice.getByText(i18n('workspace.popupRetry'), {exact:true}).waitFor();
    const [tab] = await Promise.all([context.waitForEvent('page'), fallback.click()]);
    await tab.waitForURL(url => url.searchParams.has('workspace'));
    assert.deepEqual(attempts, [tab.url(), tab.url()]);
    assert.ok(!await picker.isVisible());
    await tab.close();

    const historyPicker = await openWorkspacePicker(left);
    const historyRow = historyPicker.locator('.workspace-picker-open').filter({has:left.getByText(b.split(/[\\/]/).at(-1), {exact:true})});
    await left.evaluate(() => { window.blockWorkspacePopup = true; });
    await historyRow.click();
    await notice.getByText(i18n('workspace.popupRetryHistory'), {exact:true}).waitFor();
    assert.ok(await historyPicker.getByRole('form').getByRole('button', {name:'打开', exact:true}).isVisible());
    const [historyTab] = await Promise.all([context.waitForEvent('page'), historyRow.click()]);
    await historyTab.waitForURL(url => url.searchParams.has('workspace'));
    assert.deepEqual(attempts.slice(2), [historyTab.url(), historyTab.url()]);
    await historyTab.close();
  });

  const leftDraft = '草稿：只给工作区 A';
  const rightDraft = '消息：只给工作区 B';
  await input(left).fill(leftDraft);
  const {other:right, workspaceId:bId} = await openWorkspace(left, b);
  assert.match(bId, workspaceIdPattern);
  const rightId = await ready(right, b, bId);
  assert.notEqual(leftId, rightId);
  assert.equal(await ready(left, a, aId), leftId);
  assert.equal(await input(left).inputValue(), leftDraft);
  assert.equal(await input(right).inputValue(), '');
  await input(right).fill(rightDraft);
  await send(right, rightDraft, bId, rightId);
  await send(left, leftDraft, aId, leftId);
  for (const [page, dir, workspace, id, own, foreign] of [[left,a,aId,leftId,leftDraft,rightDraft], [right,b,bId,rightId,rightDraft,leftDraft]]) {
    await page.reload();
    assert.equal(await ready(page, dir, workspace), id);
    await page.locator('.msg.user').getByText(own, {exact:true}).waitFor();
    assert.equal(await page.locator('.msg.user').getByText(foreign, {exact:true}).count(), 0);
  }

  await t.test('sidebar collapse stays in the current tab until reload', async () => {
    const defaultWorkspaceRow = picker => picker.locator('.workspace-picker-row:has(.workspace-picker-name:text-is("workspace"))');

    await left.bringToFront();
    await left.locator('#sideToggle').click();
    await left.locator('body.rail').waitFor();
    assert.equal(await right.locator('body.rail').count(), 0);
    await left.locator('#nav').click();

    const settings = await openWorkspaceSettings(left);
    await settings.locator('.workspace-rename').waitFor();
    await settings.getByRole('button', {name:'关闭', exact:true}).click();

    await right.bringToFront();
    let picker = await openWorkspacePicker(right);
    await defaultWorkspaceRow(picker).waitFor();
    await picker.getByRole('button', {name:'关闭', exact:true}).click();

    await left.bringToFront();
    await left.locator('#sideToggle').click();
    await left.locator('body.rail').waitFor();
    await left.reload();
    await ready(left, a, aId);
    assert.equal(await left.locator('body.rail').count(), 0);
    picker = await openWorkspacePicker(left);
    await defaultWorkspaceRow(picker).waitFor();
    await picker.getByRole('button', {name:'关闭', exact:true}).click();
  });

  await t.test('creating a session on a phone reveals the new chat and closes the sidebar', async t => {
    const phone = await engine.newContext({
      storageState: await context.storageState(), viewport:{width:390,height:760},
      isMobile:true, hasTouch:true, reducedMotion:'reduce',
    });
    t.after(() => phone.close());
    const page = await phone.newPage();
    page.setDefaultTimeout(5000);
    await page.goto(origin + workspaceRequest('/?session=' + leftId, aId));
    assert.equal(await ready(page, a, aId), leftId);
    await page.locator('.msg.user').getByText(leftDraft, {exact:true}).waitFor();
    await page.locator('#nav').tap();
    assert.equal(await page.locator('body.nav').count(), 1);
    await page.locator('#newChat').tap();
    await page.waitForFunction(oldId => window.chatSessionId && window.chatSessionId !== oldId, leftId);
    const emptyChat = page.locator('#chat .empty');
    await emptyChat.getByText('从你的想象，到世界现象。', {exact:true}).waitFor();
    const composer = page.getByRole('textbox', {name:'消息输入', exact:true});
    assert.equal(await composer.getAttribute('placeholder'), '今天想做点什么？');
    await page.locator('body.nav').waitFor({state:'detached'});
    assert.equal(await page.locator('#backdrop').evaluate(el => getComputedStyle(el).pointerEvents), 'none');

    assert.equal(await page.locator('#open-chat-management').count(), 0);
  });

  await t.test('creating a custom model on a 320px phone refreshes both model menus', async t => {
    const phone = await engine.newContext({
      storageState:await context.storageState(), viewport:{width:320,height:640},
      isMobile:true, hasTouch:true, reducedMotion:'reduce',
    });
    t.after(() => phone.close());
    const page = await phone.newPage();
    page.setDefaultTimeout(5000);
    await page.goto(origin + workspaceRequest('/?session=' + leftId, aId));
    await ready(page, a, aId);
    const settings = page.getByRole('dialog', {name:'系统设置', exact:true});
    const openAccounts = async () => {
      await page.locator('#nav').tap();
      await page.getByRole('button', {name:'系统设置', exact:true}).tap();
      await settings.getByRole('button', {name:'账号与模型', exact:true}).tap();
    };
    await openAccounts();
    await settings.getByRole('button', {name:'添加服务商', exact:true}).tap();
    const add = page.getByRole('dialog', {name:'添加服务商', exact:true});
    const name = '手机测试服务商';
    const model = 'mobile-local-fixture';
    await add.getByLabel('服务商名称', {exact:true}).fill(name);
    await add.getByLabel('基础 URL', {exact:true}).fill(provider + '/custom/v1');
    await add.getByLabel('模型 ID', {exact:true}).fill(model);
    await add.getByRole('button', {name:'保存', exact:true}).tap();
    await add.waitFor({state:'detached'});

    await settings.getByRole('button', {name:'新对话默认模型', exact:true}).tap();
    await settings.getByRole('option', {name:new RegExp(name + '.*' + model)}).waitFor();
    await page.keyboard.press('Escape');
    await settings.getByRole('button', {name:'关闭', exact:true}).tap();
    await page.locator('#sideToggle').tap();
    await page.locator('#model').tap();
    await page.locator('#modelMenu').getByText(name, {exact:true}).waitFor();
    await page.keyboard.press('Escape');

    await openAccounts();
    await settings.getByRole('button', {name:new RegExp(name + '.*1 个模型')}).tap();
    const edit = page.getByRole('dialog', {name:'编辑自定义服务商', exact:true});
    await edit.getByRole('button', {name:'删除服务商', exact:true}).tap();
    await page.getByRole('dialog', {name:'删除服务商', exact:true}).getByRole('button', {name:'删除服务商', exact:true}).tap();
    await settings.getByText('尚未配置自定义服务商。', {exact:true}).waitFor();
  });

  await rename(b, b + '-moved');
  await right.reload();
  await right.locator('.empty').getByText(/此标签页的工作区不可用/).waitFor();
  assert.equal(new URL(right.url()).searchParams.get('workspace'), bId);
  assert.equal(await right.locator('#send').isDisabled(), true);
  assert.equal(await ready(left, a, aId), leftId);

  await t.test('a missing history directory is validated and shown in a toast', async () => {
    const picker = await openWorkspacePicker(left);
    const name = b.split(/[\\/]/).at(-1);
    const pages = context.pages().length;
    await picker.locator('.workspace-picker-open').filter({has:left.getByText(name, {exact:true})}).click({timeout:5000});
    await left.locator('.toast-host .toast[data-level="error"]').getByText(i18n('workspace.missingPath', {path:b}), {exact:true}).waitFor();
    assert.equal(context.pages().length, pages);
    await picker.getByRole('button', {name:'关闭', exact:true}).click();
  });

  await t.test('settings logout confirms and preserves the workspace link on sign-in', async () => {
    const link = new URLSearchParams({workspace:aId, session:leftId});
    await left.goto(`${origin}/?${link}`);
    assert.equal(await ready(left, a, aId), leftId);
    await left.locator('.sidebar-account').getByRole('button', {name:'系统设置', exact:true}).click();
    const settings = left.getByRole('dialog', {name:'系统设置', exact:true});
    await settings.getByRole('button', {name:'站点安全', exact:true}).click();
    await settings.getByRole('button', {name:'更改站点密码', exact:true}).waitFor();
    const logout = settings.getByRole('button', {name:'退出站点', exact:true});

    const confirm = left.getByRole('dialog', {name:'退出站点？', exact:true});
    await logout.click();
    await confirm.getByRole('heading', {name:'退出站点？', exact:true}).waitFor();
    assert.equal(await confirm.locator('.modal-content').count(), 0);
    await confirm.getByRole('button', {name:'取消', exact:true}).click();
    assert.equal((await context.request.get(origin + '/api/site/access')).status(), 204);
    await logout.click();
    await confirm.getByRole('button', {name:'退出站点', exact:true}).click();
    await left.locator('#login-password').waitFor();
    assert.equal(left.url(), `${origin}/setup.html?${link}`);
    assert.equal((await context.request.get(origin + '/api/site/access')).status(), 401);
  });
}

for (const skip of [false, true]) {
  test(`first-run wizard ${skip ? 'skips' : 'tests and saves'} model configuration`, { timeout: skip ? 45000 : 60000 }, async t => {
    const dir = await mkdtemp(join(tmpdir(), 'piweb-first-run-'));
    let child;
    t.after(async () => {
      if (child && child.exitCode === null && child.signalCode === null) {
        const exited = once(child, 'exit');
        child.kill('SIGTERM');
        await exited;
      }
      await rm(dir, { recursive: true, force: true });
    });
    await copyFile(join(root, 'server.mjs'), join(dir, 'server.mjs'));
    await copyFile(join(root, 'package.json'), join(dir, 'package.json'));
    for (const name of ['node_modules', 'shared', 'public', 'features', 'routes', 'core']) {
      await symlink(join(root, name), join(dir, name), process.platform === 'win32' ? 'junction' : 'dir');
    }
    const agent = join(dir, 'agent');
    await mkdir(agent, { recursive: true });
    if (!skip) {
      const skill = join(agent, 'skills', agentFixtureSkill);
      await mkdir(skill, {recursive:true});
      await writeFile(join(skill, 'SKILL.md'),
        `---\nname: ${agentFixtureSkill}\ndescription: Test skill\n---\nTest skill instructions.\n`);
    }
    let probes = 0;
    const waitingModels = new Map();
    function waitForModel(path) {
      const entered = Promise.withResolvers(), release = Promise.withResolvers();
      waitingModels.set(path, { entered, release });
      return {
        request:entered.promise,
        finish() { waitingModels.delete(path); release.resolve(); },
      };
    }
    const provider = await listen(t, http.createServer(async (req, res) => {
      const custom = req.url === '/custom/v1/chat/completions';
      if (!custom && req.url !== '/v1/chat/completions') return res.writeHead(404).end();
      if (!custom) probes++;
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      if (req.headers.authorization !== 'Bearer ' + (custom ? customFixtureKey : 'fixture-key')) {
        return res.writeHead(401, { 'content-type': 'application/json' }).end('{"error":{"message":"invalid key"}}');
      }
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      const pending = waitingModels.get(req.url);
      pending?.entered.resolve(body);
      if (pending) await pending.release.promise;
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      const chunk = (delta, finish_reason) => `data: ${JSON.stringify({ id: 'test', object: 'chat.completion.chunk', created: 1, model: body.model, choices: [{ index: 0, delta, finish_reason }] })}\n\n`;
      res.end(chunk({ role: 'assistant', content: 'OK' }, null) + chunk({}, 'stop') + 'data: [DONE]\n\n');
    }));
    const modelsPath = join(agent, 'models.json');
    await writeFile(modelsPath, JSON.stringify({ providers: { fixture: {
      baseUrl: `${provider}/v1`, api: 'openai-completions', authHeader: true,
      models: [{ id: 'fixture-model', reasoning:true, input:['text', 'image'] }],
    } } }));

    async function start({ secure = false, expectSetupCode = false } = {}) {
      await writeFile(join(dir, 'piweb.config.json'), JSON.stringify({
        port: 0, dataDir: '.', secureCookies: secure,
      }));
      child = spawn(process.execPath, [join(dir, 'server.mjs')], {
        cwd: dir, stdio: ['ignore', 'pipe', 'pipe'],
        env: { ...process.env, PORT: '65536', HOST: '', PIWEB_DATA_DIR: join(dir, 'ignored-data'),
          PIWEB_ROOT: join(dir, 'ignored-root'), PI_CODING_AGENT_DIR: join(dir, 'ignored-agent'),
          SIGNET_COOKIE_SECURE: secure ? '0' : '1' },
      });
      let code, backend;
      let output = '';
      return await new Promise((resolve, reject) => {
        const timeout = setTimeout(() => reject(new Error(`PiWeb did not start: ${output}`)), 10000);
        const finish = () => {
          if (!backend || (expectSetupCode && !code)) return;
          clearTimeout(timeout);
          resolve({ code, backend });
        };
        child.once('error', error => { clearTimeout(timeout); reject(error); });
        child.once('exit', status => { clearTimeout(timeout); reject(new Error(`PiWeb exited: ${status} ${output}`)); });
        createInterface({input:child.stderr}).on('line', text => {
          code ||= text.match(/one-time setup code .*: ([\w-]{43})/)?.[1];
          output += text.replace(/one-time setup code .*: [\w-]{43}/g, 'one-time code printed') + '\n';
          finish();
        });
        createInterface({input:child.stdout}).on('line', text => {
          output += text + '\n';
          backend ||= text.match(/\[PiWeb\] (http:\/\/127\.0\.0\.1:\d+)/)?.[1];
          finish();
        });
      });
    }
    const { code, backend } = await start({expectSetupCode:true});
    assert.ok(code);
    const origin = backend;
    const request = browser(origin);
    const other = browser(origin);
    const first = await request('/');
    assert.equal(first.status, 303);
    assert.equal(first.headers.get('location'), '/setup.html');
    if (!skip) {
      const workspace = randomUUID();
      const bookmarked = await request(workspaceRequest('/?session=search-a', workspace));
      const query = new URLSearchParams({workspace, session:'search-a'});
      assert.equal(bookmarked.headers.get('location'), `/setup.html?${query}`);
      assert.equal((await request(workspaceRequest('/?session=search-a', join(dir, 'workspace')))).headers.get('location'), '/setup.html');
    }
    assert.match(await (await request('/setup.html')).text(), /site-install/);
    for (const path of ['/api/state', '/api/settings', '/api/settings/agent', '/api/sessions', '/api/session/archive-batch',
      '/api/modules', '/api/runtime', '/api/events', '/api/workspace-files', '/api/custom-providers', '/api/memory-limit', '/api/updates', '/api/updates/check']) {
      assert.equal((await request(path)).status, 401);
      assert.equal((await fetch(backend + path)).status, 401);
    }
    const me = await (await request('/api/me')).json();
    assert.equal(me.setupRequired, true);
    assert.equal((await request('/api/setup', { data: { code: 'wrong', password } })).status, 401);
    assert.equal((await request('/api/setup', { data: { code, password } })).status, 201);
    assert.equal((await request('/api/setup', { data: { code, password } })).status, 409);
    assert.equal((await request('/api/settings')).status, 428);
    assert.equal((await request('/index.html')).status, 303);
    const catalog = await (await request('/api/site/setup')).json();
    assert.equal(catalog.complete, false);
    assert.ok(catalog.providers.some(p => p.id === 'fixture' && p.models.some(m => m.id === 'fixture-model')));
    assert.equal((await request('/api/site/setup', { data: { skip: true }, csrf: false })).status, 403);
    if (skip) {
      assert.equal((await request('/api/site/setup', { data: { skip: true } })).status, 200);
      assert.equal(probes, 0);
    } else {
      const selection = { provider: 'fixture', model: 'fixture-model' };
      const bad = await request('/api/site/setup', { data: { ...selection, apiKey: 'bad-key' } });
      assert.equal(bad.status, 422, await bad.text());
      assert.equal((await request('/api/site/access')).status, 428);
      const good = await request('/api/site/setup', { data: { ...selection, apiKey: 'fixture-key' } });
      assert.equal(good.status, 200, await good.text());
      assert.equal(probes, 2);
      assert.equal(JSON.parse(await readFile(join(agent, 'settings.json'), 'utf8')).defaultModel, 'fixture-model');
      assert.equal(JSON.parse(await readFile(join(agent, 'auth.json'), 'utf8')).fixture.key, 'fixture-key');
    }
    assert.equal((await request('/api/site/access')).status, 204);
    const configured = await (await request('/api/site/setup')).json();
    assert.equal(configured.complete, true);
    if (!skip) assert.equal(configured.hasModels, true);
    assert.match(await (await request('/')).text(), /id="chat"/);
    const settingsResponse = await request('/api/settings');
    assert.equal(settingsResponse.status, 200);
    const { values } = await settingsResponse.json();
    assert.deepEqual(values, {
      detectInputDevice:true, showThinking:true, toolPanelDefault:'collapsed', readParentAgents:true,
      defaultThinkingLevel:null, imageAutoResize:true,
    });
    const updateResponse = await request('/api/updates');
    assert.equal(updateResponse.status, 200);
    const update = await updateResponse.json();
    assert.equal(update.mode, 'unmanaged');
    assert.equal(update.canInstall, false);
    assert.equal((await request('/api/updates', {data:{version:'99.0.0'}, csrf:false})).status, 403);
    assert.equal((await request('/api/updates/check', {data:{}})).status, 405);
    for (const retired of ['/api/prompt-settings', '/api/tree', '/api/pi-resources',
      '/api/memory-limit', '/api/chat-management', '/api/settings/models', '/api/client-diagnostics']) {
      assert.equal((await request(retired)).status, 404, retired);
    }
    assert.equal((await request('/api/appearance', {data:{theme:'light'}, csrf:false})).status, 403);
    assert.equal((await request('/api/appearance', {data:{theme:'invalid'}})).status, 400);
    assert.equal((await request('/api/appearance', {data:{theme:'light'}})).status, 200);
    assert.equal((await (await request('/api/appearance')).json()).theme, 'light');
    const profile = {name:'测试者', avatar:'', hidden:true};
    assert.equal((await request('/api/account', {data:profile, csrf:false})).status, 403);
    const profileSaved = await request('/api/account', {data:{...profile, name:'  测试者  '}});
    assert.equal(profileSaved.status, 200);
    assert.deepEqual(await profileSaved.json(), profile);
    assert.equal((await request('/api/account', {data:{...profile, avatar:'https://example.invalid/avatar.png'}})).status, 400);
    assert.deepEqual(await (await request('/api/account')).json(), profile);
    assert.equal((await request('/api/settings', {data:{showThinking:false}, csrf:false})).status, 403);
    assert.equal((await request('/api/settings', {data:{showThinking:false, readParentAgents:false}})).status, 400);
    const settingsPatch = {toolPanelDefault:'expanded'};
    assert.equal((await (await request('/api/settings', {data:settingsPatch})).json()).values.toolPanelDefault, 'expanded');
    assert.equal((await (await request('/api/settings')).json()).values.toolPanelDefault, 'expanded');
    await request('/api/settings', {data:{toolPanelDefault:'collapsed'}});
    const cross = await request('/api/settings', { headers: { 'sec-fetch-site': 'same-site', origin: 'http://other.local' } });
    assert.equal(cross.status, 403);
    assert.equal(cross.headers.get('access-control-allow-origin'), null);
    let workspaces;
    if (!skip) {
      await t.test('custom providers update live model catalogs and send a local request', {timeout:20000},
        () => checkCustomProviderRoutes(request, {modelsPath, agent, provider, waitForModel}));
      const a = join(dir, 'workspace'), b = join(dir, '工作区 B + &');
      await mkdir(b);
      await t.test('workspace requests agree on the tab scope and reject a different workspace', async () => { workspaces = await checkWorkspaceRoutes(request, a, b, dir); });
      await t.test('workspace history search and batch archive respect visible branches and tab scope',
        t => checkHistoryApis(t, request, {dir,workspace:b,aId:workspaces.aId,bId:workspaces.bId}));
      await t.test('agent settings preserve scope, reload Pi resources and apply tool switches to an existing conversation', {timeout:20000},
        () => checkAgentSettingsRoutes(request, {dir, agent, workspace:b, aId:workspaces.aId, bId:workspaces.bId, waitForModel}));
      await t.test('project prompts are bound to the active workspace and update the next request', {timeout:20000},
        t => checkProjectPromptRoutes(t, request, {dir, aId:workspaces.aId, waitForModel}));
      const fresh = join(dir, '新工作区 B + &');
      await mkdir(fresh);
      const chromium = workspaceChromium();
      await t.test('opening and reloading two real tabs keeps their drafts, messages and sidebars separate', {skip:!chromium},
        t => checkWorkspaceTabs(t, chromium, origin, b, workspaces.bId, fresh, provider));
      await t.test('system defaults affect new thinking levels and Pi applies scoped image resize', {timeout:20000},
        t => checkConversationPreferences(t, request, {agent, workspace:b, aId:workspaces.aId, bId:workspaces.bId, waitForModel}));
    }
    await other('/api/me');
    const proxied = await other('/api/login', { data: { password }, headers: { 'x-forwarded-proto': 'https' } });
    assert.equal(proxied.status, 200);
    assert.ok(proxied.headers.getSetCookie().length && proxied.headers.getSetCookie().every(cookie => /;\s*secure/i.test(cookie)));
    const plain = await request('/api/login', { data: { password } });
    assert.equal(plain.status, 200);
    assert.ok(plain.headers.getSetCookie().every(cookie => !/;\s*secure/i.test(cookie)));
    assert.equal((await request('/api/password', { data: { currentPassword: password, newPassword } })).status, 200);
    assert.equal((await request('/api/site/access')).status, 204);
    assert.equal((await other('/api/site/access')).status, 401);
    const exited = once(child, 'exit');
    child.kill('SIGTERM');
    await exited;
    const restarted = await start({ secure: true });
    assert.equal(restarted.code, undefined);
    const afterRestart = browser(restarted.backend);
    await afterRestart('/api/me');
    const secureLogin = await afterRestart('/api/login', { data: { password: newPassword } });
    assert.equal(secureLogin.status, 200);
    assert.ok(secureLogin.headers.getSetCookie().length && secureLogin.headers.getSetCookie().every(cookie => /;\s*secure/i.test(cookie)));
    assert.equal((await afterRestart('/api/site/access')).status, 204);
    assert.deepEqual(await (await afterRestart('/api/account')).json(), profile);
    if (workspaces) {
      const {aId,bId,sessionId,emptySessionId} = workspaces;
      const registry = JSON.parse(await readFile(join(dir, 'config', 'directories.json'), 'utf8'));
      assert.equal(registry.ids[join(dir, 'workspace')], aId);
      assert.equal(registry.ids[join(dir, '工作区 B + &')], bId);
      const emptyAfterRestart = await afterRestart(workspaceRequest('/api/state', bId), {headers:{'x-chat-panel':'empty-bookmark','x-session-id':emptySessionId}});
      assert.equal(emptyAfterRestart.status, 200);
      const draft = await emptyAfterRestart.json();
      assert.equal(draft.sessionId, emptySessionId, 'the draft identity survives a restart for local outbox recovery');
      assert.deepEqual(draft.messages, []);
      const directoryList = await (await afterRestart(workspaceRequest('/api/dirs', bId))).json();
      assert.ok(directoryList.dirs.every(dir => dir.sessions.every(row => row.id !== emptySessionId)));
      const state = await (await afterRestart(workspaceRequest('/api/state', bId), {headers:{'x-chat-panel':'bookmark','x-session-id':sessionId}})).json();
      assert.equal(state.workspaceId, bId);
      assert.equal(state.sessionId, sessionId);
    }
  });
}
