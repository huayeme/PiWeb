import { t } from '../../core/i18n.mjs';

export function createSlashCommandHandler({ sessionRegistry, readJson, json, syncModels }) {
  return async function runCommand(req, res) {
    const commands = sessionRegistry.commandOperations();
    const { text: raw } = await readJson(req);
    const text = String(raw || '').trim();
    const m = /^\/([^\s]+)(?:\s+([\s\S]*))?$/.exec(text);
    if (!m) return json(res, { error: t('cmd.notACommand') }, 400);
    const name = m[1], rest = (m[2] || '').trim();
    if ((await commands.archived()) && !['tree', 'session', 'copy', 'export'].includes(name)) {
      return json(res, { error: t('error.archivedReadOnlyUnarchive') }, 403);
    }
    const reply = out => json(res, { command: name, ...out });
    try {
      if (commands.streaming() && name !== 'compact') return reply({ error: t('error.runningStopFirst') });

      if (name === 'tree') return reply({ open: 'tree' });
      if (name === 'model') {
        if (!rest) return reply({ open: 'model' });
        const result = await commands.applySetting('model', rest);
        if (!result) return reply({ open: 'model', query: rest });
        return reply({ text: t('cmd.currentModel', { model: result.model.slice(result.model.indexOf('/') + 1) }) });
      }
      if (name === 'thinking') {
        const levels = [...await commands.readCommandState('thinking')];
        if (!rest) return reply({ open: 'thinking', levels });
        const result = await commands.applySetting('thinking', rest);
        if (result.invalid) {
          return reply({ error: t('chat.noSuchThinkingLevel', { level: rest, levels: result.levels.join(' / ') }), levels: result.levels });
        }
        return reply({ text: t('chat.thinkingLevelNow', { level: result.thinking }), levels });
      }
      if (name === 'settings') return reply({ open: 'settings' });
      if (name === 'reload') {
        await syncModels();
        commands.reloadResources();
        return reply({ open: 'reload' });
      }
      if (name === 'new' || name === 'resume') return reply({ open: name });
      if (name === 'name') {
        if (!rest) return reply({ text: t('session.currentName', { name: (await commands.readCommandState('name')) || t('session.noName') }) });
        await commands.renameSession(rest);
        return reply({ text: t('session.nameChanged', { name: rest }) });
      }
      if (name === 'session') {
        const s = await commands.readCommandState('session');
        const tokens = s.tokens;
        const lines = [
          t('session.info.name', { name: s.name || t('session.noName') }),
          t('session.info.id', { id: s.sessionId || '—' }),
          t('session.info.file', { file: s.sessionFile || t('session.memoryOnly') }),
          t('session.info.cwd', { cwd: s.cwd }),
          t('session.info.model', { model: s.model === null ? '—' : s.model }),
          t('session.info.messages', { total: s.totalMessages ?? '—', user: s.userMessages ?? '—', assistant: s.assistantMessages ?? '—', tools: s.toolCalls ?? '—' }),
          t('session.info.usage', { input: tokens.input ?? 0, output: tokens.output ?? 0, cacheRead: tokens.cacheRead ?? 0, total: tokens.total ?? 0 }),
          t('session.info.cost', { cost: s.cost ?? 0 }),
        ];
        return reply({ text: lines.join('\n') });
      }
      if (name === 'copy') {
        const copied = await commands.readCommandState('copy');
        if (!copied) return reply({ error: t('cmd.nothingToCopy') });
        return reply({ copy: copied, text: t('cmd.copiedToClipboard') });
      }
      if (name === 'export') {
        const file = await commands.exportSession(rest);
        return reply({ text: t('cmd.exported', { file }) });
      }
      if (name === 'compact') {
        const r = await commands.compactSession(rest || undefined);
        return reply({ text: t('cmd.compacted'), detail: r });
      }
      if (await commands.executeExtensionCommand?.(name, rest)) return reply({ok:true});
      return reply({ send:text });
    } catch (error) {
      return reply({ error: error?.message || String(error) });
    }
  };
}
