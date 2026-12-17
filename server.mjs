import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(DIR, 'public');
const HOST = process.env.HOST || '127.0.0.1';
const PORT = Number(process.env.PORT || 5599);

// 严格隔离：所有配置、凭据、会话与工作区均只保存在当前项目目录内，禁止读取任何全局配置
const DATA_DIR = path.join(DIR, 'data');
const AGENT_DIR = path.join(DATA_DIR, 'agent');
const SESSIONS_DIR = path.join(DATA_DIR, 'sessions');
const CWD = path.join(DATA_DIR, 'workspace');

fs.mkdirSync(AGENT_DIR, { recursive: true });
fs.mkdirSync(SESSIONS_DIR, { recursive: true });
fs.mkdirSync(CWD, { recursive: true });

process.env.PI_CODING_AGENT_DIR = AGENT_DIR;

const {
  createAgentSession,
  DefaultResourceLoader,
  ModelRuntime,
  SessionManager,
  SettingsManager,
  sessionEntryToContextMessages,
} = await import('@earendil-works/pi-coding-agent');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
  '.json': 'application/json; charset=utf-8',
};

/** @type {Map<string, {session: any, file: string | null, streaming: boolean, unsub: () => void}>} */
const active = new Map();
/** @type {Set<http.ServerResponse>} */
const sseClients = new Set();

function broadcast(payload) {
  const frame = `data: ${JSON.stringify(payload)}\n\n`;
  for (const res of sseClients) {
    if (!res.writableEnded) res.write(frame);
  }
}

function json(res, body, status = 200) {
  const data = Buffer.from(JSON.stringify(body));
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': data.length,
    'cache-control': 'no-store',
  });
  res.end(data);
}

async function readBody(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  return raw ? JSON.parse(raw) : {};
}

function modelInfo(model) {
  if (!model || !model.id || model.id === 'unknown') return null;
  return { id: model.id, name: model.name || model.id, provider: model.provider };
}

function extractToolText(result) {
  if (!result) return '';
  if (typeof result === 'string') return result;
  if (Array.isArray(result.content)) {
    return result.content
      .filter(part => part?.type === 'text' && typeof part.text === 'string')
      .map(part => part.text)
      .join('\n');
  }
  try { return JSON.stringify(result, null, 2); } catch { return String(result); }
}

function serializeMessages(session) {
  const entries = session.sessionManager.getBranch();
  const messages = [];
  const toolResults = {};
  for (const entry of entries) {
    const converted = sessionEntryToContextMessages(entry) || [];
    for (const msg of converted) {
      if (msg.role === 'toolResult' && msg.toolCallId) {
        toolResults[msg.toolCallId] = {
          output: extractToolText(msg),
          isError: !!msg.isError,
        };
      } else if (msg.role === 'user' || msg.role === 'assistant') {
        messages.push({
          role: msg.role,
          content: msg.content,
          timestamp: msg.timestamp ?? null,
          errorMessage: msg.errorMessage || null,
        });
      }
    }
  }
  const live = session.agent?.state?.streamingMessage;
  if (live?.role === 'assistant') {
    messages.push({
      role: 'assistant',
      content: live.content,
      timestamp: live.timestamp ?? Date.now(),
      streaming: true,
    });
  }
  return { messages, toolResults };
}

function sessionTitle(session) {
  const named = session.sessionManager.getSessionName?.();
  if (named) return named;
  const firstUser = session.sessionManager.getBranch().find(e => e.type === 'message' && e.message?.role === 'user');
  if (!firstUser) return '新对话';
  const content = firstUser.message.content;
  const text = typeof content === 'string'
    ? content
    : Array.isArray(content) ? content.find(b => b.type === 'text')?.text || '' : '';
  return text.trim().split(/\r?\n/, 1)[0].slice(0, 60) || '新对话';
}

