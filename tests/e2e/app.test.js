// End-to-end test of the whole app in jsdom: the real word lists (pinned + verified, see helpers.js),
// games, word checks, disputed words, themes, the Rules tab, list-download failures and the frame guard.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');
const { APP, ensureLists, pinnedLists, bootApp, appHtml, response, withWebApis, sleep } = require('./helpers');

const RAW = pinnedLists().raw;

test('app end to end: games, word checks, word lists, themes, security', { timeout: 300000 }, async () => {
const FIX = await ensureLists();

const html = appHtml(); // also used for the extra windows further down
// The real download path: lists come from the (verified) cache through a stubbed fetch, which can also fail,
// tamper with or inflate one file on demand.
let fail = null; // { 'file.txt': 'http' | 'tamper' | 'huge' }
const app = bootApp({
  listsDir: FIX,
  storage: {
    // lists stored by an older version (not pinned) must be ignored and downloaded again
    'sk.listMeta.v1': JSON.stringify({ ids: ['csw24', 'nwl2023', 'wow24', 'nswl2023', 'ospd5', 'enable2k', 'wwf'], counts: {}, failed: {}, unique: 1 }),
    'sk.listWords.v1': '0AA',
    'sk.listMasks.v1': String.fromCharCode(0x17f),
    // one compact game (loads) and one record in a non-compact shape (ignored: there is no legacy format to migrate)
    'sk.games.v1': JSON.stringify([{ i: 'old1', c: '1', f: '2', p: ['A', 'B'], t: '0QI31;1-' }, { id: 'junk', players: [{ name: 'X' }], turns: [] }]),
  },
  onFetch: (url) => {
    const file = url.startsWith(RAW) && url.slice(RAW.length);
    const mode = fail && fail[file];
    if (mode === 'http') return response(503, 'unavailable');
    if (mode === 'tamper') return response(200, Buffer.concat([fs.readFileSync(path.join(FIX, file)), Buffer.from('ZZZZZQ\n')]));
    if (mode === 'huge') return response(200, Buffer.alloc(6 * 1024 * 1024, 'A\n'));
    return null;
  },
});
const { w, calls, $, $$, btn, type } = app;
const chips = (el) => Array.from(el.querySelectorAll('.src-chip')).map((c) => c.textContent);
const noStray = (where) => assert.ok(!/\b(null|false|undefined|NaN)\b/.test(w.document.body.textContent), 'stray text in ' + where);
const ALL9 = (ok) => ['CSW24', 'NWL23', 'WOW24', 'NSWL23', 'OSPD5', 'ENABLE', 'WWF'].map((s) => s + ' ' + ok);

  const t0 = Date.now();
  const metaNow = () => JSON.parse(w.localStorage.getItem('sk.listMeta.v1') || 'null');
  while (!(metaNow() && metaNow().commit) && Date.now() - t0 < 60000) await sleep(100);
  assert.equal(metaNow().commit, 'f5390ebf98e407b5f0022c4058510e43bbb8f3b9', 'unpinned lists from an older version were replaced');
  assert.equal(calls.filter((c) => c.startsWith(RAW)).length, 7, 'all 7 pinned files downloaded');
  assert.ok(!w.document.documentElement.classList.contains('framed'), 'not framed normally');
  const meta = JSON.parse(w.localStorage.getItem('sk.listMeta.v1'));
  assert.equal(Object.keys(meta.counts).length, 7, 'all 7 lists loaded');
  assert.equal(meta.counts.csw24, 280887);
  const usedChars = w.localStorage.getItem('sk.listWords.v1').length + w.localStorage.getItem('sk.listMasks.v1').length;
  assert.ok(usedChars < 1300000, 'stored ' + usedChars);
  console.log('lists stored:', meta.unique, 'unique words,', usedChars.toLocaleString(), 'chars; load took', Date.now() - t0, 'ms');

  noStray('new game screen');
  for (const v of ['history', 'check', 'rules', 'settings', 'game']) { w.location.hash = v; await sleep(20); noStray(v + ' (no game in progress)'); }

  // ---- theme: defaults to light here (jsdom has no prefers-color-scheme), header toggle switches and persists
  const root = w.document.documentElement;
  const toggle = w.document.getElementById('theme-toggle');
  assert.equal(root.getAttribute('data-theme'), 'light');
  assert.equal(toggle.textContent, '☾ Dark');
  assert.equal(toggle.getAttribute('aria-label'), 'Switch to dark theme');
  toggle.click();
  assert.equal(root.getAttribute('data-theme'), 'dark');
  assert.equal(JSON.parse(w.localStorage.getItem('sk.settings.v1')).theme, 'dark');
  assert.equal(toggle.textContent, '☀ Light');
  assert.equal(w.document.querySelector('meta[name="theme-color"]').getAttribute('content'), '#14382c');
  w.location.hash = 'settings'; await sleep(20);
  const appearance = $$('section.card').find((s) => s.querySelector('h2').textContent === 'Appearance');
  assert.deepEqual(Array.from(appearance.querySelectorAll('.seg')).map((b) => b.textContent + (b.getAttribute('aria-checked') === 'true' ? '*' : '')), ['System', 'Light', 'Dark*']);
  Array.from(appearance.querySelectorAll('.seg')).find((b) => b.textContent === 'System').click();
  await sleep(10);
  assert.equal(JSON.parse(w.localStorage.getItem('sk.settings.v1')).theme, 'system');
  assert.equal(root.getAttribute('data-theme'), 'light', 'system -> light in jsdom');
  assert.match($$('section.card').find((s) => s.querySelector('h2').textContent === 'Appearance').textContent, /Following your device setting \(currently light\)/);
  // every external link: new tab, no opener/referrer, screen-reader note; the arrow comes from CSS, not text
  const ext = $$('a[target="_blank"]');
  assert.ok(ext.length >= 8, 'external links on Settings: ' + ext.length);
  for (const a of ext) {
    assert.equal(a.getAttribute('rel'), 'noopener noreferrer');
    assert.equal(a.querySelector('.sr-only').textContent, ' (opens in a new tab)');
    assert.ok(!a.textContent.includes('↗'), 'no arrow in link text: ' + a.textContent);
  }
  // About is just the disclaimer again; the rules live in their own tab
  const about = $$('section.card').find((s) => s.querySelector('h2').textContent === 'About');
  const version = /\?v=([^"&]+)/.exec(html)[1]; // the release number on index.html's links
  assert.ok(about.textContent.startsWith('AboutVersion ' + version + 'Unofficial score keeper.'), 'About shows the version: ' + about.textContent.slice(0, 60));
  assert.equal(about.querySelectorAll('a, ul').length, 0, 'no rules or links in About');
  w.location.hash = 'rules'; await sleep(20);
  assert.equal($('.tabs button.active').textContent, 'Rules');
  assert.deepEqual($$('section.card h2').map((x) => x.textContent), ['Scoring', 'End of the game', 'Sources']);
  for (const text of ['Premium letter squares', 'Premium word squares', 'Blanks', 'Bingo', 'Unplayed tiles', 'Ties']) assert.match($('main').textContent, new RegExp(text));
  assert.deepEqual($$('main a').map((a) => a.getAttribute('href')), ['https://www.hasbro.com/common/instruct/Scrabble_(2003).pdf',
    'https://service.mattel.com/instruction_sheets/53639-ENG.pdf',
    'https://hasbro-new.custhelp.com/app/answers/detail/a_id/55/']);
  noStray('rules');
  w.location.hash = 'settings'; await sleep(20);
  // a saved dark theme is applied by theme.js before the app starts (no flash)
  const domT = new JSDOM(html, { url: 'https://example.github.io/app/', runScripts: 'outside-only' });
  domT.window.localStorage.setItem('sk.settings.v1', JSON.stringify({ theme: 'dark' }));
  domT.window.eval(fs.readFileSync(path.join(APP, 'js', 'theme.js'), 'utf8'));
  assert.equal(domT.window.document.documentElement.getAttribute('data-theme'), 'dark');
  w.location.hash = 'game'; await sleep(20);

  // ---- stored games: compact records load, anything else is ignored
  const hist = (await (async () => { w.location.hash = 'history'; await sleep(20); return $$('.game-card'); })());
  assert.equal(hist.length, 1, 'only the compact game is listed');
  assert.match(hist[0].textContent, /A 31/);
  w.location.hash = 'game'; await sleep(20);
  assert.equal(w.localStorage.getItem('sk.lookups.v2'), null, 'no per-word lookup cache');

  // ---- game
  const inputs = $$('.name-list input');
  type(inputs[0], '<img src=x onerror=alert(1)>');
  type(inputs[1], 'Bob');
  btn('Start game').click();
  assert.equal(w.document.querySelectorAll('img').length, 0);

  for (const word of ['quixotic', 'qzxv', 'aarti', 'abbreviations']) { type($('.word-input'), word); btn('+ Add word').click(); }
  await sleep(150);
  const rows = $$('.draft-word');
  assert.deepEqual(chips(rows[0]), ALL9('✔'));
  assert.equal(rows[0].querySelector('.badge').textContent, 'Valid');
  assert.deepEqual(chips(rows[1]), ALL9('✖'));
  assert.equal(chips(rows[3])[4], 'OSPD5 —', '13 letters: OSPD5 copy n/a');

  // 1) submit -> dialog lists QZXV (invalid) and AARTI (disputed) -> Cancel keeps the draft
  btn('Submit turn').click();
  await sleep(80);
  assert.ok($('.modal'), 'dialog shown');
  assert.deepEqual($$('.modal-word .big-word').map((x) => x.textContent), ['QZXV', 'AARTI']);
  assert.match($('.modal').textContent, /not found in any counted source/);
  assert.match($('.modal').textContent, /disputed: valid in CSW24; not in NWL23/);
  noStray('dialog');
  assert.equal($('.modal').tagName, 'DIALOG');
  assert.ok($('.modal').hasAttribute('open'), 'dialog open');
  $('.modal button.modal-close').click(); // the ✕ exit button
  await sleep(10);
  assert.equal($('.modal'), null, 'closed by ✕');
  await sleep(10);
  assert.equal($('.modal'), null);
  assert.equal(JSON.parse(w.localStorage.getItem('sk.games.v1')).find((g) => g.a === 1).t, '', 'nothing saved');
  assert.equal($$('.draft-word').length, 4, 'draft kept');

  // 2) remove QZXV, submit -> only AARTI -> add to my word list and submit
  $$('.draft-word')[1].querySelector('button[aria-label="Remove QZXV"]').click();
  btn('Submit turn').click();
  await sleep(80);
  assert.deepEqual($$('.modal-word .big-word').map((x) => x.textContent), ['AARTI']);
  btn('Add to my word list and submit').click();
  await sleep(20);
  assert.equal(JSON.parse(w.localStorage.getItem('sk.rulings.v1')).AARTI, true);

  // 3) Bob plays QZXV -> record as 0-point turn
  type($('.word-input'), 'qzxv');
  btn('Submit turn').click();
  await sleep(80);
  btn('Cancel').click();
  await sleep(10);
  assert.equal($('.modal'), null, 'closed by Cancel');
  btn('Submit turn').click();
  await sleep(80);
  btn('Record as 0-point turn').click();
  await sleep(20);

  // 4) a valid word submits with no dialog
  type($('.word-input'), 'cat');
  btn('Submit turn').click();
  await sleep(80);
  assert.equal($('.modal'), null, 'no dialog for valid word');

  const raw = JSON.parse(w.localStorage.getItem('sk.games.v1')).find((g) => g.a === 1);
  assert.equal(raw.t, '0QUIXOTIC26,AARTI5,ABBREVIATIONS20;1!QZXV32;0CAT5');
  assert.ok(raw.i.length <= 16, 'short id ' + raw.i);
  assert.deepEqual($$('.pscore').map((x) => x.textContent), ['56', '0']);

  // turn table: tags only (no per-list chips); a disputed word keeps "Disputed" plus its final decision
  const log = $('table.log tbody');
  assert.equal(chips(log).length, 0, 'no per-list results in turn tables');
  const tagsNow = () => $$('table.log tbody .badge').map((b) => b.textContent + ':' + b.className.replace('badge ', ''));
  // newest turn first: CAT | QZXV (0-pt) | QUIXOTIC, AARTI (disputed, in my list), ABBREVIATIONS
  assert.deepEqual(tagsNow(), ['Valid:v-valid', 'Invalid:v-invalid', 'Valid:v-valid', 'Disputed:v-disputed', 'My Word List:v-mine', 'Valid:v-valid']);
  assert.match(log.textContent, /QZXV 32Invalidplay invalid · 0 pts/);
  assert.match(log.textContent, /AARTI 5DisputedMy Word Listundo/);
  noStray('game');

  // History tab: deciding a disputed word updates the table immediately (no page reload)
  w.location.hash = 'history'; await sleep(20);
  $$('.game-card').find((c) => /Bob/.test(c.textContent)).click();
  await sleep(10);
  const histTags = () => $$('table.log tbody .badge').map((b) => b.textContent);
  assert.deepEqual(histTags().slice(3, 5), ['Disputed', 'My Word List']);
  btn('Undo decision for AARTI').click();
  await sleep(10);
  assert.deepEqual(histTags().slice(3, 4), ['Disputed'], 'decision undone');
  assert.ok($('button[aria-label="Add AARTI to my word list"]'), 'decision buttons shown');
  const scores = () => $$('.pscore').map((x) => x.textContent);
  assert.deepEqual(scores(), ['56', '0'], 'undecided disputed word still counts');
  btn('Mark AARTI invalid').click();
  await sleep(10);
  assert.deepEqual(histTags().slice(3, 5), ['Disputed', 'Invalid'], 'refreshed without reload');
  assert.equal(JSON.parse(w.localStorage.getItem('sk.rulings.v1')).AARTI, false);
  assert.deepEqual(scores(), ['5', '0'], 'whole play now scores 0 (official rule)');
  assert.match($('table.log tbody').textContent, /play invalid · 0 pts/);
  assert.match(JSON.parse(w.localStorage.getItem('sk.games.v1')).find((g) => g.a === 1).t, /^0!QUIXOTIC26,AARTI5,ABBREVIATIONS20;/, 'saved as a 0-point turn');
  btn('Undo decision for AARTI').click();
  await sleep(10);
  assert.deepEqual(scores(), ['56', '0'], 'undo: undecided again, so the play counts');
  btn('Add AARTI to my word list').click();
  await sleep(10);
  assert.deepEqual(histTags().slice(3, 5), ['Disputed', 'My Word List']);
  assert.deepEqual(scores(), ['56', '0'], 'play restored');
  assert.match(JSON.parse(w.localStorage.getItem('sk.games.v1')).find((g) => g.a === 1).t, /^0QUIXOTIC26,AARTI5,ABBREVIATIONS20;/);
  noStray('history detail');
  w.location.hash = 'game'; await sleep(20);

  const saved = w.GameCodec.decodeGame(raw);
  const g26 = Object.assign({}, saved, { turns: Array(26).fill({ type: 'play', player: 0, total: 20, words: [{ word: 'QUIXOT', score: 12 }, { word: 'ABCD', score: 8 }] }) });
  console.log('26-turn game now takes', JSON.stringify(w.GameCodec.encodeGame(g26)).length, 'chars');

  // manual score with words typed in lowercase -> stored/displayed uppercase with a grey Manual tag
  btn('Enter score').click();
  type($('.score-input'), '30');
  const noteIn = $('input.upper');
  assert.ok(noteIn, 'words field is uppercase-styled');
  type(noteIn, 'jam, jab ');
  btn('Submit turn').click();
  await sleep(30);
  assert.equal($('.modal'), null, 'manual scores are not validated');
  const rawM = JSON.parse(w.localStorage.getItem('sk.games.v1')).find((g) => g.a === 1);
  assert.equal(rawM.t.split(';')[3], '1#30');
  assert.deepEqual(rawM.n, { 3: 'JAM JAB' });
  const firstRow = $('table.log tbody tr');
  assert.deepEqual(Array.from(firstRow.querySelectorAll('.plain-word')).map((x) => x.textContent), ['JAM', 'JAB']);
  assert.match(firstRow.textContent, /JAMJAB 30Manual/, 'score shown after the words');
  const manualTag = firstRow.querySelector('.badge');
  assert.equal(manualTag.textContent + ':' + manualTag.className, 'Manual:badge v-manual');
  // an older lowercase note is shown uppercase too
  btn('Enter score').click();
  type($('.score-input'), '0');
  btn('Submit turn').click();
  await sleep(30);
  assert.match($('table.log tbody tr').textContent, /\(score entered - 0\)Manual/);
  btn('Type words').click();

  // my word list in Settings: shows AARTI, can remove and add
  w.location.hash = 'settings';
  await sleep(20);
  const myCard = $$('section.card').find((s) => s.querySelector('h2').textContent === 'My word list');
  assert.match(myCard.textContent, /AARTI/);
  myCard.querySelector('button[aria-label="Remove AARTI"]').click();
  assert.equal(JSON.parse(w.localStorage.getItem('sk.rulings.v1')).AARTI, undefined);
  const addIn = $$('section.card').find((s) => s.querySelector('h2').textContent === 'My word list').querySelector('input');
  type(addIn, 'zzzq');
  $$('section.card').find((s) => s.querySelector('h2').textContent === 'My word list').querySelector('button.btn').click();
  assert.equal(JSON.parse(w.localStorage.getItem('sk.rulings.v1')).ZZZQ, true);
  noStray('settings with word list');
  w.location.hash = 'game';
  await sleep(20);

  // ---- reload from storage shows the same game and scores
  const dom2 = new JSDOM(html, { url: 'https://example.github.io/app/', runScripts: 'outside-only' });
  dom2.window.localStorage.setItem('sk.games.v1', w.localStorage.getItem('sk.games.v1'));
  dom2.window.localStorage.setItem('sk.activeGame.v1', w.localStorage.getItem('sk.activeGame.v1'));
  dom2.window.fetch = async () => { throw new Error('offline'); };
  for (const f of ['scoring.js', 'gamecodec.js', 'storage.js', 'wordlist.js', 'dictionary.js', 'app.js']) dom2.window.eval(fs.readFileSync(path.join(APP, 'js', f), 'utf8'));
  assert.equal(dom2.window.document.querySelectorAll('.pscore')[0].textContent, '56');
  assert.match(dom2.window.document.querySelector('table.log').textContent, /ABBREVIATIONS/);

  // ---- settings: count only CSW24 + Wordotron -> AARTI becomes valid
  w.location.hash = 'settings';
  await sleep(20);
  noStray('settings');
  assert.match($('.card').textContent, /280,887/);
  const boxes = $$('table.sources input[type=checkbox]');
  assert.equal(boxes.length, 7);
  assert.equal($('input[type=password]'), null, 'no Wordnik key field');
  assert.ok(!/wordnik/i.test(w.document.body.textContent), 'no Wordnik mention in Settings');
  assert.match($('.card').textContent, /pinned to commit f5390eb/);
  boxes.forEach((b, i) => { if (i !== 0) b.click(); });
  assert.deepEqual(JSON.parse(w.localStorage.getItem('sk.settings.v1')).verdictSources, ['csw24']);

  w.location.hash = 'check';
  await sleep(20);
  type($('.word-input'), 'aarti');
  btn('Check').click();
  await sleep(50);
  assert.match($('.verdict').textContent, /✔ Valid/, 'only CSW24 counted');
  assert.equal($$('table.sources tbody tr.uncounted').length, 6);
  noStray('check');

  // back to all sources
  w.location.hash = 'settings';
  await sleep(20);
  $$('table.sources input[type=checkbox]').forEach((b) => { if (!b.checked) b.click(); });
  assert.equal(JSON.parse(w.localStorage.getItem('sk.settings.v1')).verdictSources, null);
  w.location.hash = 'check';
  await sleep(20);
  type($('.word-input'), 'aarti');
  btn('Check').click();
  await sleep(50);
  assert.match($('.verdict').textContent, /Disputed/);
  type($('.word-input'), 'cat');
  btn('Check').click();
  await sleep(50);
  assert.match($('.check-result').textContent, /All sources agree/);
  // recent lookups: only the words are stored; colours are recalculated from the lists
  assert.deepEqual(JSON.parse(w.localStorage.getItem('sk.recent.v1')), ['CAT', 'AARTI']);
  assert.deepEqual($$('.recent .chip').map((c) => c.textContent + ':' + c.className), ['CAT:chip ok', 'AARTI:chip warn']);

  // ---- finishing a game freezes each word's tag; later changes don't alter it, and there are no buttons
  w.location.hash = 'game'; await sleep(20);
  // End game opens a modal; the turn box stays on the page underneath
  btn('End game…').click();
  const eg = $('dialog.modal');
  assert.ok(eg && eg.hasAttribute('open'), 'end-game modal open');
  assert.equal(eg.querySelector('h2').textContent, 'End game');
  assert.ok($('.submit-turn'), 'turn box still on the page');
  assert.equal(w.document.activeElement, eg.querySelector('.modal-body input'), 'first rack field focused');
  eg.dispatchEvent(new w.MouseEvent('click', { bubbles: true })); // tap on the backdrop
  assert.ok($('dialog.modal'), 'a backdrop tap does not throw away typed racks');
  // live preview: Bob keeps Q (10) -> player 1 +10, Bob -10
  const rackInputs = Array.from(eg.querySelectorAll('.modal-body input'));
  type(rackInputs[1], 'q');
  assert.deepEqual(Array.from(eg.querySelectorAll('.end-preview tbody tr')).map((r) => r.children[2].textContent), ['+10', '-10']);
  // ✕ closes without finishing
  eg.querySelector('.modal-close').click();
  await sleep(10);
  assert.equal($('dialog.modal'), null, 'closed by ✕');
  assert.ok(JSON.parse(w.localStorage.getItem('sk.games.v1')).some((g) => g.a === 1), 'game still in progress');
  noStray('after cancelling end game');
  btn('End game…').click();
  btn('Finish game').click();
  await sleep(30);
  const fin = JSON.parse(w.localStorage.getItem('sk.games.v1')).find((g) => /AARTI/.test(g.t) && !g.a);
  assert.ok(fin, 'finished game saved');
  assert.match(fin.t, /QUIXOTIC26v,AARTI5d,ABBREVIATIONS20v/, 'statuses frozen: ' + fin.t);
  assert.match(fin.t, /1!QZXV32x/);
  const finTags = () => $$('table.log tbody .badge').map((b) => b.textContent);
  const aartiTags = () => { const row = $$('table.log tbody .played').find((x) => /AARTI/.test(x.textContent)); return Array.from(row.querySelectorAll('.badge')).map((b) => b.textContent); };
  assert.deepEqual(aartiTags(), ['Disputed']);
  assert.equal($$('table.log tbody button').length, 0, 'no decision buttons in a finished game');
  // add AARTI to my word list afterwards: the finished game must not change
  w.location.hash = 'settings'; await sleep(20);
  const wl = $$('section.card').find((s) => s.querySelector('h2').textContent === 'My word list');
  type(wl.querySelector('input'), 'aarti');
  wl.querySelector('button.btn').click();
  w.location.hash = 'history'; await sleep(20);
  $$('.game-card').find((c) => /Finished/.test(c.textContent) && /Bob/.test(c.textContent)).click();
  await sleep(10);
  assert.deepEqual(aartiTags(), ['Disputed'], 'frozen tag unchanged after a later word-list change');
  assert.equal($$('table.log tbody button').length, 0);
  noStray('finished game');
  w.location.hash = 'settings'; await sleep(20);

  // ---- a failing, a tampered and an oversized list are each rejected (in one re-download); the others keep working
  const FAILS = [
    ['wow24.txt', 'http', 'WGPO Official Words 2024', /HTTP 503/],
    ['nwl2023.txt', 'tamper', 'NASPA Word List 2023', /integrity check/],
    ['enable2k.txt', 'huge', 'ENABLE2K', /file too large/],
  ];
  fail = Object.fromEntries(FAILS.map(([file, mode]) => [file, mode]));
  w.location.hash = 'settings';
  await sleep(20);
  btn('Download again').click();
  const t1 = Date.now();
  while (!/Done\.|list\(s\) failed|Download failed/.test($('.card').textContent) && Date.now() - t1 < 60000) await sleep(100);
  for (const [, mode, , expect] of FAILS) assert.match($('table.sources').textContent, expect, mode);
  w.location.hash = 'check';
  await sleep(20);
  type($('.word-input'), 'cat');
  btn('Check').click();
  await sleep(50);
  for (const [, mode, label] of FAILS) assert.match($('table.sources').textContent, new RegExp(label + ' \\(opens in a new tab\\)⚠ error'), mode);
  assert.match($('.check-result').textContent, /4 of 7 sources agree/);
  fail = null;
  // nothing else ever requested: only the pinned list files
  assert.ok(calls.every((c) => c.startsWith(RAW)), 'only pinned list URLs fetched: ' + calls.filter((c) => !c.startsWith(RAW)));

  // ---- frame guard: inside a frame the page is hidden and the app does not start
  const vc = new (require('jsdom').VirtualConsole)(); // jsdom can't navigate; swallow its "not implemented" notice
  const parent = new JSDOM('<!doctype html><iframe></iframe>', { url: 'https://evil.example/', runScripts: 'outside-only', virtualConsole: vc });
  const w3 = parent.window.document.querySelector('iframe').contentWindow;
  assert.notEqual(w3.top, w3, 'child is framed');
  w3.document.open(); w3.document.write(html); w3.document.close();
  withWebApis(w3);
  w3.fetch = async () => { throw new Error('should not fetch when framed'); };
  for (const f of ['frame-guard.js', 'theme.js', 'scoring.js', 'gamecodec.js', 'storage.js', 'wordlist.js', 'dictionary.js', 'app.js']) w3.eval(fs.readFileSync(path.join(APP, 'js', f), 'utf8'));
  assert.ok(w3.document.documentElement.classList.contains('framed'), 'framed class');
  assert.equal(w3.document.getElementById('view').children.length, 0, 'app did not render');
  await sleep(700);
  assert.equal(w3.document.getElementById('view').children.length, 0, 'still not rendered, no downloads');
  // and not framed: guard does nothing
  const dom4 = new JSDOM(html, { url: 'https://example.github.io/app/', runScripts: 'outside-only' });
  dom4.window.eval(fs.readFileSync(path.join(APP, 'js', 'frame-guard.js'), 'utf8'));
  assert.ok(!dom4.window.document.documentElement.classList.contains('framed'));

  console.log('E2E OK —', calls.filter((c) => c.startsWith(RAW)).length, 'list downloads,', calls.length, 'fetches total');
});
