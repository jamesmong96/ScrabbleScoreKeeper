// Scores stay in step with word decisions wherever they're made; single letters never count;
// two windows of the app don't overwrite each other's games.
const test = require('node:test');
const assert = require('node:assert/strict');
const { ensureLists, bootApp, storageOf, sleep, listsLoaded, bootWithLists } = require('./helpers');

const startGame = async (app, names) => {
  const inputs = app.$$('.name-list input');
  names.forEach((n, i) => app.type(inputs[i], n));
  app.btn('Start game').click();
  await sleep(20);
};
/** Add words and submit; answer the invalid-word dialog with `choice` if it appears. */
async function play(app, words, choice) {
  for (const w of words) { app.type(app.$('.word-input'), w); app.btn('+ Add word').click(); }
  app.btn('Submit turn').click();
  for (let i = 0; i < 40 && !app.$('dialog.modal') && app.$('.submit-turn').disabled; i++) await sleep(25);
  await sleep(50);
  if (app.$('dialog.modal')) { assert.ok(choice, 'unexpected dialog for ' + words); app.btn(choice).click(); }
  await sleep(50);
}
const scores = (app) => app.$$('.pscore').map((x) => x.textContent);
const gameStr = (app, name) => JSON.parse(app.w.localStorage.getItem('sk.games.v1')).find((g) => g.p.includes(name)).t;

test('every way of deciding a word rescores games in progress', { timeout: 120000 }, async () => {
  const app = await bootWithLists();
  await startGame(app, ['Ann', 'Bob']);

  // turn 1: QAT + disputed AARTI, recorded as a 0-point turn (AARTI -> invalid)
  await play(app, ['qat', 'aarti'], 'Record as 0-point turn');
  assert.deepEqual(scores(app), ['0', '0']);
  assert.equal(JSON.parse(app.w.localStorage.getItem('sk.rulings.v1')).AARTI, false);
  // turn 2: Bob plays AARTI and adds it to his word list -> turn 1 comes back too
  await play(app, ['aarti'], 'Add to my word list and submit');
  assert.deepEqual(scores(app), ['17', '5'], 'QAT 12 + AARTI 5 restored for turn 1');
  assert.equal(gameStr(app, 'Ann'), '0QAT12,AARTI5;1AARTI5');

  // Check word page: undo the decision -> AARTI is disputed & undecided again, which still counts
  app.w.location.hash = 'check'; await sleep(20);
  app.type(app.$('.word-input'), 'aarti');
  app.btn('Check').click();
  await sleep(50);
  app.btn('undo').click(); // the disputed word's decision on the Check page
  await sleep(20);
  app.w.location.hash = 'game'; await sleep(20);
  assert.deepEqual(scores(app), ['17', '5']);

  // Settings: count only NWL23 (no AARTI) -> both plays are void; count everything again -> restored
  app.w.location.hash = 'settings'; await sleep(20);
  const boxes = () => app.$$('table.sources input[type=checkbox]');
  boxes().forEach((b, i) => { if (i !== 1) b.click(); });
  await sleep(20);
  app.w.location.hash = 'game'; await sleep(20);
  assert.deepEqual(scores(app), ['0', '0'], 'AARTI is not in NWL2023');
  app.w.location.hash = 'settings'; await sleep(20);
  boxes().forEach((b) => { if (!b.checked) b.click(); });
  await sleep(20);
  app.w.location.hash = 'game'; await sleep(20);
  assert.deepEqual(scores(app), ['17', '5'], 'all lists counted again');

  // Check word page: "Not valid" -> both plays void
  app.w.location.hash = 'check'; await sleep(20);
  app.type(app.$('.word-input'), 'aarti');
  app.btn('Check').click();
  await sleep(50);
  app.btn('Not valid').click();
  await sleep(20);
  app.w.location.hash = 'game'; await sleep(20);
  assert.deepEqual(scores(app), ['0', '0']);

  // Settings: "Clear word rulings" -> AARTI undecided again -> both plays count
  app.w.location.hash = 'settings'; await sleep(20);
  app.btn('Clear word rulings').click();
  await sleep(20);
  app.w.location.hash = 'game'; await sleep(20);
  assert.deepEqual(scores(app), ['17', '5']);
});