function attachSession(session, file = null) {
  const id = session.sessionId;
  const record = { session, file, streaming: !!session.isStreaming, unsub: () => {} };
  record.unsub = session.subscribe(event => {
    if (event.type === 'agent_start') {
      record.streaming = true;
      broadcast({ type: 'status', sessionId: id, streaming: true });
    } else if (event.type === 'agent_end') {
      record.streaming = false;
      record.file = session.sessionManager.getSessionFile?.() || record.file;
      broadcast({ type: 'status', sessionId: id, streaming: false });
      broadcast({ type: 'sessions' });
    } else if (event.type === 'message_update') {
      const sub = event.assistantMessageEvent;
      if (!sub) return;
      if (sub.type === 'text_delta' && sub.delta) {
        broadcast({ type: 'delta', sessionId: id, text: sub.delta });
      } else if (sub.type === 'thinking_delta' && sub.delta) {
        broadcast({ type: 'thinking_delta', sessionId: id, text: sub.delta });
      } else if (sub.type === 'error') {
        broadcast({ type: 'error', sessionId: id, message: sub.error?.errorMessage || '生成失败' });
      }
    } else if (event.type === 'tool_execution_start') {
      broadcast({
        type: 'tool_start',
        sessionId: id,
        toolCallId: event.toolCallId,
        name: event.toolName,
        args: event.args,
      });
    } else if (event.type === 'tool_execution_end') {
      broadcast({
        type: 'tool_end',
        sessionId: id,
        toolCallId: event.toolCallId,
        name: event.toolName,
        isError: !!event.isError,
        output: extractToolText(event.result),
      });
    } else if (event.type === 'message_end' && (event.message?.role === 'user' || event.message?.role === 'assistant')) {
      broadcast({ type: 'message_end', sessionId: id, role: event.message.role });
      if (event.message.role === 'user') broadcast({ type: 'sessions' });
    }
  });
  active.set(id, record);
  return record;
}

async function listSessions() {
  const saved = await SessionManager.list(CWD, SESSIONS_DIR);
  const byId = new Map();
  for (const item of saved) {
    byId.set(item.id, {
      id: item.id,
      title: item.name || item.firstMessage?.trim().split(/\r?\n/, 1)[0].slice(0, 60) || '新对话',
      modified: new Date(item.modified).getTime(),
      streaming: active.get(item.id)?.streaming ?? false,
      path: item.path,
    });
  }
  for (const [id, rec] of active) {
    if (!byId.has(id)) {
      byId.set(id, {
        id,
        title: sessionTitle(rec.session),
        modified: Date.now(),
        streaming: rec.streaming,
        path: rec.file,
      });
    }
  }
  return [...byId.values()].sort((a, b) => b.modified - a.modified);
}

const AUTH_PATH = path.join(AGENT_DIR, 'auth.json');
const MODELS_PATH = path.join(AGENT_DIR, 'models.json');
const MODELS_STORE_PATH = path.join(AGENT_DIR, 'models-store.json');

function insideDataDir(target) {
  const resolved = path.resolve(target);
  return resolved === DATA_DIR || resolved.startsWith(DATA_DIR + path.sep);
}

async function createLocalModelRuntime() {
  return ModelRuntime.create({
    authPath: AUTH_PATH,
    modelsPath: MODELS_PATH,
    modelsStorePath: MODELS_STORE_PATH,
  });
}

async function createIsolatedSession(sessionManager) {
  const settingsManager = SettingsManager.create(CWD, AGENT_DIR);
  const resourceLoader = new DefaultResourceLoader({
    cwd: CWD,
    agentDir: AGENT_DIR,
    settingsManager,
    agentsFilesOverride: ({ agentsFiles }) => ({
      agentsFiles: agentsFiles.filter(file => insideDataDir(file.path)),
    }),
  });
  await resourceLoader.reload();
  const modelRuntime = await createLocalModelRuntime();
  return createAgentSession({
    cwd: CWD,
    agentDir: AGENT_DIR,
    sessionManager,
    modelRuntime,
    settingsManager,
    resourceLoader,
  });
}

async function openSession(id) {
  if (active.has(id)) return active.get(id);
  const saved = await SessionManager.list(CWD, SESSIONS_DIR);
  const info = saved.find(item => item.id === id);
  if (!info) return null;
  const sessionManager = SessionManager.open(info.path, SESSIONS_DIR);
  const { session } = await createIsolatedSession(sessionManager);
  return attachSession(session, info.path);
}

async function createNewSession() {
  const sessionManager = SessionManager.create(CWD, SESSIONS_DIR);
  const { session } = await createIsolatedSession(sessionManager);
  return attachSession(session, sessionManager.getSessionFile?.() || null);
}

async function listModels() {
  const runtime = await createLocalModelRuntime();
  const available = await runtime.getAvailable();
  return available.map(m => ({
    id: m.id,
    name: m.name || m.id,
    provider: m.provider,
  }));
}

