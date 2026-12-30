// Worked examples from the official rules, reproduced with the app's scoring code.
// Sources:
//   Hasbro, SCRABBLE Crossword Game Rules (2003): https://www.hasbro.com/common/instruct/Scrabble_(2003).pdf
//   Mattel, SCRABBLE How to Play, sheet 53639:   https://service.mattel.com/instruction_sheets/53639-ENG.pdf
//   Hasbro Consumer Care, tile values/distribution: https://hasbro-new.custhelp.com/app/answers/detail/a_id/55/
// Run with: node --test tests/
const test = require('node:test');
const assert = require('node:assert/strict');
const S = require('../js/scoring.js');

/** Build tiles: word plus premiums by index, e.g. tiles('TRAIN', { 0: 'DL' }); '?' at an index = blank. */
function tiles(word, prem = {}, blanks = []) {
  return S.tilesFromWord(word).map((t, i) => ({ ...t, prem: prem[i] || '', blank: blanks.includes(i) }));
}

test('letter values and distribution match Hasbro (total face value 187)', () => {
  const values = { 1: 'AEIOULNSTR', 2: 'DG', 3: 'BCMP', 4: 'FHVWY', 5: 'K', 8: 'JX', 10: 'QZ' };
  for (const [v, letters] of Object.entries(values)) for (const ch of letters) assert.equal(S.letterValue(ch), Number(v), ch);
  const counts = { A: 9, B: 2, C: 2, D: 4, E: 12, F: 2, G: 3, H: 2, I: 9, J: 1, K: 1, L: 4, M: 2, N: 6, O: 8, P: 2, Q: 1, R: 6, S: 4, T: 6, U: 4, V: 2, W: 2, X: 1, Y: 2, Z: 1 };
  const total = Object.entries(counts).reduce((a, [ch, n]) => a + n * S.letterValue(ch), 0);
  assert.equal(Object.values(counts).reduce((a, b) => a + b, 0) + 2, 100, '98 letters + 2 blanks');
  assert.equal(total, 187);
});

test('Hasbro turn 1: HORN with R on the centre (double word) = 14', () => {
  assert.equal(S.scoreTiles(tiles('HORN', { 2: 'DW' })), 14);
});

test('Mattel: TRAIN, T on double letter, centre double word = 12', () => {
  assert.equal(S.scoreTiles(tiles('TRAIN', { 0: 'DL', 2: 'DW' })), 12);
});

test('Mattel: TRAINER with all 7 tiles = 16 + 50 bingo = 66 (bonus added after doubling)', () => {
  const w = { score: S.scoreTiles(tiles('TRAINER', { 0: 'DL', 2: 'DW' })) };
  assert.equal(w.score, 16);
  assert.equal(S.scoreTurn([w], true), 66);
});

test('Mattel: STRAINERS, first S on triple word; old premiums under A and centre do not count = 27', () => {
  assert.equal(S.scoreTiles(tiles('STRAINERS', { 0: 'TW' })), 27);
});

test('Mattel: THROB with R on triple letter = 12', () => {
  assert.equal(S.scoreTiles(tiles('THROB', { 2: 'TL' })), 12);
});

test('Mattel: HOB + HI + ON + BE in one turn = 25 (shared tiles count in each word)', () => {
  const words = [
    S.scoreTiles(tiles('HOB', { 2: 'DL' })), // 4 + 1 + (B 3 x 2) = 11
    S.scoreTiles(tiles('HI')), // 5
    S.scoreTiles(tiles('ON')), // 2
    S.scoreTiles(tiles('BE', { 0: 'DL' })), // (B 3 x 2) + 1 = 7
  ];
  assert.deepEqual(words, [11, 5, 2, 7]);
  assert.equal(S.scoreTurn(words.map((score) => ({ score })), false), 25);
});

test('Mattel: THROBS + STRAINER, S on triple word, H on double letter = 45 + 24 = 69', () => {
  const throbs = S.scoreTiles(tiles('THROBS', { 1: 'DL', 5: 'TW' }));
  const strainer = S.scoreTiles(tiles('STRAINER', { 0: 'TW' }));
  assert.equal(throbs, 45);
  assert.equal(strainer, 24);
  assert.equal(throbs + strainer, 69);
});

test('Mattel: CONQUEST across two triple words with Q on double letter = 261', () => {
  assert.equal(S.scoreTiles(tiles('CONQUEST', { 0: 'TW', 3: 'DL', 7: 'TW' })), 261);
});

test('Rules tab example: QUIZ, Q on triple letter, Z on double word = (30 + 1 + 1 + 10) x 2 = 84', () => {
  assert.equal(S.scoreTiles(tiles('QUIZ', { 0: 'TL', 3: 'DW' })), 84);
});

test('a double word and a triple word in one word = 6x', () => {
  assert.equal(S.scoreTiles(tiles('CAT', { 0: 'DW', 2: 'TW' })), 5 * 6);
});

test('two double word squares = 4x the word', () => {
  assert.equal(S.scoreTiles(tiles('CAT', { 0: 'DW', 2: 'DW' })), 5 * 4);
});

test('blanks: 0 on a letter premium, but the word premium still applies', () => {
  assert.equal(S.scoreTiles(tiles('QI', { 0: 'TL' }, [0])), 1);
  assert.equal(S.scoreTiles(tiles('QI', { 0: 'DW' }, [0])), 2);
});

test('Mattel end of game: X and A left = -9; the player who went out gets +9', () => {
  assert.deepEqual(S.endGameAdjustments(['', 'XA']), [9, -9]);
});

test('Hasbro tie rule: the higher score before unplayed-tile adjustments wins', () => {
  // A: 300 before, went out (+5) = 305.  B: 310 before, 5 left (-5) = 305.  B wins the tie.
  const g = {
    players: [{ name: 'A' }, { name: 'B' }],
    turns: [{ player: 0, total: 300 }, { player: 1, total: 310 }],
    endAdjust: [{ rack: '', adj: 5 }, { rack: 'K', adj: -5 }],
  };
  assert.deepEqual(S.playerTotals(g), [305, 305]);
  assert.deepEqual(S.winners(g), [1]);
  assert.equal(S.wonOnTieBreak(g), true);
  // still level before adjustments -> shared win
  const g2 = { players: g.players, turns: [{ player: 0, total: 300 }, { player: 1, total: 300 }], endAdjust: [{ adj: 0 }, { adj: 0 }] };
  assert.deepEqual(S.winners(g2), [0, 1]);
  assert.equal(S.wonOnTieBreak(g2), false);
});
