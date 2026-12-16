import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const publicDir = path.join(root, 'public');
const cssDir = path.join(publicDir, 'css');
const tokenFile = 'tokens.css';
const SYSTEM_COLORS = new Set([
  'AccentColor','AccentColorText','ActiveBorder','ActiveCaption','ActiveText','AppWorkspace','Background',
  'ButtonBorder','ButtonFace','ButtonHighlight','ButtonShadow','ButtonText','Canvas','CanvasText',
  'Field','FieldText','GrayText','Highlight','HighlightText','InactiveBorder','InactiveCaption',
  'InactiveCaptionText','InfoBackground','InfoText','LinkText','Mark','MarkText','Menu','MenuText',
  'Scrollbar','ThreeDDarkShadow','ThreeDFace','ThreeDHighlight','ThreeDLightShadow','ThreeDShadow',
  'VisitedText','Window','WindowFrame','WindowText',
]);
const NAMED_COLORS = new Set([
  'aliceblue','antiquewhite','aqua','aquamarine','azure','beige','bisque','black','blanchedalmond','blue',
  'blueviolet','brown','burlywood','cadetblue','chartreuse','chocolate','coral','cornflowerblue','cornsilk',
  'crimson','cyan','darkblue','darkcyan','darkgoldenrod','darkgray','darkgreen','darkgrey','darkkhaki',
  'darkmagenta','darkolivegreen','darkorange','darkorchid','darkred','darksalmon','darkseagreen',
  'darkslateblue','darkslategray','darkslategrey','darkturquoise','darkviolet','deeppink','deepskyblue',
  'dimgray','dimgrey','dodgerblue','firebrick','floralwhite','forestgreen','fuchsia','gainsboro','ghostwhite',
  'gold','goldenrod','gray','green','greenyellow','grey','honeydew','hotpink','indianred','indigo','ivory',
  'khaki','lavender','lavenderblush','lawngreen','lemonchiffon','lightblue','lightcoral','lightcyan',
  'lightgoldenrodyellow','lightgray','lightgreen','lightgrey','lightpink','lightsalmon','lightseagreen',
  'lightskyblue','lightslategray','lightslategrey','lightsteelblue','lightyellow','lime','limegreen','linen',
  'magenta','maroon','mediumaquamarine','mediumblue','mediumorchid','mediumpurple','mediumseagreen',
  'mediumslateblue','mediumspringgreen','mediumturquoise','mediumvioletred','midnightblue','mintcream',
  'mistyrose','moccasin','navajowhite','navy','oldlace','olive','olivedrab','orange','orangered','orchid',
  'palegoldenrod','palegreen','paleturquoise','palevioletred','papayawhip','peachpuff','peru','pink','plum',
  'powderblue','purple','rebeccapurple','red','rosybrown','royalblue','saddlebrown','salmon','sandybrown',
  'seagreen','seashell','sienna','silver','skyblue','slateblue','slategray','slategrey','snow','springgreen',
  'steelblue','tan','teal','thistle','tomato','turquoise','violet','wheat','white','whitesmoke','yellow',
  'yellowgreen',
]);
const RADIUS_PROPERTY = /^border(?:-(?:top|bottom|left|right))?(?:-(?:left|right))?-radius$/;

