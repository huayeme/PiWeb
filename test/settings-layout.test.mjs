import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const css = name => readFileSync(new URL(`../public/css/${name}.css`, import.meta.url), 'utf8');
const atoms = css('atoms');
const settings = css('settings');
const dialogs = css('dialogs');

function declarations(sheet, selector) {
  return [...sheet.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
    .filter(([, rule]) => rule.trim().split(/,\s*(?![^()]*\))/).includes(selector))
    .map(([, , body]) => body.trim());
}

test('system and workspace settings preserve the desktop frame and share mobile body spacing', () => {
  assert.match(atoms, /width:min\(100%,56rem\);height:min\(100%,46rem\)/);
  assert.match(settings, /\.settings-layout\{display:grid;grid-template-columns:minmax\(0,13\.25rem\) minmax\(0,1fr\)/);
  const [desktop, mobile] = declarations(settings, '.settings-sheet .settings-layout>.sheet-body');
  assert.match(desktop, /padding:var\(--space-10\) var\(--space-12\)/);
  assert.match(mobile, /padding-inline:var\(--space-8\)/);
  assert.match(mobile, /env\(safe-area-inset-bottom\)/);
});

test('prompt source files and empty preference rows use the card insets', () => {
  const insets = /padding:var\(--preference-row-block\) var\(--preference-row-inline\)/;
  assert.match(declarations(settings, '.ui-preferences .set-group>:is(.set-item,.ui-empty)')[0], insets);
  assert.match(declarations(dialogs, '.prompt-sources .workspace-prompt-sources>.set-item')[0], insets);
  assert.match(settings, /:is\(\.workspace-directory,\.workspace-prompt-path,\.resource-value\)\{[^}]*overflow-wrap:anywhere;user-select:text/);
});

test('narrow settings keep actions legible and put effective values beneath labels', () => {
  const compact = dialogs.slice(dialogs.indexOf('@media(max-width:480px)'));
  assert.match(compact, /:is\(\.workspace-prompt-actions,\.resource-actions\)\{[^}]*minmax\(min\(100%,8rem\),1fr\)/);
  assert.match(compact, /\.resource-effective-row \.set-head\{grid-template-columns:minmax\(0,1fr\)/);
  assert.match(declarations(settings, '.set-acts>.ui-button')[0], /white-space:normal;overflow-wrap:anywhere/);
  assert.ok(declarations(atoms, '.modal-acts').some(body => /flex-wrap:wrap/.test(body)));
});
