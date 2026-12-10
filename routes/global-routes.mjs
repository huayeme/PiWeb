import { t } from '../core/i18n.mjs';

export function createGlobalRequestHandler({json,readJson,promptSettings,requestWorkspace,authProviders,authLogin,authLogout,authReply,authAbort,settingsGet,settingsPost,sessions,dirs,browseDirs,addDir,removeDir,renameDir,starSession,renameSession,archiveSession}) {
  return async function handle(req,res,url) {
    if (req.method === "GET" && url.pathname === "/api/auth") return authProviders(res);
    if (req.method === "POST" && url.pathname === "/api/auth/login") return authLogin(req, res);
    if (req.method === "POST" && url.pathname === "/api/auth/logout") return authLogout(req, res);
    if (req.method === "POST" && url.pathname === "/api/auth/reply") return authReply(req, res);
    if (req.method === "POST" && url.pathname === "/api/auth/abort") return authAbort(req, res);
    if (url.pathname === '/api/prompt-settings') {
      try {
        if (req.method === 'GET') return json(res, promptSettings.read(url.searchParams.get('scope'), requestWorkspace(req,url)));
        if (req.method === 'POST') return json(res, promptSettings.save({...await readJson(req), dir:requestWorkspace(req,url)}));
        return json(res, {error:t('error.unsupportedAction')}, 405);
      } catch (error) { return json(res, {error:error.message}, error.status || 500); }
    }
    if (req.method === "GET" && url.pathname === "/api/settings") return settingsGet(req, res);
    if (req.method === "POST" && url.pathname === "/api/settings") return settingsPost(req, res);
    if (req.method === 'GET' && url.pathname === '/api/sessions') return sessions(req,res,url);
    if (req.method === 'GET' && url.pathname === '/api/dirs') return dirs(req,res,url);
    if (req.method === 'GET' && url.pathname === '/api/dirs/browse') return browseDirs(req,res,url);
    if (req.method === 'POST' && url.pathname === '/api/dirs/add') return addDir(req,res);
    if (req.method === 'POST' && url.pathname === '/api/dirs/rename') return renameDir(req,res);
    if (req.method === 'POST' && url.pathname === '/api/dirs/remove') return removeDir(req,res);
    if (req.method === 'POST' && url.pathname === '/api/session/star') return starSession(req,res);
    if (req.method === 'POST' && url.pathname === '/api/session/rename') return renameSession(req,res);
    if (req.method === 'POST' && url.pathname === '/api/session/archive') return archiveSession(req,res);
    return false;
  };
}
