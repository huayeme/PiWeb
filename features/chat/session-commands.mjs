import { t } from '../../core/i18n.mjs';
import { PiChatRules } from '../../shared/chat-rules.js';

const hints = new Map([['model', '<provider/model>'], ['thinking', '<level>'], ['compact', '[instructions]'], ['export', '[html|jsonl]']]);

export function createSessionCommands({fallbackCwd}) {
  const builtin = PiChatRules.webCommands.map(name => ({
    name, description: t(`cmd.desc.${name}`), argumentHint:hints.get(name), source: 'builtin',
  }));
  const builtinNames = new Set(builtin.map(c => c.name));
  return Object.freeze({

    commands(record) {
      const session = record?.session;
      const rest = [];
      try {

        for (const c of session?.getExtensionCommands() || []) {
          if (builtinNames.has(c.name)) continue;
          rest.push({name: c.invocationName || c.name, description: c.description || t('cmd.defaultExtension'), source: "extension"});
        }
        if (session?.skillCommandsEnabled()) for (const s of session.getSkills())
          rest.push({name: `skill:${s.name}`, description: s.description || t('cmd.defaultSkill'), source: "skill"});
        for (const p of session?.getPrompts() || [])
          rest.push({name: p.name, description: p.description || t('cmd.defaultPrompt'), argumentHint: p.argumentHint, source: "prompt"});
      } catch {}
      rest.sort((a, b) => a.name.localeCompare(b.name));
      return [...builtin, ...rest];
    },

    cwd(record) {
      return record?.session?.sessionManager?.getCwd?.() || fallbackCwd();
    },
  });
}
