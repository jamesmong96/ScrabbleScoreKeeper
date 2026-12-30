// Run with: node --test tests/
const test = require('node:test');
const assert = require('node:assert/strict');
const S = require('../js/scoring.js');

const tiles = (word, marks = {}) => S.tilesFromWord(word).map((t, i) => ({ ...t, ...(marks[i] || {}) }));

test('normalizeWord strips non-letters and uppercases', () => {
  assert.equal(S.normalizeWord(' qu-ix otic1 '), 'QUIXOTIC');
  assert.equal(S.normalizeWord('a'.repeat(20)).length, 15);
  assert.equal(S.normalizeWord(null), '');
});

test('plain word score', () => {
  assert.equal(S.scoreTiles(tiles('CAT')), 5);
  assert.equal(S.scoreTiles(tiles('QUIZ')), 22);
});

test('letter premiums', () => {
  assert.equal(S.scoreTiles(tiles('CAT', { 0: { prem: 'DL' } })), 8);
  assert.equal(S.scoreTiles(tiles('CAT', { 0: { prem: 'TL' } })), 11);
});

test('word premiums multiply after letter premiums and stack', () => {
  assert.equal(S.scoreTiles(tiles('CAT', { 0: { prem: 'TL' }, 2: { prem: 'DW' } })), 22);
  assert.equal(S.scoreTiles(tiles('CAT', { 0: { prem: 'DW' }, 2: { prem: 'TW' } })), 30);
});

test('blank tiles score 0 but still get word multipliers for other letters', () => {
  assert.equal(S.scoreTiles(tiles('QI', { 0: { blank: true, prem: 'TL' } })), 1);
  assert.equal(S.scoreTiles(tiles('QI', { 0: { blank: true, prem: 'DW' } })), 2);
});

test('tilesFromWord keeps markings when editing', () => {
  const t = tiles('CAT', { 0: { prem: 'DL' }, 1: { blank: true } });
  const t2 = S.tilesFromWord('CATS', t);
  assert.deepEqual(t2.map((x) => [x.ch, x.prem, x.blank]), [['C', 'DL', false], ['A', '', true], ['T', '', false], ['S', '', false]]);
});

test('turn score with bingo', () => {
  assert.equal(S.scoreTurn([{ score: 10 }, { score: 5 }], false), 15);
  assert.equal(S.scoreTurn([{ score: 10 }], true), 60);
});

test('end game adjustments: one player went out', () => {
  assert.deepEqual(S.endGameAdjustments(['', 'QE', 'z?']), [21, -11, -10]);
});

test('end game adjustments: nobody went out', () => {
  assert.deepEqual(S.endGameAdjustments(['A', 'B']), [-1, -3]);
});

test('end game adjustments: blank-only rack is not "out"', () => {
  assert.deepEqual(S.endGameAdjustments(['?', '']), [0, 0]);
});

test('totals, current player, winners', () => {
  const g = {
    players: [{ name: 'A' }, { name: 'B' }],
    turns: [{ player: 0, total: 10 }, { player: 1, total: 20 }, { player: 0, total: 5 }],
    endAdjust: [{ adj: 3 }, { adj: -3 }],
  };
  assert.deepEqual(S.playerTotals(g), [18, 17]);
  assert.equal(S.currentPlayerIndex(g), 1);
  assert.deepEqual(S.winners(g), [0]);
  assert.equal(S.currentPlayerIndex({ players: [{}, {}], turns: [] }), 0);
});
