import {gzip} from 'node:zlib';

export function sendText(res, body, headers = {}, code = 200) {
  const data = Buffer.from(body);
  const accepts = String(res.req?.headers?.['accept-encoding'] || '').split(',').some(part => {
    const [name, ...params] = part.trim().split(';');
    return name === 'gzip' && !params.some(p => /^\s*q\s*=\s*0(?:\.0*)?\s*$/.test(p));
  });
  const output = {...headers, vary: 'Accept-Encoding', 'content-length': data.length};
  if (!accepts || data.length < 1024) return res.writeHead(code, output).end(data);
  gzip(data, {level: 6}, (error, compressed) => {
    if (res.destroyed) return;
    if (error) return res.writeHead(code, output).end(data);
    res.writeHead(code, {...output, 'content-encoding': 'gzip', 'content-length': compressed.length}).end(compressed);
  });
}

export function sendJson(res, obj, code = 200, headers = {}) {
  return sendText(res, JSON.stringify(obj), {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
    ...headers,
  }, code);
}