function serveStatic(req, res, pathname) {
  const target = pathname === '/' ? '/index.html' : pathname;
  const filePath = path.resolve(PUBLIC_DIR, '.' + target);
  if (!filePath.startsWith(PUBLIC_DIR) || !fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
    return false;
  }
  const ext = path.extname(filePath);
  const content = fs.readFileSync(filePath);
  res.writeHead(200, {
    'content-type': MIME[ext] || 'application/octet-stream',
    'content-length': content.length,
    'cache-control': ext === '.woff2' ? 'public, max-age=31536000, immutable' : 'no-cache',
  });
  res.end(content);
  return true;
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
  const { pathname } = url;

  try {
    if (req.method === 'GET' && pathname === '/api/events') {
      res.writeHead(200, {
        'content-type': 'text/event-stream; charset=utf-8',
        'cache-control': 'no-cache, no-transform',
        connection: 'keep-alive',
      });
      res.write(':ok\n\n');
      sseClients.add(res);
      const timer = setInterval(() => { if (!res.writableEnded) res.write(':ping\n\n'); }, 20000);
      timer.unref();
      req.on('close', () => { clearInterval(timer); sseClients.delete(res); });
      return;
    }

    if (req.method === 'GET' && pathname === '/api/models') {
      return json(res, { models: await listModels() });
    }

    if (req.method === 'GET' && pathname === '/api/sessions') {
      const sessions = (await listSessions()).map(({ path: _p, ...rest }) => rest);
      return json(res, { sessions });
    }

    if (req.method === 'POST' && pathname === '/api/sessions') {
      const record = await createNewSession();
      broadcast({ type: 'sessions' });
      return json(res, {
        id: record.session.sessionId,
        title: sessionTitle(record.session),
        model: modelInfo(record.session.model),
        streaming: false,
        messages: [],
        toolResults: {},
      }, 201);
    }

    const sessionMatch = /^\/api\/sessions\/([^/]+)(?:\/(prompt|abort|model))?$/.exec(pathname);
    if (sessionMatch) {
      const id = decodeURIComponent(sessionMatch[1]);
      const action = sessionMatch[2];

      if (req.method === 'GET' && !action) {
        const record = await openSession(id);
        if (!record) return json(res, { error: '会话不存在' }, 404);
        const { messages, toolResults } = serializeMessages(record.session);
        return json(res, {
          id,
          title: sessionTitle(record.session),
          model: modelInfo(record.session.model),
          streaming: record.streaming,
          messages,
          toolResults,
        });
      }

      if (req.method === 'DELETE' && !action) {
        const record = active.get(id);
        let filePath = record?.file || null;
        if (record) {
          record.unsub();
          if (record.streaming) await record.session.abort().catch(() => {});
          record.session.dispose?.();
          active.delete(id);
        }
        if (!filePath) {
          const saved = await SessionManager.list(CWD, SESSIONS_DIR);
          filePath = saved.find(item => item.id === id)?.path || null;
        }
        if (filePath && fs.existsSync(filePath)) fs.unlinkSync(filePath);
        broadcast({ type: 'sessions' });
        return json(res, { ok: true });
      }

      if (req.method === 'POST' && action === 'prompt') {
        const record = await openSession(id);
        if (!record) return json(res, { error: '会话不存在' }, 404);
        if (record.streaming) return json(res, { error: '当前正在生成中' }, 409);
        const { text } = await readBody(req);
        const message = String(text || '').trim();
        if (!message) return json(res, { error: '消息不能为空' }, 400);
        if (!modelInfo(record.session.model)) return json(res, { error: '请先选择可用模型' }, 400);
        record.streaming = true;
        broadcast({ type: 'status', sessionId: id, streaming: true });
        void record.session.prompt(message).catch(error => {
          record.streaming = false;
          broadcast({ type: 'status', sessionId: id, streaming: false });
          broadcast({ type: 'error', sessionId: id, message: error?.message || '发送失败' });
        });
        return json(res, { ok: true }, 202);
      }

      if (req.method === 'POST' && action === 'abort') {
        const record = active.get(id);
        if (record) await record.session.abort();
        return json(res, { ok: true });
      }

      if (req.method === 'POST' && action === 'model') {
        const record = await openSession(id);
        if (!record) return json(res, { error: '会话不存在' }, 404);
        const { provider, id: modelId } = await readBody(req);
        const target = record.session.modelRuntime.getModel(provider, modelId);
        if (!target) return json(res, { error: '找不到指定模型' }, 404);
        await record.session.setModel(target);
        const current = modelInfo(record.session.model);
        broadcast({ type: 'model', sessionId: id, model: current });
        return json(res, { ok: true, model: current });
      }
    }

    if (req.method === 'GET' && serveStatic(req, res, pathname)) return;
    json(res, { error: 'Not Found' }, 404);
  } catch (error) {
    console.error('[PiWeb]', error);
    if (!res.headersSent) json(res, { error: error?.message || '服务器错误' }, 500);
  }
});

server.listen(PORT, HOST, () => {
  console.log(`PiWeb running at http://${HOST}:${PORT}`);
  console.log(`Data: ${DATA_DIR}`);
  console.log(`Agent config: ${AGENT_DIR}`);
  console.log(`Workspace: ${CWD}`);
});
