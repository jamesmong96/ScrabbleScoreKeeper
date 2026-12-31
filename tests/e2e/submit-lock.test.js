// While Submit is checking the words, nothing can change the turn; the turn uses what was entered when
// Submit was pressed; if the game is replaced meanwhile (another window), nothing wrong is recorded.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { ensureLists, bootApp, pinnedLists, response, storageOf, sleep } = require('./helpers');

/** Word lists that only arrive when released — like a slow first visit on mobile data. */
function slowLists(listsDir) {
  const { raw } = pinnedLists();
  let release;
  const gate = new Promise((r) => { release = r; });
  return {
    release,
    onFetch: async (url) => {
      if (!url.startsWith(raw)) return null;
      await gate;
      return response(200, fs.readFileSync(path.join(listsDir, url.slice(raw.length))));
    },
  };
}
const startGame = async (app, names) => {
  const inputs = app.$$('.name-list input');
  names.forEach((n, i) => app.type(inputs[i], n));
  app.btn('Start game').click();
  await sleep(20);
};
const savedTurns = (app) => (JSON.parse(app.w.localStorage.getItem('sk.games.v1') || '[]')[0] || {}).t;

test('the app is locked while words are checked, and the turn is what was entered at Submit', { timeout: 120000 }, async () => {
  const listsDir = await ensureLists();
  const slow = slowLists(listsDir);
  const app = bootApp({ listsDir, onFetch: slow.onFetch });
  await startGame(app, ['Ann', 'Bob']);
  app.type(app.$('.word-input'), 'cat');
  app.btn('+ Add word').click();
  app.btn('Submit turn').click();
  await sleep(50);

  // still checking (lists not here yet): every control in the page and the tabs is disabled
  assert.equal(app.$('.submit-turn').textContent, 'Checking words…');
  for (const name of ['Undo last turn', 'End game…', 'Pause (keep in history)', 'Delete game', '+ Add word', 'Check', 'Enter score', 'Rules']) {
    assert.equal(app.btn(name).disabled, true, name + ' locked');
  }
  assert.equal(app.$('.word-input').disabled, true, 'word box locked');
  assert.equal(app.$('main').getAttribute('aria-busy'), 'true');
  // a tap on a locked control does nothing
  app.btn('Undo last turn').click();
  app.btn('Pause (keep in history)').click();
  await sleep(20);
  assert.equal(savedTurns(app), '', 'nothing recorded yet');

  // the lists arrive: the turn is recorded exactly as entered, and the page unlocks
  slow.release();
  for (let i = 0; i < 200 && savedTurns(app) === ''; i++) await sleep(25);
  assert.equal(savedTurns(app), '0CAT5');
  assert.deepEqual(app.$$('.pscore').map((x) => x.textContent), ['5', '0']);
  assert.equal(app.btn('Undo last turn').disabled, false, 'unlocked');
  assert.equal(app.$('.word-input').disabled, false);
  assert.equal(app.$('main').getAttribute('aria-busy'), 'false');
});

test('if another window plays the turn while it is being checked, nothing is recorded twice', { timeout: 120000 }, async () => {
  const listsDir = await ensureLists();
  const slow = slowLists(listsDir);
  const a = bootApp({ listsDir, onFetch: slow.onFetch });
  await startGame(a, ['Ann', 'Bob']);
  a.type(a.$('.word-input'), 'cat');
  a.btn('+ Add word').click();
  a.btn('Submit turn').click();
  await sleep(50);

  // meanwhile another window records a pass for Ann; this window is told about it
  const other = JSON.parse(a.w.localStorage.getItem('sk.games.v1'));
  other[0].t = '0-';
  a.w.localStorage.setItem('sk.games.v1', JSON.stringify(other));
  a.w.dispatchEvent(new a.w.StorageEvent('storage', { key: 'sk.games.v1' }));
  await sleep(20);
  assert.equal(a.$('.submit-turn').disabled, true, 'still locked after the refresh');

  slow.release();
  for (let i = 0; i < 200 && !/not submitted/.test(a.$('#toast').textContent); i++) await sleep(25);
  assert.match(a.$('#toast').textContent, /turn was not submitted/);
  assert.equal(savedTurns(a), '0-', "the other window's turn is kept and CAT is not added on top");
  assert.equal(a.btn('Undo last turn').disabled, false, 'unlocked');
});
