import { t } from '../core/i18n.mjs';

const errors = new Map([
  ['updateUnavailable', 'update.error'],
  ['updateMissingGh', 'update.missingGh'],
  ['updateCheckFailed', 'update.checkFailed'],
  ['updateBusy', 'update.running'],
  ['updateVersionChanged', 'update.checkAgain'],
]);

export function createUpdateRequestHandler({ updates, json, readJson, log }) {
  return async function handle(req, res, url) {
    const checking = url.pathname === '/api/updates/check';
    if (!checking && url.pathname !== '/api/updates') return false;
    if (req.method !== 'GET' && (checking || req.method !== 'POST')) {
      return json(res, {error:t('site.methodNotAllowed')}, 405, {allow:checking ? 'GET' : 'GET, POST'});
    }
    if (!updates) return json(res, { error:t('update.error'), code:'updateUnavailable' }, 503);
    try {
      if (req.method === 'GET') return json(res, await (checking ? updates.check() : updates.state()));
      const body = await readJson(req, {limit:1024});
      const version = typeof body?.version === 'string' ? body.version.trim() : '';
      return json(res, await updates.install(version), 202);
    } catch (error) {
      const key = errors.get(error.code);
      if (key) return json(res, {error:t(key), code:error.code}, error.status || 503);
      if (error.status >= 400 && error.status < 500) return json(res, {error:error.message}, error.status);
      log.error('updates-error', {message:error.message});
      return json(res, {
        error:t(checking ? 'update.checkFailed' : 'update.error'),
        code:checking ? 'updateCheckFailed' : 'updateUnavailable',
      }, checking ? 502 : 503);
    }
  };
}