function stripComments(css) {
  return css.replace(/\/\*[\s\S]*?\*\//g, comment => comment.replace(/[^\n]/g, ' '));
}

function stripKeyframes(css) {
  let out = '', cursor = 0;
  const pattern = /@(?:-webkit-)?keyframes\s+[^{]+\{/g;
  while (true) {
    pattern.lastIndex = cursor;
    const match = pattern.exec(css);
    if (!match) { out += css.slice(cursor); break; }
    out += css.slice(cursor, match.index);
    let index = match.index + match[0].length, depth = 1;
    while (index < css.length && depth) {
      if (css[index] === '{') depth++;
      else if (css[index] === '}') depth--;
      index++;
    }
    cursor = index;
  }
  return out;
}

function splitTopLevel(value, separator) {
  const parts = [];
  let depth = 0, quote = '', start = 0;
  for (let i = 0; i < value.length; i++) {
    const char = value[i];
    if (quote) {
      if (char === quote && value[i - 1] !== '\\') quote = '';
      continue;
    }
    if (char === '"' || char === "'") { quote = char; continue; }
    if (char === '(' || char === '[') depth++;
    else if (char === ')' || char === ']') depth--;
    else if (char === separator && depth === 0) {
      parts.push(value.slice(start, i));
      start = i + 1;
    }
  }
  parts.push(value.slice(start));
  return parts;
}

function normalizeSelector(selector) {
  return selector.trim()
    .replace(/\s+/g, ' ')
    .replace(/\s*([>+~])\s*/g, '$1')
    .replace(/\s*:\s*/g, ':');
}

function selectors(prelude) {
  if (!prelude || prelude.startsWith('@') || prelude === 'from' || prelude === 'to' || /^\d+%$/.test(prelude)) return [];
  return splitTopLevel(prelude, ',').map(normalizeSelector).filter(Boolean);
}

function readRules(css, file) {
  const source = stripKeyframes(stripComments(css));
  const rules = [], stack = [];
  for (let i = 0; i < source.length; i++) {
    if (source[i] === '{') {
      const prelude = source.slice(stack.at(-1)?.bodyStart ?? 0, i).trim();
      const start = stack.at(-1)?.bodyStart ?? 0;
      const text = prelude.slice(prelude.lastIndexOf('}') + 1).trim();
      stack.push({ text, bodyStart: i + 1, at: text.startsWith('@') });
    } else if (source[i] === '}') {
      const frame = stack.pop();
      if (!frame) continue;
      if (!frame.at) rules.push({ file, selectors: selectors(frame.text), body: source.slice(frame.bodyStart, i) });
    }
  }
  return rules;
}

function declarations(body) {
  return splitTopLevel(body, ';').map(part => {
    const index = part.indexOf(':');
    if (index < 0) return null;
    return { property: part.slice(0, index).trim(), value: part.slice(index + 1).trim() };
  }).filter(Boolean);
}

function colorLiteral(value) {
  const withoutUrls = value.replace(/url\([^)]*\)/gi, 'url()').replace(/var\([^)]*\)/gi, ' ');
  const withoutIgnored = withoutUrls.replace(/\b(?:transparent|currentcolor)\b/gi, '');
  if (/#[0-9a-f]{3,8}\b/i.test(withoutIgnored)) return true;
  if (/\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color)\(/i.test(withoutIgnored)) return true;
  for (const word of withoutIgnored.toLowerCase().match(/[a-z][a-z-]*/g) || []) {
    if (NAMED_COLORS.has(word) && !SYSTEM_COLORS.has(word)) return true;
  }
  return false;
}

function rawRadius(value) {
  const stripped = value.replace(/var\([^)]*\)/g, ' ')
    .replace(/\b0(?:\.0+)?(?:px|rem|em|%)?\b/g, ' ')
    .replace(/\b(?:inherit|initial|unset|revert|revert-layer)\b/gi, '');
  return /[0-9.%]/.test(stripped);
}

const SPACING_PROPERTY = /^(?:padding|margin|gap|row-gap|column-gap)(?:-(?:top|right|bottom|left|inline|block)(?:-start|-end)?)?$/;
const SPACING_FLOOR = 26;

function rawFontSize(value) {
  const stripped = value.replace(/var\([^)]*\)/g, ' ')
    .replace(/\b(?:inherit|initial|unset|revert|revert-layer|smaller|larger|xx-small|x-small|small|medium|large|x-large|xx-large|xxx-large)\b/gi, ' ');
  return /(?:^|[^a-z0-9.])(?:\d*\.?\d+)(?:px|rem)\b/i.test(stripped);
}

function rawFontWeight(value) {
  const stripped = value.replace(/var\([^)]*\)/g, ' ');
  return /(?:^|\s)(?:[1-9]00|bold|bolder|lighter)\b/i.test(stripped);
}

function rawSpacing(value) {
  const stripped = value.replace(/calc\((?:[^()]|\([^()]*\))*\)/g, ' ').replace(/var\([^)]*\)/g, ' ');
  return [...stripped.matchAll(/(\d*\.?\d+)px\b/g)].some(match => Number(match[1]) < SPACING_FLOOR);
}

