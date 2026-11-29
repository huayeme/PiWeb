

export const projectModel = m => ({id: m.id, name: m.name, provider: m.provider, reasoning: !!m.reasoning, contextWindow: m.contextWindow});

// Until a model is configured the kernel hands out a placeholder model whose id is "unknown".
// It stands for "nothing chosen yet", so it must never reach the interface as a model name.
export const configuredModel = session => (session?.model?.id && session.model.id !== 'unknown' ? session.model : null);

export function createSessionModels({sync, available}) {
  return Object.freeze({

    async sync() {
      const started=performance.now();
      try {await sync();}
      finally {console.info('[model-list]',JSON.stringify({phase:'sync',durationMs:Math.round(performance.now()-started)}));}
    },
    async available() {
      const started=performance.now();
      try {return await available();}
      finally {console.info('[model-list]',JSON.stringify({phase:'discovery',durationMs:Math.round(performance.now()-started)}));}
    },

    project(session, models) {
      return {current: configuredModel(session)?.id ?? null, models: models.map(projectModel)};
    },
  });
}
