import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PiI18n } from '../shared/i18n.js';

const root = fileURLToPath(new URL('..', import.meta.url));
const errors = [];

function walk(dir, predicate, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === '.git' || entry.name.startsWith('.')) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, predicate, out);
    else if (predicate(full)) out.push(full);
  }
  return out;
}

const rel = file => path.relative(root, file).replaceAll('\\', '/');
const isJs = file => /\.(?:m?js)$/.test(file);
const languageFiles = file => /\.(?:[cm]?[jt]s|json|html|css|svg|sh|cmd|ya?ml|conf|patch)$/.test(file);
const localeFiles = new Set(['shared/i18n.js', 'test/fixtures/i18n.js']);
for (const file of [
  ...fs.readdirSync(root, {withFileTypes:true}).filter(entry => entry.isFile() && languageFiles(entry.name)).map(entry => path.join(root, entry.name)),
  ...['core', 'deploy', 'features', 'routes', 'public', 'shared', 'scripts', 'test', 'vendor', '.github'].flatMap(dir => walk(path.join(root, dir), languageFiles)),
  path.join(root, '.githooks/pre-push'),
]) {
  const name = rel(file);
  if (!fs.existsSync(file) || localeFiles.has(name)) continue;
  for (const [index, line] of fs.readFileSync(file, 'utf8').split('\n').entries()) {
    if (/\p{Script=Han}/u.test(line)) errors.push(`[language] ${name}:${index + 1} contains Han text outside i18n`);
  }
}

