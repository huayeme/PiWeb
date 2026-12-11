import { apiNetworkError } from './api-json.js';
import { t } from '../../shared/i18n.js';
import { PiWorkspaceLink } from '../../shared/workspace-link.js';

export const PiApi = (() => {
  const origin = location.origin;
  const url = path => {
    const target = new URL(path, location.href);
    if (target.origin !== origin) throw new Error(t('site.sameOrigin'));
    return target.href;
  };
  let csrfCookie = null;
  const csrf = () => {
    if (!csrfCookie) return undefined;
    return document.cookie.split(';').map(part => part.trim())
      .find(part => part.startsWith(csrfCookie + '='))?.slice(csrfCookie.length + 1);
  };
  const request = async (input, init) => {
    const isRequest = input instanceof Request;
    const target = url(isRequest ? input.url : input);
    const method = String(init?.method || (isRequest ? input.method : 'GET')).toUpperCase();
    const headers = new Headers(init?.headers ?? (isRequest ? input.headers : undefined));
    if (!['GET', 'HEAD', 'OPTIONS'].includes(method)) {
      if (!csrf()) await request('/api/me', { cache: 'no-store' });
      const token = csrf();
      if (token) headers.set('x-csrf-token', token);
    }
    const response = await window.fetch(isRequest ? input : target, { ...init, headers }).catch(error => { throw apiNetworkError(error); });
    const cookieName = response.headers.get('x-pi-csrf-cookie');
    if (cookieName) csrfCookie = cookieName;
    if (response.headers.has('x-pi-site-entry')) {
      location.replace('/setup.html' + PiWorkspaceLink.search(location.search));
      throw new Error(t('auth.sessionExpired'));
    }
    return response;
  };
  const eventSource = (path, init) => {
    const source = new window.EventSource(url(path), init);
    let checking = false;
    source.addEventListener('error', () => {
      if (checking) return;
      checking = true;
      request('/api/site/access', { cache: 'no-store' }).catch(() => {}).finally(() => { checking = false; });
    });
    return source;
  };
  return Object.freeze({ base: '', origin, url, fetch: request, eventSource });
})();
