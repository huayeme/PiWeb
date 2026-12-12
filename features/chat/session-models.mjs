

import { createLogger } from '../../core/logger.mjs';

const modelListLog = createLogger('model-list');

export const projectModel = m => ({
  id: m.id, name: m.name, provider: m.provider, reasoning: !!m.reasoning,
  input: Array.isArray(m.input) ? m.input : ['text'], contextWindow: m.contextWindow,
});

// Until a model is configured the kernel hands out a placeholder model whose id is "unknown".
// It stands for "nothing chosen yet", so it must never reach the interface as a model name.
export const configuredModel = session => (session?.model?.id && session.model.id !== 'unknown' ? session.model : null);

export function createSessionModels({sync, available, nameFor}) {
  return Object.freeze({
    async sync() {
      const started = performance.now();
      try { await sync(); }
      finally { modelListLog.info('sync', { durationMs: Math.round(performance.now() - started) }); }
    },
    async available() {
      const started = performance.now();
      try { return await available(); }
      finally { modelListLog.info('discovery', { durationMs: Math.round(performance.now() - started) }); }
    },

    async project(session, models) {
      const names = new Map(await Promise.all([...new Set(models.map(m => m.provider))].map(async id => [id, await nameFor?.(id)])));
      const current = configuredModel(session);
      return {current:current?.id ?? null, currentProvider:current?.provider ?? null, models:models.map(m => ({...projectModel(m), providerName:names.get(m.provider)}))};
    },
  });
}
