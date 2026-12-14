import {existsSync} from 'node:fs';
import {mkdtemp, open, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {t} from '../../core/i18n.mjs';
import {readSessionPreferences} from '../../core/session-preferences.mjs';
import {PiChatRules} from '../../shared/chat-rules.js';

const mimes = {md:'text/markdown; charset=utf-8', json:'application/json; charset=utf-8',
  html:'text/html; charset=utf-8', jsonl:'application/x-ndjson; charset=utf-8', pdf:'text/html; charset=utf-8'};

function exportName(manager, format) {
  const firstUser = manager.getEntries().find(entry => entry.type === 'message' && entry.message.role === 'user')?.message.content;
  const firstText = Array.isArray(firstUser) ? firstUser.filter(part => part.type === 'text').map(part => part.text).join(' ') : firstUser;
  const title = (manager.getSessionName?.() || firstText || '').replace(/\s+/gu, ' ').trim().slice(0, PiChatRules.sessionTitleLength);
  let stem = title.replace(/[<>:"/\\|?*\p{Cc}]/gu, '_').replace(/[ .]+$/u, '');
  if (/^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/iu.test(stem)) stem = '_' + stem;
  return `${stem || t('session.untitled')}.${format}`.toWellFormed();
}

function messageMarkdown(manager) {
  const assistant = (readSessionPreferences(manager).name || PiChatRules.aiName).replace(/[\r\n]+/g, ' ');
  return manager.getBranch().flatMap(entry => {
    if (entry.type !== 'message' || !['user','assistant'].includes(entry.message.role)) return [];
    const {role, content} = entry.message;
    const text = typeof content === 'string' ? content :
      (content ?? []).filter(part => part.type === 'text').map(part => part.text).join('\n');
    const heading = `## ${role === 'user' ? t('chat.userName') : assistant}`;
    return [text ? `${heading}\n\n${text}` : heading];
  }).join('\n\n');
}

const escape = value => value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
function printable(manager, name) {
  const title = escape(name.replace(/\.pdf$/u, ''));
  const messages = messageMarkdown(manager).split(/\n(?=## )/u).map(section => '<pre>' + escape(section) + '</pre>').join('');
  return `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>${title}</title>
    <style>body{font:16px/1.65 system-ui,sans-serif;color:#111;margin:2rem}pre{font:inherit;white-space:pre-wrap;overflow-wrap:anywhere}h1{font-size:1.4em}button{font:inherit}@media print{body{margin:0}button{display:none}}</style>
    <button type="button">${escape(t('session.printPdf'))}</button><h1>${title}</h1><main>${messages}</main>
    <script>document.querySelector('button').onclick = () => window.print(); window.addEventListener('load', () => window.print());</script></html>`;
}

export async function exportSession(manager, format) {
  if (!Object.hasOwn(mimes, format)) throw Object.assign(new Error(t('session.exportFormat')), {status:400});
  const name = exportName(manager, format);
  const fallbackName = `session-${String(manager.getSessionId()).replace(/[^a-zA-Z0-9-]/g, '')}.${format}`;
  const mime = mimes[format];
  if (['md', 'json', 'pdf'].includes(format)) {
    const data = Buffer.from(format === 'json' ? JSON.stringify(manager.getEntries(), null, 2) :
      format === 'pdf' ? printable(manager, name) : messageMarkdown(manager));
    return {name, fallbackName, mime, size:data.length, data, printable:format === 'pdf', cleanup:async () => {}};
  }
  const file = manager.getSessionFile?.();
  if (format === 'html' && (!file || !existsSync(file))) {
    throw Object.assign(new Error(t('session.exportNoHistory')), {status:409});
  }
  const directory = await mkdtemp(path.join(tmpdir(), 'piweb-export-'));
  const target = path.join(directory, `session.${format}`);
  let handle;
  const cleanup = async () => {
    try { await handle?.close(); }
    finally { await rm(directory, {recursive:true, force:true}); }
  };
  try {
    if (format === 'html') await manager.exportHtml(target);
    else manager.exportJsonl(target);
    handle = await open(target, 'r');
    return {name, fallbackName, mime, size:(await handle.stat()).size, handle, cleanup};
  } catch (error) {
    await cleanup();
    throw error;
  }
}
