import { randomUUID } from 'node:crypto';
import { t } from '../../core/i18n.mjs';

const terminal = state => state.phase === 'succeeded' || state.phase === 'failed';

export function createVoiceJobs({ validate, recognize, resultTtlMs = 5 * 60_000, maxResults = 16, maxQueued = 2, log = console.error }) {
  const jobs = new Map();
  const queue = [];
  const completed = new Set();
  let active = null;

  function publish(job, state) {
    job.state = state;
    for (const listener of job.listeners) {
      try { listener(state); } catch (error) { log('[voice events]', error.message); }
    }
  }

  function forget(id) {
    clearTimeout(jobs.get(id)?.expires);
    completed.delete(id);
    jobs.delete(id);
  }

  function startNext() {
    if (active || !queue.length) return;
    const job = active = queue.shift();
    const controller = job.controller = new AbortController();
    publish(job, { phase:'preparing' });
    // Accept uploads promptly, then use the shared recognizer for one job at a time.
    setImmediate(async () => {
      try {
        controller.signal.throwIfAborted();
        const text = await recognize(job.audio, percent => publish(job, { phase:'running', percent }), controller.signal);
        controller.signal.throwIfAborted();
        publish(job, { phase:'succeeded', text });
      } catch (error) {
        publish(job, { phase:'failed', error:error.message || t('voice.transcribeFailed') });
      } finally {
        job.audio = null;
        job.controller = null;
        job.listeners.clear();
        completed.add(job.id);
        job.expires = setTimeout(() => forget(job.id), resultTtlMs).unref();
        while (completed.size > maxResults) forget(completed.values().next().value);
        active = null;
        startNext();
      }
    });
  }

  return {
    get busy() { return active !== null || queue.length > 0; },
    start(owner, audio) {
      if (owner == null) throw Object.assign(new Error(t('site.signInRequired')), { status:401 });
      if (active && queue.length >= maxQueued) throw Object.assign(new Error(t('voice.queueFull')), { status:409 });
      validate(audio);
      const jobId = randomUUID();
      const job = { id:jobId, owner, audio, state:{ phase:'queued' }, listeners:new Set() };
      jobs.set(jobId, job);
      queue.push(job);
      startNext();
      return { jobId };
    },
    watch(owner, jobId, listener) {
      const job = jobs.get(jobId);
      if (!job || owner == null || job.owner !== owner) return null;
      if (!terminal(job.state)) job.listeners.add(listener);
      return { state:job.state, unsubscribe:() => job.listeners.delete(listener) };
    },
    cancel(owner, jobId) {
      if (owner == null) return false;
      if (active?.id === jobId && active.owner === owner && !terminal(active.state)) {
        active.controller.abort(new Error(t('voice.cancelled')));
        return true;
      }
      const index = queue.findIndex(job => job.id === jobId && job.owner === owner);
      if (index === -1) return false;
      const [job] = queue.splice(index, 1);
      publish(job, { phase:'failed', error:t('voice.cancelled') });
      forget(jobId);
      return true;
    },
  };
}
