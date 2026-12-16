import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {readJsonFile, writeJsonFileAtomic} from '../../core/json-store.mjs';
import {t} from '../../core/i18n.mjs';
import {PiPromptRules} from '../../shared/prompt-rules.js';

const defaults = () => ({content:'', enabled:true, append:'', selections:{}});
const fail = (key, status = 400, values) => Object.assign(new Error(t(key, values)), {status});
const samePath = (a, b) => path.relative(a, b) === '';
const contentParts = parts => parts.filter(part => part?.trim()).join('\n\n');

function readNative(file) {
  try { return fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''); }
  catch (error) { if (error.code !== 'ENOENT') throw error; return ''; }
}

export function createPromptSettings({file, agentDir, workspaceId, nativeSources, renderSystemPreview = undefined}) {
  const saved = () => readJsonFile(file, () => ({}));

  function layers(cwd, data, override = {}) {
    const id = workspaceId(cwd);
    if (!id) throw fail('prompt.invalidWorkspace', 404);
    const native = nativeSources(cwd);
    const system = {...defaults(), ...data.system, ...override.system};
    const project = {...defaults(), ...data.projects?.[id], ...override.project};
    const groups = {system:{...system, sources:[]}, project:{...project, sources:[]}};

    function add(target, filePath, type, scope, defaultEnabled, content = undefined) {
      if (!filePath) return;
      const group = groups[target];
      const preference = Object.hasOwn(group.selections, filePath) ? group.selections[filePath] : null;
      group.sources.push({path:filePath, type, scope, content:content ?? readNative(filePath), preference, defaultEnabled,
        enabled:preference ?? defaultEnabled});
    }

    for (const type of ['system', 'append']) {
      const globalPath = native.global?.[type];
      const projectPath = native.effective?.[type];
      const projectSource = projectPath && projectPath !== globalPath ? projectPath : null;
      add('project', projectSource, type, 'project', true);
      const projectEnabled = projectSource && groups.project.sources.at(-1).enabled;
      add('system', globalPath, type, 'agent', !projectEnabled);
    }
    for (const entry of native.context) {
      const directory = path.dirname(entry.path);
      const scope = samePath(directory, agentDir) ? 'agent' : samePath(directory, cwd) ? 'project' : 'parent';
      add(scope === 'agent' ? 'system' : 'project', entry.path, 'context', scope,
        scope !== 'parent' || native.readParentAgents, entry.content);
    }
    return groups;
  }

  function composition(groups, rolePrompt = '') {
    const {system, project} = groups;
    const native = type => [...project.sources, ...system.sources].filter(source => source.type === type && source.enabled);
    const bases = native('system');
    const contextFiles = [...system.sources, ...project.sources].filter(source => source.type === 'context' && source.enabled)
      .map(({path:sourcePath, content}) => ({path:sourcePath, content}));
    const additions = [
      ...['system', 'project'].flatMap(scope => {
        const layer = groups[scope];
        return [{scope, type:'own', content:layer.enabled ? layer.content : ''},
          {scope, type:'addition', content:layer.append}];
      }),
      {scope:'role', type:'addition', content:rolePrompt},
    ].filter(section => section.content.trim());
    const appendSections = [...bases.slice(1), ...native('append'), ...additions].filter(section => section.content.trim());
    return {customPrompt:bases[0]?.content, appendSystemPrompt:contentParts(appendSections.map(section => section.content)),
      addedPrompt:contentParts(additions.map(section => section.content)), contextFiles,
      preview:{base:bases[0] ?? null, append:appendSections, contextFiles}};
  }

  const previewWithText = (cwd, prompt) => renderSystemPreview
    ? {...prompt.preview, text:renderSystemPreview(cwd, prompt)} : prompt.preview;

  function snapshot(cwd, scope, data, override = undefined, rolePrompt = '') {
    const groups = layers(cwd, data, override);
    const {sources, selections, ...values} = groups[scope];
    const revision = createHash('sha256').update(JSON.stringify([values, selections])).digest('hex');
    const value = {...values, sources, revision,
      exists:!!(values.content || values.append || Object.keys(selections).length || !values.enabled), editPath:file};
    if (!override) return value;
    const prompt = composition(groups, rolePrompt);
    return {...value, preview:previewWithText(cwd, prompt)};
  }

  function editor(scope) {
    return {
      read:cwd => snapshot(cwd, scope, saved()),
      save(cwd, input, rolePrompt = '') {
        const data = saved();
        const before = snapshot(cwd, scope, data);
        const action = input?.action;
        const fields = action === 'reset' ? ['action', 'revision'] : ['action', 'revision', 'content', 'append', 'enabled', 'selections'];
        if (!['save', 'reset', 'preview'].includes(action) || typeof input.revision !== 'string' ||
            Object.keys(input).some(key => !fields.includes(key))) throw fail('prompt.invalidPayload');
        if (input.revision !== before.revision) throw fail('prompt.conflict', 409);

        const id = workspaceId(cwd);
        const current = {...defaults(), ...(scope === 'system' ? data.system : data.projects?.[id])};
        const next = action === 'reset' ? defaults() : {...current};
        if (action !== 'reset') {
          const {content, append = current.append, enabled = current.enabled, selections = []} = input;
          if (typeof content !== 'string' || typeof append !== 'string' || typeof enabled !== 'boolean' || !Array.isArray(selections)) {
            throw fail('prompt.invalidPayload');
          }
          if (Math.max(content.length, append.length) > PiPromptRules.maxLength) {
            throw fail('prompt.tooLong', 400, {max:PiPromptRules.maxLength});
          }
          const paths = new Set(before.sources.map(source => source.path));
          const choices = new Map(Object.entries(current.selections));
          for (const selection of selections) {
            if (!paths.has(selection?.path) || (selection.enabled !== null && typeof selection.enabled !== 'boolean')) {
              throw fail('prompt.invalidPayload');
            }
            if (selection.enabled === null) choices.delete(selection.path);
            else choices.set(selection.path, selection.enabled);
          }
          Object.assign(next, {content, append, enabled, selections:Object.fromEntries(choices)});
        }
        if (action === 'preview') return {ok:true, ...snapshot(cwd, scope, data, {[scope]:next}, rolePrompt)};
        if (scope === 'system') data.system = next;
        else (data.projects ??= {})[id] = next;
        writeJsonFileAtomic(file, data, {indent:2});
        return {ok:true, ...snapshot(cwd, scope, data)};
      },
    };
  }

  return {system:editor('system'), project:editor('project'),
    resolve(cwd, rolePrompt = '') {
      const prompt = composition(layers(cwd, saved()), rolePrompt);
      return {...prompt, preview:previewWithText(cwd, prompt)};
    }};
}
