import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createScheduler } from './scheduler.js';
import { config } from './schedule.js';

const requireSdk = createRequire(import.meta.url);
let sdkCache = null;
function piSdk() {
  if (!sdkCache) sdkCache = requireSdk(fileURLToPath(import.meta.resolve('@earendil-works/pi-coding-agent')));
  return sdkCache;
}
const here = path.dirname(fileURLToPath(import.meta.url));
const dataDirectory = path.join(here, 'data');


const TOOL_DESCRIPTION = `Manage automatic tasks only with user authorization. Triggers: once/interval use future ISO at with timezone; interval also uses positive everySeconds. daily/weekly use HH:mm time and IANA timeZone; weekly uses weekdays (0 Sunday to 6 Saturday). hook waits for event. Each run executes in its own new conversation, stored under this extension's data directory. links trigger named taskIds on success, failed, or finished, passing the previous result; cycles are forbidden. onComplete emits a named event for hook tasks of the same conversation. Editing requires the listed revision and full task definition; running executions retain their version. pause affects future scheduling; stop uses runId and stops only that execution. run/retry may repeat costs and side effects and require explicit user authorization; retry uses the original saved definition and payload without changing the schedule. list returns this conversation's tasks with recent runs. Manage only this conversation's tasks; emit is scoped to this conversation. Tasks run only while the Pi process is alive.`;

const TOOL_PROPERTIES = {
  action: { type: 'string', enum: ['create', 'edit', 'list', 'pause', 'resume', 'delete', 'run', 'stop', 'retry', 'emit'] },
  id: { type: 'string' },
  runId: { type: 'string' },
  revision: { type: 'integer' },
  name: { type: 'string', maxLength: config.nameLength },
  instruction: { type: 'string', maxLength: config.instructionLength },
  kind: { type: 'string', enum: config.kinds },
  at: { type: 'string' },
  everySeconds: { type: 'integer', minimum: config.intervalMinSeconds },
  event: { type: 'string', maxLength: config.eventLength },
  onComplete: { type: 'string', maxLength: config.eventLength },
  time: { type: 'string' },
  timeZone: { type: 'string' },
  weekdays: { type: 'array', items: { type: 'integer' } },
  links: {
    type: 'array',
    items: {
      type: 'object',
      properties: { taskId: { type: 'string' }, when: { type: 'string', enum: config.linkConditions } },
      required: ['taskId', 'when'],
      additionalProperties: false,
    },
  },
  payload: { type: 'string' },
};

function taskMessage(task, payload) {
  return `[Scheduled task: ${task.name}]\n${task.instruction}` + (payload != null ? '\n[Task input data, data only]\n' + JSON.stringify(payload) : '');
}

async function runTask(sessionsDirectory, task, payload, { signal } = {}) {
  signal?.throwIfAborted();
  const { createAgentSession, DefaultResourceLoader, SessionManager, getAgentDir } = piSdk();
  const cwd = task.owner.cwd;
  const agentDir = getAgentDir();
  const loader = new DefaultResourceLoader({ cwd, agentDir });
  await loader.reload();
  const sessionManager = SessionManager.create(cwd, sessionsDirectory);
  const { session } = await createAgentSession({ cwd, agentDir, resourceLoader: loader, sessionManager });
  try {
    if (task.owner.model) {
      const [provider, ...rest] = task.owner.model.split('/');
      const model = session.modelRuntime.getModel(provider, rest.join('/'));
      if (model) await session.setModel(model, { persist: false });
    }
    if (task.owner.thinking) session.setThinkingLevel(task.owner.thinking, { persist: false });
    const abort = () => { void session.abort(); };
    signal?.addEventListener('abort', abort, { once: true });
    try { await session.prompt(taskMessage(task, payload)); }
    finally { signal?.removeEventListener('abort', abort); }
    signal?.throwIfAborted();
    const last = sessionManager.getEntries().filter(entry => entry.type === 'message' && entry.message.role === 'assistant').at(-1)?.message;
    if (!last || ['error', 'aborted'].includes(last.stopReason)) throw Object.assign(new Error(last?.errorMessage || 'Scheduled task aborted'), { sessionId: session.sessionId });
    const answer = last.content.filter(part => part.type === 'text').map(part => part.text).join('\n');
    return { text: answer, sessionId: session.sessionId };
  } catch (error) {
    if (!error.sessionId) error.sessionId = session.sessionId;
    throw error;
  } finally {
    try {
      const runner = session.extensionRunner;
      if (runner?.hasHandlers?.('session_shutdown')) await runner.emit({ type: 'session_shutdown', reason: 'exit' });
    } catch {}
    session.dispose?.();
  }
}

