import { t } from '../../core/i18n.mjs';

const WEB_COMMANDS = new Set(["tree", "model", "thinking", "settings", "new", "resume", "name", "session", "copy", "export", "compact", "reload"]);

export function createSessionCommands({builtinCommands, fallbackCwd}) {

  // Kernel commands arrive with English descriptions; the ones this interface shows are named here.
  const describe = c => { const key = `cmd.desc.${c.name}`; const text = t(key); return text === key ? c.description : text; };
  const builtin = builtinCommands.filter(c => WEB_COMMANDS.has(c.name)).map(c => ({...c, description: describe(c), source: "builtin"}));
  const builtinNames = new Set(builtin.map(c => c.name));
  return Object.freeze({

    commands(record) {
      const session = record?.session;
      const rest = [];
      try {

        for (const c of session?.extensionRunner?.getRegisteredCommands?.() || []) {
          if (builtinNames.has(c.name)) continue;
          rest.push({name: c.invocationName || c.name, description: c.description || t('cmd.defaultExtension'), source: "extension"});
        }
        const loader = session?.resourceLoader;
        if (loader) {
          const skillsOn = session?.settingsManager?.getEnableSkillCommands?.() !== false;
          if (skillsOn) for (const s of loader.getSkills()?.skills || [])
            rest.push({name: `skill:${s.name}`, description: s.description || t('cmd.defaultSkill'), source: "skill"});
          for (const p of loader.getPrompts()?.prompts || [])
            rest.push({name: p.name, description: p.description || t('cmd.defaultPrompt'), argumentHint: p.argumentHint, source: "prompt"});
        }
      } catch {}
      rest.sort((a, b) => a.name.localeCompare(b.name));
      return [...builtin, ...rest];
    },

    cwd(record) {
      return record?.session?.sessionManager?.getCwd?.() || fallbackCwd();
    },
  });
}
