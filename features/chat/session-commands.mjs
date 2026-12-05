import { t } from '../../core/i18n.mjs';

const WEB_COMMANDS = [
  ['settings'], ['model', '<provider/model>'], ['tree'], ['thinking', '<level>'],
  ['export'], ['copy'], ['name'], ['session'], ['new'], ['compact'], ['resume'], ['reload'],
];

export function createSessionCommands({fallbackCwd}) {
  const builtin = WEB_COMMANDS.map(([name, argumentHint]) => ({
    name, description: t(`cmd.desc.${name}`), argumentHint, source: 'builtin',
  }));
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
