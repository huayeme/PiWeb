export const projectModel = m => ({
  id: m.id, name: m.name, provider: m.provider, reasoning: !!m.reasoning,
  input: Array.isArray(m.input) ? m.input : ['text'], contextWindow: m.contextWindow,
});

export function configuredModel(session) {
  const model = session?.model;
  return model?.id && model.id !== 'unknown' ? model : null;
}

export function sessionUsage(session) {
  let usage;
  // Optional telemetry must not prevent a completed turn from being delivered.
  try { usage = session.getContextUsage?.(); } catch { usage = null; }
  return {
    thinkingLevel:session.thinkingLevel ?? null,
    contextPercent:Number.isFinite(usage?.percent) ? Math.round(usage.percent) : null,
  };
}

export function createSessionModels({available, nameFor}) {
  return Object.freeze({
    available,

    async project(session, models) {
      const ids = [...new Set(models.map(model => model.provider))];
      const names = new Map(await Promise.all(ids.map(async id =>
        /** @type {const} */ ([id, session?.modelRuntime?.getProvider?.(id)?.name ?? await nameFor?.(id)]))));
      const current = configuredModel(session);
      return {current:current?.id ?? null, currentProvider:current?.provider ?? null,
        unavailableModel:session?.unavailableModel ?? null,
        models:models.map(m => ({...projectModel(m), providerName:names.get(m.provider)}))};
    },
  });
}
