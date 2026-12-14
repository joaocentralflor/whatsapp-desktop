const test = require('node:test');
const assert = require('node:assert/strict');
const Theme = require('../src/theme');

test('contrastRatio e readableTextColor escolhem texto legível', () => {
  assert.ok(Math.abs(Theme.contrastRatio('#ffffff', '#000000') - 21) < 0.01);
  assert.equal(Theme.readableTextColor('#ffffff'), '#10201b');
  assert.equal(Theme.readableTextColor('#17211e'), '#ffffff');
  assert.equal(Theme.readableTextColor('#f1f5f3'), '#10201b');
});

test('tema personalizado com destaque claro mantém texto escuro sobre o destaque', () => {
  const color = {
    key: 'custom-claro',
    name: 'Claro',
    custom: true,
    accent: '#f1f5f3',
    appBg: '#f6f8f7',
    surface: '#ffffff',
    text: '#17211e',
  };
  const { tokens } = Theme.buildTokens({ theme: 'light', colorTheme: color.key, customColors: [color] });
  assert.equal(tokens['--accent'], '#f1f5f3');
  assert.equal(tokens['--on-accent'], '#10201b');
  assert.ok(Theme.contrastRatio(tokens['--accent'], tokens['--on-accent']) >= 4.5);
});

test('tokens personalizados evitam fundo e superfície idênticos', () => {
  const color = {
    key: 'custom-plano',
    custom: true,
    accent: '#cccccc',
    appBg: '#ffffff',
    surface: '#ffffff',
    text: '#ffffff',
    muted: '#ffffff',
    border: '#ffffff',
  };
  const { tokens } = Theme.buildTokens({ theme: 'light', colorTheme: color.key, customColors: [color] });
  assert.ok(Theme.contrastRatio(tokens['--app-bg'], tokens['--surface']) >= 1.1);
  assert.ok(Theme.contrastRatio(tokens['--text'], tokens['--surface']) >= 4.5);
  assert.ok(Theme.contrastRatio(tokens['--muted'], tokens['--surface']) >= 4.5);
  assert.ok(Theme.contrastRatio(tokens['--accent'], tokens['--accent-soft']) >= 2.4);
  assert.ok(Theme.contrastRatio(tokens['--border'], tokens['--surface']) >= 1.1);
});

test('tema embutido claro e escuro geram tokens com on-accent legível', () => {
  for (const color of Theme.BUILTIN_COLORS) {
    for (const mode of ['light', 'dark']) {
      const { tokens } = Theme.buildTokens({ theme: mode, colorTheme: color.key, customColors: [] });
      assert.ok(Theme.contrastRatio(tokens['--accent'], tokens['--on-accent']) >= 4,
        `${color.key}/${mode}: texto sobre destaque ilegível`);
      assert.ok(Theme.contrastRatio(tokens['--text'], tokens['--surface']) >= 4.5,
        `${color.key}/${mode}: texto sobre superfície ilegível`);
    }
  }
});

test('colorWarnings sinaliza combinações que deixam elementos iguais ao fundo', () => {
  const warnings = Theme.colorWarnings({
    accent: '#f1f5f3',
    appBg: '#f1f5f3',
    surface: '#ffffff',
    text: '#ffffff',
    muted: '#ffffff',
    border: '#ffffff',
  }, 'light');
  assert.ok(warnings.some((w) => /destaque/i.test(w)));
  assert.ok(warnings.some((w) => /texto/i.test(w)));
  assert.deepEqual(Theme.colorWarnings({
    accent: '#128c7e', appBg: '#f1f5f3', surface: '#ffffff',
    text: '#17211e', muted: '#66716d', border: '#e4e9e6',
  }, 'light'), []);
});

test('colorDefaults fornece valores para todos os campos editáveis', () => {
  const defaults = Theme.colorDefaults({}, 'dark');
  for (const field of ['accent', 'appBg', 'surface', 'text', 'muted', 'border']) {
    assert.match(defaults[field], /^#[0-9a-f]{6}$/i, `campo ${field} sem cor padrão`);
  }
});
