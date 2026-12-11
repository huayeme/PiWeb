import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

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
  ...['core', 'features', 'routes', 'agent'].flatMap(dir => walk(path.join(root, dir), isJs)),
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

if (errors.length) {
  console.error('Architecture check failed:');
  for (const error of errors) console.error(' - ' + error);
  process.exit(1);
}

console.log(`Architecture check passed: ${sourceFiles.length} JS/MJS files, ${sharedImportedByBrowser.size} shared browser assets.`);
