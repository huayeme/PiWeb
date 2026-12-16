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
import { generateRecoveryCode } from 'node-signet';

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

async function checkSessionManagementRoutes(t, request, {dir, aId, bId, waitForModel}) {
  const panel = {'x-chat-panel':'session-management'};
  const headers = {...panel};
  const route = (path, workspace = aId) => workspaceRequest(path, workspace);
  const json = async (path, data, expected = 200, scope = headers) => {
    const res = await request(route(path), {headers:scope, data});
    const body = await res.text();
    assert.equal(res.status, expected, body);
    return JSON.parse(body);
  };
  await json('/api/state');
  const {sessionId} = await json('/api/new', {workspaceId:aId});
  headers['x-session-id'] = sessionId;
  const settings = `/api/session-settings?sessionId=${sessionId}`;
  const compact = `/api/session-compact?sessionId=${sessionId}`;
  const original = await json(settings);
  assert.equal(original.values.toolMode, 'inherit');
  assert.equal(original.values.name, '');
  const changes = {name:'Session account', prompt:'Unique additional fixture instructions', toolMode:'readonly'};
  const identity = await json(settings, {revision:original.revision, changes});
  assert.deepEqual(identity.values, {...original.values, ...changes});
  const pinned = await json(settings, {revision:identity.revision, changes:{model:'fixture/fixture-model'}});
  assert.equal(pinned.values.model, 'fixture/fixture-model');
  const level = pinned.thinkingLevels.find(candidate => candidate !== pinned.values.thinking) ?? pinned.values.thinking;
  const thinking = await json(settings, {revision:pinned.revision, changes:{thinking:level}});
  assert.equal(thinking.values.thinking, level);
  await json(settings, {revision:thinking.revision, changes:{toolMode:'custom', tools:['a_tool_that_is_not_available']}}, 400);
  assert.ok(!thinking.availableTools.some(tool => tool.name === 'read'));
  const saved = await json(settings, {revision:thinking.revision, changes:{toolMode:'custom', tools:['write']}});
  assert.deepEqual(saved.values.tools, ['write']);
  await json(settings, {revision:original.revision, changes:{name:'Old edit'}}, 409);
  await json('/api/session-settings?sessionId=another', {revision:saved.revision, changes:{name:'Wrong target'}}, 409);
  await json(compact, null, 400);
  await json(compact, {}, 400);

  const projectFile = join(dir, 'workspace', 'AGENTS.md');
  const originalProject = await readFile(projectFile, 'utf8').catch(error => {
    if (error.code === 'ENOENT') return null;
    throw error;
  });
  const project = 'Workspace fixture instruction for a session run';
  await writeFile(projectFile, project);
  t.after(() => originalProject === null ? rm(projectFile, {force:true}) : writeFile(projectFile, originalProject));

  const readState = () => json('/api/state');
  const roleAddition = 'Role addition saved during the prior request';
  let withRoleAddition;
  const send = () => request(route('/api/prompt'), {headers,
    data:{sessionId, message:'Download fixture', requestId:randomUUID()}});
  await checkLocalReply(waitForModel('/v1/chat/completions'), send, readState, async body => {
    const prompt = body.messages.filter(message => message.role === 'system' || message.role === 'developer')
      .map(message => message.content).join('\n');
    assert.ok(prompt.includes(project));
    assert.equal(prompt.split(changes.prompt).length, 2);
    assert.deepEqual((body.tools ?? []).map(tool => tool.function?.name), ['write']);
    assert.equal((await readState()).streaming, true);
    withRoleAddition = await json(settings, {revision:saved.revision, changes:{promptAppend:roleAddition}});
    assert.equal(withRoleAddition.values.promptAppend, roleAddition);
    assert.equal(prompt.includes(roleAddition), false);
    await json(compact, {}, 409);
    assert.ok((await json('/api/command', {text:'/compact'})).error);
    assert.equal((await readState()).streaming, true);
  });
  await checkLocalReply(waitForModel('/v1/chat/completions'), () => request(route('/api/prompt'), {headers,
    data:{sessionId, images:[{data:testImage(8), mimeType:'image/png'}], requestId:randomUUID()}}), readState, async body => {
    assert.ok(body.messages.at(-1).content.some(part => part.type === 'image_url'));
    assert.ok(JSON.stringify(body.messages.filter(message => message.role === 'system' || message.role === 'developer')).includes(roleAddition));
  });
  const after = await readState();
  assert.equal(after.assistant.name, changes.name);
  await json('/api/command', {text:'/export any/server/file'}).then(result => assert.ok(result.error));
  const command = await json('/api/command', {text:'/export jsonl'});
  assert.deepEqual(command.download, {sessionId, format:'jsonl'});
  assert.equal((await json('/api/command', {text:'/export'})).download.format, 'html');
  await json('/api/session/rename', {id:sessionId, name:'Delivery / Report'});

  const firstQuestion = after.messages.find(message => message.role === 'user').entryId;
  const fork = await json('/api/fork', {sessionId, entryId:firstQuestion});
  const sibling = {'x-chat-panel':'session-management-second-fork','x-session-id':sessionId};
  await json('/api/state', undefined, 200, sibling);
  const secondFork = await json('/api/fork', {sessionId, entryId:firstQuestion}, 200, sibling);
  const forkRows = (await json('/api/dirs')).dirs.flatMap(workspace => workspace.sessions);
  assert.equal(forkRows.find(row => row.id === fork.sessionId)?.title, 'Delivery / Report' + i18n('branch.nameSuffix'));
  assert.equal(forkRows.find(row => row.id === secondFork.sessionId)?.title, 'Delivery / Report' + i18n('branch.nameSuffixN', {n:2}));
  headers['x-session-id'] = fork.sessionId;
  const forkPrefs = await json(`/api/session-settings?sessionId=${fork.sessionId}`);
  assert.deepEqual(forkPrefs.values, withRoleAddition.values);
  assert.equal((await readState()).messages.length, 0);
  await json('/api/session/archive', {id:sessionId, archived:true});
  const archivedHeaders = {'x-chat-panel':'session-management-archived','x-session-id':sessionId};
  assert.equal((await json('/api/state', undefined, 200, archivedHeaders)).archived, true);
  await json(settings, {revision:saved.revision, changes:{name:'Locked'}}, 403, archivedHeaders);
  await json(compact, {}, 403, archivedHeaders);
  assert.deepEqual((await json('/api/command', {text:'/export jsonl'}, 200, archivedHeaders)).download, command.download);
  for (const format of ['md','json','html','jsonl']) {
    const endpoint = `/api/session-export?sessionId=${sessionId}&format=${format}`;
    const res = await request(route(endpoint), {headers});
    const body = await res.text();
    assert.equal(res.status, 200, body.slice(0, 400));
    const encoded = encodeURIComponent(`Delivery _ Report.${format}`);
    assert.equal(res.headers.get('content-disposition'), `attachment; filename="session-${sessionId}.${format}"; filename*=UTF-8''${encoded}`);
    if (format === 'html') {
      const payload = body.match(/<script id="session-data" type="application\/json">([\w+/=]+)<\/script>/)?.[1];
      assert.ok(payload, 'native HTML embeds its session data');
      const exported = JSON.parse(Buffer.from(payload, 'base64').toString('utf8'));
      assert.ok(exported.entries.some(entry => JSON.stringify(entry.message)?.includes('Download fixture')));
    } else assert.match(body, /Download fixture/);
    if (format === 'md') {
      assert.match(body, /## Session account/);
      assert.equal(body.split(`## ${i18n('chat.userName')}`).length - 1, 2);
    }
    if (format === 'jsonl') assert.equal(JSON.parse(body.split('\n')[0]).type, 'session');
  }
  const pdf = await request(route(`/api/session-export?sessionId=${sessionId}&format=pdf`), {headers});
  assert.equal(pdf.status, 200);
  assert.equal(pdf.headers.get('content-type'), 'application/pdf');
  assert.match(pdf.headers.get('content-disposition'), /^attachment;.+\.pdf/);
  const pdfBody = Buffer.from(await pdf.arrayBuffer());
  assert.match(pdfBody.toString('ascii', 0, 8), /^%PDF-/);
  assert.match(pdfBody.subarray(-16).toString('ascii'), /%%EOF/);
  assert.ok(pdfBody.length < 1024 * 1024, 'the short PDF embeds only glyphs used by the conversation');
  const wrongScope = await request(route(`/api/session-export?sessionId=${sessionId}&format=md`, bId), {headers});
  assert.ok([404,409].includes(wrongScope.status));
  const copied = await json('/api/new', {workspaceId:aId, copyFrom:fork.sessionId});
  headers['x-session-id'] = copied.sessionId;
  const copiedSettings = await json(`/api/session-settings?sessionId=${copied.sessionId}`);
  assert.deepEqual(copiedSettings.values, forkPrefs.values);
  assert.deepEqual((await readState()).messages, []);
  const forkAgain = await json('/api/new', {workspaceId:aId});
  headers['x-session-id'] = forkAgain.sessionId;
  const fresh = await json(`/api/session-settings?sessionId=${forkAgain.sessionId}`);
  assert.equal(fresh.values.name, '');
  assert.equal(fresh.values.prompt, '');
  assert.equal(fresh.values.toolMode, 'inherit');
  assert.ok(!(await json('/api/dirs')).dirs.flatMap(workspace => workspace.sessions).some(row => row.id === copied.sessionId));
  return {sessionId:fork.sessionId, values:forkPrefs.values};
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
    name:'Local compatible provider', baseUrl:provider + '/custom/v1/', api:'openai-completions',
    models:[{ id:'custom-fixture-model', name:'Local test model', input:['text', 'image'], contextWindow:65536, maxTokens:4096 }],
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

  const data = { ...entry, name:'Custom test provider', models:[...entry.models, {id:'custom-second-model', reasoning:true}] };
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
  await requestJson('/api/settings', {data:{defaultThinkingLevel:'high'}});
  await requestJson(defaults, {data:{provider:null,id:null}});
  assert.equal((await requestJson(defaults)).current, null);
  const automatic = JSON.parse(await readFile(join(agent, 'settings.json'), 'utf8'));
  assert.equal(Object.hasOwn(automatic, 'defaultProvider'), false);
  assert.equal(Object.hasOwn(automatic, 'defaultModel'), false);
  assert.equal(automatic.defaultThinkingLevel, 'high');
  await requestJson('/api/settings', {data:{defaultThinkingLevel:null}});
  await requestJson(defaults, {data:original});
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
  const brokenExtension = join(projectExtensions, 'broken-resource-fixture.js');
  const projectSystem = join(workspace, '.pi', 'SYSTEM.md');
  const projectAppend = join(workspace, '.pi', 'APPEND_SYSTEM.md');
  await mkdir(projectExtensions, {recursive:true});
  await writeFile(projectExtension,
    `export default pi => pi.registerCommand("${extension}", {description:"Local test", handler:async () => {}});\n`);
  await writeFile(brokenExtension, 'export default () => { throw new Error("resource diagnostic fixture"); };\n');
  await writeFile(projectSystem, 'Project system source.\n');
  await writeFile(projectAppend, 'Project append source.\n');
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
  const readProject = () => json('/api/workspace/resources', bId, target);
  const postA = (data, status) => json(environment, aId, source, {data}, status);
  const postB = (data, status) => json(environment, bId, target, {data}, status);
  async function postBWhenIdle(data) {
    const deadline = Date.now() + 2_000;
    for (;;) {
      const response = await request(workspaceRequest(environment, bId), {headers:target, data});
      const body = await response.text();
      if (response.status === 409 && JSON.parse(body).error === i18n('settings.error.busy') && Date.now() < deadline) {
        await delay(50);
        continue;
      }
      assert.equal(response.status, 200, body);
      return JSON.parse(body);
    }
  }
  const postProject = (data, status) => json('/api/workspace/resources', bId, target, {data}, status);
  const globalAgent = (data = undefined) => json(environment + '?owner=global', aId, source, {data});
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
  const blocked = (await readProject()).extensions.find(row => row.path === projectExtension);
  assert.equal(blocked.blocked, true);
  assert.equal(blocked.removeId, undefined);
  assert.deepEqual((await readProject()).prompts, {system:null,append:null});
  assert.ok(!(await readProject()).issues.some(issue => issue.path === brokenExtension));
  await postProject(projectToggle, 409);

  await trust(true);
  const aCommands = await commands(aId, source);
  const bCommands = await commands(bId, target);
  assert.ok(aCommands.includes('skill:' + skill));
  assert.equal(aCommands.includes(extension), false);
  assert.ok(bCommands.includes(extension));
  const loaded = await readProject();
  assert.deepEqual(loaded.prompts, {system:projectSystem,append:projectAppend});
  assert.ok(loaded.issues.some(issue => issue.path === brokenExtension && issue.type === 'error' &&
    issue.message.includes('resource diagnostic fixture')));
  const projectPrompt = await json('/api/workspace/project-prompt', bId, target);
  assert.deepEqual(projectPrompt.sources.filter(source => source.type !== 'context').map(source => source.path),
    [projectSystem, projectAppend]);
  await Promise.all([rm(brokenExtension), rm(projectSystem), rm(projectAppend)]);
  const user = (await readA()).skills.find(row => row.name === skill);
  const project = (await readB()).extensions.find(row => row.scope === 'project' && row.path === projectExtension);
  assert.ok(user?.enabled && user.loaded);
  assert.ok(project?.enabled && project.loaded);
  const skillToggle = {kind:'skills',path:user.path,scope:'user',enabled:false};
  assert.equal((await readProject()).skills.find(row => row.path === user.path).preference, null);
  assert.equal((await postProject(skillToggle)).skills.find(row => row.path === user.path).preference, false);
  assert.ok((await commands(aId, source)).includes('skill:' + skill));
  assert.equal((await commands(bId, target)).includes('skill:' + skill), false);
  assert.equal((await globalAgent()).skills.find(row => row.path === user.path).enabled, true);
  assert.equal((await postProject({...skillToggle, enabled:null})).skills.find(row => row.path === user.path).preference, null);
  assert.ok((await commands(bId, target)).includes('skill:' + skill));
  assert.ok((await readProject()).lastLoadedAt > 0);
  assert.equal((await postProject({action:'reload'})).lastLoadedAt > 0, true);
  await postB({...projectToggle,path:join(dir,'outside.ts')}, 404);

  const usingModel = check => checkLocalReply(
    waitForModel('/v1/chat/completions'),
    () => json('/api/prompt', aId, source, {data:{sessionId:session.sessionId,message:'Agent settings fixture',requestId:randomUUID()}}),
    () => json('/api/state', aId, source), check,
  );
  await usingModel(async body => {
    assert.ok(body.tools.some(item => item.function.name === 'read'));
    const queued = await globalAgent(tool);
    assert.ok(queued.pending.keys.includes('defaultTools'));
    assert.equal(queued.tools.find(row => row.name === 'read').enabled, false);
    assert.deepEqual(JSON.parse(await readFile(settingsPath, 'utf8')), native);
    const advancedRoute = '/api/settings/advanced';
    const key = 'retry.provider.maxRetries';
    const initial = await json(advancedRoute, aId, source);
    const first = await json(advancedRoute, aId, source, {data:{patch:{[key]:1}, base:{[key]:initial.values[key]}}});
    const next = await json(advancedRoute, aId, source, {data:{patch:{[key]:2}, base:{[key]:first.values[key]}}});
    assert.ok(next.pending.keys.includes(key));
    assert.equal((await json(advancedRoute, aId, source)).values[key], 2);
    assert.deepEqual(JSON.parse(await readFile(settingsPath, 'utf8')), native);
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
  const saved = JSON.parse(await readFile(settingsPath, 'utf8'));
  assert.deepEqual(saved, {...native, defaultTools:['-read'], retry:{provider:{maxRetries:2}}});
  const raw = await globalAgent({action:'tool-entries',base:['-read'],value:['-read','+fixture-tool']});
  assert.deepEqual(raw.toolEntries, ['-read','+fixture-tool']);
  await globalAgent({action:'tool-entries',base:raw.toolEntries,value:['-read']});
  const prefs = JSON.parse(await readFile(join(dir, 'config', 'pi-resources.json'), 'utf8'));
  assert.equal(prefs.global.skills[user.path], false);
  assert.deepEqual(prefs.workspaces[bId], {trust:true, extensions:{[project.path]:false}, skills:{}});
  assert.equal(prefs.workspaces[aId], undefined);

  const projectConfig = join(workspace, '.pi', 'settings.json');
  const packageSource = 'git:https://example.invalid/fixtures/managed.git';
  const installed = join(workspace, '.pi', 'git', 'example.invalid', 'fixtures', 'managed');
  await mkdir(installed, {recursive:true});
  await writeFile(projectConfig, JSON.stringify({packages:[packageSource], compaction:{enabled:false}}));
  const advanced = await json('/api/settings/advanced', bId, target);
  assert.equal(advanced.projectValues['compaction.enabled'], false);
  const metadata = await readProject();
  assert.deepEqual(metadata.effective.find(item => item.key === 'compaction.enabled'),
    {key:'compaction.enabled', value:false, source:'project'});
  assert.equal(metadata.effective.find(item => item.key === 'retry.provider.maxRetries').source, 'user');
  assert.equal((await readB()).packages.find(item => item.source === packageSource).uninstall, true);
  const removal = {action:'remove-package',scope:'project',source:packageSource,uninstall:true};
  await json(environment, bId, source, {data:removal}, 409);
  assert.equal((await postB({...removal,uninstall:false}, 409)).error, i18n('settings.error.conflict'));
  assert.equal((await postBWhenIdle(removal)).ok, true);
  assert.equal(existsSync(installed), false);
  assert.deepEqual(JSON.parse(await readFile(projectConfig, 'utf8')), {packages:[], compaction:{enabled:false}});
  await rm(projectConfig);
  assert.ok(project.removeId);
  const moved = await postBWhenIdle({action:'backup-resource',id:project.removeId});
  assert.equal(existsSync(projectExtension), false);
  assert.match(await readFile(moved.backup, 'utf8'), new RegExp(extension));
  assert.equal((await readB()).extensions.some(row => row.path === projectExtension), false);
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
  const systemText = 'GlobalSystemPromptFixtureRule';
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
  const systemRoute = '/api/settings/system-prompt';
  t.after(async () => {
    await request('/api/settings', {data:{readParentAgents:values.readParentAgents}});
    const prompt = await (await request(systemRoute)).json();
    if (prompt.exists) await request(systemRoute, {data:{action:'reset', revision:prompt.revision}});
  });
  await expectJson(editor, {}, 404);
  const state = await expectJson(statePath);
  await expectJson(workspaceRequest('/api/state', aId), {headers:other});
  await expectJson(editor, {headers:other}, 409);
  await expectJson('/api/workspace/project-prompt', {}, 404);
  const original = await expectJson(editor);
  assert.equal(original.content, '');
  assert.equal(original.sources.find(source => source.path === projectFile).content, 'Initial project fixture rule');

  const update = {action:'save', revision:original.revision, content:projectText};
  await expectJson(editor, {data:update, csrf:false}, 403);
  await expectJson(editor, {data:{...update, path:parentFile}}, 400);
  await writeFile(projectFile, 'External editor update');
  const latest = await expectJson(editor);
  assert.equal(latest.sources.find(source => source.path === projectFile).content, 'External editor update');
  const saved = await expectJson(editor, {data:{...update,revision:latest.revision}});
  assert.equal(saved.content, projectText);
  await expectJson(editor, {data:update}, 409);
  assert.equal(await readFile(projectFile, 'utf8'), 'External editor update');
  assert.equal(existsSync(join(workspace, 'AGENTS.md')), false);

  await expectJson('/api/settings', {data:{readParentAgents:false}});
  assert.deepEqual(await expectJson(preferences), {
    readParentAgents:false, readParentAgentsDefault:false, readParentAgentsOverride:null,
  });
  assert.equal((await expectJson(editor)).sources.find(item => item.path === parentFile).enabled, false);
  await expectJson(preferences, {data:{readParentAgents:'on'}}, 400);
  await expectJson(preferences, {data:{readParentAgents:true},headers:other}, 409);
  await expectJson(preferences, {data:{readParentAgents:true}});
  assert.equal((await expectJson(editor)).sources.some(item => item.path === parentFile && item.scope === 'parent'), true);

  async function checkReply(parentIncluded, systemIncluded) {
    await checkLocalReply(waitForModel('/v1/chat/completions'),
      () => request(workspaceRequest('/api/prompt', workspaceId), {
        headers, data:{sessionId:state.sessionId, requestId:randomUUID(), message:'Check saved project instructions'},
      }),
      () => expectJson(statePath),
      body => {
        const messages = JSON.stringify(body.messages);
        assert.ok(messages.includes(projectText));
        assert.equal(messages.includes(parentText), parentIncluded);
        assert.equal(messages.includes(systemText), systemIncluded);
      });
  }
  const system = await expectJson(systemRoute);
  const installedSystem = await expectJson(systemRoute, {data:{action:'save', revision:system.revision, content:systemText}});
  await checkReply(true, true);
  await expectJson(systemRoute, {data:{action:'reset', revision:installedSystem.revision}});
  await expectJson(preferences, {data:{readParentAgents:null}});
  assert.deepEqual(await expectJson(preferences), {
    readParentAgents:false, readParentAgentsDefault:false, readParentAgentsOverride:null,
  });
  await checkReply(false, false);
  const reset = {action:'reset', revision:(await expectJson(editor)).revision};
  await writeFile(projectFile, 'External replacement before reset');
  const cleared = await expectJson(editor, {data:reset});
  assert.equal(cleared.exists, false);
  assert.equal(await readFile(projectFile, 'utf8'), 'External replacement before reset');
  assert.equal(await readFile(parentFile, 'utf8'), parentText);
  assert.equal((await expectJson(statePath)).sessionId, state.sessionId);
}

const workspaceIdPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

async function checkSessionQueue(request, {aId, waitForModel}) {
  const phone = {'x-chat-panel':'queue-phone'};
  const desktop = {'x-chat-panel':'queue-desktop'};
  async function json(path, headers, data) {
    const response = await request(workspaceRequest(path, aId), {headers, data});
    const result = await response.json();
    assert.equal(response.status, 200, JSON.stringify(result));
    return result;
  }
  async function waitState(predicate) {
    const until = Date.now() + 5000;
    do {
      const state = await json('/api/state', phone);
      if (predicate(state)) return state;
      await delay(20);
    } while (Date.now() < until);
    assert.fail('Expected the queued conversation to reach the requested state.');
  }
  await json('/api/state', desktop);
  const {sessionId} = await json('/api/new', desktop, {workspaceId:aId});
  for (const headers of [desktop, phone]) headers['x-session-id'] = sessionId;
  await json('/api/state', phone);
  const first = waitForModel('/v1/chat/completions');
  try {
    await json('/api/prompt', desktop, {sessionId, requestId:randomUUID(), message:'First queue run'});
    await Promise.race([first.request, delay(5000, null, {ref:false}).then(() => assert.fail('First queue run did not start'))]);
    const {runId} = await json('/api/state', desktop);
    const one = {queue:true, sessionId, runId, requestId:randomUUID(), message:'Queued first with image',
      images:[{data:testImage(8), mimeType:'image/png'}]};
    assert.equal((await json('/api/prompt', phone, one)).status, 'queued');
    assert.equal((await json('/api/prompt', phone, one)).queue.count, 1);
    assert.equal((await json('/api/prompt', desktop, {queue:true, sessionId, runId,
      requestId:randomUUID(), message:'Queued second'})).queue.count, 2);
    await json('/api/abort', {...desktop, 'x-run-id':runId}, {});
    const state = await waitState(state => !state.streaming && state.queue.paused);
    assert.equal(state.queue.count, 2);
    assert.equal(state.promptDeliveries.filter(item => item.status === 'queued').length, 2);
  } finally { first.finish(); }
  const settingsPath = '/api/session-settings?sessionId=' + sessionId;
  const {revision} = await json(settingsPath, phone);
  await json(settingsPath, phone, {revision, changes:{promptAppend:'Use this new role when queued messages begin'}});
  const next = waitForModel('/v1/chat/completions');
  try {
    assert.equal((await json('/api/queue/resume', phone, {sessionId})).queue.paused, false);
    const body = await Promise.race([next.request, delay(5000, null, {ref:false}).then(() => assert.fail('Queue did not resume'))]);
    assert.match(JSON.stringify(body.messages), /Use this new role when queued messages begin/);
    assert.match(JSON.stringify(body.messages.at(-1)), /Queued first with image/);
    assert.ok(body.messages.at(-1).content.some(part => part.type === 'image_url'));
  } finally { next.finish(); }
  const finished = await waitState(state => !state.streaming && !state.queue.count &&
    state.messages.some(message => message.role === 'user' && JSON.stringify(message.content).includes('Queued second')));
  assert.deepEqual(finished.messages.filter(message => message.role === 'user')
    .map(message => JSON.stringify(message.content).match(/First queue run|Queued first with image|Queued second/)?.[0]),
    ['First queue run', 'Queued first with image', 'Queued second']);
  const stale = await json('/api/prompt', desktop, {
    sessionId, queue:true, requestId:randomUUID(), message:'Stale queue target',
    serverEpoch:finished.serverEpoch, branchLeafId:finished.messages[0].entryId,
  });
  const blocked = await waitState(state => state.queue.blockedId === stale.requestId);
  assert.equal(blocked.queue.paused, true);
  const cleared = await json('/api/queue/discard-blocked', phone, {sessionId, requestId:stale.requestId});
  assert.equal(cleared.queue.count, 0);
  const clearedDesktop = await json('/api/state', desktop);
  assert.equal(clearedDesktop.queue.count, 0);
  assert.equal(clearedDesktop.promptDeliveries.find(receipt => receipt.requestId === stale.requestId)?.status, 'handled');

  const anchor = clearedDesktop.treeLeafId;
  const busy = waitForModel('/v1/chat/completions');
  try {
    const answer = clearedDesktop.messages.find(message => message.role === 'assistant' && message.entryId);
    assert.ok(answer);
    await json('/api/retry', desktop, {sessionId, entryId:answer.entryId, requestId:randomUUID(),
      leafId:anchor, serverEpoch:clearedDesktop.serverEpoch});
    await Promise.race([busy.request, delay(5000, null, {ref:false}).then(() => assert.fail('Regeneration did not start'))]);
    const {runId, serverEpoch} = await json('/api/state', desktop);
    for (const [index, headers] of [desktop, phone].entries()) {
      const queued = await json('/api/prompt', headers, {sessionId, queue:true, runId, serverEpoch,
        branchLeafId:anchor, requestId:randomUUID(), message:`Preview queued ${index + 1}`});
      assert.equal(queued.queue.count, index + 1);
    }
  } finally { busy.finish(); }
  const continued = await waitState(state => !state.streaming && !state.queue.count);
  assert.deepEqual(continued.messages.filter(message => message.role === 'user').slice(-3)
    .map(message => JSON.stringify(message.content).match(/Queued second|Preview queued [12]/)?.[0]),
    ['Queued second', 'Preview queued 1', 'Preview queued 2']);
}

async function checkTreeRoutes(request, {aId, bId, waitForModel}) {
  const panel = 'tree-regeneration';
  const headers = {'x-chat-panel':panel};
  const url = (path, id = bId) => workspaceRequest(path, id);
  async function json(path, data, status = 200, scope = headers) {
    const response = await request(url(path), {headers:scope, data});
    const value = await response.json();
    assert.equal(response.status, status, JSON.stringify(value));
    return value;
  }
  const state = () => json('/api/state');
  await state();
  const {sessionId} = await json('/api/new', {workspaceId:bId});
  headers['x-session-id'] = sessionId;
  const prompt = 'Regeneration fixture';
  const modelInput = body => body.messages.findLast(message => message.role === 'user').content;
  const materials = [{type:'text', text:prompt}];
  await checkLocalReply(waitForModel('/v1/chat/completions'),
    () => request(url('/api/prompt'), {headers, data:{sessionId, message:prompt}}), state,
    body => assert.deepEqual(modelInput(body), materials));

  const written = await state();
  const answer = written.messages.at(-1).entryId;
  const treeUrl = `/api/tree?sessionId=${sessionId}`;
  const watched = {'x-chat-panel':'tree-regeneration-other-tab','x-session-id':sessionId};
  await json('/api/state', undefined, 200, watched);
  const original = await json(treeUrl);
  assert.equal(original.currentId, answer);
  const retry = {sessionId, serverEpoch:original.serverEpoch, leafId:original.leafId, entryId:answer, requestId:randomUUID()};
  await json('/api/retry', {...retry, serverEpoch:'expired-process'}, 409);
  assert.equal((await request(url('/api/retry', aId), {headers, data:retry})).status, 409);

  const stream = await request(url(`/api/events?panel=${watched['x-chat-panel']}`));
  assert.equal(stream.status, 200);
  const reader = stream.body.getReader();
  try {
    await checkLocalReply(waitForModel('/v1/chat/completions'),
      () => request(url('/api/retry'), {headers, data:retry}), state, async body => {
        assert.equal(body.messages.filter(message => message.role === 'user').length, 1);
        assert.deepEqual(modelInput(body), materials);
        const now = await state();
        assert.ok(now.streaming && now.runId);
        const same = await json('/api/retry', retry);
        assert.equal(same.ok, true);
        await json('/api/tree', {...retry, leafId:now.treeLeafId}, 409, watched);
      });
    const decoder = new TextDecoder();
    const events = [];
    let buffer = '';
    while (!events.some(event => event.kind === 'done')) {
      const chunk = await reader.read();
      assert.equal(chunk.done, false);
      buffer += decoder.decode(chunk.value, {stream:true});
      let frame;
      while ((frame = buffer.indexOf('\n\n')) >= 0) {
        const line = buffer.slice(0, frame);
        buffer = buffer.slice(frame + 2);
        if (line.startsWith('data: ')) events.push(JSON.parse(line.slice(6)));
      }
    }
    assert.ok(events.some(event => event.kind === 'reset' && event.reason === 'tree-navigation'));
    assert.ok(events.some(event => event.kind === 'streaming' && event.runId));
    assert.equal(events.filter(event => event.kind === 'user').length, 1);
  } finally { await reader.cancel(); }

  const fresh = await json(treeUrl);
  assert.notEqual(fresh.currentId, answer);
  assert.ok(fresh.nodes.some(node => node.id === answer && !node.active));
  const preview = await json(`/api/state?sessionId=${sessionId}&entryId=${answer}&rounds=4`);
  assert.equal(preview.preview, true);
  assert.equal(preview.messages.at(-1).entryId, answer);
  assert.equal((await state()).messages.at(-1).entryId, fresh.currentId);
  assert.equal((await json('/api/state', undefined, 200, watched)).messages.at(-1).entryId, fresh.currentId);
  await json('/api/tree', {...retry, leafId:fresh.leafId}, 200, watched);
  const returned = await state();
  assert.equal(returned.sessionId, sessionId);
  assert.equal(returned.messages.at(-1).entryId, answer);
  assert.equal(returned.model, written.model);
  assert.equal(returned.thinkingLevel, written.thinkingLevel);

  const alternate = await json(`/api/state?sessionId=${sessionId}&entryId=${fresh.currentId}&rounds=4`);
  const branchPrompt = {sessionId, branchLeafId:alternate.viewLeafId, serverEpoch:written.serverEpoch,
    message:'Continue from the preview', requestId:randomUUID()};
  await json('/api/prompt', {...branchPrompt, serverEpoch:'expired-process'}, 409);
  await checkLocalReply(waitForModel('/v1/chat/completions'),
    () => request(url('/api/prompt'), {headers, data:branchPrompt}), state,
    body => assert.deepEqual(modelInput(body), [{type:'text', text:branchPrompt.message}]));
  const branchState = await state();
  assert.ok(branchState.messages.some(message => message.entryId === fresh.currentId));
  assert.ok(!branchState.messages.some(message => message.entryId === answer));
  const stale = await json('/api/prompt', {...branchPrompt, requestId:randomUUID()}, 409);
  assert.equal(stale.rejected, true);
  const oldPath = await json(`/api/state?sessionId=${sessionId}&entryId=${answer}&rounds=4`);
  const forked = await json('/api/fork', {sessionId, entryId:answer, viewLeafId:oldPath.viewLeafId, serverEpoch:oldPath.serverEpoch});
  const forkState = await json('/api/state', undefined, 200, {...headers, 'x-session-id':forked.sessionId});
  assert.ok(forkState.messages.some(message => message.entryId === answer));
  const unchanged = await json('/api/state', undefined, 200, watched);
  assert.equal(unchanged.treeLeafId, branchState.treeLeafId);
}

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
  const inactive = await json(search + 'stale%20branch');
  assert.equal(inactive.messages.length, 6);
  assert.ok(inactive.messages.every(row => row.workspaceId === bId && row.entryId === 'unused' && row.snippet === 'stale branch'));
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

async function checkWorkspaceTabs(t, chromium, origin, a, aId, b, {provider, request, waitForModel}) {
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
    return page.getByRole('dialog', {name:i18n('workspace.settings'), exact:true});
  };
  const openWorkspace = async (page, dir) => {
    const picker = await openWorkspacePicker(page);
    await picker.getByRole('textbox', {name:i18n('workspace.pathLabel')}).fill(dir);
    const [other, response] = await Promise.all([
      context.waitForEvent('page'),
      page.waitForResponse(res => new URL(res.url()).pathname === '/api/dirs/add' && res.ok()),
      page.getByRole('button', {name:i18n('common.open'), exact:true}).click(),
    ]);
    return {other, workspaceId:(await response.json()).workspaceId};
  };
  const ready = async (page, dir, workspaceId) => {
    await page.bringToFront();
    await page.waitForFunction(({dir, workspaceId}) => {
      const url = new URL(location.href);
      return (url.searchParams.get('workspace') === workspaceId || url.pathname === '/' + workspaceId + '/' + window.chatSessionId) &&
        !!window.chatSessionId && document.querySelector('#workspace-info .dir-path')?.title === dir && !document.querySelector('#send').disabled;
    }, {dir,workspaceId});
    assert.ok(!decodeURIComponent(page.url()).includes(dir));
    return page.evaluate(() => window.chatSessionId);
  };
  const send = async (page, text, workspace, sessionId) => {
    await page.bringToFront();
    assert.equal(await input(page).inputValue(), text);
    const replies = await page.locator('.msg.assistant').count();
    const [response] = await Promise.all([
      page.waitForResponse(res => new URL(res.url()).pathname === '/api/prompt' && res.request().method() === 'POST'),
      page.locator('#send').click(),
    ]);
    assert.equal(response.status(), 200, await response.text());
    assert.equal(new URL(response.url()).searchParams.get('workspace'), workspace);
    assert.deepEqual(response.request().postDataJSON().sessionId, sessionId);
    await page.waitForFunction(count => document.querySelectorAll('.msg.assistant').length > count, replies);
    await page.locator('.assistant .part').getByText('OK', {exact:true}).last().waitFor();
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
  await t.test('long chat navigation updates live and a preview can create an independent fork', async () => {
    const page = await context.newPage({viewport:{width:1000, height:640}});
    try {
      await page.goto(origin + workspaceRequest('/?new=1', aId));
      const id = await ready(page, a, aId);
      const question = 'Long chat navigation fixture. '.repeat(130).trim();
      await input(page).fill(question);
      await send(page, question, aId, id);
      const navigator = page.locator('.history-navigator');
      assert.equal(await navigator.isVisible(), false);
      const followUp = 'Second navigation question.';
      await input(page).fill(followUp);
      await send(page, followUp, aId, id);
      await navigator.getByRole('button', {name:i18n('history.questions', {count:2})}).waitFor({state:'visible'});
      await page.locator('#treePreviewToggle').click();
      await page.locator('.tree-message').first().click();
      await page.locator('body.tree-browsing').waitFor();
      const [res] = await Promise.all([
        page.waitForResponse(response => new URL(response.url()).pathname === '/api/fork'),
        page.locator('.msg.user .fork').first().click(),
      ]);
      assert.equal(res.status(), 200, await res.text());
      const fork = await res.json();
      assert.notEqual(fork.sessionId, id);
      await page.waitForFunction(value => window.chatSessionId === value, fork.sessionId);
      assert.equal(await input(page).inputValue(), question);
      const row = page.locator(`.sess[data-session-id="${fork.sessionId}"] .session-title`);
      await row.waitFor({state:'attached'});
      assert.ok((await row.textContent()).endsWith(i18n('branch.nameSuffix')));
    } finally { await page.close(); }
  });
  await t.test('two browsers recover a blocked queue and send a file-only message once', async () => {
    const desktop = await context.newPage();
    const mobile = await engine.newContext({storageState:await context.storageState(), viewport:{width:390, height:760},
      isMobile:true, hasTouch:true, reducedMotion:'reduce'});
    mobile.setDefaultTimeout(10000);
    const phone = await mobile.newPage();
    const path = name => workspaceRequest(name, aId);
    const waitForQueue = (page, count, paused) => page.locator('#queueDisplay')
      .getByText(i18n(paused ? 'chat.queuePaused' : 'chat.queueCount', {count})).waitFor();
    const nextModelRequest = waiting => Promise.race([waiting.request, delay(8000, null, {ref:false})
      .then(() => assert.fail('The queue test did not reach the model'))]);
    try {
      await desktop.goto(origin + path('/?new=1'));
      const id = await ready(desktop, a, aId);
      await input(desktop).fill('Queue setup');
      await send(desktop, 'Queue setup', aId, id);
      const link = origin + '/' + aId + '/' + id;
      await phone.goto(link);
      assert.equal(await ready(phone, a, aId), id);
      const headers = {'x-chat-panel':'queue-browser-fixture','x-session-id':id};
      const pausedModel = waitForModel('/v1/chat/completions');
      try {
        await desktop.bringToFront();
        await input(desktop).fill('Keep running while arranging the queue');
        await desktop.locator('#send').click();
        await nextModelRequest(pausedModel);
        const stateResponse = await request(path('/api/state'), {headers});
        assert.equal(stateResponse.status, 200);
        const state = await stateResponse.json();
        const stale = await request(path('/api/prompt'), {headers, data:{
          sessionId:id, queue:true, requestId:randomUUID(), runId:state.runId, serverEpoch:state.serverEpoch,
          branchLeafId:state.messages[0].entryId, message:'This stale request must never run',
        }});
        assert.equal((await stale.json()).status, 'queued');

        await phone.bringToFront();
        await waitForQueue(phone, 1, false);
        const [picker] = await Promise.all([phone.waitForEvent('filechooser'), phone.locator('#pickFile').tap()]);
        const upload = phone.waitForResponse(res => new URL(res.url()).pathname === '/api/upload');
        await picker.setFiles({name:'queued-file.txt', mimeType:'text/plain', buffer:Buffer.from('queue fixture')});
        const uploaded = await upload;
        assert.equal(uploaded.status(), 200, await uploaded.text());
        await phone.locator('#atts').getByRole('status').waitFor({state:'hidden'});
        assert.equal(await input(phone).inputValue(), '');
        await phone.getByRole('button', {name:i18n('chat.queueSend'), exact:true}).click();
        await waitForQueue(phone, 2, false);
        await waitForQueue(desktop, 2, false);
        await desktop.bringToFront();
        await desktop.locator('#stopReply').click();
        await waitForQueue(phone, 2, true);
        await desktop.locator('#stopReply').waitFor({state:'hidden'});
      } finally { pausedModel.finish(); }

      await phone.reload();
      assert.equal(await ready(phone, a, aId), id);
      await waitForQueue(phone, 2, true);
      await phone.locator('#resumeQueue').click();
      await desktop.locator('#discardBlockedQueueItem').waitFor({state:'visible'});
      const discard = phone.locator('#discardBlockedQueueItem');
      const confirm = phone.getByRole('dialog', {name:i18n('chat.discardBlockedQueueItem')});
      await discard.click();
      await confirm.getByRole('button', {name:i18n('ui.cancel'), exact:true}).click();
      await waitForQueue(phone, 2, true);
      await discard.click();
      await confirm.getByRole('button', {name:i18n('chat.remove'), exact:true}).click();
      await waitForQueue(desktop, 1, true);
      await waitForQueue(phone, 1, true);

      const next = waitForModel('/v1/chat/completions');
      try {
        await phone.locator('#resumeQueue').click();
        const call = await nextModelRequest(next);
        assert.match(JSON.stringify(call.messages.at(-1)), /queued-file\.txt/);
      } finally { next.finish(); }
      for (const page of [desktop, phone]) {
        await page.locator('#queueDisplay').waitFor({state:'hidden'});
        const message = page.locator('.msg.user').filter({hasText:'queued-file.txt'});
        await message.waitFor();
        assert.equal(await message.count(), 1);
        assert.equal(await page.locator('.msg.user').filter({hasText:'This stale request must never run'}).count(), 0);
      }
    } finally { await Promise.all([desktop.close(), mobile.close()]); }
  });
  await t.test('display and input preferences update already-open browsers without reloading', async () => {
    const observer = await context.newPage();
    const openAppearance = async page => {
      await page.locator('#settings').click();
      const pane = page.getByRole('dialog', {name:i18n('settings.title'), exact:true});
      await pane.getByRole('button', {name:i18n('settings.page.general'), exact:true}).click();
      return pane;
    };
    try {
      await observer.goto(origin + workspaceRequest('/', aId));
      await ready(observer, a, aId);
      const observed = await openAppearance(observer);
      const source = await openAppearance(left);
      const thinking = source.getByRole('switch', {name:i18n('settings.showThinking.label'), exact:true});
      await thinking.uncheck();
      await observer.locator('html[data-show-thinking="false"]').waitFor();
      assert.equal(await observed.getByRole('switch', {name:i18n('settings.showThinking.label'), exact:true}).isChecked(), false);
      const size = source.locator('[data-setting-key="textSize"] button').first();
      await size.click();
      await left.getByRole('option', {name:i18n('settings.large'), exact:true}).click();
      await observer.locator('html[data-text-size="large"]').waitFor();
      await size.click();
      await left.getByRole('option', {name:i18n('settings.standard'), exact:true}).click();
      await observer.locator('html[data-text-size="standard"]').waitFor();
      await thinking.check();
      await observer.locator('html[data-show-thinking="true"]').waitFor();
      await source.getByRole('button', {name:i18n('ui.close'), exact:true}).click();
    } finally { await observer.close(); }
  });
  await t.test('project resources create and clear an override with the instance value retained', async () => {
    const dialog = await openWorkspaceSettings(left);
    await dialog.getByRole('button', {name:i18n('resources.category'), exact:true}).click();
    const row = dialog.locator('.agent-setting-row').filter({hasText:agentFixtureSkill});
    const enable = row.getByRole('button', {name:i18n('resources.enable') + ' ' + agentFixtureSkill, exact:true});
    const disable = row.getByRole('button', {name:i18n('resources.disable') + ' ' + agentFixtureSkill, exact:true});
    await enable.waitFor();
    assert.equal(await disable.count(), 0);
    const [changed] = await Promise.all([
      left.waitForResponse(res => new URL(res.url()).pathname === '/api/workspace/resources' && res.request().method() === 'POST'),
      enable.click(),
    ]);
    assert.equal(changed.status(), 200, await changed.text());
    assert.equal((await changed.json()).skills.find(item => item.name === agentFixtureSkill).preference, true);
    await disable.waitFor();
    const [restored] = await Promise.all([
      left.waitForResponse(res => new URL(res.url()).pathname === '/api/workspace/resources' && res.request().method() === 'POST'),
      row.getByRole('button', {name:i18n('resources.restoreInheritance'), exact:true}).click(),
    ]);
    assert.equal(restored.status(), 200, await restored.text());
    assert.deepEqual((await restored.json()).skills.filter(item => item.name === agentFixtureSkill)
      .map(({enabled, preference}) => ({enabled, preference})), [{enabled:false, preference:null}]);
    await enable.waitFor();
    await dialog.getByRole('button', {name:i18n('ui.close'), exact:true}).click();
  });
  await t.test('global settings search indexes live controls and focuses desktop and mobile fields', async () => {
    const memoryRoute = /\/api\/settings\/memory-limit(?:\?|$)/;
    await left.route(memoryRoute, route => route.fulfill({json:{available:true, limitMiB:256, activeMiB:256, minMiB:128, maxMiB:8192}}));
    const requests = [];
    const record = request => {
      const path = new URL(request.url()).pathname;
      if (path.startsWith('/api/settings') || path.startsWith('/api/workspace')) requests.push([path, request.method()]);
    };
    left.on('request', record);
    const viewport = left.viewportSize();
    const dialog = left.getByRole('dialog', {name:i18n('search.label'), exact:true});
    const box = dialog.getByRole('combobox');
    const option = label => dialog.getByRole('option').filter({hasText:label});
    const system = left.getByRole('dialog', {name:i18n('settings.title'), exact:true});
    const project = left.getByRole('dialog', {name:i18n('workspace.settings'), exact:true});
    const assertFocused = async (selector) => {
      await left.waitForFunction(value => !!document.activeElement?.closest(value), selector);
    };
    try {
      await left.keyboard.press('Control+k');
      await box.fill('/bin/zsh');
      await option(i18n('settings.shellPath.label')).waitFor();
      await box.fill('retry.provider.maxRetries');
      await option(i18n('settings.retry.provider.maxRetries.label')).waitFor();
      assert.equal(requests.filter(([path]) => path === '/api/settings/advanced').length, 1);
      assert.equal(requests.filter(([path]) => path === '/api/settings/agent').length, 1);
      assert.equal(requests.filter(([path]) => path === '/api/workspace/resources').length, 1);
      await box.press('ArrowDown');
      await box.press('Enter');
      await assertFocused('[data-setting-key="retry.provider.maxRetries"] input:focus');
      await system.getByRole('button', {name:i18n('ui.close'), exact:true}).click();

      await left.setViewportSize({width:390, height:760});
      await left.locator('#globalSearch').click();
      await box.fill(i18n('memoryLimit.configured'));
      await option(i18n('memoryLimit.title')).click();
      await assertFocused('[data-setting-key="memoryLimitMiB"] input:focus');
      assert.equal(await system.locator('.settings-layout').evaluate(layout => layout.classList.contains('settings-detail')), true);
      await system.getByRole('button', {name:i18n('ui.close'), exact:true}).click();

      await left.locator('#globalSearch').click();
      await box.fill('AGENTS.md');
      await option(i18n('prompt.projectContent')).click();
      await assertFocused('.workspace-settings-dialog [data-setting-key="AGENTS.md"] textarea:focus');
      await project.getByRole('button', {name:i18n('ui.close'), exact:true}).click();
      assert.deepEqual(requests.filter(([,method]) => method !== 'GET'), []);
    } finally {
      left.off('request', record);
      await left.unroute(memoryRoute);
      await left.setViewportSize(viewport);
      if (await dialog.isVisible()) await box.press('Escape');
      if (await system.isVisible()) await system.getByRole('button', {name:i18n('ui.close'), exact:true}).click();
      if (await project.isVisible()) await project.getByRole('button', {name:i18n('ui.close'), exact:true}).click();
    }
  });
  await t.test('the workspace picker hides a history row in the current page only', async () => {
    const name = 'Picker history fixture';
    const directory = join(a, name);
    const file = join(directory, 'keep.txt');
    await mkdir(directory);
    await writeFile(file, 'Keep');
    const {other, workspaceId} = await openWorkspace(left, directory);
    await ready(other, directory, workspaceId);
    await other.close();
    await left.bringToFront();
    const dirsRoute = /\/api\/dirs(?:\?|$)/;
    const suggestion = 'Unregistered history suggestion';
    const suggest = async route => {
      const response = await route.fetch();
      const result = await response.json();
      const paths = [suggestion, 'Suggestion two', 'Suggestion three', 'Suggestion four'].map(name => join(a, name));
      await route.fulfill({response, json:{...result, suggestions:[...(result.suggestions ?? []), ...paths]}});
    };
    await left.route(dirsRoute, suggest);
    await left.reload();
    await ready(left, a, aId);
    const preview = await openWorkspacePicker(left);
    const rows = preview.locator('.workspace-picker-row');
    await rows.first().waitFor();
    assert.equal(await rows.count(), 4);
    const expand = preview.locator('button.workspace-picker-more');
    const expandLabel = await expand.textContent();
    await expand.click();
    const expandedCount = await rows.count();
    assert.ok(expandedCount > 4);
    assert.equal(expandLabel, i18n('workspace.expandAllCount', {n:expandedCount}));
    await preview.getByRole('button', {name:i18n('workspace.collapseHistory'), exact:true}).click();
    assert.equal(await rows.count(), 4);
    const filter = picker => picker.getByRole('searchbox', {name:i18n('workspace.searchLabel')});
    const hide = async (picker, value) => {
      await filter(picker).fill(value);
      await picker.locator('.workspace-picker-row').filter({hasText:value}).getByRole('button', {name:i18n('workspace.hide'), exact:true}).click();
      const confirm = left.getByRole('dialog', {name:i18n('workspace.hide'), exact:true});
      await confirm.getByRole('button', {name:i18n('workspace.hide'), exact:true}).click();
      await picker.getByText(i18n('workspace.noMatch'), {exact:true}).waitFor();
    };
    await hide(preview, suggestion);
    await left.unroute(dirsRoute, suggest);
    const openHistory = async page => {
      const picker = await openWorkspacePicker(page);
      await filter(picker).fill(name);
      return picker;
    };
    const removed = [];
    const record = request => { if (new URL(request.url()).pathname === '/api/dirs/remove') removed.push(request.method()); };
    left.on('request', record);
    await hide(preview, name);
    assert.deepEqual(removed, []);
    left.off('request', record);
    assert.equal(await readFile(file, 'utf8'), 'Keep');
    await preview.getByRole('button', {name:i18n('ui.close'), exact:true}).click();
    const again = await openHistory(left);
    await again.getByText(i18n('workspace.noMatch'), {exact:true}).waitFor();
    const second = await context.newPage();
    try {
      await second.goto(origin + workspaceRequest('/', aId));
      await ready(second, a, aId);
      await (await openHistory(second)).getByText(name, {exact:true}).waitFor();
    } finally { await second.close(); }
    await left.reload();
    await ready(left, a, aId);
    await left.locator('body:not(.app-booting)').waitFor();
    const entered = Promise.withResolvers(), release = Promise.withResolvers();
    await left.route(dirsRoute, async route => {
      entered.resolve();
      await release.promise;
      await route.continue().catch(() => {});
    }, {times:1});
    try {
      const reloaded = await openHistory(left);
      await entered.promise;
      const refreshed = await request('/api/dirs/star', {data:{workspaceId, starred:false}});
      assert.equal(refreshed.status, 200);
      await reloaded.getByText(name, {exact:true}).waitFor().catch(async error => {
        assert.fail(`${error.message}\nPicker contents: ${await reloaded.innerText()}`);
      });
      await reloaded.getByRole('button', {name:i18n('ui.close'), exact:true}).click();
    } finally { release.resolve(); }
  });
  await t.test('a new phone conversation can save its assistant identity and download its transcript', async () => {
    const phone = await context.newPage();
    try {
      await phone.setViewportSize({width:360, height:760});
      await phone.goto(origin + workspaceRequest('/', aId));
      const previous = await ready(phone, a, aId);
      await phone.locator('#nav').click();
      await phone.locator('#newChat').click();
      await phone.waitForFunction(id => window.chatSessionId && window.chatSessionId !== id, previous);
      const id = await ready(phone, a, aId);
      const row = phone.locator('.session-row').filter({has:phone.locator(`.sess[data-session-id="${id}"]`)});
      const openActions = async () => {
        if (!await row.locator('.session-more').isVisible()) await phone.locator('#nav').click();
        await row.locator('.session-more').click();
      };
      await openActions();
      await row.getByRole('button', {name:i18n('session.settings'), exact:true}).click();
      const settings = phone.getByRole('dialog', {name:i18n('session.settings')});
      const nav = settings.getByRole('navigation', {name:i18n('settings.categories'), exact:true});
      assert.deepEqual(await nav.getByRole('button').allTextContents(),
        [i18n('session.identity'),i18n('session.modelSection'),i18n('session.tools'),i18n('session.promptSection')]);
      assert.deepEqual(await settings.locator('.sheet-foot button:visible').allTextContents(), [i18n('ui.cancel')]);
      await nav.getByRole('button', {name:i18n('session.identity'), exact:true}).click();
      await settings.getByRole('textbox', {name:i18n('session.assistantName')}).fill('Phone assistant');
      const warnsOnUnload = () => phone.evaluate(() => !window.dispatchEvent(new Event('beforeunload', {cancelable:true})));
      assert.equal(await warnsOnUnload(), true);
      await settings.locator('input[type=file]').setInputFiles({name:'avatar.png', mimeType:'image/png', buffer:Buffer.from(testImage(8), 'base64')});
      await settings.getByRole('button', {name:i18n('common.back'), exact:true}).click();
      await nav.getByRole('button', {name:i18n('session.tools'), exact:true}).click();
      await settings.getByRole('switch', {name:'write', exact:true}).uncheck();
      assert.equal(await settings.locator('select[aria-label="' + i18n('session.tools') + '"]').evaluate(select => select.value), 'custom');
      await settings.getByRole('button', {name:i18n('session.saveConfiguration'), exact:true}).click();
      await settings.waitFor({state:'hidden'});
      assert.equal(await warnsOnUnload(), false);
      if (await phone.locator('#sideToggle').isVisible()) await phone.locator('#sideToggle').click();
      await input(phone).fill('Phone export fixture');
      await send(phone, 'Phone export fixture', aId, id);
      await phone.locator('.assistant .speaker-name').getByText('Phone assistant').waitFor();
      assert.ok(await phone.locator('.assistant .who.avatar-ready > img').isVisible());
      const metadata = phone.locator('.msg.assistant').last().getByRole('button', {name:i18n('ui.more'), exact:true});
      await metadata.click();
      await phone.getByRole('dialog', {name:i18n('chat.messageTime'), exact:true}).waitFor();
      assert.equal(await metadata.getAttribute('aria-expanded'), 'true');
      await phone.locator('#total').click();
      await phone.getByRole('region', {name:i18n('usage.title'), exact:true}).waitFor();
      assert.equal(await metadata.getAttribute('aria-expanded'), 'false');
      await phone.keyboard.press('Escape');
      await row.locator('.session-md-action').waitFor({state:'attached'});
      await openActions();
      const [download] = await Promise.all([
        phone.waitForEvent('download'),
        row.getByRole('button', {name:i18n('session.exportMarkdown'), exact:true}).click(),
      ]);
      assert.equal(download.suggestedFilename(), 'Phone export fixture.md');
    } finally { await phone.close(); }
  });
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
    const entries = [{name:i18n('workspace.fieldPath'),relative:'folder',path:`${a}/folder`,directory:true}];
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
    const draft = 'Continue typing\nwith the keyboard open';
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
    assert.equal(await picker.locator('.workspace-trust, .workspace-name-form').count(), 0);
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

    const form = picker.getByRole('form', {name:i18n('workspace.openOther')});
    const input = form.getByRole('textbox', {name:i18n('workspace.pathLabel')});
    const open = form.getByRole('button', {name:i18n('common.open'), exact:true});
    assert.equal(await input.getAttribute('placeholder'), i18n('workspace.pathPlaceholder'));
    assert.equal(await form.textContent(), i18n('common.open'));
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
    await picker.getByRole('button', {name:i18n('ui.close'), exact:true}).click();

    const settings = await openWorkspaceSettings(left);
    assert.equal(await settings.locator('.workspace-directory').textContent(), a);
    const workspaceName = settings.getByRole('textbox', {name:i18n('workspace.name'), exact:true});
    const savedName = await workspaceName.inputValue();
    const saveName = settings.getByRole('button', {name:i18n('workspace.saveName'), exact:true});
    await saveName.waitFor({state:'hidden'});
    await workspaceName.fill('Unsaved workspace name');
    await saveName.waitFor();
    await workspaceName.fill(savedName);
    await saveName.waitFor({state:'hidden'});
    const [policy] = await Promise.all([
      left.waitForResponse(res => new URL(res.url()).pathname === '/api/workspace/pi-resources' && res.ok()),
      settings.getByRole('button', {name:i18n('resources.category'), exact:true}).click(),
    ]);
    assert.equal(new URL(policy.url()).searchParams.get('workspace'), aId);
    const trustPolicy = settings.locator('.workspace-trust').getByRole('button', {
      name:i18n('resources.trustPolicy'), exact:true, disabled:false,
    });
    await trustPolicy.waitFor();
    await settings.getByRole('button', {name:i18n('ui.close'), exact:true}).click();
  });

  await t.test('workspace picker validates before opening and toasts errors without a blank tab', async () => {
    const picker = await openWorkspacePicker(left);
    const field = picker.getByRole('textbox', {name:i18n('workspace.pathLabel')});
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
    const open = picker.getByRole('button', {name:i18n('common.open'), exact:true});
    const notice = left.locator('.toast-host .toast[data-level="error"]');
    await open.click();
    await notice.getByText(i18n('workspace.needPath'), {exact:true}).waitFor();
    await field.fill(missing);
    await field.press('Enter');
    const confirm = left.getByRole('dialog', {name:i18n('workspace.createTitle')});
    await confirm.waitFor();
    await confirm.getByRole('button', {name:i18n('ui.cancel'), exact:true}).click();
    await confirm.waitFor({state:'detached'});
    assert.deepEqual(attempts, []);
    assert.equal(await field.inputValue(), missing);
    assert.equal(await field.evaluate(node => node === document.activeElement), true);
    assert.ok(await picker.isVisible());

    await left.evaluate(() => { window.blockWorkspacePopup = true; });
    await field.fill(b);
    await open.click();
    const fallback = picker.getByRole('button', {name:i18n('workspace.openTab'), exact:true});
    await fallback.waitFor();
    await notice.getByText(i18n('workspace.popupRetry'), {exact:true}).waitFor();
    const [tab] = await Promise.all([context.waitForEvent('page'), fallback.click()]);
    await tab.waitForURL(url => url.searchParams.has('workspace'));
    const target = new URL(tab.url());
    target.searchParams.set('new', '1');
    assert.ok(attempts.every(url => {
      const actual = new URL(url);
      return actual.origin === target.origin && actual.searchParams.get('workspace') === target.searchParams.get('workspace') &&
        actual.searchParams.get('new') === '1';
    }));
    assert.ok(!await picker.isVisible());
    await tab.close();

    const historyPicker = await openWorkspacePicker(left);
    const historyName = b.split(/[\\/]/).at(-1);
    await historyPicker.getByRole('searchbox', {name:i18n('workspace.searchLabel')}).fill(historyName);
    const historyRow = historyPicker.locator('.workspace-picker-open').filter({has:left.getByText(historyName, {exact:true})});
    await left.evaluate(() => { window.blockWorkspacePopup = true; });
    await historyRow.click();
    await notice.getByText(i18n('workspace.popupRetryHistory'), {exact:true}).waitFor();
    assert.ok(await historyPicker.getByRole('form').getByRole('button', {name:i18n('common.open'), exact:true}).isVisible());
    const [historyTab] = await Promise.all([context.waitForEvent('page'), historyRow.click()]);
    await historyTab.waitForURL(url => url.searchParams.has('workspace'));
    assert.equal(attempts.length, 4);
    assert.ok(attempts.slice(2).every(url => new URL(url).searchParams.get('new') === '1' &&
      new URL(url).searchParams.get('workspace') === new URL(historyTab.url()).searchParams.get('workspace')));
    await historyTab.close();
  });

  const leftDraft = 'Draft for workspace A only';
  const rightDraft = 'Message for workspace B only';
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
    await page.waitForURL(url => url.pathname === '/' + workspace + '/' + id);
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
    await settings.getByRole('textbox', {name:i18n('workspace.name'), exact:true}).waitFor();
    await settings.getByRole('button', {name:i18n('ui.close'), exact:true}).click();

    await right.bringToFront();
    let picker = await openWorkspacePicker(right);
    await defaultWorkspaceRow(picker).waitFor();
    await picker.getByRole('button', {name:i18n('ui.close'), exact:true}).click();

    await left.bringToFront();
    await left.locator('#sideToggle').click();
    await left.locator('body.rail').waitFor();
    await left.reload();
    await ready(left, a, aId);
    assert.equal(await left.locator('body.rail').count(), 0);
    picker = await openWorkspacePicker(left);
    await defaultWorkspaceRow(picker).waitFor();
    await picker.getByRole('button', {name:i18n('ui.close'), exact:true}).click();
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
    await emptyChat.getByText(i18n('empty.hint'), {exact:true}).waitFor();
    const composer = page.getByRole('textbox', {name:i18n('chat.messageInput'), exact:true});
    assert.equal(await composer.getAttribute('placeholder'), i18n('chat.placeholder'));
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
    const settings = page.getByRole('dialog', {name:i18n('settings.title'), exact:true});
    const openAccounts = async () => {
      await page.locator('#nav').tap();
      await page.getByRole('button', {name:i18n('settings.title'), exact:true}).tap();
      await settings.getByRole('button', {name:i18n('settings.page.models'), exact:true}).tap();
    };
    await openAccounts();
    await settings.getByRole('button', {name:i18n('custom.addProvider'), exact:true}).tap();
    const add = page.getByRole('dialog', {name:i18n('custom.addProvider'), exact:true});
    const name = 'Mobile test provider';
    const model = 'mobile-local-fixture';
    await add.getByLabel(i18n('custom.name'), {exact:true}).fill(name);
    await add.getByLabel(i18n('custom.baseUrl'), {exact:true}).fill(provider + '/custom/v1');
    await add.getByRole('button', {name:i18n('common.back'), exact:true}).tap();
    await add.getByRole('navigation').getByRole('button', {name:i18n('custom.models'), exact:true}).tap();
    await add.getByLabel(i18n('custom.modelId'), {exact:true}).fill(model);
    await add.getByRole('button', {name:i18n('common.save'), exact:true}).tap();
    await add.waitFor({state:'detached'});

    await settings.getByRole('button', {name:i18n('settings.defaultProvider.label'), exact:true}).tap();
    await settings.getByRole('option', {name, exact:true}).tap();
    await settings.getByRole('button', {name:i18n('settings.defaultModel.label'), exact:true}).tap();
    await settings.getByRole('option', {name:model, exact:true}).waitFor();
    await page.keyboard.press('Escape');
    await settings.getByRole('button', {name:i18n('ui.close'), exact:true}).tap();
    await page.locator('#sideToggle').tap();
    await page.locator('#model').tap();
    await page.locator('#modelMenu').getByText(name, {exact:true}).waitFor();
    await page.keyboard.press('Escape');

    await openAccounts();
    await settings.getByRole('button', {name}).filter({hasText:i18n('custom.count', {count:1})}).tap();
    const edit = page.getByRole('dialog', {name:i18n('custom.editProvider'), exact:true});
    await edit.getByRole('button', {name:i18n('custom.deleteProvider'), exact:true}).tap();
    await page.getByRole('dialog', {name:i18n('custom.deleteProvider'), exact:true}).getByRole('button', {name:i18n('custom.deleteProvider'), exact:true}).tap();
    await settings.getByText(i18n('custom.empty'), {exact:true}).waitFor();
  });

  await rename(b, b + '-moved');
  await right.reload();
  await right.locator('.empty').getByText(i18n('workspace.unavailable')).waitFor();
  assert.equal(new URL(right.url()).pathname, '/' + bId + '/' + rightId);
  assert.equal(await right.locator('#send').isDisabled(), true);
  assert.equal(await ready(left, a, aId), leftId);

  await t.test('a missing history directory is validated and shown in a toast', async () => {
    const picker = await openWorkspacePicker(left);
    const name = b.split(/[\\/]/).at(-1);
    const pages = context.pages().length;
    await picker.getByRole('searchbox', {name:i18n('workspace.searchLabel')}).fill(name);
    await picker.locator('.workspace-picker-open').filter({has:left.getByText(name, {exact:true})}).click({timeout:5000});
    await left.locator('.toast-host .toast[data-level="error"]').getByText(i18n('workspace.missingPath', {path:b}), {exact:true}).waitFor();
    assert.equal(context.pages().length, pages);
    await picker.getByRole('button', {name:i18n('ui.close'), exact:true}).click();
  });

  await t.test('sidebar and settings logout confirm and preserve the workspace link on sign-in', async () => {
    const link = new URLSearchParams({workspace:aId, session:leftId});
    await left.goto(`${origin}/?${link}`);
    assert.equal(await ready(left, a, aId), leftId);
    const confirm = left.getByRole('dialog', {name:i18n('site.logoutTitle'), exact:true});
    await left.locator('.sidebar-account').getByRole('button', {name:i18n('site.logout'), exact:true}).click();
    await confirm.getByRole('button', {name:i18n('ui.cancel'), exact:true}).click();
    assert.equal((await context.request.get(origin + '/api/site/access')).status(), 204);
    await left.locator('.sidebar-account').getByRole('button', {name:i18n('settings.title'), exact:true}).click();
    const settings = left.getByRole('dialog', {name:i18n('settings.title'), exact:true});
    await settings.getByRole('button', {name:i18n('settings.page.siteSecurity'), exact:true}).click();
    await settings.getByRole('button', {name:i18n('site.changePassword'), exact:true}).waitFor();
    const logout = settings.getByRole('button', {name:i18n('site.logout'), exact:true});

    await logout.click();
    await confirm.getByRole('heading', {name:i18n('site.logoutTitle'), exact:true}).waitFor();
    assert.equal(await confirm.locator('.modal-content').count(), 0);
    await confirm.getByRole('button', {name:i18n('ui.cancel'), exact:true}).click();
    assert.equal((await context.request.get(origin + '/api/site/access')).status(), 204);
    await logout.click();
    await confirm.getByRole('button', {name:i18n('site.logout'), exact:true}).click();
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
    for (const path of ['/api/state', '/api/settings', '/api/settings/agent', '/api/settings/advanced',
      '/api/settings/system-prompt', '/api/settings/memory-limit', '/api/sessions', '/api/session/archive-batch',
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
      defaultThinkingLevel:null, imageAutoResize:true, runningSendMode:'queue', completionSound:false, expandThinking:false,
    });
    await t.test('advanced settings, system prompt and workspace history use authenticated settings routes', async () => {
      const advanced = '/api/settings/advanced';
      const snapshot = await (await request(advanced)).json();
      const key = 'retry.provider.maxRetries';
      const data = {patch:{[key]:1}, base:{[key]:snapshot.values[key]}};
      assert.equal((await request(advanced, {data, csrf:false})).status, 403);
      const saved = await request(advanced, {data});
      assert.equal(saved.status, 200);
      assert.equal((await saved.json()).values[key], 1);
      assert.equal((await request(advanced, {data})).status, 409);
      const reset = await (await request(advanced)).json();
      const base = Object.fromEntries(reset.resetGroups.network.map(field => [field, reset.resetValues[field]]));
      assert.equal((await request(advanced, {data:{reset:'network', base}})).status, 200);

      const route = '/api/settings/system-prompt';
      const {revision} = await (await request(route)).json();
      const created = await request(route, {data:{action:'save', revision, content:'Fixture prompt'}});
      assert.equal(created.status, 200);
      assert.equal((await (await request(route)).json()).content, 'Fixture prompt');
      assert.equal(existsSync(join(agent, 'SYSTEM.md')), false);
      assert.equal((await request(route, {data:{action:'reset', revision}})).status, 409);
      const resetPrompt = await request(route, {data:{action:'reset', revision:(await created.json()).revision}});
      assert.equal(resetPrompt.status, 200);
      assert.equal((await resetPrompt.json()).exists, false);
      assert.deepEqual(await (await request('/api/settings/memory-limit')).json(), {available:false});

      const history = join(dir, 'forgotten-history');
      await mkdir(history);
      const notes = join(history, 'keep.txt');
      await writeFile(notes, 'Keep workspace files');
      const {workspaceId} = await (await request('/api/dirs/add', {data:{dir:history}})).json();
      const before = await (await request('/api/dirs')).json();
      assert.ok(before.dirs.some(row => row.id === workspaceId));
      const remove = '/api/dirs/remove';
      assert.equal((await request(workspaceRequest(remove, workspaceId), {data:{workspaceId}})).status, 409);
      assert.equal((await request(remove, {data:{workspaceId:before.defaultWorkspaceId}})).status, 409);
      assert.equal((await request(remove, {data:{workspaceId}})).status, 200);
      assert.ok(!(await (await request('/api/dirs')).json()).dirs.some(row => row.id === workspaceId));
      assert.equal(await readFile(notes, 'utf8'), 'Keep workspace files');
      assert.equal((await (await request('/api/dirs/add', {data:{dir:history}})).json()).workspaceId, workspaceId);
      assert.equal((await request(remove, {data:{workspaceId}})).status, 200);
    });
    const updateResponse = await request('/api/updates');
    assert.equal(updateResponse.status, 200);
    const update = await updateResponse.json();
    assert.equal(update.mode, 'unmanaged');
    assert.equal(update.canInstall, false);
    assert.equal((await request('/api/updates', {data:{version:'99.0.0'}, csrf:false})).status, 403);
    assert.equal((await request('/api/updates/check', {data:{}})).status, 405);
    for (const retired of ['/api/prompt-settings', '/api/pi-resources',
      '/api/memory-limit', '/api/chat-management', '/api/settings/models', '/api/client-diagnostics']) {
      assert.equal((await request(retired)).status, 404, retired);
    }
    assert.equal((await request('/api/appearance', {data:{theme:'light'}, csrf:false})).status, 403);
    assert.equal((await request('/api/appearance', {data:{theme:'invalid'}})).status, 400);
    assert.equal((await request('/api/appearance', {data:{theme:'light'}})).status, 200);
    assert.equal((await (await request('/api/appearance')).json()).theme, 'light');
    const profile = {name:'Zoë', avatar:'', hidden:true};
    assert.equal((await request('/api/account', {data:profile, csrf:false})).status, 403);
    const profileSaved = await request('/api/account', {data:{...profile, name:'  Zoë  '}});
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
    let workspaces, sessionManagementDraft;
    if (!skip) {
      await t.test('custom providers update live model catalogs and send a local request', {timeout:20000},
        () => checkCustomProviderRoutes(request, {modelsPath, agent, provider, waitForModel}));
      const a = join(dir, 'workspace'), b = join(dir, 'Démo B + &');
      await mkdir(b);
      await t.test('workspace requests agree on the tab scope and reject a different workspace', async () => { workspaces = await checkWorkspaceRoutes(request, a, b, dir); });
      await t.test('workspace history search and batch archive respect visible branches and tab scope',
        t => checkHistoryApis(t, request, {dir,workspace:b,aId:workspaces.aId,bId:workspaces.bId}));
      await t.test('agent settings preserve scope, reload Pi resources and apply tool switches to an existing conversation', {timeout:20000},
        () => checkAgentSettingsRoutes(request, {dir, agent, workspace:b, aId:workspaces.aId, bId:workspaces.bId, waitForModel}));
      await t.test('project prompts are bound to the active workspace and update the next request', {timeout:20000},
        t => checkProjectPromptRoutes(t, request, {dir, aId:workspaces.aId, waitForModel}));
      await t.test('session settings, native compression admission and archived exports use the requested session', {timeout:25000},
        async t => { sessionManagementDraft = await checkSessionManagementRoutes(t, request, {dir, ...workspaces, waitForModel}); });
      const fresh = join(dir, 'New Démo B + &');
      await mkdir(fresh);
      const chromium = workspaceChromium();
      await t.test('opening and reloading two real tabs keeps their drafts, messages and sidebars separate', {skip:!chromium},
        t => checkWorkspaceTabs(t, chromium, origin, b, workspaces.bId, fresh, {provider, request, waitForModel}));
      await t.test('system defaults affect new thinking levels and Pi applies scoped image resize', {timeout:20000},
        t => checkConversationPreferences(t, request, {agent, workspace:b, aId:workspaces.aId, bId:workspaces.bId, waitForModel}));
      await t.test('tree regeneration also works without an earlier receipt and is visible in both bound panels', {timeout:20000},
        () => checkTreeRoutes(request, {...workspaces, waitForModel}));
      await t.test('message queue pauses across tabs and resumes in order with current settings',
        () => checkSessionQueue(request, {...workspaces, waitForModel}));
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
      if (sessionManagementDraft) {
        const {sessionId, values} = sessionManagementDraft;
        const headers = {'x-chat-panel':'managed-session-restore','x-session-id':sessionId};
        const response = await afterRestart(workspaceRequest(`/api/session-settings?sessionId=${sessionId}`, aId), {headers});
        assert.equal(response.status, 200);
        assert.deepEqual((await response.json()).values, values);
      }
      const registry = JSON.parse(await readFile(join(dir, 'config', 'directories.json'), 'utf8'));
      assert.equal(registry.ids[join(dir, 'workspace')], aId);
      assert.equal(registry.ids[join(dir, 'Démo B + &')], bId);
      const emptyAfterRestart = await afterRestart(workspaceRequest('/api/state', bId), {headers:{'x-chat-panel':'empty-bookmark','x-session-id':emptySessionId}});
      assert.equal(emptyAfterRestart.status, 409, 'an unused conversation has no server recovery record');
      const directoryList = await (await afterRestart(workspaceRequest('/api/dirs', bId))).json();
      assert.ok(directoryList.dirs.every(dir => dir.sessions.every(row => row.id !== emptySessionId)));
      const state = await (await afterRestart(workspaceRequest('/api/state', bId), {headers:{'x-chat-panel':'bookmark','x-session-id':sessionId}})).json();
      assert.equal(state.workspaceId, bId);
      assert.equal(state.sessionId, sessionId);
    }
    await t.test('login durations and single-use password recovery preserve authentication boundaries', async () => {
      const headers = { 'x-forwarded-proto':'https' };
      const browserLogin = browser(restarted.backend);
      await browserLogin('/api/me');
      for (const [duration, seconds] of [[undefined, 90 * 86400], ['browser', null], [7, 7 * 86400], [365, 365 * 86400]]) {
        const response = await browserLogin('/api/login', {headers, data:{password:newPassword, duration}});
        assert.equal(response.status, 200);
        const cookie = response.headers.getSetCookie().find(value => value.includes('HttpOnly'));
        assert.ok(cookie);
        if (seconds === null) assert.doesNotMatch(cookie, /Max-Age=/i);
        else assert.match(cookie, new RegExp('Max-Age=' + seconds));
      }
      const db = join(dir, 'config', 'site-auth', 'signet.db');
      const replaced = generateRecoveryCode(db);
      const code = generateRecoveryCode(db);
      const resetPassword = 'RecoveredFixture!28';
      const recover = data => browserLogin('/api/recover', {headers, data:{password:resetPassword, ...data}});
      assert.equal((await browserLogin('/api/recover', {headers, csrf:false, data:{password:resetPassword, code}})).status, 403);
      assert.equal((await recover({code:replaced})).status, 401);
      assert.equal((await recover({code})).status, 200);
      assert.equal((await afterRestart('/api/site/access')).status, 401);
      assert.equal((await recover({code})).status, 401);
      assert.equal((await browserLogin('/api/site/access')).status, 204);
    });
  });
}