test('deciding a word also rescores paused games, but never finished ones', { timeout: 120000 }, async () => {
  const app = await bootWithLists();
  // finished game with AARTI accepted (word list), then a paused game, then the open game
  await startGame(app, ['Fin']);
  await play(app, ['aarti'], 'Add to my word list and submit');
  app.btn('End game…').click();
  app.btn('Finish game').click();
  await sleep(50);
  app.w.location.hash = 'game'; await sleep(20);
  await startGame(app, ['Paused']);
  await play(app, ['cat', 'aarti']);
  app.btn('Pause (keep in history)').click();
  await sleep(20);
  await startGame(app, ['Open']);

  // Settings -> My word list: remove AARTI, then mark it invalid from the Check page
  app.w.location.hash = 'settings'; await sleep(20);
  app.btn('Remove AARTI').click();
  app.w.location.hash = 'check'; await sleep(20);
  app.type(app.$('.word-input'), 'aarti');
  app.btn('Check').click();
  await sleep(50);
  app.btn('Not valid').click();
  await sleep(20);
  assert.equal(JSON.parse(app.w.localStorage.getItem('sk.rulings.v1')).AARTI, false);
  assert.match(gameStr(app, 'Paused'), /^0!CAT5,AARTI5$/, 'paused game rescored: play voided');
  assert.match(gameStr(app, 'Fin'), /^0AARTI5dm$/, 'finished game untouched (frozen)');

  // Settings -> Clear word rulings: AARTI undecided again -> the paused game's play counts again
  app.w.location.hash = 'settings'; await sleep(20);
  app.btn('Clear word rulings').click();
  await sleep(20);
  assert.match(gameStr(app, 'Paused'), /^0CAT5,AARTI5$/);
});

test('single letters never count', { timeout: 120000 }, async () => {
  const app = await bootWithLists();
  await startGame(app, ['Ann', 'Bob']);

  // "A" + disputed AARTI -> Add to my word list: AARTI accepted, but the play still scores 0 because of "A"
  await play(app, ['a', 'aarti'], 'Add to my word list and submit');
  assert.deepEqual(scores(app), ['0', '0']);
  assert.match(gameStr(app, 'Ann'), /^0!A1,AARTI5$/);

  // "A" + AARTI again, as a 0-point turn; later accepting AARTI elsewhere must not bring the "A" play back
  await play(app, ['a', 'aarti'], 'Record as 0-point turn');
  app.w.location.hash = 'settings'; await sleep(20);
  const wl = app.$$('section.card').find((s) => s.querySelector('h2').textContent === 'My word list');
  app.type(wl.querySelector('input'), 'aarti');
  wl.querySelector('button.btn').click();
  await sleep(20);
  app.w.location.hash = 'game'; await sleep(20);
  assert.deepEqual(scores(app), ['0', '0'], 'plays containing a single letter stay at 0');
});

test('two windows of the app stay in step instead of overwriting each other', { timeout: 120000 }, async () => {
  const a = await bootWithLists();
  await startGame(a, ['Ann', 'Bob']);
  const b = await bootWithLists({ storage: storageOf(a.w) }); // second window, same data
  await sleep(50);

  // a "storage" event is how browsers tell a window that another one changed localStorage
  const syncFrom = (from, to) => {
    for (const [k, v] of Object.entries(storageOf(from.w))) to.w.localStorage.setItem(k, v);
    to.w.dispatchEvent(new to.w.StorageEvent('storage', { key: 'sk.games.v1' }));
  };

  // window B plays CAT for Ann; window A is told and shows it
  await play(b, ['cat']);
  syncFrom(b, a);
  await sleep(20);
  assert.deepEqual(scores(a), ['5', '0'], 'A shows the turn played in B');
  assert.match(a.$('#toast').textContent, /another window/);

  // now A plays for Bob: both turns survive (before the fix, A would have overwritten B's turn)
  await play(a, ['qi'], 'Add to my word list and submit');
  assert.equal(gameStr(a, 'Ann'), '0CAT5;1QI11');

  // a decision made in B reaches A (word list + rescoring)
  syncFrom(a, b);
  await sleep(20);
  b.w.localStorage.setItem('sk.rulings.v1', JSON.stringify({ QI: true }));
  b.w.dispatchEvent(new b.w.StorageEvent('storage', { key: 'sk.rulings.v1' }));
  assert.deepEqual(scores(b), ['5', '11']);
});
