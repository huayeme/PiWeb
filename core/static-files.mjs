import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { gzip as gzipCallback } from 'node:zlib';
import { PiWorkspaceLink } from '../shared/workspace-link.js';

const gzip = promisify(gzipCallback);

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

const COMPRESSIBLE_EXTS = new Set(['.html', '.js', '.mjs', '.css', '.svg', '.webmanifest']);
const GZIP_MIN_BYTES = 1024;

const mimeOf = file => MIME_TYPES[path.extname(file)] || 'application/octet-stream';
const isCompressible = file => COMPRESSIBLE_EXTS.has(path.extname(file));
const etagOf = stat => `W/"${stat.size.toString(16)}-${Math.trunc(stat.mtimeMs).toString(16)}"`;

function acceptsGzip(req) {
  return String(req.headers?.['accept-encoding'] || '').split(',').some(part => {
    const [name, ...params] = part.trim().split(';');
    return name === 'gzip' && !params.some(p => /^\s*q\s*=\s*0(?:\.0*)?\s*$/.test(p));
  });
}

function etagMatches(header, etag) {
  if (typeof header !== 'string' || !header.trim()) return false;
  if (header.trim() === '*') return true;
  const normalized = etag.replace(/^W\//, '');
  return header.split(',').some(token => token.trim().replace(/^W\//, '') === normalized);
}

async function serveFile(req, res, real, { contentType, cacheControl }) {
  const stat = await fs.promises.stat(real);
  if (!stat.isFile()) throw Object.assign(new Error('not a file'), { code: 'EISDIR' });
  const etag = etagOf(stat);
  const compressible = isCompressible(real);
  const baseHeaders = {
    etag,
    'cache-control': cacheControl,
    'x-content-type-options': 'nosniff',
    ...(compressible ? { vary: 'Accept-Encoding' } : {}),
  };

  if (etagMatches(req.headers?.['if-none-match'], etag)) {
    res.writeHead(304, baseHeaders).end();
    return;
  }

  if (req.method === 'HEAD') {
    res.writeHead(200, {
      ...baseHeaders,
      'content-type': contentType,
      'content-length': stat.size,
    }).end();
    return;
  }

  const data = await fs.promises.readFile(real);
  if (compressible && data.length >= GZIP_MIN_BYTES && acceptsGzip(req)) {
    const compressed = await gzip(data, { level: 6 });
    res.writeHead(200, {
      ...baseHeaders,
      'content-type': contentType,
      'content-encoding': 'gzip',
      'content-length': compressed.length,
    }).end(compressed);
    return;
  }

  res.writeHead(200, {
    ...baseHeaders,
    'content-type': contentType,
    'content-length': data.length,
  }).end(data);
}

export function createStaticFileHandler({ dir, publicDir, workspaceIdForBookmark }) {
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
        await serveFile(req, res, real, { contentType: mimeOf(real), cacheControl: 'public, max-age=86400' });
      } catch (error) {
        res.writeHead(['EACCES', 'ENOENT', 'ENOTDIR', 'EISDIR'].includes(error.code) ? 404 : 500).end();
      }
      return true;
    }
    try {
      const decoded = decodeURIComponent(pathname);
      if (decoded === '/' || path.resolve(publicDir, '.' + decoded) === path.join(publicDir, 'index.html')) {
        if (!site.getUser(req) || !site.complete) {
          const bookmark = new URLSearchParams(search);
          const workspaceId = workspaceIdForBookmark?.(bookmark.get('workspace'));
          if (workspaceId) bookmark.set('workspace', workspaceId);
          res.writeHead(303, { location: '/setup.html' + PiWorkspaceLink.search(bookmark), 'cache-control': 'no-store' }).end();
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
      const cacheControl = pathname.startsWith('/vendor/fonts/') ? 'public, max-age=31536000, immutable' : 'no-cache';
      await serveFile(req, res, real, { contentType: mimeOf(file), cacheControl });
    } catch (error) {
      res.writeHead(error instanceof URIError ? 400 : ['ENOENT', 'ENOTDIR', 'EISDIR'].includes(error.code) ? 404 : 500).end();
    }
    return true;
  };
}
