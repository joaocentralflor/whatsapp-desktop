const test = require('node:test');
const assert = require('node:assert/strict');
const {
  applyMarkers,
  parseText,
  serializeLines,
} = require('../src/whatsapp-format');

function roundTrip(text) {
  return serializeLines(parseText(text));
}

test('whatsapp format round-trips all supported markers', () => {
  const sample = [
    '*Negrito*',
    '_Itálico_',
    '~Tachado~',
    '```Monoespaçado```',
    '> Citação',
    '*_Negrito e itálico_*',
    'Texto *com* formatação no meio.',
  ].join('\n');
  assert.equal(roundTrip(sample), sample);
});

test('whatsapp format preserves line breaks and empty lines', () => {
  const sample = 'Primeira linha\n\nTerceira linha\n\n\nSexta linha';
  assert.equal(roundTrip(sample), sample);
});

test('whatsapp format keeps literal unmatched markers', () => {
  assert.equal(roundTrip('2 * 3 = 6'), '2 * 3 = 6');
  assert.equal(roundTrip('*sem fechamento'), '*sem fechamento');
  assert.equal(roundTrip('__'), '__');
});

test('whatsapp format does not cross line breaks', () => {
  const sample = '*abre\nfecha*';
  assert.equal(roundTrip(sample), sample);
  const parsed = parseText(sample);
  assert.equal(parsed.length, 2);
  assert.equal(parsed[0].runs[0].formats.bold, false);
  assert.equal(parsed[1].runs[0].formats.bold, false);
});

test('whatsapp format parses combined formatting', () => {
  const [line] = parseText('*_texto_*');
  assert.equal(line.runs.length, 1);
  assert.equal(line.runs[0].text, 'texto');
  assert.deepEqual(line.runs[0].formats, {
    bold: true,
    italic: true,
    strike: false,
    mono: false,
  });
});

test('whatsapp format keeps spaces outside markers', () => {
  assert.equal(applyMarkers(' texto ', { bold: true }), ' *texto* ');
  assert.equal(roundTrip('antes *negrito* depois'), 'antes *negrito* depois');
});

test('whatsapp monospace ignores nested inline markers', () => {
  assert.equal(applyMarkers('código', { mono: true, bold: true }), '```código```');
});

test('whatsapp format parses quoted lines without the prefix in the runs', () => {
  const [line] = parseText('> Olá');
  assert.equal(line.quote, true);
  assert.equal(line.runs[0].text, 'Olá');
  assert.equal(roundTrip('> Olá'), '> Olá');
});
