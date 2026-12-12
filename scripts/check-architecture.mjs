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

// 1. Backend modules must never import from public/.
const backendFiles = [
  path.join(root, 'server.mjs'),
  ...['core', 'features', 'routes', 'extensions'].flatMap(dir => walk(path.join(root, dir), isJs)),
];
const importRe = /(?:^|[\s;])(?:import|export)\s+(?:[^'"]*?\s+from\s+)?['"]([^'"]+)['"]|import\(\s*['"]([^'"]+)['"]\s*\)/gm;

for (const file of backendFiles) {
  const source = fs.readFileSync(file, 'utf8');
  for (const match of source.matchAll(importRe)) {
    const spec = match[1] || match[2];
    if (!spec || !spec.startsWith('.')) continue;
    const resolved = rel(path.resolve(path.dirname(file), spec));
    if (resolved.startsWith('public/')) {
      errors.push(`[boundary] ${rel(file)} imports browser module "${spec}" (move shared logic to shared/)`);
    }
  }
}

// 2. Every shared/*.js imported by public/ must be registered in core/static-files.mjs.
const staticFilesSource = fs.readFileSync(path.join(root, 'core', 'static-files.mjs'), 'utf8');
const publicFiles = walk(path.join(root, 'public'), isJs);
const sharedImportedByBrowser = new Set();

for (const file of publicFiles) {
  const source = fs.readFileSync(file, 'utf8');
  for (const match of source.matchAll(importRe)) {
    const spec = match[1] || match[2];
    if (!spec) continue;
    if (spec.startsWith('/shared/')) {
      sharedImportedByBrowser.add(spec);
    } else if (spec.startsWith('.')) {
      const resolved = rel(path.resolve(path.dirname(file), spec));
      if (resolved.startsWith('shared/')) sharedImportedByBrowser.add('/' + resolved);
    }
  }
}

for (const assetPath of [...sharedImportedByBrowser].sort()) {
  if (!staticFilesSource.includes(`'${assetPath}'`) && !staticFilesSource.includes(`"${assetPath}"`)) {
    errors.push(`[static-assets] ${assetPath} is imported by public/ but missing from core/static-files.mjs`);
  }
}

// 3. Every vendored tarball in package-lock.json must match its on-disk sha512 integrity hash.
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

// 4. Prevent minified-style multi-statement one-liners from creeping back into source files.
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

// 5. Verify all static i18n keys referenced in JS/MJS and HTML exist in shared/i18n.js.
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

// 6. Guard against self-referential destructuring defaults (e.g. `{ foo = foo }`) which throw TDZ ReferenceError.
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

// 7. Enforce single canonical JSON response helper: sendSiteJson must stay internal to site-access.mjs.
for (const file of backendFiles) {
  const name = rel(file);
  if (name === 'features/settings/site-access.mjs') continue;
  const source = fs.readFileSync(file, 'utf8');
  if (/\bsendSiteJson\b/.test(source)) {
    errors.push(`[response-contract] ${name} uses sendSiteJson; use core/http-response.mjs sendJson instead`);
  }
}

// 8. Validate jsconfig.json include paths so static JSDoc contracts never drift into stale entries.
const jsconfigPath = path.join(root, 'jsconfig.json');
if (fs.existsSync(jsconfigPath)) {
  try {
    const jsconfig = JSON.parse(fs.readFileSync(jsconfigPath, 'utf8'));
    for (const pattern of jsconfig.include || []) {
      if (pattern.includes('*')) {
        const dir = path.join(root, path.dirname(pattern));
        if (!fs.existsSync(dir)) errors.push(`[jsconfig] include directory missing: ${pattern}`);
      } else if (!fs.existsSync(path.join(root, pattern))) {
        errors.push(`[jsconfig] include file missing: ${pattern}`);
      }
    }
  } catch (error) {
    errors.push(`[jsconfig] invalid JSON: ${error.message}`);
  }
}

// 9. Enforce strict bidirectional isolation between PiWeb host and Pi extensions (extensions/*).
//    - Extensions must be self-contained and removable: never import PiWeb host modules or sibling extensions.
//    - PiWeb host modules must never statically import or hardcode paths to specific extensions.
const extensionFiles = walk(path.join(root, 'extensions'), isJs);
for (const file of extensionFiles) {
  const name = rel(file);
  const parts = name.split('/');
  const ownRoot = parts.slice(0, 2).join('/') + '/';
  const source = fs.readFileSync(file, 'utf8');
  for (const match of source.matchAll(importRe)) {
    const spec = match[1] || match[2];
    if (!spec || !spec.startsWith('.')) continue;
    const resolved = rel(path.resolve(path.dirname(file), spec));
    if (!resolved.startsWith(ownRoot)) {
      errors.push(`[extension-boundary] ${name} imports outside its own extension directory ("${spec}" -> "${resolved}")`);
    }
  }
}

const hostFiles = [
  path.join(root, 'server.mjs'),
  ...['core', 'features', 'routes', 'shared'].flatMap(dir => walk(path.join(root, dir), isJs)),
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
    if (resolved.startsWith('extensions/') || resolved.startsWith('agent/extensions/')) {
      errors.push(`[extension-boundary] PiWeb host ${name} must not import extension "${resolved}"`);
    }
  }
  for (const match of source.matchAll(hardcodedExtensionRefRe)) {
    errors.push(`[extension-boundary] PiWeb host ${name} hardcodes extension path ${match[0]}`);
  }
}

// 10. Feature and route modules must receive runtime paths via injection, never read PIWEB_DATA_DIR directly.
for (const dir of ['features', 'routes']) {
  for (const file of walk(path.join(root, dir), isJs)) {
    const name = rel(file);
    const source = fs.readFileSync(file, 'utf8');
    if (/\bPIWEB_DATA_DIR\b/.test(source)) {
      errors.push(`[path-injection] ${name} reads PIWEB_DATA_DIR directly; inject resolved paths from server.mjs instead`);
    }
  }
}

if (errors.length) {
  console.error('Architecture check failed:');
  for (const error of errors) console.error(' - ' + error);
  process.exit(1);
}

console.log(`Architecture check passed: ${sourceFiles.length} JS/MJS files, ${sharedImportedByBrowser.size} shared browser assets, ${checkedI18nRefs} i18n refs.`);
