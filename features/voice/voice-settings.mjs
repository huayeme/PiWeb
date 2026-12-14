import {randomUUID} from 'node:crypto';
import {readJsonFile, writeJsonFileAtomic} from '../../core/json-store.mjs';
import {t} from '../../core/i18n.mjs';
import {PiVoiceRules} from '../../shared/voice-rules.js';

const defaults = {mode:'local', seconds:PiVoiceRules.maxSeconds, endpoint:'', model:'', account:'', key:'', revision:'local'};
const invalid = key => Object.assign(new Error(t(key)), {status:400});

function serviceUrl(value) {
  let url;
  try { url = new URL(value); }
  catch { throw invalid('voice.invalidSettings'); }
  if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password || url.hash) throw invalid('voice.invalidSettings');
  return url;
}

export function createVoiceSettings({file, getModelRuntime}) {
  const read = () => ({...defaults, ...readJsonFile(file, () => ({}))});
  const publicView = ({key, ...values}) => ({...values, hasKey:!!key});

  async function accountKey(ref, origin, signal) {
    const runtime = await getModelRuntime();
    const models = await runtime.getAvailable();
    const model = models.find(candidate => `${candidate.provider}/${candidate.id}` === ref);
    if (!model || !['openai-completions', 'openai-responses'].includes(model.api) ||
        !model.baseUrl || serviceUrl(model.baseUrl).origin !== origin) throw invalid('voice.incompatibleAccount');
    const result = await runtime.getAuth(model, {signal});
    if (!result?.auth.apiKey || (result.auth.baseUrl && serviceUrl(result.auth.baseUrl).origin !== origin)) {
      throw invalid('voice.incompatibleAccount');
    }
    return result.auth.apiKey;
  }

  return {
    read,
    view:() => publicView(read()),
    async save(input) {
      const current = read();
      const {mode, seconds, endpoint = '', model = '', account = '', key = '', revision} = input;
      if (!['local', 'online'].includes(mode) || !Number.isInteger(seconds) || seconds < 60 || seconds > PiVoiceRules.maximumSeconds ||
          ![endpoint, model, account, key].every(value => typeof value === 'string' && value.length <= 4096) ||
          (key && !/^[\x21-\x7e]+$/.test(key))) throw invalid('voice.invalidSettings');
      const assertRevision = () => {
        if (revision !== read().revision) throw Object.assign(new Error(t('voice.settingsChanged')), {status:409});
      };
      assertRevision();
      const next = {...current, mode, seconds, revision:randomUUID()};
      if (mode === 'online') {
        const url = serviceUrl(endpoint.trim());
        if (!model.trim()) throw invalid('voice.invalidSettings');
        if (account) await accountKey(account, url.origin, AbortSignal.timeout(15000));
        if (!account && !key && current.key && current.endpoint !== url.href) throw invalid('voice.reenterKey');
        if (!account && !key && !current.key && current.requiresKey) throw invalid('voice.restoreSettings');
        Object.assign(next, {endpoint:url.href, model:model.trim(), account, key:account ? '' : key || current.key});
        delete next.requiresConfiguration;
        delete next.requiresEndpoint;
        delete next.requiresKey;
      }
      assertRevision();
      writeJsonFileAtomic(file, next);
      return {ok:true, ...publicView(next)};
    },
    async recognize(config, audio, signal) {
      const url = serviceUrl(config.endpoint);
      const deadline = AbortSignal.any([signal, AbortSignal.timeout(6 * 60_000)]);
      const key = config.account ? await accountKey(config.account, url.origin, deadline) : config.key;
      const body = new FormData();
      body.append('file', new Blob([new Uint8Array(audio)], {type:'audio/wav'}), 'recording.wav');
      body.append('model', config.model);
      let response;
      try {
        response = await fetch(url, {method:'POST', body, redirect:'error', signal:deadline,
          headers:key ? {Authorization:`Bearer ${key}`} : {}});
        if (!response.ok) throw new Error();
        const result = await response.json();
        if (typeof result?.text !== 'string') throw new Error();
        return result.text;
      } catch {
        await response?.body?.cancel().catch(() => {});
        throw new Error(t(deadline.aborted ? 'voice.timeout' : 'voice.onlineFailed'));
      }
    },
  };
}
