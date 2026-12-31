// Export -> wipe -> import round trip, a duplicate import, a hostile file and broken files.
const test = require('node:test');
const assert = require('node:assert/strict');
const { bootWithLists, sleep } = require('./helpers');

/** Start the app and capture what Export would download. */
async function boot(storage) {
  const app = await bootWithLists({ storage });
  const w = app.w;
  const downloads = [];
  w.URL.createObjectURL = (blob) => { downloads.push(blob); return 'blob:test/' + downloads.length; };
  w.URL.revokeObjectURL = () => {};
  w.HTMLAnchorElement.prototype.click = function () { downloads.push({ clicked: this.getAttribute('download') }); };
  return { w, downloads, btn: app.btn };
}

/** Pick a file in History -> Import and return the message shown. */
async function importText(app, text) {
  const w = app.w;
  w.location.hash = 'history'; await sleep(20);
  const back = Array.from(w.document.querySelectorAll('button')).find((b) => b.textContent.trim() === '← All games');
  if (back) { back.click(); await sleep(20); }
  const input = w.document.querySelector('input[type=file]');
  Object.defineProperty(input, 'files', { value: [new w.File([text], 'games.json', { type: 'application/json' })], configurable: true });
  const toastEl = w.document.getElementById('toast');
  toastEl.textContent = '';
  input.dispatchEvent(new w.Event('change'));
  for (let i = 0; i < 100 && !toastEl.textContent; i++) await sleep(50);
  return toastEl.textContent;
}

