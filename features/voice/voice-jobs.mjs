import { randomUUID } from 'node:crypto';
import { t } from '../../core/i18n.mjs';

const terminal = state => state.phase === 'succeeded' || state.phase === 'failed';

export function createVoiceJobs({ validate, recognize, resultTtlMs = 5 * 60_000, maxResults = 16, log = console.error }) {
  const jobs = new Map();
  let busy = false;

  return {
    get busy() { return busy; },
    start(owner, audio) {
      if (owner == null) throw Object.assign(new Error(t('site.signInRequired')), { status:401 });
      if (busy) throw Object.assign(new Error(t('voice.busy')), { status:409 });
      validate(audio);
      busy = true;
      const jobId = randomUUID();
      const job = { owner, state:{ phase:'preparing' }, listeners:new Set() };
      jobs.set(jobId, job);
      function publish(state) {
        job.state = state;
        for (const listener of job.listeners) {
          try { listener(state); } catch (error) { log('[voice events]', error.message); }
        }
      }
      // Yield so the upload can be acknowledged before loading the model.
      setImmediate(async () => {
        try {
          const text = await recognize(audio, percent => publish({ phase:'running', percent }));
          publish({ phase:'succeeded', text });
        } catch (error) {
          publish({ phase:'failed', error:error.message || t('voice.transcribeFailed') });
        } finally {
          audio = null;
          busy = false;
          job.listeners.clear();
          job.expires = setTimeout(() => jobs.delete(jobId), resultTtlMs).unref();
          while (jobs.size > maxResults) {
            const [id, old] = jobs.entries().next().value;
            clearTimeout(old.expires);
            jobs.delete(id);
          }
        }
      });
      return { jobId };
    },
    watch(owner, jobId, listener) {
      const job = jobs.get(jobId);
      if (!job || owner == null || job.owner !== owner) return null;
      if (!terminal(job.state)) job.listeners.add(listener);
      return { state:job.state, unsubscribe:() => job.listeners.delete(listener) };
    },
  };
}
