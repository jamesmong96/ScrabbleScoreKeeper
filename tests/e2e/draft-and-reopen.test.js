// The turn in progress survives a refresh / reopening the app, and a finished game can be reopened.
const test = require('node:test');
const assert = require('node:assert/strict');
const { ensureLists, bootApp, storageOf, sleep, listsLoaded, bootWithLists } = require('./helpers');

/** "Close and reopen the app": a new window with the same localStorage. */
const reopen = (app, listsDir) => bootApp({ listsDir, storage: storageOf(app.w) });
const drafts = (app) => JSON.parse(app.w.localStorage.getItem('sk.drafts.v1') || '{}');
const startGame = async (app, names) => {
  const inputs = app.$$('.name-list input');
  names.forEach((n, i) => app.type(inputs[i], n));
  app.btn('Start game').click();
  await sleep(20);
};

test('the turn in progress is saved and restored', { timeout: 120000 }, async () => {
  const listsDir = await ensureLists();
  let app = await bootWithLists();
  await startGame(app, ['Ann', 'Bob']);

  // a word with a triple-letter square, added; a second word typed but not added; bingo ticked
  // (CAT is valid in every list, so submitting needs no decision)
  app.type(app.$('.word-input'), 'quixotic');
  app.$$('.paint').find((p) => p.title === 'Triple letter').click();
  app.$$('.tile')[0].click();
  app.btn('+ Add word').click();
  app.type(app.$('.word-input'), 'cat');
  app.$('input[type=checkbox]').click();
  await sleep(400);
  const gameId = JSON.parse(app.w.localStorage.getItem('sk.activeGame.v1'));
  const saved = drafts(app)[gameId];
  assert.ok(saved, 'draft saved for the open game');
  assert.equal(saved.turnNo, 0);
  assert.equal(saved.draft.word, 'cat');
  assert.equal(saved.draft.bingo, true);
  assert.deepEqual(saved.draft.words.map((w) => [w.word, w.score, w.tiles[0].prem]), [['QUIXOTIC', 46, 'TL']]);

  // reopen: everything is back, including the premium square and the bingo tick
  app = reopen(app, listsDir);
  await sleep(100);
  assert.equal(app.$$('.draft-word').length, 1);
  assert.match(app.$('.draft-word').textContent, /46 pts/);
  assert.equal(app.$('.word-input').value, 'cat');
  assert.deepEqual(app.$$('.tile').map((t) => t.textContent[0]), ['C', 'A', 'T'], 'typed word shown as tiles');
  assert.equal(app.$('input[type=checkbox]').checked, true);
  assert.match(app.$('.turn-total').textContent, /Turn total: 101/); // 46 + CAT 5 + 50 bingo
  await listsLoaded(app.w);
  await sleep(100);
  assert.equal(app.$('.draft-word .badge').textContent, 'Valid', 'restored word re-checked');

  // submitting clears the saved draft
  app.btn('Submit turn').click();
  await sleep(300);
  assert.equal(drafts(app)[gameId], undefined, 'draft cleared after submit');
  assert.equal(app.$$('.pscore')[0].textContent, '101');

  // score mode is saved too
  app.btn('Enter score').click();
  await sleep(20);
  app.type(app.$('.score-input'), '12');
  app.type(app.$('input.upper'), 'jam');
  await sleep(400);
  app = reopen(app, listsDir);
  await sleep(50);
  assert.equal(app.$('.seg.active').getAttribute('aria-label'), 'Enter score');
  assert.equal(app.$('.score-input').value, '12');
  assert.equal(app.$('input.upper').value, 'jam');

  // pausing keeps the draft; starting another game doesn't touch it; resuming restores it
  app.btn('Pause (keep in history)').click();
  await sleep(50);
  await startGame(app, ['Cy']);
  app.type(app.$('.word-input'), 'cat');
  await sleep(400);
  assert.equal(drafts(app)[gameId].draft.score, '12', 'paused game draft kept');
  app.w.location.hash = 'history'; await sleep(30);
  app.$$('.game-card').find((c) => /Ann/.test(c.textContent)).click();
  await sleep(20);
  app.btn('Resume').click();
  await sleep(50);
  assert.equal(app.$('.score-input').value, '12', 'restored on resume');

  // a draft saved for an older turn (e.g. the turn was undone elsewhere) is not restored
  const all = drafts(app);
  all[gameId].turnNo = 5;
  app.w.localStorage.setItem('sk.drafts.v1', JSON.stringify(all));
  app = reopen(app, listsDir);
  await sleep(50);
  assert.equal(app.$('.seg.active').getAttribute('aria-label'), 'Type words', 'stale draft ignored');
});

test('a finished game can be reopened', { timeout: 120000 }, async () => {
  const app = await bootWithLists();
  await startGame(app, ['Ann', 'Bob']);
  app.type(app.$('.word-input'), 'quixotic');
  app.btn('Submit turn').click();
  await sleep(300);
  app.btn('Pass / Exchange').click();
  app.btn('Submit (0 pts)').click();
  await sleep(50);

  // finish with Bob holding Q: Ann +10, Bob -10; tags frozen
  app.btn('End game…').click();
  app.type(app.$$('dialog .modal-body input')[1], 'q');
  app.btn('Finish game').click();
  await sleep(50);
  assert.equal(app.w.location.hash, '#history');
  const stored = () => JSON.parse(app.w.localStorage.getItem('sk.games.v1'))[0];
  assert.equal(stored().t, '0QUIXOTIC26v;1-');
  assert.deepEqual(stored().e, [['', 10], ['Q', -10]]);
  assert.deepEqual(app.$$('.pscore').map((x) => x.textContent), ['36', '-10']);

  // reopen: in progress again, adjustments removed, tags live again, back on the Game tab
  app.btn('Reopen game').click();
  await sleep(50);
  assert.equal(app.w.location.hash, '#game');
  assert.equal(stored().a, 1, 'in progress');
  assert.equal(stored().e, undefined, 'end-of-game adjustments removed');
  assert.equal(stored().f, undefined, 'finish time cleared');
  assert.equal(stored().t, '0QUIXOTIC26;1-', 'frozen tags removed');
  assert.deepEqual(app.$$('.pscore').map((x) => x.textContent), ['26', '0']);
  assert.ok(app.$('.submit-turn'), 'turns can be entered again');

  // play on and finish again
  app.type(app.$('.word-input'), 'cat');
  app.btn('Submit turn').click();
  await sleep(300);
  app.btn('End game…').click();
  app.btn('Finish game').click();
  await sleep(50);
  assert.equal(stored().a, undefined);
  assert.equal(stored().t, '0QUIXOTIC26v;1-;0CAT5v');
});
