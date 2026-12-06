import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { t } from '../../core/i18n.mjs';
import { openOutputFile } from '../../core/output-files.mjs';
import { saveUploadBody } from '../../core/upload-body.mjs';
import { PiMessageContent } from '../../shared/message-content.js';

export function createSessionAttachments({ slot, findLiveSession, assertCurrent, attachmentDir }) {
  async function openDeliveredFile({sessionId, target}) {
    const record = sessionId ? findLiveSession(sessionId) : slot();
    if (!record) throw Object.assign(new Error(t('error.sessionMissing')), {statusCode:404});
    const manager = record.session.sessionManager;
    const declared = target && manager.getEntries().some(entry => entry.type === 'message' && entry.message.role === 'assistant' &&
      PiMessageContent.assistantParts(entry.message).some(part => part.attachments?.some(link => link.target === target)));
    if (!declared) throw Object.assign(new Error(t('file.notDelivered')), {statusCode:403});
    const cwd = manager.getCwd();
    return openOutputFile(target, {cwd});
  }

  async function uploadInput({name, req}) {
    const record = slot();
    if (record) assertCurrent(record);
    await fs.promises.mkdir(attachmentDir, {recursive:true});
    const dest = path.join(attachmentDir, `${Date.now()}-${crypto.randomBytes(3).toString('hex')}-${name}`);
    const size = await saveUploadBody(req, dest, {beforeCommit: () => { if (record) assertCurrent(record); }});
    return {ok:true, path:dest, size};
  }

  return { openDeliveredFile, uploadInput };
}
