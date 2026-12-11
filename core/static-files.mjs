import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PiWorkspaceLink } from '../shared/workspace-link.js';

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.ttf': 'font/ttf',
  '.webmanifest': 'application/manifest+json',
};

const mimeOf = file => MIME_TYPES[path.extname(file)] || 'application/octet-stream';

export function createStaticFileHandler({ dir, publicDir }) {
  const signetStyle = (() => {
    try { return fileURLToPath(new URL('./public/style.css', import.meta.resolve('node-signet'))); }
    catch { return null; }
  })();
  const katexRoot = (() => {
    try { return fs.realpathSync(path.dirname(fileURLToPath(import.meta.resolve('katex/dist/katex.min.js')))); }
    catch { return null; }
  })();
  const assets = new Map([
    ['/shared/chat-rules.js', 'shared/chat-rules.js'],
    ['/shared/error-format.js', 'shared/error-format.js'],
    ['/shared/i18n.js', 'shared/i18n.js'],
    ['/shared/message-content.js', 'shared/message-content.js'],
    ['/shared/prompt-rules.js', 'shared/prompt-rules.js'],
    ['/shared/voice-rules.js', 'shared/voice-rules.js'],
    ['/shared/workspace-link.js', 'shared/workspace-link.js'],
    ...(signetStyle ? [['/signet/style.css', signetStyle]] : []),
  ]);

  return async function serveStatic(req, res, url, site) {
    if (!['GET', 'HEAD'].includes(req.method)) {
      res.writeHead(405, { allow: 'GET, HEAD' }).end();
      return true;
    }
    const { pathname, search } = url;
    if (pathname.startsWith('/vendor/katex/')) {
      if (!katexRoot) { res.writeHead(404).end(); return true; }
      const wanted = path.resolve(katexRoot, '.' + pathname.slice('/vendor/katex'.length));
      try {
        if (!wanted.startsWith(katexRoot + path.sep)) throw Object.assign(new Error('forbidden'), { code: 'EACCES' });
        const real = await fs.promises.realpath(wanted);
        if (!real.startsWith(katexRoot + path.sep)) throw Object.assign(new Error('forbidden'), { code: 'EACCES' });
        const data = await fs.promises.readFile(real);
        res.writeHead(200, {
          'content-type': mimeOf(real),
          'content-length': data.length,
          'cache-control': 'public, max-age=86400',
          'x-content-type-options': 'nosniff',
        });
        res.end(req.method === 'HEAD' ? undefined : data);
      } catch (error) {
        res.writeHead(['EACCES', 'ENOENT', 'ENOTDIR', 'EISDIR'].includes(error.code) ? 404 : 500).end();
      }
      return true;
    }
    try {
      const decoded = decodeURIComponent(pathname);
      if (decoded === '/' || path.resolve(publicDir, '.' + decoded) === path.join(publicDir, 'index.html')) {
        if (!site.getUser(req) || !site.complete) {
          res.writeHead(303, { location: '/setup.html' + PiWorkspaceLink.search(search), 'cache-control': 'no-store' }).end();
          return true;
        }
      }
      const asset = assets.get(decoded);
      const file = asset ? path.resolve(dir, asset) : path.resolve(publicDir, '.' + (decoded === '/' ? '/index.html' : decoded));
      if (!asset && !file.startsWith(publicDir + path.sep)) { res.writeHead(403).end(); return true; }
      const real = await fs.promises.realpath(file);
      const allowed = asset
        ? await fs.promises.realpath(path.dirname(path.resolve(dir, asset)))
        : await fs.promises.realpath(publicDir);
      if (!real.startsWith(allowed + path.sep)) { res.writeHead(403).end(); return true; }
      const data = await fs.promises.readFile(real);
      const cache = pathname.startsWith('/vendor/fonts/') ? 'public, max-age=31536000, immutable' : 'no-cache';
      res.writeHead(200, {
        'content-type': mimeOf(file),
        'content-length': data.length,
        'cache-control': cache,
        'x-content-type-options': 'nosniff',
      });
      res.end(req.method === 'HEAD' ? undefined : data);
    } catch (error) {
      res.writeHead(error instanceof URIError ? 400 : ['ENOENT', 'ENOTDIR', 'EISDIR'].includes(error.code) ? 404 : 500).end();
    }
    return true;
  };
}