function checkDeclarations(rule, file) {
  const problems = [];
  for (const { property, value } of declarations(rule.body)) {
    if (!property) continue;
    const colorProperty = /color|background|border|box-shadow|outline|fill|stroke|caret|text-decoration|column-rule/.test(property) || property.startsWith('--');
    if (colorProperty && colorLiteral(value)) problems.push(`${file} ${rule.selectors.join(', ')} -> ${property}: ${value}`);
    if (RADIUS_PROPERTY.test(property) && rawRadius(value)) problems.push(`${file} ${rule.selectors.join(', ')} -> ${property}: ${value}`);
    if ((property === 'font-size' || property === 'font') && rawFontSize(value)) problems.push(`${file} ${rule.selectors.join(', ')} -> ${property}: ${value}`);
    if ((property === 'font-weight' || property === 'font') && rawFontWeight(value)) problems.push(`${file} ${rule.selectors.join(', ')} -> ${property}: ${value}`);
    if (SPACING_PROPERTY.test(property) && rawSpacing(value)) problems.push(`${file} ${rule.selectors.join(', ')} -> ${property}: ${value}`);
  }
  return problems;
}

const cssFiles = fs.readdirSync(cssDir).filter(name => name.endsWith('.css')).sort();
const cssSources = cssFiles.map(name => [name, fs.readFileSync(path.join(cssDir, name), 'utf8')]);
const rules = cssSources.flatMap(([name, css]) => readRules(css, name));
const errors = [];

for (const rule of rules) {
  if (rule.file !== tokenFile) errors.push(...checkDeclarations(rule, rule.file));
}

const inlineSources = [];
for (const name of ['index.html', 'setup.html']) {
  const file = path.join(publicDir, name);
  if (!fs.existsSync(file)) continue;
  const html = fs.readFileSync(file, 'utf8');
  for (const match of html.matchAll(/\bstyle\s*=\s*(?:"([^"]*)"|'([^']*)')/gi)) {
    const value = match[1] ?? match[2] ?? '';
    inlineSources.push([`${name} inline style`, value]);
    for (const { property, value: declaration } of declarations(value)) {
      if (/color|background|border|box-shadow|outline|fill|stroke/.test(property) && colorLiteral(declaration)) errors.push(`${name} inline style -> ${property}: ${declaration}`);
      if (RADIUS_PROPERTY.test(property) && rawRadius(declaration)) errors.push(`${name} inline style -> ${property}: ${declaration}`);
    }
  }
}

const definedVariables = new Set();
for (const body of [...rules.map(rule => rule.body), ...inlineSources.map(([, css]) => css)]) {
  for (const { property } of declarations(body)) {
    if (property.startsWith('--')) definedVariables.add(property);
  }
}
for (const entry of fs.readdirSync(publicDir, { recursive: true, withFileTypes: true })) {
  if (!entry.isFile() || !entry.name.endsWith('.js')) continue;
  const js = fs.readFileSync(path.join(entry.parentPath, entry.name), 'utf8');
  for (const [, , name] of js.matchAll(/\.style\.setProperty\(\s*(['"])(--[\w-]+)\1/g)) {
    definedVariables.add(name);
  }
}
const variableTokens = /"(?:\\[\s\S]|[^"\\])*"|'(?:\\[\s\S]|[^'\\])*'|\bvar\(\s*(--[\w-]+)\s*([,)])|@property\s+(--[\w-]+)\s*\{/gi;
const requiredVariables = [];
for (const [file, css] of [...cssSources, ...inlineSources]) {
  const source = stripComments(css);
  for (const match of source.matchAll(variableTokens)) {
    const [, name, end, registered] = match;
    if (registered) definedVariables.add(registered);
    if (end === ')') requiredVariables.push({file, source, offset:match.index, name});
  }
}
for (const {file, source, offset, name} of requiredVariables) {
  if (definedVariables.has(name)) continue;
  const line = source.slice(0, offset).split('\n').length;
  errors.push(`${file}:${line} undefined CSS variable ${name} (no fallback)`);
}

const bySelector = new Map();
for (const rule of rules) {
  for (const selector of rule.selectors) {
    if (!bySelector.has(selector)) bySelector.set(selector, new Set());
    bySelector.get(selector).add(rule.file);
  }
}
for (const [selector, files] of bySelector) {
  if (files.size > 1) errors.push(`cross-layer selector "${selector}" in ${[...files].join(', ')}`);
}

if (errors.length) {
  console.error(errors.join('\n'));
  process.exitCode = 1;
} else {
  console.log(`CSS check passed: ${cssFiles.length} files, ${rules.length} rules.`);
}
