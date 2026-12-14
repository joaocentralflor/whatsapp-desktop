(function (root) {
  'use strict';

  // Formatações suportadas pelo WhatsApp em mensagens de texto.
  // A ordem define dos marcadores mais internos para os mais externos.
  const FORMAT_MARKERS = [
    { key: 'mono', token: '```' },
    { key: 'strike', token: '~' },
    { key: 'italic', token: '_' },
    { key: 'bold', token: '*' },
  ];

  const FORMAT_ORDER = ['mono', 'strike', 'italic', 'bold'];
  const MARKER_BY_KEY = Object.fromEntries(FORMAT_MARKERS.map((marker) => [marker.key, marker.token]));

  function emptyFormats() {
    return { bold: false, italic: false, strike: false, mono: false };
  }

  function hasAnyFormat(formats) {
    return Boolean(formats && (formats.bold || formats.italic || formats.strike || formats.mono));
  }

  function sameFormats(first, second) {
    return Boolean(first?.bold) === Boolean(second?.bold)
      && Boolean(first?.italic) === Boolean(second?.italic)
      && Boolean(first?.strike) === Boolean(second?.strike)
      && Boolean(first?.mono) === Boolean(second?.mono);
  }

  function pushRun(runs, text, formats) {
    if (!text) return;
    const last = runs[runs.length - 1];
    if (last && sameFormats(last.formats, formats)) {
      last.text += text;
      return;
    }
    runs.push({ text, formats: { ...formats } });
  }

  // Converte o texto com marcadores do WhatsApp em trechos formatados.
  // Linhas são analisadas separadamente porque o WhatsApp não aplica
  // formatação que atravessa uma quebra de linha.
  function parseInline(text) {
    const runs = [];
    const scan = (source, inherited) => {
      let index = 0;
      while (index < source.length) {
        let next = null;
        for (const marker of FORMAT_MARKERS) {
          const at = source.indexOf(marker.token, index);
          if (at === -1) continue;
          if (!next || at < next.at) next = { at, marker };
        }
        if (!next) {
          pushRun(runs, source.slice(index), inherited);
          break;
        }

        const { at, marker } = next;
        const contentStart = at + marker.token.length;
        const close = source.indexOf(marker.token, contentStart);
        const inner = close === -1 ? '' : source.slice(contentStart, close);

        // Sem fechamento ou sem conteúdo: o marcador é texto literal.
        if (close === -1 || !inner.trim()) {
          pushRun(runs, source.slice(index, contentStart), inherited);
          index = contentStart;
          continue;
        }

        pushRun(runs, source.slice(index, at), inherited);
        scan(inner, { ...inherited, [marker.key]: true });
        index = close + marker.token.length;
      }
    };
    scan(String(text || ''), emptyFormats());
    return runs;
  }

  function parseText(text) {
    const normalized = String(text || '').replace(/\r\n?/g, '\n');
    return normalized.split('\n').map((rawLine) => {
      const quoteMatch = /^>\s?/.exec(rawLine);
      const quote = Boolean(quoteMatch);
      const content = quote ? rawLine.slice(quoteMatch[0].length) : rawLine;
      return { quote, runs: parseInline(content) };
    });
  }

  // Aplica os marcadores em um trecho de texto. Espaços nas pontas ficam
  // fora dos marcadores porque o WhatsApp não formata "* texto *".
  function applyMarkers(text, formats) {
    if (!text) return '';
    const match = /^(\s*)([\s\S]*?)(\s*)$/.exec(text);
    if (!match || !match[2]) return text;
    let core = match[2];
    const active = [];
    if (hasAnyFormat(formats)) {
      if (formats.mono) {
        // O conteúdo monoespaçado é literal no WhatsApp; os demais
        // marcadores dentro dele não seriam interpretados.
        active.push('mono');
      } else {
        for (const key of FORMAT_ORDER) {
          if (key !== 'mono' && formats[key]) active.push(key);
        }
      }
    }
    for (const key of active) {
      const token = MARKER_BY_KEY[key];
      core = `${token}${core}${token}`;
    }
    return `${match[1]}${core}${match[3]}`;
  }

  function serializeLines(lines) {
    if (!Array.isArray(lines) || !lines.length) return '';
    return lines.map((line) => {
      const body = (Array.isArray(line.runs) ? line.runs : [])
        .map((run) => applyMarkers(run.text, run.formats))
        .join('');
      // Uma citação vazia não deve virar conteúdo apenas por causa do "> ".
      if (line.quote) return body.trim() ? `> ${body}` : '';
      return body;
    }).join('\n');
  }

  const api = {
    applyMarkers,
    parseInline,
    parseText,
    sameFormats,
    serializeLines,
  };

  root.WhatsAppFormat = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
}(typeof globalThis !== 'undefined' ? globalThis : this));
