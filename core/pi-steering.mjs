import { t } from './i18n.mjs';

export function canSteer(session) {
  const {agent} = session;
  return session.isStreaming && agent.state.isStreaming && agent.signal && !agent.signal.aborted;
}

export async function steer(session, text, {validate, recheck, onQueued}) {
  // AgentSession.steer awaits input hooks and then queues unconditionally. Use the
  // same native hooks and Agent queue, with a run check at the synchronous boundary.
  const runner = session.extensionRunner;
  const input = runner?.hasHandlers('input') ? await runner.emitInput(text, undefined, 'interactive', 'steer') : null;
  if (input?.action === 'handled') return 'handled';
  if (input) await recheck();
  validate();
  const content = input?.action === 'transform' ? input.text : text;
  if (typeof content !== 'string' || !content.trim() || content.trimStart().startsWith('/') || input?.images?.length) {
    throw Object.assign(new Error(t('error.steerInvalid')), {status:400});
  }
  const message = {role:'user', content:[{type:'text', text:content}], timestamp:Date.now()};
  onQueued(message);
  session.agent.steer(message);
  return 'queued';
}

export function removeSteering({agent}, owned) {
  // Pi exposes the whole steering queue in all mode. This synchronous operation
  // restores the mode and requeues unrelated steering items in their original order.
  const mode = agent.steeringMode;
  agent.steeringMode = 'all';
  try {
    const queued = agent.peekQueuedMessages();
    const removed = queued.filter(message => owned.has(message));
    if (!removed.length) return removed;
    agent.clearSteeringQueue();
    for (const message of queued) if (!owned.has(message)) agent.steer(message);
    return removed;
  } finally {
    agent.steeringMode = mode;
  }
}
