export async function dispatchRouteGroups(groups, req, res, url, log = console.error) {
  let failure = null;
  for (const [module, handle] of groups) {
    try {
      if (await handle(req, res, url) !== false) return { handled: true };
    } catch (error) {
      if (error?.code !== 'MODULE_UNAVAILABLE') throw error;
      log(`[PiWeb] ${module}:`, error.message);
      failure = error;
    }
  }
  return { handled: false, failure };
}