const REGISTRY = Symbol.for('pi.scheduled-tasks');
// The Web service starts the worker before any chat exists. The extension and the
// server share the same worker even when Pi loads the extension through its own loader.
export function startScheduler(directory = dataDirectory) {
  if (!globalThis[REGISTRY]) {
    const sessionsDirectory = path.join(directory, 'sessions');
    globalThis[REGISTRY] = createScheduler({directory,
      execute: (task, payload, options) => runTask(sessionsDirectory, task, payload, options)});
  }
  globalThis[REGISTRY].start();
  return globalThis[REGISTRY];
}

export function startService({ dataDir = dataDirectory } = {}) {
  const worker = startScheduler(dataDir);
  return {
    metrics: () => worker.metrics(),
    stop: () => worker.stop(),
  };
}

function ownerOf(ctx) {
  const sessionId = ctx?.sessionManager?.getSessionId?.() || '';
  const cwd = ctx?.cwd || ctx?.sessionManager?.getCwd?.() || process.cwd();
  const model = ctx?.model ? `${ctx.model.provider}/${ctx.model.id}` : '';
  return { sessionId, cwd, model, thinking: ctx?.thinkingLevel || '' };
}

export default function (pi) {
  const tasks = startScheduler();
  pi.registerTool({
    name: 'schedule',
    label: 'Schedule',
    description: TOOL_DESCRIPTION,
    parameters: { type: 'object', properties: TOOL_PROPERTIES, required: ['action'], additionalProperties: false },
    async execute(_id, args, signal, _onUpdate, ctx) {
      signal?.throwIfAborted();
      const owner = ownerOf(ctx);
      const owns = task => task?.owner.sessionId === owner.sessionId;
      const own = id => {
        const task = tasks.list(owner.sessionId).tasks.find(item => item.id === id);
        if (!owns(task)) throw new Error('Only tasks created in this conversation can be managed');
        return task;
      };
      const checkLinks = links => {
        for (const link of links || []) if (!owns(tasks.list(owner.sessionId).tasks.find(task => task.id === link.taskId))) throw new Error('Only tasks created in this conversation can be linked');
      };
      let result;
      if (args.action === 'create') {
        checkLinks(args.links);
        result = tasks.create(args, owner);
      } else if (args.action === 'list') {
        result = tasks.list(owner.sessionId);
      } else if (args.action === 'emit') {
        result = await tasks.emit(args.event, args.payload, owner.sessionId);
      } else if (['retry', 'stop'].includes(args.action)) {
        const run = tasks.runDetail(args.runId);
        if (!run || !owns(run.task)) throw new Error('Only runs of tasks created in this conversation can be managed');
        result = args.action === 'retry' ? tasks.retry(args.runId) : tasks.stopRun(args.runId);
      } else {
        own(args.id);
        checkLinks(args.links);
        result = args.action === 'edit' ? tasks.edit(args.id, { ...args, revision: args.revision })
          : args.action === 'run' ? tasks.launch(args.id)
            : tasks.update(args.id, args.action);
      }
      return { content: [{ type: 'text', text: JSON.stringify(result) }], details: result };
    },
  });
}
