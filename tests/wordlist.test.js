// Run with: node --test tests/
const test = require('node:test');
const assert = require('node:assert/strict');
const WL = require('../js/wordlist.js');

test('parseList uppercases, trims CRLF, dedupes, drops junk, sorts and respects maxLen', () => {
  assert.deepEqual(WL.parseList('zoo\r\nAA\r\naah\n\nAA\nx\nab1\n'), ['AA', 'AAH', 'ZOO']);
  assert.deepEqual(WL.parseList('AB\nABCDEFGHIJKLMNOP\nABCDEFGHIJKLMNO', 15), ['AB', 'ABCDEFGHIJKLMNO']);
});

test('encode/decode round-trip', () => {
  const words = WL.parseList('AA AAH AAHED AAHING AAHS AAL ABACUS ABACUSES B BA BAA ZZZ QUIXOTICALLY'.split(' ').join('\n'));
  const packed = WL.encode(words);
  assert.ok(packed.length < words.join('').length);
  assert.deepEqual(WL.decode(packed), words);
  // 15-letter words sharing 14 letters (the longest possible shared prefix)
  const long = WL.parseList(['ABCDEFGHIJKLMNO', 'ABCDEFGHIJKLMNP'].join('\n'));
  assert.deepEqual(WL.decode(WL.encode(long)), long);
});

test('merge/pack/unpack keeps per-list membership', () => {
  const a = WL.parseList('CAT\nDOG\nQI\nZA');
  const b = WL.parseList('CAT\nQI\nQAT');
  const c = WL.parseList('ZZZ');
  const packed = WL.pack(WL.merge([a, null, b, c]));
  assert.equal(packed.masks.length, 6);
  const idx = WL.unpack(packed);
  assert.equal(idx.size, 6);
  assert.equal(idx.maskOf('CAT'), 0b0101);
  assert.equal(idx.maskOf('DOG'), 0b0001);
  assert.equal(idx.maskOf('QAT'), 0b0100);
  assert.equal(idx.maskOf('ZZZ'), 0b1000);
  assert.equal(idx.maskOf('NOPE'), 0);
  assert.equal(idx.maskOf('A'), 0);
});

test('unpack rejects corrupted storage', () => {
  const packed = WL.pack(WL.merge([['AA', 'AB']]));
  assert.throws(() => WL.unpack({ words: packed.words, masks: packed.masks.slice(1) }), /corrupted/);
});
