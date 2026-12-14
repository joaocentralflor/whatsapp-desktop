(function (root) {
  'use strict';

  /* Tema global do aplicativo.
     Centraliza a paleta, a resolução claro/escuro e o cálculo de contraste para
     que nenhum elemento (logo, botões, itens ativos, badges) fique com a mesma
     cor do fundo — inclusive em temas personalizados com cores claras. */

  const MODE_OPTIONS = [['light', 'Claro'], ['dark', 'Escuro'], ['system', 'Automático']];

  const LIGHT_BASE = {
    text: '#17211e',
    muted: '#66716d',
    secondaryText: '#78827e',
    softText: '#7a8580',
    onAccent: '#ffffff',
    danger: '#a63e35',
    onDanger: '#ffffff',
    dangerBg: '#fff4f2',
    dangerBorder: '#f0d7d4',
    backdrop: 'rgb(20 31 27 / 42%)',
    shadow: '0 12px 35px rgb(26 51 41 / 12%)',
  };
  const DARK_BASE = {
    text: '#e6eeea',
    muted: '#a3b0aa',
    secondaryText: '#9aa8a1',
    softText: '#87958e',
    onAccent: '#10201b',
    danger: '#ff9a8d',
    onDanger: '#10201b',
    dangerBg: '#38221f',
    dangerBorder: '#59332e',
    backdrop: 'rgb(0 0 0 / 58%)',
    shadow: '0 12px 35px rgb(0 0 0 / 35%)',
  };

  // Paletas dos temas embutidos. Os valores dos cinco primeiros preservam o
  // desenho original; os demais ampliam as opções de cor do aplicativo.
  const BUILTIN_COLORS = [
    {
      key: 'default', label: 'Padrão', swatch: '#128c7e',
      light: { accent: '#128c7e', accentHover: '#0f7669', accentSoft: '#e8f5f1', appBg: '#f1f5f3', surface: '#ffffff', surfaceHover: '#f1f5f3', border: '#e4e9e6', borderStrong: '#d8e0dc', borderCard: '#e2e8e4' },
      dark: { accent: '#64cdbb', accentHover: '#7ad9c9', accentSoft: '#203b34', appBg: '#111816', surface: '#1b2420', surfaceHover: '#26332d', border: '#303d36', borderStrong: '#46564d', borderCard: '#334139' },
    },
    {
      key: 'black', label: 'Black', swatch: '#2d3430',
      light: { accent: '#2d3430', accentHover: '#1c211e', accentSoft: '#e9ecea', appBg: '#f4f5f4', surface: '#ffffff', surfaceHover: '#eceeec', border: '#dfe3e0', borderStrong: '#ced4cf', borderCard: '#e2e6e3' },
      dark: { accent: '#e6eae7', accentHover: '#ffffff', accentSoft: '#252c28', appBg: '#080a09', surface: '#101312', surfaceHover: '#1b201d', border: '#2a302c', borderStrong: '#3b433e', borderCard: '#242a26' },
    },
    {
      key: 'blue', label: 'Azul', swatch: '#2563eb',
      light: { accent: '#2563eb', accentHover: '#1d4ed8', accentSoft: '#e8efff', appBg: '#f3f7ff', surface: '#ffffff', surfaceHover: '#eaf1ff', border: '#d9e5fb', borderStrong: '#c3d6f8', borderCard: '#e4ecfb' },
      dark: { accent: '#7ea6ff', accentHover: '#9bb8ff', accentSoft: '#1d2a41', appBg: '#0b1220', surface: '#121b2b', surfaceHover: '#1a2940', border: '#28374d', borderStrong: '#3a4d68', borderCard: '#202e42' },
    },
    {
      key: 'purple', label: 'Roxo', swatch: '#7c3aed',
      light: { accent: '#7c3aed', accentHover: '#6d28d9', accentSoft: '#f1eaff', appBg: '#f8f5ff', surface: '#ffffff', surfaceHover: '#f0eaff', border: '#e3d9fb', borderStrong: '#d1c0f7', borderCard: '#ebe4fa' },
      dark: { accent: '#b79cff', accentHover: '#cdbaff', accentSoft: '#2a2340', appBg: '#110d1e', surface: '#1a1529', surfaceHover: '#251e3b', border: '#322a4a', borderStrong: '#473a68', borderCard: '#28203c' },
    },
    {
      key: 'orange', label: 'Laranja', swatch: '#ea580c',
      light: { accent: '#ea580c', accentHover: '#c2410c', accentSoft: '#fff0e6', appBg: '#fff8f3', surface: '#ffffff', surfaceHover: '#fff0e6', border: '#f5e0d0', borderStrong: '#eccbb2', borderCard: '#f7e9dd' },
      dark: { accent: '#ffab73', accentHover: '#ffc191', accentSoft: '#3a271c', appBg: '#1c1109', surface: '#26180e', surfaceHover: '#372315', border: '#4a3323', borderStrong: '#65472f', borderCard: '#322116' },
    },
    {
      key: 'rose', label: 'Rosa', swatch: '#e11d48',
      light: { accent: '#be123c', accentHover: '#9f1239', accentSoft: '#ffe4e6', appBg: '#fff1f2', surface: '#ffffff', surfaceHover: '#fff5f6', border: '#fecdd3', borderStrong: '#fda4af', borderCard: '#ffe4e6' },
      dark: { accent: '#fb7185', accentHover: '#fda4af', accentSoft: '#4c1d2b', appBg: '#1a0f13', surface: '#241318', surfaceHover: '#341c23', border: '#4a2530', borderStrong: '#6b3643', borderCard: '#331a22' },
    },
    {
      key: 'teal', label: 'Ciano', swatch: '#0891b2',
      light: { accent: '#0e7490', accentHover: '#155e75', accentSoft: '#cffafe', appBg: '#ecfeff', surface: '#ffffff', surfaceHover: '#f0fdff', border: '#a5f3fc', borderStrong: '#67e8f9', borderCard: '#cffafe' },
      dark: { accent: '#22d3ee', accentHover: '#67e8f9', accentSoft: '#164e63', appBg: '#08191f', surface: '#0f2b33', surfaceHover: '#163b45', border: '#1e4d59', borderStrong: '#2c6b7a', borderCard: '#173a44' },
    },
    {
      key: 'red', label: 'Vermelho', swatch: '#dc2626',
      light: { accent: '#b91c1c', accentHover: '#991b1b', accentSoft: '#fee2e2', appBg: '#fef2f2', surface: '#ffffff', surfaceHover: '#fff5f5', border: '#fecaca', borderStrong: '#fca5a5', borderCard: '#fee2e2' },
      dark: { accent: '#f87171', accentHover: '#fca5a5', accentSoft: '#4c1d1d', appBg: '#1a0f0f', surface: '#241414', surfaceHover: '#341d1d', border: '#4a2525', borderStrong: '#6b3636', borderCard: '#331a1a' },
    },
    {
      key: 'lime', label: 'Verde-lima', swatch: '#4d7c0f',
      light: { accent: '#3f6212', accentHover: '#365314', accentSoft: '#ecfccb', appBg: '#f7fee7', surface: '#ffffff', surfaceHover: '#fbffe8', border: '#d9f99d', borderStrong: '#bef264', borderCard: '#ecfccb' },
      dark: { accent: '#a3e635', accentHover: '#bef264', accentSoft: '#3f6212', appBg: '#141a08', surface: '#1b240e', surfaceHover: '#26320f', border: '#3f4d1d', borderStrong: '#5b6d29', borderCard: '#2a3613' },
    },
    {
      key: 'slate', label: 'Cinza-azul', swatch: '#475569',
      light: { accent: '#475569', accentHover: '#334155', accentSoft: '#e2e8f0', appBg: '#f8fafc', surface: '#ffffff', surfaceHover: '#f1f5f9', border: '#e2e8f0', borderStrong: '#cbd5e1', borderCard: '#e2e8f0' },
      dark: { accent: '#cbd5e1', accentHover: '#e2e8f0', accentSoft: '#334155', appBg: '#0f172a', surface: '#1e293b', surfaceHover: '#334155', border: '#475569', borderStrong: '#64748b', borderCard: '#334155' },
    },
  ];

  const COLOR_PRESETS = [
    '#128c7e', '#0f766e', '#0891b2', '#2563eb', '#4f46e5', '#7c3aed',
    '#c026d3', '#db2777', '#e11d48', '#dc2626', '#ea580c', '#ca8a04',
    '#65a30d', '#4d7c0f', '#475569', '#2d3430',
  ];

  const TOKEN_NAMES = [
    '--accent', '--accent-hover', '--accent-soft', '--on-accent',
    '--app-bg', '--surface', '--surface-hover', '--border', '--border-strong',
    '--border-card', '--input-bg', '--text', '--muted', '--secondary-text', '--soft-text',
    '--success', '--success-bg', '--danger', '--on-danger', '--danger-bg', '--danger-border',
    '--dialog-backdrop', '--panel-shadow',
  ];

  function parseHex(hex) {
    const clean = String(hex || '').replace('#', '');
    if (!/^[0-9a-f]{6}$/i.test(clean)) return null;
    return [0, 2, 4].map((i) => parseInt(clean.slice(i, i + 2), 16));
  }

  function toHex(rgb) {
    return '#' + rgb.map((v) => ('0' + Math.max(0, Math.min(255, Math.round(v))).toString(16)).slice(-2)).join('');
  }

  /** Mistura `hex` com `target` (`#rrggbb` ou 0/255) pela fração `amount`. */
  function mixHex(hex, target, amount) {
    const rgb = parseHex(hex);
    if (!rgb) return target === 255 ? '#dddddd' : '#222222';
    const t = typeof target === 'number'
      ? [target, target, target]
      : parseHex(target) || [0, 0, 0];
    return toHex(rgb.map((v, i) => v + (t[i] - v) * amount));
  }

  function luminance(hex) {
    const rgb = parseHex(hex);
    if (!rgb) return 0;
    const [r, g, b] = rgb.map((v) => {
      const c = v / 255;
      return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  }

  /** Razão de contraste WCAG entre duas cores (1 a 21). */
  function contrastRatio(a, b) {
    const l1 = luminance(a);
    const l2 = luminance(b);
    return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
  }

  /** Escolhe branco ou preto — o que tiver melhor contraste sobre `bg`. */
  function readableTextColor(bg, light, dark) {
    const white = light || '#ffffff';
    const black = dark || '#10201b';
    return contrastRatio(white, bg) >= contrastRatio(black, bg) ? white : black;
  }

  /** Ajusta `fg` até atingir `min` de contraste sobre `bg`, preservando o matiz. */
  function ensureContrast(fg, bg, min, preferred) {
    if (!parseHex(fg) || !parseHex(bg)) return preferred || fg;
    if (contrastRatio(fg, bg) >= min) return fg;
    const target = contrastRatio('#ffffff', bg) >= contrastRatio('#000000', bg) ? '#ffffff' : '#000000';
    for (let i = 0.05; i <= 1; i += 0.05) {
      const candidate = mixHex(fg, target, i);
      if (contrastRatio(candidate, bg) >= min) return candidate;
    }
    return target;
  }

  /** Garante que duas cores de fundo não sejam praticamente idênticas. */
  function ensureDistinct(bg, other, min) {
    if (!parseHex(bg) || !parseHex(other)) return bg;
    if (contrastRatio(bg, other) >= (min || 1.12)) return bg;
    const target = luminance(other) < 0.5 ? '#ffffff' : '#000000';
    for (let i = 0.05; i <= 0.8; i += 0.05) {
      const candidate = mixHex(bg, target, i);
      if (contrastRatio(candidate, other) >= (min || 1.12)) return candidate;
    }
    return target;
  }

  function resolveMode(theme) {
    if (theme === 'dark' || theme === 'light') return theme;
    if (typeof window !== 'undefined' && window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches) return 'dark';
    return 'light';
  }

  function getThemeMode() {
    let saved = null;
    try {
      saved = typeof localStorage !== 'undefined' ? localStorage.getItem('whatsapp-desktop-theme') : null;
    } catch (error) { /* armazenamento bloqueado: usa o tema do sistema */ }
    return saved === 'dark' || saved === 'light' ? saved : 'system';
  }

  function currentColor(colorTheme, customColors) {
    const key = colorTheme || 'default';
    const custom = Array.isArray(customColors) && customColors.find((c) => c && c.key === key);
    if (custom) return Object.assign({}, custom, { custom: true });
    return BUILTIN_COLORS.find((c) => c.key === key) || BUILTIN_COLORS[0];
  }

  function builtinTokens(color, dark) {
    const p = dark ? color.dark : color.light;
    const base = dark ? DARK_BASE : LIGHT_BASE;
    return {
      '--accent': p.accent,
      '--accent-hover': p.accentHover,
      '--accent-soft': p.accentSoft,
      '--on-accent': readableTextColor(p.accent),
      '--app-bg': p.appBg,
      '--surface': p.surface,
      '--surface-hover': p.surfaceHover,
      '--border': p.border,
      '--border-strong': p.borderStrong,
      '--border-card': p.borderCard,
      '--input-bg': dark ? mixHex(p.surface, 255, 0.03) : p.surface,
      '--text': base.text,
      '--muted': base.muted,
      '--secondary-text': base.secondaryText,
      '--soft-text': base.softText,
      '--success': p.accent,
      '--success-bg': p.accentSoft,
      '--danger': base.danger,
      '--on-danger': base.onDanger,
      '--danger-bg': base.dangerBg,
      '--danger-border': base.dangerBorder,
      '--dialog-backdrop': base.backdrop,
      '--panel-shadow': base.shadow,
    };
  }

  function customTokens(color, dark) {
    const base = dark ? DARK_BASE : LIGHT_BASE;
    const accent = color.accent || BUILTIN_COLORS[0].swatch;
    const surface = color.surface || (dark ? '#1b2420' : '#ffffff');
    const appBg = ensureDistinct(color.appBg || (dark ? '#111816' : '#f1f5f3'), surface, 1.1);
    const text = ensureContrast(color.text || base.text, surface, 4.5, base.text);
    // O "soft" precisa ser perceptivelmente diferente do destaque: ícones e
    // badges usam um sobre o outro. Para destaque claro, o contraste vem do preto.
    const softTarget = contrastRatio(accent, '#000000') >= contrastRatio(accent, '#ffffff') ? 0 : 255;
    let accentSoft = mixHex(accent, softTarget, dark ? 0.78 : 0.9);
    if (contrastRatio(accent, accentSoft) < 2.4) {
      for (let i = 0.5; i <= 1; i += 0.1) {
        const candidate = mixHex(accent, softTarget, i);
        if (contrastRatio(accent, candidate) >= 2.4) { accentSoft = candidate; break; }
      }
    }
    const surfaceHover = ensureDistinct(mixHex(surface, dark ? 255 : 0, dark ? 0.12 : 0.06), surface, 1.05);
    const border = ensureDistinct(color.border || mixHex(surface, dark ? 255 : 0, 0.14), surface, 1.12);
    const muted = ensureContrast(
      color.muted || mixHex(text, surface, dark ? 0.42 : 0.45),
      surface, 4.5, readableTextColor(surface),
    );
    const softText = ensureContrast(mixHex(muted, surface, dark ? 0.18 : 0.2), surface, 3, readableTextColor(surface));
    return {
      '--accent': accent,
      '--accent-hover': mixHex(accent, dark ? 255 : 0, dark ? 0.45 : 0.15),
      '--accent-soft': accentSoft,
      '--on-accent': readableTextColor(accent),
      '--app-bg': appBg,
      '--surface': surface,
      '--surface-hover': surfaceHover,
      '--border': border,
      '--border-strong': mixHex(border, dark ? 255 : 0, 0.16),
      '--border-card': mixHex(surface, border, 0.6),
      '--input-bg': dark ? mixHex(surface, 255, 0.03) : surface,
      '--text': text,
      '--muted': muted,
      '--secondary-text': ensureContrast(mixHex(text, surface, dark ? 0.32 : 0.35), surface, 4.5, readableTextColor(surface)),
      '--soft-text': softText,
      '--success': accent,
      '--success-bg': accentSoft,
      '--danger': base.danger,
      '--on-danger': base.onDanger,
      '--danger-bg': base.dangerBg,
      '--danger-border': base.dangerBorder,
      '--dialog-backdrop': base.backdrop,
      '--panel-shadow': base.shadow,
    };
  }

  function buildTokens(options) {
    const opts = options || {};
    const mode = resolveMode(opts.theme);
    const color = currentColor(opts.colorTheme, opts.customColors);
    const tokens = color.custom ? customTokens(color, mode === 'dark') : builtinTokens(color, mode === 'dark');
    return { mode, color, tokens };
  }

  /** Aplica tema, modo e tokens no documento. Seguro para/js puro em Node. */
  function applyTheme(options) {
    if (typeof document === 'undefined') return buildTokens(options);
    const { mode, color, tokens } = buildTokens(options);
    const rootEl = document.documentElement;
    rootEl.dataset.theme = mode;
    if (color.key) rootEl.dataset.color = color.key;
    TOKEN_NAMES.forEach((name) => rootEl.style.removeProperty(name));
    Object.entries(tokens).forEach(([name, value]) => rootEl.style.setProperty(name, value));
    return { mode, color, tokens };
  }

  /** Avisos para o formulário de tema personalizado (antes dos ajustes automáticos). */
  function colorWarnings(color, theme) {
    const warnings = [];
    if (!color || typeof color !== 'object') return warnings;
    const dark = resolveMode(theme) === 'dark';
    const accent = color.accent || '';
    const appBg = color.appBg || '';
    const surface = color.surface || '';
    const text = color.text || '';
    const muted = color.muted || mixHex(text, surface, dark ? 0.42 : 0.45);
    const border = color.border || mixHex(surface, dark ? 255 : 0, 0.14);
    if (accent && appBg && contrastRatio(accent, appBg) < 1.8) warnings.push('O destaque está muito parecido com o fundo do aplicativo.');
    if (accent && surface && contrastRatio(accent, surface) < 1.8) warnings.push('O destaque está muito parecido com a superfície dos cartões.');
    if (text && surface && contrastRatio(text, surface) < 4.5) warnings.push('O texto tem contraste baixo sobre a superfície.');
    if (muted && surface && contrastRatio(muted, surface) < 4.5) warnings.push('O texto secundário tem contraste baixo.');
    if (border && surface && contrastRatio(border, surface) < 1.1) warnings.push('As bordas estão iguais à superfície.');
    return warnings;
  }

  /** Valores padrão para os campos opcionais do formulário. */
  function colorDefaults(color, theme) {
    const c = color || {};
    const dark = resolveMode(theme) === 'dark';
    const accent = c.accent || BUILTIN_COLORS[0].swatch;
    const surface = c.surface || (dark ? '#1b2420' : '#ffffff');
    const text = c.text || (dark ? DARK_BASE.text : LIGHT_BASE.text);
    return {
      accent,
      appBg: c.appBg || (dark ? '#111816' : '#f1f5f3'),
      surface,
      text,
      muted: c.muted || mixHex(text, surface, dark ? 0.42 : 0.45),
      border: c.border || mixHex(surface, dark ? 255 : 0, 0.14),
    };
  }

  const api = {
    MODE_OPTIONS,
    BUILTIN_COLORS,
    COLOR_PRESETS,
    TOKEN_NAMES,
    parseHex,
    mixHex,
    luminance,
    contrastRatio,
    readableTextColor,
    ensureContrast,
    ensureDistinct,
    resolveMode,
    getThemeMode,
    currentColor,
    builtinTokens,
    customTokens,
    buildTokens,
    applyTheme,
    colorWarnings,
    colorDefaults,
  };

  root.Theme = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
}(typeof globalThis !== 'undefined' ? globalThis : this));