test('History export and import', { timeout: 120000 }, async () => {
  // 1) build some history: one finished game with every turn type + frozen tags + end adjustments, one in progress
  const finished = { i: 'g1', c: (1767000000000).toString(36), f: (1767003600000).toString(36), p: ['Ann', 'Bob'],
    t: '0QUIXOTIC26v,AARTI5dm;1!QZXV32x*;0#30;1-;0x;1CAT5v*', n: { 2: 'JAM' }, e: [['', 4], ['QE', -11]] };
  const active = { i: 'g2', c: (1767010000000).toString(36), a: 1, p: ['Cy'], t: '0ZA11' };
  const app = await boot({
    'sk.games.v1': JSON.stringify([finished, active]),
    'sk.rulings.v1': JSON.stringify({ AARTI: true, QZXV: false }),
  });
  const { w, downloads } = app;
  const before = JSON.parse(w.localStorage.getItem('sk.games.v1'));

  // 2) export
  w.location.hash = 'history'; await sleep(20);
  app.btn('Export').click();
  await sleep(20);
  const blob = downloads.find((d) => d instanceof w.Blob);
  assert.ok(blob, 'a JSON blob was created');
  assert.match(downloads.find((d) => d.clicked).clicked, /^scrabble-games-\d{4}-\d\d-\d\d\.json$/);
  const text = await new Promise((res) => { const r = new w.FileReader(); r.onload = () => res(r.result); r.readAsText(blob); });
  const data = JSON.parse(text);
  assert.equal(data.app, 'scrabble-scorekeeper');
  assert.equal(data.games.length, 2);
  assert.deepEqual(data.rulings, { AARTI: true, QZXV: false });
  const g1 = data.games.find((g) => g.id === 'g1');
  assert.equal(g1.status, 'finished');
  assert.deepEqual(g1.turns.map((t) => t.type), ['play', 'void', 'score', 'pass', 'exchange', 'play']);
  assert.equal(g1.turns[0].words[1].status, 'disputed-mine', 'frozen tags exported');
  assert.equal(g1.turns[1].bingo, true, 'bingo flag on a 0-point turn exported');
  assert.equal(g1.turns[2].note, 'JAM');
  console.log('export ok:', text.length, 'bytes,', data.games.length, 'games');

  // 3) a fresh browser (nothing stored) imports the file: identical stored games and rulings
  const fresh = await boot({});
  let msg = await importText(fresh, text);
  assert.equal(msg, 'Imported 2 games');
  const after = JSON.parse(fresh.w.localStorage.getItem('sk.games.v1'));
  const byId = (list) => Object.fromEntries(list.map((g) => [g.i, g]));
  assert.deepEqual(byId(after), byId(before), 'round trip identical');
  assert.deepEqual(JSON.parse(fresh.w.localStorage.getItem('sk.rulings.v1')), { AARTI: true, QZXV: false });
  assert.equal(fresh.w.document.querySelectorAll('.game-card').length, 2, 'both games listed in History');
  console.log('import round trip ok');

  // 4) importing the same file again adds nothing
  msg = await importText(fresh, text);
  assert.equal(msg, 'Imported 0 games');
  assert.equal(JSON.parse(fresh.w.localStorage.getItem('sk.games.v1')).length, 2);
  console.log('duplicate import ok');

  // 5) hostile / malformed input is sanitized
  const evil = { games: [
    { id: 'x1', players: [{ name: '<img src=x onerror=alert(1)>' }, { name: 'B'.repeat(500) }, {}, {}, {}, {}], status: 'finished', createdAt: 'nope',
      turns: [
        { type: 'play', player: 99, total: 999999, words: [{ word: 'q<b>i', score: 'NaN', status: 'pwned' }], bingo: 'yes' },
        { type: 'hack', player: -5, total: 12, note: '<script>alert(1)</script>' },
      ], endAdjust: [{ rack: '<x>', adj: 'lots' }] },
    { id: 'x2', players: 'not-an-array', turns: [] },
    null, 42,
  ], rulings: { '<b>': true, qi: 'yes', ZA: false } };
  msg = await importText(fresh, JSON.stringify(evil));
  assert.equal(msg, 'Imported 1 game');
  const x1 = JSON.parse(JSON.stringify(fresh.w.GameCodec.decodeGame(JSON.parse(fresh.w.localStorage.getItem('sk.games.v1')).find((g) => g.i === 'x1'))));
  assert.equal(x1.players.length, 4, 'at most 4 players');
  assert.equal(x1.players[1].name.length, 30, 'names capped');
  assert.equal(x1.turns[0].player, 3, 'player index clamped');
  assert.deepEqual(x1.turns[0].words, [{ word: 'QBI', score: 0 }], 'word normalised, bad score -> 0, unknown status dropped');
  assert.equal(x1.turns[0].total, 50, 'play total recalculated from the words (0 + 50 bingo), not taken from the file');
  assert.equal(x1.turns[1].type, 'score');
  assert.equal(x1.turns[1].note, 'SCRIPT ALERT SCRIPT', 'note reduced to uppercase words');
  assert.deepEqual(x1.endAdjust[0], { rack: 'X', adj: 0 });
  assert.equal(JSON.parse(fresh.w.localStorage.getItem('sk.rulings.v1')).ZA, false);
  assert.equal(JSON.parse(fresh.w.localStorage.getItem('sk.rulings.v1')).QI, undefined, 'non-boolean ruling ignored');
  fresh.w.document.querySelector('.game-card') && Array.from(fresh.w.document.querySelectorAll('.game-card')).find((c) => /img src/.test(c.textContent)).click();
  await sleep(20);
  assert.equal(fresh.w.document.querySelectorAll('img, script').length, 0, 'nothing from the file became HTML');
  console.log('hostile import ok');

  // 6) garbage files fail with a message, nothing changes
  const n = JSON.parse(fresh.w.localStorage.getItem('sk.games.v1')).length;
  msg = await importText(fresh, 'this is not json');
  assert.match(msg, /^Import failed/);
  msg = await importText(fresh, JSON.stringify({ hello: 1 }));
  assert.equal(msg, 'Import failed: No games found in file');
  assert.equal(JSON.parse(fresh.w.localStorage.getItem('sk.games.v1')).length, n);
  console.log('bad files ok');
  console.log('EXPORT/IMPORT OK');
});