const backendFiles = [
  path.join(root, 'server.mjs'),
  path.join(root, 'deploy.mjs'),
  ...['core', 'deploy', 'features', 'routes'].flatMap(dir => walk(path.join(root, dir), isJs)),
];
const importRe = /(?:^|[\s;])(?:import|export)\s+(?:[^'"]*?\s+from\s+)?['"]([^'"]+)['"]|import\(\s*['"]([^'"]+)['"]\s*\)/gm;

const chatImports = new Map([
  ['session-registry', [
    'transcript', 'session-fork', 'session-tree', 'session-routes', 'state-query', 'session-models',
    'session-actions', 'reply-timing', 'chat-tasks', 'session-events', 'session-command-operations', 'session-queue',
    'session-attachments', 'session-files', 'runtime-pool', 'session-directory', 'panel-bindings', 'panel-requests', 'session-export',
  ]],
  ['session-service', ['slash-commands', 'session-unread', '../workspace/workspace-files']],
  ['session-drafts', ['prompt-receipts', 'session-files']],
  ['session-command-operations', ['session-commands', 'session-models']],
  ['session-routes', ['session-models', 'prompt-receipts']],
  ['state-query', ['transcript', 'reply-timing', 'history-page', 'session-models', 'session-files', 'session-tree']],
  ['runtime-pool', ['session-files', 'session-lifecycle']],
  ['session-directory', ['session-files', 'transcript']],
  ['panel-requests', ['session-files', 'panel-bindings']],
  ['session-events', ['session-models']],
].map(([name, deps]) => ['features/chat/' + name + '.mjs', new Set(deps.map(dep => path.posix.join('features/chat', dep + '.mjs')))]));

function checkChatAccess(name, source) {
  const http = name.startsWith('routes/') || name === 'features/chat/session-api.mjs';
  if (http && /\b(?:SessionManager|sessionManager|sessionRegistry|sessionIndex|sessionArchive|sessionStars|sessionsDir|createRuntimePool)\b/.test(source)) {
    errors.push(`[chat-http] ${name} must use the session service`);
  }
  if (!name.startsWith('features/chat/')) return;
  if (name !== 'features/chat/runtime-pool.mjs' && /\.(?:shutdownExtensions|dispose|registerSession)\s*(?:\?\.)?\(/.test(source)) {
    errors.push(`[chat-lifecycle] ${name} cannot register or dispose an instance`);
  }
  if (name !== 'features/chat/session-actions.mjs' && /\.(?:setModel|setThinkingLevel)\s*\(/.test(source)) {
    errors.push(`[chat-settings] ${name} must change session settings through session actions`);
  }
  if (name !== 'features/chat/session-directory.mjs' && (
    (name !== 'features/chat/session-fork.mjs' && /\.setSessionName\s*(?:\?\.)?\(/.test(source)) ||
    (name !== 'features/chat/session-drafts.mjs' && /\.appendSessionInfo\s*(?:\?\.)?\(/.test(source))
  )) {
    errors.push(`[chat-name] ${name} must rename sessions through the session directory`);
  }
}

for (const file of backendFiles) {
  const source = fs.readFileSync(file, 'utf8');
  const name = rel(file);
  checkChatAccess(name, source);
  if (!['core/pi-adapter.mjs', 'core/pi-resource-adapter.mjs'].includes(name) && source.includes('@earendil-works/pi-coding-agent')) {
    errors.push(`[pi-boundary] ${name} must use the Pi adapter`);
  }
  for (const match of source.matchAll(importRe)) {
    const spec = match[1] || match[2];
    if (!spec || !spec.startsWith('.')) continue;
    const resolved = rel(path.resolve(path.dirname(file), spec));
    if (name.startsWith('core/') && /^(features|routes)\//.test(resolved)) {
      errors.push(`[core-boundary] ${name} imports application code ${spec}`);
    }
    if (name.startsWith('features/chat/') && !resolved.startsWith('core/') && !resolved.startsWith('shared/') && !chatImports.get(name)?.has(resolved)) {
      errors.push(`[chat-boundary] ${name} cannot depend on ${resolved}`);
    }
    if (resolved.startsWith('public/')) {
      errors.push(`[boundary] ${rel(file)} imports browser module "${spec}" (move shared logic to shared/)`);
    }
  }
}

const staticFilesSource = fs.readFileSync(path.join(root, 'core', 'static-files.mjs'), 'utf8');
const publicFiles = walk(path.join(root, 'public'), isJs);
const sharedImportedByBrowser = new Set();

for (const file of publicFiles) {
  const source = fs.readFileSync(file, 'utf8');
  const name = rel(file);
  if (name === 'public/chat/composer-attachments.js' && /\b(?:new\s+Map|sessionStorage)\b/.test(source)) {
    errors.push('[chat-drafts] attachment operations must update the composer draft store');
  }
  if (name === 'public/chat/chat-selection.js' && /\bdraft(?:s|For)?\b/.test(source)) {
    errors.push('[chat-drafts] selection must not store unsent content');
  }
  for (const match of source.matchAll(importRe)) {
    const spec = match[1] || match[2];
    if (!spec) continue;
    if (spec.startsWith('/shared/')) {
      sharedImportedByBrowser.add(spec);
    } else if (spec.startsWith('.')) {
      const resolved = rel(path.resolve(path.dirname(file), spec));
      if (!/^(public|shared)\//.test(resolved) || !fs.existsSync(path.join(root, resolved))) {
        errors.push(`[browser-import] ${name} refers to missing or server module ${resolved}`);
      }
      if (resolved.startsWith('shared/')) sharedImportedByBrowser.add('/' + resolved);
    }
  }
}

for (const assetPath of [...sharedImportedByBrowser].sort()) {
  if (!staticFilesSource.includes(`'${assetPath}'`) && !staticFilesSource.includes(`"${assetPath}"`)) {
    errors.push(`[static-assets] ${assetPath} is imported by public/ but missing from core/static-files.mjs`);
  }
}

const lock = JSON.parse(fs.readFileSync(path.join(root, 'package-lock.json'), 'utf8'));
for (const [pkgPath, entry] of Object.entries(lock.packages || {})) {
  if (typeof entry?.resolved !== 'string' || !entry.resolved.startsWith('file:vendor/')) continue;
  const tarball = path.join(root, entry.resolved.slice('file:'.length));
  if (!fs.existsSync(tarball)) {
    errors.push(`[vendor] ${pkgPath} references missing tarball ${entry.resolved}`);
    continue;
  }
  const actual = 'sha512-' + crypto.createHash('sha512').update(fs.readFileSync(tarball)).digest('base64');
  if (entry.integrity !== actual) {
    errors.push(`[vendor] ${entry.resolved} integrity mismatch in package-lock.json (expected ${actual})`);
  }
}

const denseExempt = new Set(['public/core/icons.js', 'shared/i18n.js']);
const sourceFiles = [
  ...backendFiles,
  ...publicFiles,
  ...walk(path.join(root, 'shared'), isJs),
];

function stripLiterals(line) {
  return line
    .replace(/\/\/.*$/, '')
    .replace(/'(?:\\.|[^'\\])*'/g, "''")
    .replace(/"(?:\\.|[^"\\])*"/g, '""')
    .replace(/`(?:\\.|[^`\\])*`/g, '``');
}

for (const file of sourceFiles) {
  const name = rel(file);
  if (denseExempt.has(name)) continue;
  const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/);
  lines.forEach((line, index) => {
    if (line.length <= 360) return;
    const stripped = stripLiterals(line);
    const semicolons = (stripped.match(/;/g) || []).length;
    if (semicolons >= 3) {
      errors.push(`[readability] ${name}:${index + 1} is an overly dense multi-statement line (${line.length} chars, ${semicolons} statements)`);
    }
  });
}

const i18nKeys = new Set(Object.keys(PiI18n.texts['zh-CN'] || {}));
const tCallRe = /(?:^|[^\w.$])t\(\s*(['"])([A-Za-z0-9_.-]+)\1\s*(?:,|\))/gm;
const htmlI18nRe = /data-i18n(?:-(?:placeholder|title|label))?="([A-Za-z0-9_.-]+)"/g;
let checkedI18nRefs = 0;

for (const file of sourceFiles) {
  const name = rel(file);
  if (name === 'shared/i18n.js') continue;
  const source = fs.readFileSync(file, 'utf8');
  for (const match of source.matchAll(tCallRe)) {
    const key = match[2];
    checkedI18nRefs++;
    if (!i18nKeys.has(key)) {
      errors.push(`[i18n] ${name} references unknown translation key "${key}"`);
    }
  }
}

const htmlFiles = walk(path.join(root, 'public'), file => file.endsWith('.html'));
for (const file of htmlFiles) {
  const name = rel(file);
  const source = fs.readFileSync(file, 'utf8');
  for (const match of source.matchAll(htmlI18nRe)) {
    const key = match[1];
    checkedI18nRefs++;
    if (!i18nKeys.has(key)) {
      errors.push(`[i18n] ${name} references unknown data-i18n key "${key}"`);
    }
  }
}

const selfDefaultRe = /[{,]\s*(?:[A-Za-z_$][\w$]*\s*:\s*)?([A-Za-z_$][\w$]*)\s*=\s*\1(?=\s*[,}])/g;
for (const file of sourceFiles) {
  const name = rel(file);
  const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/);
  lines.forEach((line, index) => {
    const stripped = stripLiterals(line);
    for (const match of stripped.matchAll(selfDefaultRe)) {
      errors.push(`[tdz] ${name}:${index + 1} has self-referential default "${match[1]} = ${match[1]}"`);
    }
  });
}

for (const file of backendFiles) {
  const name = rel(file);
  if (name === 'features/settings/site-access.mjs') continue;
  const source = fs.readFileSync(file, 'utf8');
  if (/\bsendSiteJson\b/.test(source)) {
    errors.push(`[response-contract] ${name} uses sendSiteJson; use core/http-response.mjs sendJson instead`);
  }
}

const jsconfigPath = path.join(root, 'jsconfig.json');
if (fs.existsSync(jsconfigPath)) {
  try {
    const jsconfig = JSON.parse(fs.readFileSync(jsconfigPath, 'utf8'));
    for (const pattern of jsconfig.include || []) {
      if (pattern.includes('*')) {
        const dir = path.join(root, pattern.slice(0, pattern.indexOf('*')));
        if (!fs.existsSync(dir)) errors.push(`[jsconfig] include directory missing: ${pattern}`);
      } else if (!fs.existsSync(path.join(root, pattern))) {
        errors.push(`[jsconfig] include file missing: ${pattern}`);
      }
    }
  } catch (error) {
    errors.push(`[jsconfig] invalid JSON: ${error.message}`);
  }
}

const hostFiles = [
  path.join(root, 'server.mjs'),
  path.join(root, 'deploy.mjs'),
  ...['core', 'deploy', 'features', 'routes', 'shared'].flatMap(dir => walk(path.join(root, dir), isJs)),
  ...publicFiles,
];
const hardcodedExtensionRefRe = /['"`][^'"`]*(?:agent\/)?extensions\/[A-Za-z0-9._-]+[^'"`]*['"`]/g;
for (const file of hostFiles) {
  const name = rel(file);
  const source = fs.readFileSync(file, 'utf8');
  for (const match of source.matchAll(importRe)) {
    const spec = match[1] || match[2];
    if (!spec || !spec.startsWith('.')) continue;
    const resolved = rel(path.resolve(path.dirname(file), spec));
    if (!fs.existsSync(path.join(root, resolved))) {
      errors.push(`[missing-import] ${name} refers to ${resolved}`);
    }
    if (resolved.startsWith('extensions/') || resolved.startsWith('agent/extensions/')) {
      errors.push(`[extension-boundary] PiWeb host ${name} must not import extension "${resolved}"`);
    }
  }
  for (const match of source.matchAll(hardcodedExtensionRefRe)) {
    if (name === 'core/pi-resource-adapter.mjs' && match[0] === "'core/extensions/loader.js'") continue;
    errors.push(`[extension-boundary] PiWeb host ${name} hardcodes extension path ${match[0]}`);
  }
}

const overridePattern = /\b(?:env\s*(?:\.\s*(?:PORT|HOST)|\[\s*['"](?:PORT|HOST)['"]))|\bPIWEB_(?:ROOT|DATA_DIR|CWD|AGENT_DIR|MODELS_PATH|DIAGNOSTICS_LOG|DEPLOY_BACKEND|NO_AUTOSTART|TRACE|MEMORY_LIMIT_ACTIVE|UPDATE_(?:ROOT|DATA_DIR|MODE|LOCK_FILE|STATUS_FILE))\b/;
for (const file of [...sourceFiles, path.join(root, 'deploy.sh'), path.join(root, 'deploy/systemd-exec.sh')]) {
  const source = fs.readFileSync(file, 'utf8');
  if (overridePattern.test(source)) {
    errors.push(`[config-file] ${rel(file)} must read deployment configuration from piweb.config.json`);
  }
}

for (const file of walk(path.join(root, 'public'), isJs)) {
  if (/\blocalStorage\b/.test(fs.readFileSync(file, 'utf8'))) {
    errors.push(`[config-file] ${rel(file)} must persist preferences through server configuration`);
  }
}

if (errors.length) {
  console.error('Architecture check failed:');
  for (const error of errors) console.error(' - ' + error);
  process.exit(1);
}

console.log(`Architecture check passed: ${sourceFiles.length} JS/MJS files, ${sharedImportedByBrowser.size} shared browser assets, ${checkedI18nRefs} i18n refs.`);
