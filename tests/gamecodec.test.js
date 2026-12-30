// Run with: node --test tests/
const test = require('node:test');
const assert = require('node:assert/strict');
const C = require('../js/gamecodec.js');

const game = {
  id: 'abc', createdAt: 1767000000000, finishedAt: 1767003600000, status: 'finished',
  players: [{ name: 'Ann; "x"' }, { name: 'Bob' }],
  turns: [
    { type: 'play', player: 0, total: 58, words: [{ word: 'QUIXOTIC', score: 26 }, { word: 'QZXV', score: 32 }] },
    { type: 'score', player: 1, total: 30, note: 'JAM; jab' },
    { type: 'pass', player: 0, total: 0 },
    { type: 'exchange', player: 1, total: 0 },
    { type: 'play', player: 0, total: 55, words: [{ word: 'AARTI', score: 5 }], bingo: true },
    { type: 'score', player: 1, total: -4 },
    { type: 'void', player: 0, total: 0, words: [{ word: 'QZXV', score: 32 }] },
  ],
  endAdjust: [{ rack: '', adj: 11 }, { rack: 'QE?', adj: -11 }],
};

test('turn strings', () => {
  assert.equal(C.encodeTurn(game.turns[0]), '0QUIXOTIC26,QZXV32');
  assert.equal(C.encodeTurn(game.turns[1]), '1#30');
  assert.equal(C.encodeTurn(game.turns[2]), '0-');
  assert.equal(C.encodeTurn(game.turns[3]), '1x');
  assert.equal(C.encodeTurn(game.turns[4]), '0AARTI5*');
  assert.equal(C.encodeTurn(game.turns[5]), '1#-4');
  assert.equal(C.encodeTurn(game.turns[6]), '0!QZXV32');
});

test('game round-trip survives JSON', () => {
  const stored = JSON.parse(JSON.stringify(C.encodeGame(game)));
  assert.ok(C.isCompact(stored));
  assert.deepEqual(C.decodeGame(stored), game);
});

test('active game, no turns, no end adjustments', () => {
  const g = { id: 'x', createdAt: 5, finishedAt: null, status: 'active', players: [{ name: 'Solo' }], turns: [], endAdjust: null };
  assert.deepEqual(C.decodeGame(JSON.parse(JSON.stringify(C.encodeGame(g)))), g);
});

test('play totals are recalculated from the words', () => {
  assert.equal(C.decodeTurn('2CAT5,AT2*').total, 57);
  assert.equal(C.decodeTurn('2CAT5,AT2*').player, 2);
});

test('compact is much smaller than readable JSON', () => {
  const turns = Array(26).fill({ type: 'play', player: 0, total: 20, words: [{ word: 'QUIXOT', score: 12 }, { word: 'ABCD', score: 8 }] });
  const g = Object.assign({}, game, { turns, id: '0123456789abcdef0123456789abcdef0123' });
  const readable = JSON.stringify(g).length;
  const compact = JSON.stringify(C.encodeGame(g)).length;
  assert.ok(compact * 4 < readable, compact + ' vs ' + readable);
});

test('finished games keep each word\'s frozen tag; 0-point turns keep their bingo flag', () => {
  const t1 = { type: 'play', player: 0, total: 31, words: [{ word: 'AARTI', score: 5, status: 'disputed-mine' }, { word: 'QI', score: 26, status: 'valid' }] };
  const t2 = { type: 'void', player: 1, total: 0, bingo: true, words: [{ word: 'QZXV', score: 32, status: 'invalid' }] };
  assert.equal(C.encodeTurn(t1), '0AARTI5dm,QI26v');
  assert.equal(C.encodeTurn(t2), '1!QZXV32x*');
  assert.deepEqual(C.decodeTurn('0AARTI5dm,QI26v'), t1);
  assert.deepEqual(C.decodeTurn('1!QZXV32x*'), t2);
  for (const s of C.STATUSES) assert.equal(C.decodeTurn(C.encodeTurn({ type: 'play', player: 0, words: [{ word: 'CAT', score: 5, status: s }] })).words[0].status, s);
  // games in progress store no status
  assert.equal(C.decodeTurn('0CAT5').words[0].status, undefined);
});
