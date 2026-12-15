import {createWriteStream, existsSync} from 'node:fs';
import {mkdtemp, open, readFile, rm} from 'node:fs/promises';
import {createRequire} from 'node:module';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {pipeline} from 'node:stream/promises';
import {fileURLToPath} from 'node:url';
import {t} from '../../core/i18n.mjs';
import {readSessionPreferences} from '../../core/session-preferences.mjs';
import {PiChatRules} from '../../shared/chat-rules.js';

const mimes = {md:'text/markdown; charset=utf-8', json:'application/json; charset=utf-8',
  html:'text/html; charset=utf-8', jsonl:'application/x-ndjson; charset=utf-8', pdf:'application/pdf'};
const pdfFont = fileURLToPath(new URL('../../public/vendor/fonts/HarmonyOS_Sans_SC_Regular.woff2', import.meta.url));
const loadPdfDependency = createRequire(import.meta.url);
let pdfFontBuffer;

function exportName(manager, format) {
  const firstUser = manager.getEntries().find(entry => entry.type === 'message' && entry.message.role === 'user')?.message.content;
  const firstText = Array.isArray(firstUser) ? firstUser.filter(part => part.type === 'text').map(part => part.text).join(' ') : firstUser;
  const title = (manager.getSessionName?.() || firstText || '').replace(/\s+/gu, ' ').trim().slice(0, PiChatRules.sessionTitleLength);
  let stem = title.replace(/[<>:"/\\|?*\p{Cc}]/gu, '_').replace(/[ .]+$/u, '');
  if (/^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/iu.test(stem)) stem = '_' + stem;
  return `${stem || t('session.untitled')}.${format}`.toWellFormed();
}

function* conversation(manager) {
  const assistant = (readSessionPreferences(manager).name || PiChatRules.aiName).replace(/[\r\n]+/g, ' ');
  for (const entry of manager.getBranch()) {
    if (entry.type !== 'message' || !['user','assistant'].includes(entry.message.role)) continue;
    const {role, content} = entry.message;
    const text = typeof content === 'string' ? content :
      (content ?? []).filter(part => part.type === 'text').map(part => part.text).join('\n');
    const images = Array.isArray(content) ? content.filter(part => part.type === 'image').length : 0;
    yield {label:role === 'user' ? t('chat.userName') : assistant, text, images};
  }
}

async function writePdf(manager, name, target) {
  const PDFDocument = loadPdfDependency('pdfkit');
  // PDFKit can embed a TrueType subset of this WOFF2 font after its glyph tables are decoded.
  pdfFontBuffer ??= readFile(pdfFont).then(loadPdfDependency('wawoff2').decompress).then(bytes => Buffer.from(bytes))
    .catch(error => { pdfFontBuffer = undefined; throw error; });
  const title = name.slice(0, -4);
  const document = new PDFDocument({size:'A4', margin:48, font:await pdfFontBuffer, info:{Title:title}});
  const writing = pipeline(document, createWriteStream(target, {flags:'wx', mode:0o600}));
  try {
    document.fontSize(19).text(title).moveDown(0.9);
    for (const {label, text, images} of conversation(manager)) {
      if (document.y > document.page.height - document.page.margins.bottom - 40) document.addPage();
      document.fillColor('#324a68').fontSize(12).text(label).moveDown(0.25);
      document.fillColor('#17212f').fontSize(10.5);
      if (text) document.text(text, {lineGap:3});
      if (images) document.text(t('session.pdfImages', {count:images}));
      document.moveDown(1);
    }
    document.end();
  } catch (error) { document.destroy(error); }
  await writing;
}

export async function exportSession(manager, format) {
  if (!Object.hasOwn(mimes, format)) throw Object.assign(new Error(t('session.exportFormat')), {status:400});
  const name = exportName(manager, format);
  const fallbackName = `session-${String(manager.getSessionId()).replace(/[^a-zA-Z0-9-]/g, '')}.${format}`;
  const mime = mimes[format];
  if (format === 'md' || format === 'json') {
    const data = Buffer.from(format === 'json' ? JSON.stringify(manager.getEntries(), null, 2) :
      [...conversation(manager)].map(({label, text}) => text ? `## ${label}\n\n${text}` : `## ${label}`).join('\n\n'));
    return {name, fallbackName, mime, size:data.length, data, cleanup:async () => {}};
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
    if (format === 'pdf') await writePdf(manager, name, target);
    else if (format === 'html') await manager.exportHtml(target);
    else manager.exportJsonl(target);
    handle = await open(target, 'r');
    return {name, fallbackName, mime, size:(await handle.stat()).size, handle, cleanup};
  } catch (error) {
    await cleanup();
    throw error;
  }
}
