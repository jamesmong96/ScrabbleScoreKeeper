/* UI layer. All user-provided text is rendered via textContent (see h()), never innerHTML. */
(function () {
  'use strict';

  const S = window.Scoring;
  const D = window.Dictionary;
  const Store = window.Store;

  // ---------------------------------------------------------------- helpers
  /** Flatten child lists and drop null/false, so optional parts can be written as `cond && h(...)`
   *  (the DOM's append/replaceChildren would otherwise print them as the text "null"/"false"). */
  function nodes(kids) {
    return kids.flat(Infinity).filter((k) => k != null && k !== false);
  }

  function h(tag, attrs, ...kids) {
    const el = document.createElement(tag);
    if (attrs) {
      for (const [k, v] of Object.entries(attrs)) {
        if (v == null || v === false) continue;
        if (k === 'class') el.className = v;
        else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
        else if (k === 'value') el.value = v;
        else if (k === 'checked') el.checked = !!v;
        else el.setAttribute(k, v === true ? '' : String(v));
      }
    }
    el.append(...nodes(kids).map((k) => (k instanceof Node ? k : String(k))));
    return el;
  }

  const fill = (el, ...kids) => el.replaceChildren(...nodes(kids));

  /** Label with a long form for wide screens and a short form for phones (css: .lbl-long / .lbl-short). */
  function lbl(long, short) {
    // the hidden one (display:none) is ignored for the accessible name, so the name always matches what is shown
    return [h('span', { class: 'lbl-long' }, long), h('span', { class: 'lbl-short' }, short)];
  }

  /** A link to another site: opens in a new tab, never leaks the opener/referrer, and says so to screen readers
   *  (the ↗ arrow is added by CSS for every target="_blank" link). */
  function extLink(href, text, attrs) {
    return h('a', Object.assign({ href, target: '_blank', rel: 'noopener noreferrer' }, attrs || {}), text, h('span', { class: 'sr-only' }, ' (opens in a new tab)'));
  }
  const add = (el, ...kids) => el.append(...nodes(kids));

  function uid() {
    const rnd = window.crypto && crypto.getRandomValues ? crypto.getRandomValues(new Uint32Array(1))[0] : Math.floor(Math.random() * 2 ** 32);
    return Date.now().toString(36) + rnd.toString(36);
  }

  function fmtDate(ts) {
    return ts ? new Date(ts).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : '';
  }

  function fmtDuration(ms) {
    if (!ms || ms < 0) return '';
    const m = Math.round(ms / 60000);
    return m < 60 ? m + ' min' : Math.floor(m / 60) + ' h ' + (m % 60) + ' min';
  }

  let toastTimer = null;
  function toast(msg, kind) {
    const el = document.getElementById('toast');
    el.textContent = msg;
    el.className = 'toast show' + (kind ? ' ' + kind : '');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { el.className = 'toast'; }, 3500);
  }

  window.addEventListener('storage-error', () => {
    toast('Could not save to local storage (storage full or disabled).', 'error');
  });

  // ---------------------------------------------------------------- state
  let settings = Store.loadSettings();
  // Saved games keep only players, scores and the words played (no tiles, checks or per-turn times).
  function slimWord(w) {
    const out = { word: S.normalizeWord(w && w.word), score: Number(w && w.score) || 0 };
    if (w && window.GameCodec.STATUSES.includes(w.status)) out.status = w.status; // frozen when a game finishes
    return out;
  }
  /** Words typed next to a manually entered score: uppercase letters only, like every other word. */
  function manualWords(note) {
    return String(note || '').toUpperCase().split(/[^A-Z]+/).filter(Boolean).map((w) => w.slice(0, 15)).slice(0, 10);
  }

  function slimTurn(t) {
    const out = { type: t.type, player: t.player, total: Number(t.total) || 0 };
    if (t.type === 'play' || t.type === 'void') out.words = (t.words || []).map(slimWord);
    if (t.bingo) out.bingo = true;
    if (t.note && manualWords(t.note).length) out.note = manualWords(t.note).join(' ');
    return out;
  }
  let games = Store.loadGames();
  let activeId = Store.loadActiveId();
  let view = 'game';
  let historyDetailId = null;
  let draft = newDraft();
  let newGameNames = (settings.lastPlayers && settings.lastPlayers.length ? settings.lastPlayers : ['', '']).slice(0, 4);

  function newDraft() {
    return { mode: 'words', word: '', tiles: [], paint: 'DL', words: [], bingo: false, score: '', note: '', passType: 'pass', player: null };
  }

  // ---- the turn in progress is saved per game, so a refresh or closing the app doesn't lose it
  function draftIsEmpty(d) {
    return !d.word && !d.words.length && !d.score && !d.note && !d.bingo && d.mode === 'words' && d.passType === 'pass';
  }

  function persistDraft() {
    const g = activeGame();
    if (!g) return; // a paused game keeps its saved draft
    const all = Store.loadDrafts();
    if (draftIsEmpty(draft)) delete all[g.id];
    else {
      all[g.id] = {
        turnNo: g.turns.length,
        draft: {
          mode: draft.mode, word: draft.word, paint: draft.paint, bingo: draft.bingo, score: draft.score, note: draft.note,
          passType: draft.passType, player: draft.player,
          tiles: draft.tiles.map((t) => ({ ch: t.ch, blank: !!t.blank, prem: t.prem || '' })),
          words: draft.words.map((w) => ({ word: w.word, score: w.score, tiles: (w.tiles || []).map((t) => ({ ch: t.ch, blank: !!t.blank, prem: t.prem || '' })) })),
        },
      };
    }
    Store.saveDrafts(all);
  }

  let draftTimer = null;
  function draftChanged() {
    clearTimeout(draftTimer);
    draftTimer = setTimeout(persistDraft, 250);
  }

  function forgetDraft(gameId) {
    const all = Store.loadDrafts();
    if (all[gameId]) { delete all[gameId]; Store.saveDrafts(all); }
  }

  /** The saved turn in progress for a game, if it still belongs to the current turn; otherwise a fresh one. */
  function draftFor(g) {
    const saved = g && Store.loadDrafts()[g.id];
    if (!saved || saved.turnNo !== g.turns.length || !saved.draft) return newDraft();
    const d = Object.assign(newDraft(), saved.draft);
    const tile = (t) => ({ ch: S.normalizeWord(t && t.ch).slice(0, 1) || 'A', blank: !!(t && t.blank), prem: ['', 'DL', 'TL', 'DW', 'TW'].includes(t && t.prem) ? t.prem : '' });
    d.word = String(d.word || '').slice(0, 15);
    d.tiles = Array.isArray(d.tiles) ? d.tiles.slice(0, 15).map(tile) : [];
    d.words = Array.isArray(d.words) ? d.words.slice(0, 20).map((w) => ({
      word: S.normalizeWord(w && w.word), score: Number(w && w.score) || 0, tiles: Array.isArray(w && w.tiles) ? w.tiles.slice(0, 15).map(tile) : [],
    })).filter((w) => w.word) : [];
    if (!['words', 'score', 'pass'].includes(d.mode)) d.mode = 'words';
    if (d.player != null && !(d.player >= 0 && d.player < g.players.length)) d.player = null;
    if (settings.autoCheck) d.words.forEach((w) => { if (w.word.length >= 2) checkWordObj(w); });
    return d;
  }

  function save() {
    Store.saveGames(games);
    Store.saveActiveId(activeId);
  }

  function activeGame() {
    return games.find((g) => g.id === activeId && g.status === 'active') || null;
  }

  // Async dictionary results re-render only the parts that show them.
  const liveRefreshers = new Set();
  function softRefresh() {
    for (const fn of Array.from(liveRefreshers)) fn();
  }

  /** Keep only what we need from a lookup on the word object stored in a game. */
  function compactResults(results) {
    const out = {};
    for (const s of D.SOURCES) {
      const r = results[s.id];
      if (r) out[s.id] = r.detail ? { status: r.status, detail: r.detail } : { status: r.status };
    }
    return out;
  }

  function checkWordObj(w, force) {
    w.checking = true;
    D.check(w.word, settings, { force: !!force })
      .then((r) => { w.check = { results: compactResults(r.results) }; })
      .catch((e) => { w.check = { error: e.message, results: {} }; })
      .finally(() => {
        delete w.checking;
        save();
        softRefresh();
      });
  }

  const STATUS_ICON = { valid: '✔', invalid: '✖', error: '⚠', unavailable: '—' };
  const STATUS_TEXT = { valid: 'valid', invalid: 'not found', error: 'error', unavailable: 'n/a' };
  const VERDICT_TEXT = { valid: 'Valid', invalid: 'Invalid', disputed: 'Disputed', unknown: 'Unknown' };

  /** The coloured tag for a word: green Valid / My Word List, red Invalid, orange Disputed. */
  function verdictTag(c, ruling) {
    if (ruling === true && c.verdict !== 'valid') return h('span', { class: 'badge v-mine', title: 'In your word list' }, 'My Word List');
    if (ruling === false) return h('span', { class: 'badge v-invalid', title: 'You marked this word invalid' }, 'Invalid');
    return h('span', { class: 'badge v-' + c.verdict, title: verdictTitle(c) }, VERDICT_TEXT[c.verdict]);
  }

  /** One chip per source, always showing what each source said. */
  function sourceChips(results, onRetry) {
    const counted = D.countedIds(settings);
    return h('span', { class: 'src-chips' }, D.SOURCES.map((s) => {
      const r = (results && results[s.id]) || { status: 'unavailable', detail: 'not checked' };
      const isCounted = counted.includes(s.id);
      const title = s.name + ': ' + STATUS_TEXT[r.status] + (r.detail ? ' — ' + r.detail : '') +
        (isCounted ? '' : ' (not counted toward the verdict)') + (r.status === 'error' && onRetry ? ' (click to retry)' : '');
      const attrs = { class: 'src-chip s-' + r.status + (isCounted ? '' : ' uncounted'), title, 'aria-label': title };
      return r.status === 'error' && onRetry
        ? h('button', Object.assign(attrs, { onclick: onRetry }), s.short + ' ' + STATUS_ICON[r.status])
        : h('span', attrs, s.short + ' ' + STATUS_ICON[r.status]);
    }));
  }

  /** Ruling controls + official links for a disputed word. */
  function rulingControls(word, after) {
    const ruling = Store.getRuling(word);
    const set = (v) => { setRuling(word, v); (after || softRefresh)(); };
    if (typeof ruling === 'boolean') {
      return h('span', { class: 'ruling' }, h('strong', { class: ruling ? 'ok-text' : 'bad-text' }, ruling ? 'In your word list' : 'You marked it not valid'),
        ' ', h('button', { class: 'linkish', onclick: () => set(undefined) }, 'undo'));
    }
    return h('span', { class: 'ruling' },
      h('span', { class: 'small' }, 'Check an official dictionary: '),
      D.OFFICIAL_LINKS.map((l) => extLink(l.url(word), l.label, { class: 'small' })),
      h('button', { class: 'btn tiny ok', onclick: () => set(true) }, 'Add to my word list'),
      h('button', { class: 'btn tiny bad', onclick: () => set(false) }, 'Not valid'));
  }

  /** Per-source chips + overall verdict for a word stored in a game. */
  function validityBadge(w) {
    if (w.checking) return h('span', { class: 'badge pending', title: 'Checking…' }, 'checking…');
    // Draft words carry their live check; saved words are re-evaluated from the local lists.
    const results = w.check ? w.check.results : D.localResults(w.word);
    if (!results) return null;
    const retry = w.check
      ? () => { checkWordObj(w); softRefresh(); }
      : () => { D.check(w.word, settings, { force: true }).then(softRefresh, softRefresh); };
    const c = D.consensus(results, settings);
    const ruling = Store.getRuling(w.word);
    return h('span', { class: 'validity' },
      sourceChips(results, retry),
      verdictTag(c, ruling),
      c.verdict === 'disputed' && typeof ruling !== 'boolean' ? rulingControls(w.word) : null);
  }

  /** A word's tag right now, from the local lists and your word list. */
  function liveStatus(word) {
    const results = D.localResults(word);
    if (!results) return 'unknown';
    const c = D.consensus(results, settings);
    const r = Store.getRuling(word);
    if (c.verdict === 'disputed') return r === true ? 'disputed-mine' : r === false ? 'disputed-invalid' : 'disputed';
    if (r === true && c.verdict !== 'valid') return 'mine';
    if (r === false) return 'invalid';
    return c.verdict === 'valid' || c.verdict === 'invalid' ? c.verdict : 'unknown';
  }

  const STATUS_TAGS = {
    valid: [['v-valid', 'Valid']],
    invalid: [['v-invalid', 'Invalid']],
    mine: [['v-mine', 'My Word List']],
    disputed: [['v-disputed', 'Disputed']],
    'disputed-mine': [['v-disputed', 'Disputed'], ['v-mine', 'My Word List']],
    'disputed-invalid': [['v-disputed', 'Disputed'], ['v-invalid', 'Invalid']],
    unknown: [],
  };
  function statusTags(status, title) {
    const tags = (STATUS_TAGS[status] || []).map(([cls, text]) => h('span', { class: 'badge ' + cls, title: title || null }, text));
    return tags.length ? h('span', { class: 'validity' }, tags) : null;
  }

  /**
   * Does this word count right now?
   *   true = accepted · false = not accepted · null = disputed and undecided (counts, as when it was played)
   *   'unknown' = can't tell yet (word lists not loaded / no list answered)
   * Official rule: a word needs at least 2 letters, so single letters never count.
   */
  function wordAccepted(word) {
    if (S.normalizeWord(word).length < 2) return false;
    const results = D.localResults(word);
    if (!results) return 'unknown';
    const c = D.consensus(results, settings);
    if (c.verdict === 'unknown') return 'unknown';
    return D.effectiveValidity(c.verdict, Store.getRuling(word));
  }

  /** A play's turn record: 0 points (void) if any word doesn't count — official rule: one bad word voids the play. */
  function playTurn(words, bingo) {
    const turn = words.some((w) => wordAccepted(w.word) === false)
      ? { type: 'void', words: words.map(slimWord), total: 0 }
      : { type: 'play', words: words.map(slimWord), total: S.scoreTurn(words, bingo) };
    if (bingo) turn.bingo = true;
    return turn;
  }

  /**
   * Re-score turns of a game in progress (all of them, or only those containing `word`).
   * A turn is left alone while any of its words can't be checked yet. Returns the turns that changed.
   */
  function rescoreTurns(g, word) {
    const changed = [];
    if (!g || g.status === 'finished') return changed; // finished games are frozen
    g.turns.forEach((t, i) => {
      if (t.type !== 'play' && t.type !== 'void') return;
      if (word && !(t.words || []).some((w) => w.word === word)) return;
      const verdicts = t.words.map((w) => wordAccepted(w.word));
      if (verdicts.includes('unknown')) return;
      const before = t.total;
      if (verdicts.includes(false)) { t.type = 'void'; t.total = 0; }
      else { t.type = 'play'; t.total = S.scoreTurn(t.words, t.bingo); }
      if (t.total !== before) changed.push({ g, n: i + 1, before, after: t.total });
    });
    return changed;
  }

  /** Re-score every game in progress (optionally only turns with `word`), save, and say what changed. */
  function rescoreActiveGames(word) {
    const changed = [];
    games.filter((g) => g.status === 'active').forEach((g) => changed.push(...rescoreTurns(g, word)));
    if (changed.length) {
      save();
      const many = new Set(changed.map((c) => c.g)).size > 1;
      toast(changed.map((c) => (many ? c.g.players.map((p) => p.name).join('/') + ' ' : '') + 'turn ' + c.n + ': ' + c.before + ' → ' + c.after + ' pts').join(' · '));
    }
    return changed;
  }

  /** The one way to record a decision about a word (word list / invalid / undo): keeps every game's scores in step. */
  function setRuling(word, value) {
    Store.setRuling(word, value);
    return rescoreActiveGames(word);
  }

  function applyDecision(g, word, value) {
    setRuling(word, value);
    render(); // scoreboard, totals and the turn table
  }

  /**
   * Turn tables (Game and History): tags only, no per-list results.
   * Finished games show the tags frozen when the game ended, without buttons.
   * Games in progress: agreed words show Valid / Invalid / My Word List; disputed words always keep
   * "Disputed" plus the final decision, or buttons to make it (which re-score the turn).
   */
  function logValidity(w, g) {
    if (g && g.status === 'finished') return statusTags(w.status || liveStatus(w.word), 'Recorded when the game finished');
    const results = D.localResults(w.word);
    if (!results) return null;
    const c = D.consensus(results, settings);
    const ruling = Store.getRuling(w.word);
    if (c.verdict !== 'disputed') return verdictTag(c, ruling);
    const decide = (v) => applyDecision(g, w.word, v);
    return h('span', { class: 'validity' },
      h('span', { class: 'badge v-disputed', title: verdictTitle(c) }, 'Disputed'),
      ruling === true ? h('span', { class: 'badge v-mine', title: 'In your word list' }, 'My Word List')
        : ruling === false ? h('span', { class: 'badge v-invalid', title: 'You marked this word invalid' }, 'Invalid') : null,
      typeof ruling === 'boolean'
        ? h('button', { class: 'linkish', 'aria-label': 'Undo decision for ' + w.word, onclick: () => decide(undefined) }, 'undo')
        : [h('button', { class: 'btn tiny ok', 'aria-label': 'Add ' + w.word + ' to my word list', onclick: () => decide(true) }, 'Add to my word list'),
          h('button', { class: 'btn tiny bad', 'aria-label': 'Mark ' + w.word + ' invalid', onclick: () => decide(false) }, 'Invalid')]);
  }

  function verdictTitle(c) {
    if (c.verdict === 'disputed') return 'Sources disagree. Valid in: ' + c.validBy.join(', ') + '; not in: ' + c.invalidBy.join(', ');
    if (c.verdict === 'unknown') return 'No source could be reached';
    return (c.answered === c.total ? 'All ' : c.answered + ' of ' + c.total + ' ') + 'sources agree';
  }

  function miniTiles(w) {
    if (!w.tiles || !w.tiles.length) return h('span', { class: 'plain-word' }, w.word);
    return h('span', { class: 'mini-tiles' }, w.tiles.map((t) =>
      h('span', { class: 'mini-tile' + (t.prem ? ' p-' + t.prem : '') + (t.blank ? ' blank' : ''), title: t.prem || '' }, t.ch)));
  }

  // ---------------------------------------------------------------- routing
  const VIEWS = { game: renderGame, check: renderCheck, history: renderHistory, rules: renderRules, settings: renderSettings };

  function go(v) {
    if (location.hash !== '#' + v) location.hash = v;
    else { view = v; render(); }
  }

  window.addEventListener('hashchange', () => {
    const v = location.hash.slice(1);
    view = VIEWS[v] ? v : 'game';
    if (view !== 'history') historyDetailId = null;
    render();
  });

  function render() {
    draftChanged();
    if (submitting) setTimeout(() => { if (submitting) setBusy(true); }, 0); // keep the page locked while checking
    liveRefreshers.clear();
    document.querySelectorAll('.tabs button').forEach((b) => {
      b.classList.toggle('active', b.dataset.view === view);
      b.setAttribute('aria-current', b.dataset.view === view ? 'page' : 'false');
    });
    const root = document.getElementById('view');
    root.replaceChildren();
    VIEWS[view](root);
  }

  // ---------------------------------------------------------------- new game
  function knownNames() {
    const set = new Set();
    games.forEach((g) => g.players.forEach((p) => set.add(p.name)));
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }

  function renderNewGame(root) {
    const inProgress = games.filter((g) => g.status === 'active');
    const list = h('div', { class: 'name-list' });
    const datalist = h('datalist', { id: 'known-names' }, knownNames().map((n) => h('option', { value: n })));

    function paintNames() {
      fill(list, ...newGameNames.map((name, i) => h('div', { class: 'row' },
        h('input', {
          type: 'text', maxlength: 30, list: 'known-names', placeholder: 'Player ' + (i + 1), value: name,
          'aria-label': 'Player ' + (i + 1) + ' name',
          oninput: (e) => { newGameNames[i] = e.target.value; },
        }),
        newGameNames.length > 1 && h('button', { class: 'btn icon', title: 'Remove player', 'aria-label': 'Remove player', onclick: () => { newGameNames.splice(i, 1); paintNames(); } }, '✕'),
      )));
    }
    paintNames();

    function start() {
      const players = newGameNames.map((n, i) => ({ name: (n || '').trim().slice(0, 30) || 'Player ' + (i + 1) }));
      const g = { id: uid(), createdAt: Date.now(), finishedAt: null, status: 'active', players, turns: [], endAdjust: null };
      games.unshift(g);
      activeId = g.id;
      settings.lastPlayers = players.map((p) => p.name);
      Store.saveSettings(settings);
      draft = newDraft();
      save();
      render();
    }

    add(root, 
      h('section', { class: 'card' },
        h('h2', null, 'New game'),
        h('p', { class: 'muted' }, 'Enter 1–4 players in turn order. The first player plays first.'),
        datalist, list,
        h('div', { class: 'row' },
          h('button', { class: 'btn', disabled: newGameNames.length >= 4, onclick: () => { newGameNames.push(''); paintNames(); render(); } }, '+ Add player'),
          h('button', { class: 'btn primary', onclick: start }, 'Start game'))),
      inProgress.length > 0 && h('section', { class: 'card' },
        h('h2', null, 'Games in progress'),
        inProgress.map((g) => h('div', { class: 'row between' },
          h('span', null, g.players.map((p) => p.name).join(' vs '), ' ', h('span', { class: 'muted small' }, fmtDate(g.createdAt))),
          h('button', { class: 'btn', onclick: () => { activeId = g.id; draft = draftFor(g); save(); render(); } }, 'Resume')))),
    );
  }

  // ---------------------------------------------------------------- active game
  function renderGame(root) {
    const g = activeGame();
    if (!g) return renderNewGame(root);
    const totals = S.playerTotals(g);
    const cur = S.currentPlayerIndex(g);
    if (draft.player == null || draft.player >= g.players.length) draft.player = cur;

    add(root, 
      h('section', { class: 'card' },
        h('div', { class: 'row between' }, h('h2', null, 'Scoreboard'), h('span', { class: 'muted' }, 'Turn ' + (g.turns.length + 1))),
        h('div', { class: 'scoreboard n-' + g.players.length }, g.players.map((p, i) => h('div', { class: 'player' + (i === cur ? ' current' : '') },
          h('div', { class: 'pname' }, p.name),
          h('div', { class: 'pscore' }, String(totals[i])),
          h('div', { class: 'muted small' }, i === cur ? 'to play' : '\u00a0'))))),
      turnPanel(g),
      turnLogCard(g),
      h('section', { class: 'card row wrap game-actions' },
        h('button', { class: 'btn', disabled: !g.turns.length, 'aria-label': 'Undo last turn', onclick: () => undoTurn(g) }, '↶ ', lbl('Undo last turn', 'Undo')),
        h('button', { class: 'btn', onclick: () => openEndGame(g) }, 'End game…'),
        h('button', { class: 'btn', title: 'Keep the game in History and resume it later', 'aria-label': 'Pause (keep in history)', onclick: () => { activeId = null; save(); render(); } }, lbl('Pause (keep in history)', 'Pause')),
        h('button', { class: 'btn danger', onclick: () => deleteGame(g.id) }, 'Delete game')),
    );
  }

  function undoTurn(g) {
    const t = g.turns.pop();
    if (!t) return;
    save();
    draft = newDraft();
    draft.player = t.player;
    toast('Removed last turn (' + g.players[t.player].name + ', ' + t.total + ' pts)');
    render();
  }

  /** Undo "Finish game": back in progress, end-of-game adjustments removed, word tags editable again. */
  function reopenGame(g) {
    if (!confirm('Reopen this game? It goes back to in progress: the end-of-game tile adjustments are removed (enter them again when you finish), and disputed words can be decided again.')) return;
    g.status = 'active';
    g.finishedAt = null;
    g.endAdjust = null;
    g.turns.forEach((t) => (t.words || []).forEach((w) => { delete w.status; }));
    activeId = g.id;
    draft = draftFor(g);
    historyDetailId = null;
    save();
    toast('Game reopened');
    go('game');
  }

  function deleteGame(id) {
    const g = games.find((x) => x.id === id);
    if (!g) return;
    if (!confirm('Delete this game (' + g.players.map((p) => p.name).join(' vs ') + ')? This cannot be undone.')) return;
    forgetDraft(id);
    games = games.filter((x) => x.id !== id);
    if (activeId === id) activeId = null;
    historyDetailId = null;
    save();
    render();
  }

  const PAINTS = [
    { key: '', label: 'Normal', short: 'Plain' },
    { key: 'DL', label: 'Double letter', short: 'DL' },
    { key: 'TL', label: 'Triple letter', short: 'TL' },
    { key: 'DW', label: 'Double word', short: 'DW' },
    { key: 'TW', label: 'Triple word', short: 'TW' },
    { key: 'BLANK', label: 'Blank tile', short: 'Blank' },
  ];

  function turnPanel(g) {
    const body = h('div');
    const modeBtn = (m, label, short) => h('button', {
      class: 'seg' + (draft.mode === m ? ' active' : ''), 'aria-label': label, 'aria-pressed': draft.mode === m ? 'true' : 'false',
      onclick: () => { draft.mode = m; render(); },
    }, lbl(label, short));

    const sec = h('section', { class: 'card' },
      h('div', { class: 'row between wrap turn-head' },
        h('h2', null, 'Enter turn'),
        h('label', { class: 'inline' }, 'Player ',
          h('select', { onchange: (e) => { draft.player = +e.target.value; } },
            g.players.map((p, i) => h('option', { value: i, selected: i === draft.player }, p.name))))),
      h('div', { class: 'segmented modes', role: 'group', 'aria-label': 'Entry mode' },
        modeBtn('words', 'Type words', 'Words'), modeBtn('score', 'Enter score', 'Score'), modeBtn('pass', 'Pass / Exchange', 'Pass')),
      body);

    if (draft.mode === 'words') wordsMode(body, g);
    else if (draft.mode === 'score') scoreMode(body, g);
    else passMode(body, g);
    return sec;
  }

  function wordsMode(body, g) {
    const tilesEl = h('div', { class: 'tiles', 'aria-live': 'polite' });
    const wordScoreEl = h('span', { class: 'word-score' });
    const wordsEl = h('div', { class: 'draft-words' });
    const totalEl = h('div', { class: 'turn-total' });
    const checkEl = h('div', { class: 'inline-check' });
    const paletteEl = h('div', { class: 'palette', role: 'group', 'aria-label': 'Square type to apply' });

    const input = h('input', {
      type: 'text', class: 'word-input', placeholder: 'Type a word', value: draft.word, maxlength: 15,
      autocapitalize: 'characters', autocomplete: 'off', spellcheck: 'false', 'aria-label': 'Word',
      oninput: (e) => {
        draft.word = e.target.value;
        draft.tiles = S.tilesFromWord(draft.word, draft.tiles);
        checkEl.replaceChildren();
        paintTiles();
      },
      onkeydown: (e) => { if (e.key === 'Enter') { e.preventDefault(); addWord(); } },
    });

    function paintPalette() {
      fill(paletteEl, ...PAINTS.map((p) => h('button', {
        class: 'paint' + (p.key && p.key !== 'BLANK' ? ' p-' + p.key : '') + (p.key === 'BLANK' ? ' blank' : '') + (draft.paint === p.key ? ' active' : ''),
        'aria-pressed': draft.paint === p.key ? 'true' : 'false', title: p.label,
        onclick: () => { draft.paint = p.key; paintPalette(); },
      }, lbl(p.label, p.short))));
    }

    function paintTiles() {
      fill(tilesEl, ...draft.tiles.map((t, i) => h('button', {
        class: 'tile' + (t.prem ? ' p-' + t.prem : '') + (t.blank ? ' blank' : ''),
        title: 'Tap to apply: ' + (PAINTS.find((p) => p.key === draft.paint) || PAINTS[0]).label,
        'aria-label': t.ch + (t.prem ? ' on ' + t.prem : '') + (t.blank ? ' (blank)' : ''),
        onclick: () => {
          const tile = draft.tiles[i];
          if (draft.paint === 'BLANK') tile.blank = !tile.blank;
          else if (draft.paint === '') { tile.prem = ''; tile.blank = false; }
          else tile.prem = tile.prem === draft.paint ? '' : draft.paint;
          paintTiles();
        },
      }, h('span', { class: 'ch' }, t.ch), h('span', { class: 'val' }, t.blank ? '0' : String(S.letterValue(t.ch))),
      t.prem ? h('span', { class: 'prem' }, t.prem) : null)));
      if (!draft.tiles.length) tilesEl.append(h('span', { class: 'muted' }, 'Type a word, then tap letters to mark premium squares or blanks.'));
      wordScoreEl.textContent = draft.tiles.length ? 'Word score: ' + S.scoreTiles(draft.tiles) : '';
      paintTotal();
    }

    function paintWords() {
      fill(wordsEl, ...draft.words.map((w, i) => h('div', { class: 'draft-word' },
        h('div', { class: 'dw-main' }, miniTiles(w), h('span', { class: 'pts' }, w.score + ' pts'),
          h('button', { class: 'btn icon', title: 'Remove word', 'aria-label': 'Remove ' + w.word, onclick: () => { draft.words.splice(i, 1); paintWords(); paintTotal(); } }, '✕')),
        h('div', { class: 'dw-check' }, validityBadge(w)))));
    }

    function paintTotal() {
      const pending = draft.tiles.length ? S.scoreTiles(draft.tiles) : 0;
      const total = S.scoreTurn(draft.words, draft.bingo) + pending;
      fill(totalEl, 'Turn total: ' + total, pending && draft.words.length ? h('span', { class: 'total-note' }, 'incl. the word being typed') : null);
    }

    function addWord() {
      if (draft.tiles.length < 1) return;
      const w = { word: draft.tiles.map((t) => t.ch).join(''), tiles: draft.tiles.map((t) => ({ ...t })), score: S.scoreTiles(draft.tiles) };
      draft.words.push(w);
      if (settings.autoCheck && w.word.length >= 2) checkWordObj(w);
      draft.word = '';
      draft.tiles = [];
      input.value = '';
      checkEl.replaceChildren();
      paintTiles();
      paintWords();
      input.focus();
    }

    function checkCurrent() {
      const word = S.normalizeWord(draft.word);
      if (word.length < 2) return toast('Type a word of at least 2 letters first');
      fill(checkEl, h('span', { class: 'muted' }, 'Checking ' + word + '…'));
      const show = (r) => {
        if (S.normalizeWord(draft.word) !== word || !checkEl.isConnected) return;
        const fake = { word, check: { results: r.results } };
        fill(checkEl, h('strong', null, word + ': '), validityBadge(fake));
      };
      D.check(word, settings).then((r) => {
        show(r);
        liveRefreshers.add(() => show(r)); // repaint after a ruling is recorded
      }).catch((e) => fill(checkEl, h('span', { class: 'bad-text' }, e.message)));
    }

    liveRefreshers.add(() => { if (wordsEl.isConnected) paintWords(); });

    add(body, 
      h('div', { class: 'row entry-row' }, input,
        h('button', { class: 'btn', onclick: checkCurrent }, 'Check'),
        h('button', { class: 'btn primary', onclick: addWord }, '+ Add word')),
      checkEl,
      h('div', { class: 'muted small' }, 'Mark squares:'), paletteEl,
      tilesEl, wordScoreEl,
      h('p', { class: 'muted small' }, 'Tip: add each word formed this turn (main word and cross-words). Only mark premium squares covered by newly placed tiles.'),
      wordsEl,
      h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: draft.bingo, onchange: (e) => { draft.bingo = e.target.checked; paintTotal(); } }),
        ' Used all 7 tiles (bingo, +' + S.BINGO_BONUS + ')'),
      h('div', { class: 'row between submit-row' }, totalEl,
        h('button', { class: 'btn primary big submit-turn', onclick: () => submitTurn(g) }, 'Submit turn')),
    );
    paintPalette();
    paintTiles();
    paintWords();
    setTimeout(() => { if (input.isConnected) input.focus(); }, 0);
  }

  function scoreMode(body, g) {
    add(body, 
      h('div', { class: 'row wrap entry-row' },
        h('input', { type: 'number', inputmode: 'numeric', class: 'score-input', placeholder: 'Points', value: draft.score, 'aria-label': 'Points',
          oninput: (e) => { draft.score = e.target.value; },
          onkeydown: (e) => { if (e.key === 'Enter') submitTurn(g); } }),
        h('input', { type: 'text', class: 'grow upper', maxlength: 100, placeholder: 'Word(s) played (optional)', value: draft.note, 'aria-label': 'Words played',
          autocapitalize: 'characters', autocomplete: 'off', spellcheck: 'false',
          oninput: (e) => { draft.note = e.target.value; } })),
      h('div', { class: 'row end submit-row' }, h('button', { class: 'btn primary big submit-turn', onclick: () => submitTurn(g) }, 'Submit turn')));
  }

  function passMode(body, g) {
    const radio = (val, label) => h('label', { class: 'check' },
      h('input', { type: 'radio', name: 'passType', value: val, checked: draft.passType === val, onchange: () => { draft.passType = val; } }), ' ' + label);
    add(body, 
      h('div', { class: 'row' }, radio('pass', 'Pass'), radio('exchange', 'Exchange tiles')),
      h('div', { class: 'row end submit-row' }, h('button', { class: 'btn primary big', onclick: () => submitTurn(g) }, 'Submit (0 pts)')));
  }

  /**
   * Ask what to do with words that aren't valid. Resolves to 'add', 'zero' or 'cancel'.
   * @param {{word:string, results:Object|null, c:Object|null, reason:string}[]} problems
   */
  /**
   * Shared modal dialog: native <dialog> (centred, page behind is inert). ✕ and Esc cancel; a tap on the
   * backdrop cancels too unless `backdropCloses` is false (forms with typed input). The header and the buttons
   * always stay on screen; only the middle scrolls (small phones, browser toolbars).
   * @param {{id:string, title:string, body:any, actions:(close:Function)=>any, onClose?:Function,
   *          focus?:(dlg:HTMLElement)=>HTMLElement, backdropCloses?:boolean}} o
   */
  function openModal(o) {
    const prev = document.activeElement;
    let done = false;
    const close = (result) => {
      if (done) return;
      done = true;
      if (typeof dlg.close === 'function' && dlg.open) dlg.close();
      dlg.remove();
      if (prev && prev.isConnected && prev.focus) prev.focus();
      if (o.onClose) o.onClose(result);
    };
    const dlg = h('dialog', { class: 'modal', 'aria-labelledby': o.id,
      oncancel: (e) => { e.preventDefault(); close('cancel'); }, // Esc
      onclick: (e) => { if (e.target === dlg && o.backdropCloses !== false) close('cancel'); } }, // backdrop tap lands on <dialog>
      h('div', { class: 'modal-head' },
        h('h2', { id: o.id }, o.title),
        h('button', { class: 'modal-close', 'aria-label': 'Close', title: 'Close', onclick: () => close('cancel') }, '✕')),
      h('div', { class: 'modal-body' }, o.body),
      h('div', { class: 'row wrap end dialog-actions modal-foot' }, o.actions(close)));
    document.body.append(dlg);
    try {
      if (typeof dlg.showModal !== 'function') throw new Error('no showModal');
      dlg.showModal();
    } catch (e) {
      // older browsers (or showModal refusing): a fixed, centred box via CSS instead
      dlg.setAttribute('open', '');
      dlg.classList.add('modal-fallback');
    }
    try { const f = o.focus && o.focus(dlg); if (f) f.focus({ preventScroll: true }); } catch (e) { /* focus is a nicety */ }
    return { close, el: dlg };
  }

  /** Ask what to do with words that aren't valid. Resolves to 'add', 'zero' or 'cancel'. */
  function askInvalidWords(problems) {
    return new Promise((resolve) => {
      const allSingle = problems.every((p) => p.word.length < 2);
      openModal({
        id: 'invalid-title',
        title: problems.length === 1 ? 'This word is not valid' : 'These words are not valid',
        body: [
          h('div', { class: 'modal-words' }, problems.map((p) => h('div', { class: 'modal-word' },
            h('div', null, h('strong', { class: 'big-word' }, p.word), ' ', h('span', { class: 'small muted' }, p.reason)),
            p.results ? sourceChips(p.results) : null))),
          problems.some((p) => p.c && p.c.verdict === 'disputed')
            ? h('p', { class: 'small' }, 'Sources disagree on some words. Check an official dictionary: ',
              D.OFFICIAL_LINKS.map((l, i) => [i ? ' · ' : '', extLink(l.url(problems[0].word), l.label)])) : null,
          h('p', { class: 'small muted' }, 'Adding a word to your word list makes it count as valid in future games (manage it in Settings). ' +
            'Recording a 0-point turn keeps the words in the history, marked as invalid.'),
        ],
        actions: (close) => [
          h('button', { class: 'btn', onclick: () => close('cancel') }, 'Cancel'),
          h('button', { class: 'btn danger', 'data-role': 'zero', onclick: () => close('zero') }, 'Record as 0-point turn'),
          h('button', { class: 'btn primary', 'data-role': 'add', disabled: allSingle, onclick: () => close('add') }, 'Add to my word list and submit'),
        ],
        focus: (dlg) => dlg.querySelector(allSingle ? '[data-role="zero"]' : '[data-role="add"]'),
        onClose: resolve,
      });
    });
  }

  /** Check every word of the turn; returns the ones that are not valid (or disputed without a decision). */
  async function findInvalidWords(words) {
    const problems = [];
    let unverified = 0;
    await Promise.all(words.map(async (w) => {
      if (w.word.length < 2) {
        problems.push({ word: w.word, results: null, c: null, reason: 'single letters are not words' });
        return;
      }
      let r;
      try { r = await D.check(w.word, settings); } catch (e) { unverified += 1; return; }
      w.check = { results: compactResults(r.results) };
      const c = D.consensus(r.results, settings);
      const ruling = Store.getRuling(w.word);
      const eff = D.effectiveValidity(c.verdict, ruling);
      if (eff === false) {
        problems.push({ word: w.word, results: r.results, c, reason: ruling === false ? 'you marked it not valid' : 'not found in any counted source' });
      } else if (eff === null && c.verdict === 'disputed') {
        problems.push({ word: w.word, results: r.results, c, reason: 'disputed: valid in ' + c.validBy.join(', ') + '; not in ' + c.invalidBy.join(', ') });
      } else if (eff === null) {
        unverified += 1;
      }
    }));
    const order = words.map((w) => w.word);
    problems.sort((a, b) => order.indexOf(a.word) - order.indexOf(b.word));
    return { problems, unverified };
  }

  let submitting = false;

  /**
   * While a turn is being checked, nothing else in the app may change it: lock every control in the page and
   * the tabs (the invalid-word dialog lives outside them, so it still works). render() re-applies the lock.
   */
  function setBusy(on) {
    document.querySelectorAll('#view button, #view input, #view select, #view textarea, .tabs button, #theme-toggle').forEach((el) => {
      if (on && !el.disabled) { el.disabled = true; el.dataset.busy = '1'; }
      else if (!on && el.dataset.busy) { el.disabled = false; delete el.dataset.busy; }
    });
    const view = document.getElementById('view');
    if (view) view.setAttribute('aria-busy', on ? 'true' : 'false');
  }

  async function submitTurn(g) {
    if (submitting) return;
    let turn;
    let note = '';
    if (draft.mode === 'words') {
      if (draft.tiles.length) {
        draft.words.push({ word: draft.tiles.map((t) => t.ch).join(''), tiles: draft.tiles.map((t) => ({ ...t })), score: S.scoreTiles(draft.tiles) });
        draft.word = '';
        draft.tiles = [];
      }
      if (!draft.words.length) return toast('Add at least one word, or switch to "Enter score"');
      // The turn is built from what was entered when Submit was pressed, never from later edits.
      const d = draft;
      const words = d.words.slice();
      const bingo = d.bingo;
      const player = d.player;
      submitting = true;
      document.querySelectorAll('.submit-turn').forEach((b) => { b.textContent = 'Checking words…'; });
      setBusy(true);
      let found;
      // Every way out of this block must restore the UI: never leave "Checking words…" stuck on screen.
      try {
        found = await findInvalidWords(words);
        // the game or this turn was replaced while checking (e.g. another window played it): don't record anything
        if (activeGame() !== g || draft !== d) {
          setBusy(false);
          render();
          toast('The game changed while the words were being checked, so the turn was not submitted.', 'error');
          return;
        }
        if (found.problems.length) {
          const choice = await askInvalidWords(found.problems);
          if (choice === 'cancel') { render(); return; }
          if (choice === 'add') found.problems.forEach((p) => { if (p.word.length >= 2) setRuling(p.word, true); });
          if (choice === 'zero') found.problems.forEach((p) => { if (p.c && p.c.verdict === 'disputed') setRuling(p.word, false); });
        }
      } catch (e) {
        console.error('Submitting the turn failed', e);
        submitting = false;
        setBusy(false);
        render();
        toast('Could not submit the turn: ' + (e && e.message ? e.message : e), 'error');
        return;
      } finally {
        submitting = false;
        setBusy(false);
      }
      // "Record as 0-point turn" -> every problem word now doesn't count; "Add" still voids the play if a single
      // letter remains (single letters are never words)
      turn = playTurn(words, bingo);
      turn.player = player;
      if (found.unverified) note = ' (could not verify ' + found.unverified + ' word' + (found.unverified > 1 ? 's' : '') + ')';
    } else if (draft.mode === 'score') {
      const n = parseInt(draft.score, 10);
      if (!Number.isFinite(n) || Math.abs(n) > 2000) return toast('Enter a valid score');
      turn = { type: 'score', total: n };
      const words = manualWords(draft.note);
      if (words.length) turn.note = words.join(' ');
    } else {
      turn = { type: draft.passType === 'exchange' ? 'exchange' : 'pass', total: 0 };
    }
    if (turn.player == null) turn.player = draft.player;
    g.turns.push(turn);
    save();
    const mode = draft.mode;
    draft = newDraft();
    draft.mode = mode === 'pass' ? 'words' : mode;
    toast(g.players[turn.player].name + ': ' + turn.total + ' pts' + (turn.type === 'void' ? ' (not valid)' : '') + note);
    render();
  }

  /** End of the game: unplayed tiles per player, live preview of the final scores, then finish. */
  function openEndGame(g) {
    const racks = g.players.map(() => '');
    const preview = h('div', { class: 'end-preview' });
    function paint() {
      const adj = S.endGameAdjustments(racks);
      const totals = S.playerTotals(g);
      fill(preview, h('table', { class: 'log' },
        h('thead', null, h('tr', null, h('th', null, 'Player'), h('th', { class: 'num' }, 'Current'), h('th', { class: 'num' }, 'Adjust'), h('th', { class: 'num' }, 'Final'))),
        h('tbody', null, g.players.map((p, i) => h('tr', null, h('td', null, p.name), h('td', { class: 'num' }, String(totals[i])),
          h('td', { class: 'num ' + (adj[i] < 0 ? 'bad-text' : adj[i] > 0 ? 'ok-text' : '') }, (adj[i] > 0 ? '+' : '') + adj[i]),
          h('td', { class: 'num' }, h('strong', null, String(totals[i] + adj[i]))))))));
    }
    function finish(withAdj) {
      // freeze each word's tag as it is now; later word-list or settings changes don't alter a finished game
      g.turns.forEach((t) => { if (t.type === 'play' || t.type === 'void') (t.words || []).forEach((w) => { w.status = liveStatus(w.word); }); });
      const adj = S.endGameAdjustments(racks);
      g.endAdjust = withAdj ? racks.map((r, i) => ({ rack: S.normalizeRack(r), adj: adj[i] })) : null;
      g.status = 'finished';
      g.finishedAt = Date.now();
      forgetDraft(g.id);
      activeId = null;
      save();
      historyDetailId = g.id;
      go('history');
    }
    paint();
    openModal({
      id: 'endgame-title',
      title: 'End game',
      backdropCloses: false, // don't lose typed racks to a stray tap
      body: [
        h('p', { class: 'muted small' }, 'Enter the tiles left on each rack (use ? for a blank). Leave empty for the player who went out — they receive everyone else\'s remaining tile values.'),
        g.players.map((p, i) => h('div', { class: 'row' },
          h('label', { class: 'inline grow' }, h('span', { class: 'rack-name' }, p.name),
            h('input', { type: 'text', class: 'grow upper', maxlength: 7, autocapitalize: 'characters', autocomplete: 'off', spellcheck: 'false',
              placeholder: 'e.g. QE?', 'aria-label': p.name + ' remaining tiles',
              oninput: (e) => { racks[i] = e.target.value; paint(); } })))),
        preview,
      ],
      actions: (close) => [
        h('button', { class: 'btn', onclick: () => close('cancel') }, 'Cancel'),
        h('button', { class: 'btn', onclick: () => { close('plain'); finish(false); } }, 'Finish without adjustments'),
        h('button', { class: 'btn primary', onclick: () => { close('finish'); finish(true); } }, 'Finish game'),
      ],
      focus: (dlg) => dlg.querySelector('.modal-body input'),
    });
  }

  function turnLogCard(g) {
    const holder = h('section', { class: 'card' });
    const paint = () => {
      fill(holder, h('h2', null, 'Turns'), g.turns.length ? turnTable(g) : h('p', { class: 'muted' }, 'No turns yet.'));
    };
    paint();
    liveRefreshers.add(() => { if (holder.isConnected) paint(); });
    return holder;
  }

  function turnTable(g) {
    const running = g.players.map(() => 0);
    const rows = g.turns.map((t, idx) => {
      running[t.player] += Number(t.total) || 0;
      let play;
      if (t.type === 'play') {
        play = h('div', { class: 'play-words' }, t.words.map((w) => h('span', { class: 'played' }, miniTiles(w), h('span', { class: 'muted small' }, ' ' + w.score), logValidity(w, g))),
          t.bingo ? h('span', { class: 'badge bingo' }, 'BINGO +' + S.BINGO_BONUS) : null);
      } else if (t.type === 'void') {
        play = h('div', { class: 'play-words' }, t.words.map((w) => h('span', { class: 'played' }, h('span', { class: 'void-word' }, w.word),
          h('span', { class: 'muted small' }, ' ' + w.score), logValidity(w, g))),
          h('span', { class: 'muted small', title: 'A word in this play is invalid, so the whole play scores 0' }, 'play invalid · 0 pts'));
      } else if (t.type === 'score') {
        const words = manualWords(t.note);
        const manualTag = h('span', { class: 'badge v-manual', title: 'Score entered manually' }, 'Manual');
        play = h('div', { class: 'play-words' },
          h('span', { class: 'played' },
            words.length
              ? [words.map((w) => h('span', { class: 'plain-word' }, w)), h('span', { class: 'muted small' }, ' ' + t.total)]
              : h('span', { class: 'muted' }, '(score entered - ' + t.total + ')'),
            manualTag));
      } else {
        play = h('span', { class: 'muted' }, t.type === 'exchange' ? 'Exchanged tiles' : 'Passed');
      }
      return h('tr', null, h('td', { class: 'muted c-num' }, String(idx + 1)), h('td', { class: 'c-player' }, g.players[t.player] ? g.players[t.player].name : '?'),
        h('td', { class: 'c-play' }, play), h('td', { class: 'num c-pts' }, String(t.total)), h('td', { class: 'num muted c-total', title: 'Running total' }, String(running[t.player])));
    });
    if (Array.isArray(g.endAdjust)) {
      g.endAdjust.forEach((e, i) => {
        rows.push(h('tr', { class: 'adj-row' }, h('td', { class: 'c-num' }, ''), h('td', { class: 'c-player' }, g.players[i].name),
          h('td', { class: 'muted c-play' }, e.rack ? 'Tiles left: ' + e.rack : 'Went out'),
          h('td', { class: 'num c-pts' }, (e.adj > 0 ? '+' : '') + e.adj), h('td', { class: 'num muted c-total', title: 'Final score' }, String(running[i] + e.adj))));
      });
    }
    return h('div', { class: 'table-wrap' }, h('table', { class: 'log turns' },
      h('thead', null, h('tr', null, h('th', null, '#'), h('th', null, 'Player'), h('th', null, 'Play'), h('th', { class: 'num' }, 'Pts'), h('th', { class: 'num' }, 'Total'))),
      h('tbody', null, rows.reverse())));
  }

  // ---------------------------------------------------------------- word check view
  function renderCheck(root) {
    const result = h('div', { class: 'check-result', 'aria-live': 'polite' });
    const recentEl = h('div', { class: 'recent' });
    const input = h('input', { type: 'text', class: 'word-input grow', maxlength: 15, placeholder: 'Enter a word', autocapitalize: 'characters', autocomplete: 'off', spellcheck: 'false', 'aria-label': 'Word to check',
      onkeydown: (e) => { if (e.key === 'Enter') run(); } });

    function paintRecent() {
      const recent = Store.recentWords();
      fill(recentEl, recent.length ? recent.map((word) => {
        const results = D.localResults(word); // recalculated from the stored lists, nothing cached
        const c = results ? D.consensus(results, settings) : { verdict: 'unknown' };
        const eff = D.effectiveValidity(c.verdict, Store.getRuling(word));
        const cls = eff === true ? 'ok' : eff === false ? 'bad' : 'warn';
        return h('button', { class: 'chip ' + cls, title: VERDICT_TEXT[c.verdict], onclick: () => { input.value = word; run(); } }, word);
      }) : h('span', { class: 'muted' }, 'No lookups yet.'));
    }

    function showResult(r) {
      const c = D.consensus(r.results, settings);
      const ruling = Store.getRuling(r.word);
      const eff = D.effectiveValidity(c.verdict, ruling);
      const banner = {
        valid: ['ok', '✔ Valid', verdictTitle(c)],
        invalid: ['bad', '✖ Invalid', verdictTitle(c)],
        disputed: ['warn', '⚠ Disputed', 'The sources disagree. Please check an official dictionary and record your ruling below.'],
        unknown: ['warn', '? Unknown', 'No source could be reached. Check your connection and try again.'],
      }[c.verdict];
      fill(result, 
        h('div', { class: 'verdict ' + banner[0] }, h('span', { class: 'big-word' }, r.word), h('span', null, banner[1])),
        h('p', { class: 'small' }, banner[2]),
        h('table', { class: 'log sources' },
          h('thead', null, h('tr', null, h('th', null, 'Source'), h('th', null, 'Says'), h('th', null, 'Notes'))),
          h('tbody', null, D.SOURCES.map((s) => {
            const x = r.results[s.id] || { status: 'unavailable' };
            const isCounted = c.counted.includes(s.id);
            return h('tr', { class: isCounted ? '' : 'uncounted' },
              h('td', null, extLink(s.home, s.name)),
              h('td', null, h('span', { class: 'src-chip s-' + x.status }, STATUS_ICON[x.status] + ' ' + STATUS_TEXT[x.status])),
              h('td', { class: 'small muted' }, [x.detail || s.note, isCounted ? null : 'not counted'].filter(Boolean).join(' · ')));
          }))),
        c.verdict === 'disputed' ? h('div', { class: 'dispute-box' }, rulingControls(r.word, () => { showResult(r); paintRecent(); })) : null,
        c.verdict !== 'disputed' && typeof ruling === 'boolean' ? h('p', { class: 'small' }, ruling ? 'This word is in your word list. ' : 'You marked this word not valid. ',
          h('button', { class: 'linkish', onclick: () => { setRuling(r.word, undefined); showResult(r); paintRecent(); } }, ruling ? 'Remove from my word list' : 'Undo')) : null,
        c.verdict === 'invalid' && ruling === undefined ? h('div', { class: 'row' },
          h('button', { class: 'btn', onclick: () => { if (!setRuling(r.word, true).length) toast(r.word + ' added to your word list'); showResult(r); paintRecent(); } }, 'Add to my word list')) : null,
        h('p', { class: 'small muted' }, 'Counts as ' + (eff === true ? 'valid' : eff === false ? 'not valid' : 'undecided') + ' in your games. Checked ' + fmtDate(r.checkedAt) + '.'),
        h('div', { class: 'row' }, h('button', { class: 'btn', onclick: () => run(true) }, 'Re-check all sources')));
      Store.addRecentWord(r.word);
      paintRecent();
    }

    function run(force) {
      const word = S.normalizeWord(input.value);
      if (word.length < 2) return toast('Enter a word of at least 2 letters');
      input.value = word;
      fill(result, h('p', { class: 'muted' }, 'Checking ' + word + ' with ' + D.SOURCES.map((s) => s.name).join(', ') + '…'));
      D.check(word, settings, { force: !!force }).then(showResult)
        .catch((e) => fill(result, h('div', { class: 'verdict warn' }, h('span', null, 'Could not check ' + word)), h('p', { class: 'small' }, e.message)));
    }

    paintRecent();
    add(root, 
      h('section', { class: 'card' },
        h('h2', null, 'Check a word'),
        h('p', { class: 'muted small' }, 'Checked against ' + D.LISTS.length + ' word lists. If the counted lists disagree, the word is flagged as disputed.'),
        h('div', { class: 'row' }, input, h('button', { class: 'btn primary', onclick: () => run() }, 'Check')),
        result),
      h('section', { class: 'card' }, h('h2', null, 'Recent lookups'), recentEl));
    setTimeout(() => input.focus(), 0);
  }
  // ---------------------------------------------------------------- history view
  function computeStats(list) {
    const byName = new Map();
    let bestWord = null;
    let bestTurn = null;
    let bestGame = null;
    for (const g of list) {
      const totals = S.playerTotals(g);
      const win = S.winners(g);
      g.players.forEach((p, i) => {
        const s = byName.get(p.name) || { name: p.name, played: 0, wins: 0, total: 0, best: -Infinity };
        s.played += 1;
        if (win.includes(i) && g.players.length > 1) s.wins += 1;
        s.total += totals[i];
        s.best = Math.max(s.best, totals[i]);
        byName.set(p.name, s);
        if (!bestGame || totals[i] > bestGame.score) bestGame = { name: p.name, score: totals[i], game: g };
      });
      for (const t of g.turns) {
        const name = g.players[t.player] ? g.players[t.player].name : '?';
        if (!bestTurn || t.total > bestTurn.score) bestTurn = { name, score: t.total, game: g };
        if (t.type === 'play') for (const w of t.words || []) if (!bestWord || w.score > bestWord.score) bestWord = { name, word: w.word, score: w.score, game: g };
      }
    }
    return { players: Array.from(byName.values()).sort((a, b) => b.wins - a.wins || b.total / b.played - a.total / a.played), bestWord, bestTurn, bestGame };
  }

  function renderHistory(root) {
    if (historyDetailId) {
      const g = games.find((x) => x.id === historyDetailId);
      if (g) return renderGameDetail(root, g);
      historyDetailId = null;
    }
    const finished = games.filter((g) => g.status === 'finished');
    const st = computeStats(finished);
    const sorted = games.slice().sort((a, b) => (b.finishedAt || b.createdAt) - (a.finishedAt || a.createdAt));

    add(root, 
      h('section', { class: 'card' },
        h('h2', null, 'Statistics'),
        finished.length ? [
          h('div', { class: 'stat-grid' },
            stat('Games finished', finished.length),
            st.bestWord && stat('Best word', st.bestWord.word + ' · ' + st.bestWord.score, st.bestWord.name),
            st.bestTurn && stat('Best turn', st.bestTurn.score + ' pts', st.bestTurn.name),
            st.bestGame && stat('Best game', st.bestGame.score + ' pts', st.bestGame.name)),
          h('div', { class: 'table-wrap' }, h('table', { class: 'log' },
            h('thead', null, h('tr', null, h('th', null, 'Player'), h('th', { class: 'num' }, 'Games'), h('th', { class: 'num' }, 'Wins'), h('th', { class: 'num' }, 'Avg'), h('th', { class: 'num' }, 'Best'))),
            h('tbody', null, st.players.map((p) => h('tr', null, h('td', null, p.name), h('td', { class: 'num' }, String(p.played)), h('td', { class: 'num' }, String(p.wins)),
              h('td', { class: 'num' }, String(Math.round(p.total / p.played))), h('td', { class: 'num' }, String(p.best))))))),
        ] : h('p', { class: 'muted' }, 'Finish a game to see statistics.')),
      h('section', { class: 'card' },
        h('div', { class: 'row between wrap' }, h('h2', null, 'All games'),
          h('div', { class: 'row' },
            h('button', { class: 'btn', onclick: exportAll, disabled: !games.length }, 'Export'),
            h('label', { class: 'btn' }, 'Import', h('input', { type: 'file', accept: 'application/json,.json', class: 'hidden', onchange: importFile })))),
        sorted.length ? h('div', { class: 'game-list' }, sorted.map(gameCard)) : h('p', { class: 'muted' }, 'No games yet.')),
    );
  }

  function stat(label, value, sub) {
    return h('div', { class: 'stat' }, h('div', { class: 'muted small' }, label), h('div', { class: 'stat-val' }, String(value)), sub ? h('div', { class: 'small' }, sub) : null);
  }

  function gameCard(g) {
    const totals = S.playerTotals(g);
    const win = g.status === 'finished' ? S.winners(g) : [];
    return h('button', { class: 'game-card', onclick: () => { historyDetailId = g.id; render(); } },
      h('div', { class: 'row between' },
        h('span', { class: 'muted small' }, fmtDate(g.finishedAt || g.createdAt)),
        h('span', { class: 'badge ' + (g.status === 'finished' ? 'done' : 'live') }, g.status === 'finished' ? 'Finished' : 'In progress')),
      h('div', { class: 'card-players' }, g.players.map((p, i) => h('span', { class: 'cp' + (win.includes(i) ? ' winner' : '') },
        win.includes(i) ? '🏆 ' : '', p.name, ' ', h('strong', null, String(totals[i]))))),
      h('div', { class: 'muted small' }, g.turns.length + ' turns'));
  }

  function renderGameDetail(root, g) {
    const totals = S.playerTotals(g);
    const win = g.status === 'finished' ? S.winners(g) : [];
    const perPlayer = g.players.map((p, i) => {
      const turns = g.turns.filter((t) => t.player === i);
      const words = turns.filter((t) => t.type === 'play').flatMap((t) => t.words || []);
      const best = words.reduce((a, w) => (!a || w.score > a.score ? w : a), null);
      return { turns: turns.length, avg: turns.length ? (turns.reduce((a, t) => a + t.total, 0) / turns.length).toFixed(1) : '0',
        bingos: turns.filter((t) => t.bingo).length, best };
    });
    add(root, 
      h('section', { class: 'card' },
        h('div', { class: 'row between wrap' },
          h('button', { class: 'btn', onclick: () => { historyDetailId = null; render(); } }, '← All games'),
          h('div', { class: 'row' },
            g.status === 'active' && h('button', { class: 'btn primary', onclick: () => { activeId = g.id; draft = draftFor(g); save(); historyDetailId = null; go('game'); } }, 'Resume'),
            g.status === 'finished' && h('button', { class: 'btn', onclick: () => reopenGame(g) }, 'Reopen game'),
            h('button', { class: 'btn danger', onclick: () => deleteGame(g.id) }, 'Delete'))),
        h('h2', null, g.players.map((p) => p.name).join(' vs ')),
        h('p', { class: 'muted small' }, 'Started ' + fmtDate(g.createdAt),
          g.finishedAt ? ' · Finished ' + fmtDate(g.finishedAt) + ' · ' + fmtDuration(g.finishedAt - g.createdAt) : ' · In progress'),
        h('div', { class: 'scoreboard' }, g.players.map((p, i) => h('div', { class: 'player' + (win.includes(i) ? ' current' : '') },
          h('div', { class: 'pname' }, win.includes(i) ? '🏆 ' : '', p.name),
          h('div', { class: 'pscore' }, String(totals[i])),
          h('div', { class: 'muted small' }, perPlayer[i].turns + ' turns · avg ' + perPlayer[i].avg + (perPlayer[i].bingos ? ' · ' + perPlayer[i].bingos + ' bingo' + (perPlayer[i].bingos > 1 ? 's' : '') : '')),
          perPlayer[i].best && h('div', { class: 'small' }, 'Best word: ' + perPlayer[i].best.word + ' (' + perPlayer[i].best.score + ')')))),
        g.status === 'finished' && S.wonOnTieBreak(g) && h('p', { class: 'small muted' },
          'Final scores were tied; the win goes to the higher score before unplayed tiles were added or deducted (official rule).')),
      turnLogCard(g)); // same self-refreshing card as the Game tab, so decisions update the table immediately
  }

  function exportAll() {
    const rulings = Store.allRulings();
    const blob = new Blob([JSON.stringify({ app: 'scrabble-scorekeeper', version: 2, exportedAt: new Date().toISOString(), games, rulings }, null, 2)], { type: 'application/json' });
    const a = h('a', { href: URL.createObjectURL(blob), download: 'scrabble-games-' + new Date().toISOString().slice(0, 10) + '.json' });
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  // Imported data is untrusted: rebuild every object with known fields and coerced types.
  function sanitizeGame(raw) {
    if (!raw || typeof raw !== 'object' || !Array.isArray(raw.players) || !Array.isArray(raw.turns)) return null;
    const players = raw.players.slice(0, 4).map((p, i) => ({ name: String((p && p.name) || 'Player ' + (i + 1)).slice(0, 30) }));
    if (!players.length) return null;
    const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);
    const word = (w) => slimWord({ word: w && w.word, score: num(w && w.score), status: w && w.status });
    const turns = raw.turns.slice(0, 1000).map((t) => slimTurn({
      type: ['play', 'void', 'score', 'pass', 'exchange'].includes(t && t.type) ? t.type : 'score',
      player: Math.min(Math.max(0, Math.floor(num(t && t.player))), players.length - 1),
      words: Array.isArray(t && t.words) ? t.words.slice(0, 20).map(word) : [],
      bingo: !!(t && t.bingo), total: num(t && t.total), note: t && t.note ? String(t.note).slice(0, 100) : undefined,
    }));
    return {
      id: typeof raw.id === 'string' && raw.id.length < 80 ? raw.id : uid(),
      createdAt: num(raw.createdAt) || Date.now(), finishedAt: num(raw.finishedAt) || null,
      status: raw.status === 'active' ? 'active' : 'finished', players, turns,
      endAdjust: Array.isArray(raw.endAdjust) ? raw.endAdjust.slice(0, players.length).map((e) => ({ rack: S.normalizeRack(e && e.rack), adj: num(e && e.adj) })) : null,
    };
  }

  /** Read a picked file as text (Blob.text() needs Safari 14+, so fall back to FileReader). */
  function readFileText(file) {
    if (typeof file.text === 'function') return file.text();
    return new Promise((resolve, reject) => {
      const r = new FileReader();
      r.onload = () => resolve(String(r.result));
      r.onerror = () => reject(r.error || new Error('could not read the file'));
      r.readAsText(file);
    });
  }

  function importFile(e) {
    const file = e.target.files && e.target.files[0];
    e.target.value = '';
    if (!file) return;
    if (file.size > 10 * 1024 * 1024) return toast('File too large', 'error');
    readFileText(file).then((text) => {
      const data = JSON.parse(text);
      const list = Array.isArray(data) ? data : data && Array.isArray(data.games) ? data.games : null;
      if (!list) throw new Error('No games found in file');
      const ids = new Set(games.map((g) => g.id));
      let added = 0;
      for (const raw of list) {
        const g = sanitizeGame(raw);
        if (g && !ids.has(g.id)) { games.push(g); ids.add(g.id); added += 1; }
      }
      if (data && data.rulings && typeof data.rulings === 'object') {
        for (const [w, v] of Object.entries(data.rulings)) {
          const nw = S.normalizeWord(w);
          if (nw.length >= 2 && typeof v === 'boolean' && Store.getRuling(nw) === undefined) Store.setRuling(nw, v); // rescored below
        }
      }
      save();
      rescoreActiveGames();
      toast('Imported ' + added + ' game' + (added === 1 ? '' : 's'));
      render();
    }).catch((err) => toast('Import failed: ' + err.message, 'error'));
  }

  // ---------------------------------------------------------------- my word list
  function myWordsCard() {
    const card = h('section', { class: 'card' });
    const input = h('input', { type: 'text', class: 'word-input grow', maxlength: 15, placeholder: 'Add a word', autocapitalize: 'characters', autocomplete: 'off', spellcheck: 'false', 'aria-label': 'Word to add to my word list',
      onkeydown: (e) => { if (e.key === 'Enter') addWord(); } });
    function addWord() {
      const word = S.normalizeWord(input.value);
      if (word.length < 2) return toast('Enter a word of at least 2 letters');
      setRuling(word, true);
      input.value = '';
      paint();
      input.focus();
    }
    function list(value, empty) {
      const words = Object.entries(Store.allRulings()).filter(([, v]) => v === value).map(([w]) => w).sort();
      if (!words.length) return h('p', { class: 'muted small' }, empty);
      return h('div', { class: 'recent' }, words.map((w) => h('span', { class: 'chip ' + (value ? 'ok' : 'bad') }, w, ' ',
        h('button', { class: 'chip-x', title: 'Remove ' + w, 'aria-label': 'Remove ' + w, onclick: () => { setRuling(w, undefined); paint(); } }, '✕'))));
    }
    function paint() {
      fill(card,
        h('h2', null, 'My word list'),
        h('p', { class: 'muted small' }, 'Words you accept even though the word lists disagree or don\'t have them. They count as valid in every game.'),
        h('div', { class: 'row' }, input, h('button', { class: 'btn', onclick: addWord }, 'Add')),
        list(true, 'No words yet.'),
        h('h3', null, 'Words you marked not valid'),
        list(false, 'None.'));
    }
    paint();
    return card;
  }

  /** App version = the ?v= number on index.html's links (see README "Hosting"); every link has the same one. */
  const APP_VERSION = (() => {
    const el = document.querySelector('link[href*="css/styles.css"]') || document.querySelector('script[src*="js/app.js"]');
    const m = el && /[?&]v=([^&]+)/.exec(el.getAttribute('href') || el.getAttribute('src'));
    return m ? decodeURIComponent(m[1]) : 'unknown';
  })();

  // ---------------------------------------------------------------- installable app
  let installPrompt = null; // Chromium's beforeinstallprompt event, kept until the user clicks Install
  let storagePersisted = null; // true / false once the browser has answered

  const isStandalone = () => (window.matchMedia && matchMedia('(display-mode: standalone)').matches) || navigator.standalone === true;
  const isIOS = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

  function setupInstallable() {
    // offline + installable: service worker (needs https or localhost)
    const secure = location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1';
    if ('serviceWorker' in navigator && secure) {
      navigator.serviceWorker.register('sw.js').catch((e) => console.warn('Offline support unavailable:', e.message));
    }
    // ask the browser to keep this app's data even when space runs low
    if (navigator.storage && navigator.storage.persisted) {
      navigator.storage.persisted()
        .then((p) => (p || !navigator.storage.persist ? p : navigator.storage.persist()))
        .then((p) => { storagePersisted = !!p; if (view === 'settings') render(); })
        .catch(() => {});
    }
    window.addEventListener('beforeinstallprompt', (e) => {
      e.preventDefault(); // show our own Install button instead of the mini-infobar
      installPrompt = e;
      if (view === 'settings') render();
    });
    window.addEventListener('appinstalled', () => {
      installPrompt = null;
      toast('Installed — you can open Score Keeper from your home screen or app list');
      if (view === 'settings') render();
    });
  }

  function installCard() {
    const step = (text) => h('li', null, text);
    let body;
    if (isStandalone()) {
      body = h('p', { class: 'ok-text' }, '✔ Running as an installed app.');
    } else if (installPrompt) {
      body = [
        h('p', { class: 'small muted' }, 'Install Score Keeper to open it like an app, full screen and offline.'),
        h('button', { class: 'btn primary', onclick: async () => {
          const e = installPrompt;
          installPrompt = null;
          e.prompt();
          try { await e.userChoice; } catch (err) { /* ignore */ }
          render();
        } }, 'Install app'),
      ];
    } else if (isIOS()) {
      body = [
        h('p', { class: 'small muted' }, 'On iPhone and iPad, install it from Safari:'),
        h('ol', { class: 'rules small' }, step('Tap the Share button (square with an arrow).'), step('Choose "Add to Home Screen", then "Add".')),
        h('p', { class: 'small' }, h('strong', null, 'Important: '), 'the installed app keeps its own data, separate from Safari. Before installing, use ',
          h('strong', null, 'History → Export'), ' here, then ', h('strong', null, 'Import'), ' the file in the installed app. Installed apps are also exempt from Safari deleting website data after 7 days without a visit.'),
      ];
    } else {
      body = h('p', { class: 'small muted' }, 'Use your browser\'s menu: "Install app" (Chrome, Edge) or "Add to Home screen" (Android). Once installed it opens full screen and works offline.');
    }
    return h('section', { class: 'card' },
      h('h2', null, 'Install app'),
      body,
      storagePersisted === null ? null : h('p', { class: 'small muted' }, storagePersisted
        ? 'Storage: protected — the browser won\'t clear your games to free up space.'
        : 'Storage: not protected — the browser may clear data when space runs low. Export a backup now and then.'));
  }

  // ---------------------------------------------------------------- theme
  const Theme = window.Theme || { pref: () => 'system', apply: () => 'light', current: () => 'light' };
  const THEME_LABELS = { system: 'System', light: 'Light', dark: 'Dark' };

  function setTheme(mode) {
    settings.theme = mode;
    Store.saveSettings(settings);
    Theme.apply(mode);
    paintThemeToggle();
    if (view === 'settings') render();
  }

  /** Header button: one click switches to the other theme (an explicit choice, not "System"). */
  function paintThemeToggle() {
    const btn = document.getElementById('theme-toggle');
    if (!btn) return;
    const next = Theme.current() === 'dark' ? 'light' : 'dark';
    fill(btn, h('span', { 'aria-hidden': 'true' }, next === 'dark' ? '☾' : '☀'), h('span', { class: 'lbl-long' }, next === 'dark' ? ' Dark' : ' Light'));
    btn.setAttribute('aria-label', 'Switch to ' + next + ' theme');
    btn.title = 'Switch to ' + next + ' theme (more options in Settings)';
    btn.onclick = () => setTheme(next);
  }

  function appearanceCard() {
    const pref = Theme.pref();
    return h('section', { class: 'card' },
      h('h2', null, 'Appearance'),
      h('div', { class: 'segmented', role: 'radiogroup', 'aria-label': 'Theme' },
        Object.keys(THEME_LABELS).map((m) => h('button', {
          class: 'seg' + (pref === m ? ' active' : ''), role: 'radio', 'aria-checked': pref === m ? 'true' : 'false',
          onclick: () => setTheme(m),
        }, THEME_LABELS[m]))),
      h('p', { class: 'muted small' }, pref === 'system'
        ? 'Following your device setting (currently ' + Theme.current() + ').'
        : 'Always ' + pref + '. Choose System to follow your device.'));
  }

  // ---------------------------------------------------------------- settings view
  function renderSettings(root) {
    const listsEl = h('div');
    function paintLists(msg) {
      const info = D.listsInfo();
      const meta = info.meta || {};
      const when = meta.downloadedAt ? fmtDate(meta.downloadedAt) : null;
      const download = (redownload) => {
        paintLists('Downloading ' + D.LISTS.length + ' lists (about 13 MB, once)…');
        D.ensureLists({ redownload, onProgress: (d, n) => paintLists('Downloaded ' + d + ' of ' + n + ' lists…') }).then(() => {
          const m = D.listsInfo().meta || {};
          const failed = Object.keys(m.failed || {}).length;
          paintLists((failed ? failed + ' list(s) failed — see the table. ' : 'Done. ') +
            (m.memoryOnly ? 'Kept for this visit only (' + m.memoryOnly + '); they will be downloaded again next visit.' : ''));
        }).catch((e) => paintLists('Download failed: ' + e.message));
      };
      const counted = D.countedIds(settings);
      fill(listsEl,
        h('div', { class: 'table-wrap' }, h('table', { class: 'log sources' },
          h('thead', null, h('tr', null, h('th', null, 'Counts'), h('th', null, 'Source'), h('th', { class: 'num' }, 'Words'), h('th', null, 'Notes'))),
          h('tbody', null, D.SOURCES.map((s) => h('tr', null,
            h('td', null, h('input', { type: 'checkbox', checked: counted.includes(s.id), 'aria-label': 'Count ' + s.name + ' toward the verdict',
              onchange: (e) => {
                const set = new Set(D.countedIds(settings));
                if (e.target.checked) set.add(s.id); else set.delete(s.id);
                if (!set.size) { e.target.checked = true; return toast('At least one source must count'); }
                settings.verdictSources = set.size === D.ALL_IDS.length ? null : D.ALL_IDS.filter((id) => set.has(id));
                Store.saveSettings(settings);
                rescoreActiveGames();
              } })),
            h('td', null, extLink(s.home, s.name)),
            h('td', { class: 'num small' }, s.kind === 'list' ? (meta.counts && meta.counts[s.id] ? meta.counts[s.id].toLocaleString()
              : meta.failed && meta.failed[s.id] ? '⚠ failed' : '—') : 'online'),
            h('td', { class: 'small muted' }, meta.failed && meta.failed[s.id] ? '⚠ ' + meta.failed[s.id] : s.note)))))),
        h('p', { class: 'small' }, info.stored
          ? 'Word lists saved in this browser: ' + (info.uniqueWords || 0).toLocaleString() + ' unique words' + (when ? ', downloaded ' + when : '') + '.'
          : info.inMemory ? 'Loaded for this visit only (not saved).' : 'Not downloaded yet. They download automatically on first use.'),
        msg ? h('p', { class: 'small muted' }, msg) : null,
        h('div', { class: 'row wrap' },
          h('button', { class: 'btn', onclick: () => download(info.stored || info.inMemory) }, info.stored ? 'Download again' : 'Download now'),
          info.stored && h('button', { class: 'btn danger', onclick: () => { D.removeLists(); paintLists('Removed.'); } }, 'Remove lists')));
    }
    paintLists();

    /* WORDNIK
    const keyInput = h('input', { type: 'password', class: 'grow', autocomplete: 'off', spellcheck: 'false', placeholder: 'Wordnik API key', value: settings.wordnikKey || '', 'aria-label': 'Wordnik API key' });
    const keyOut = h('div', { class: 'small' });
    */
    const usage = Store.usage();
    const kb = (n) => Math.ceil((n || 0) / 1024) + 'K chars';

    add(root, 
      h('section', { class: 'card' },
        h('h2', null, 'Word sources'),
        h('p', { class: 'muted small' }, 'Every word is checked against all sources, and you always see what each one says. When the counted sources disagree, the word is flagged as disputed so you can check an official dictionary.'),
        h('p', { class: 'muted small' }, 'Word lists are the latest editions from ',
          extLink(D.REPO, 'kamilmielnik/scrabble-dictionaries'),
          ' (pinned to commit ' + D.COMMIT.slice(0, 7) + '; every file is size-checked and verified with SHA-256 before use), downloaded once and stored together in this browser (works offline). ' +
          'Untick a source to keep showing its answer without counting it toward Valid / Invalid / Disputed.'),
        listsEl,
        /* WORDNIK
        h('h3', null, 'Wordnik'),
        h('p', { class: 'muted small' }, 'Needs a free personal API key from ',
          extLink('https://developer.wordnik.com/', 'developer.wordnik.com'),
          '. The key is stored only in this browser and sent only to api.wordnik.com. Without a key, Wordnik shows as "not set up".'),
        h('div', { class: 'row' }, keyInput,
          h('button', { class: 'btn primary', onclick: () => {
            settings.wordnikKey = keyInput.value.trim();
            Store.saveSettings(settings);
            keyOut.textContent = settings.wordnikKey ? 'Saved.' : 'Key removed.';
            keyOut.className = 'small';
          } }, 'Save'),
          h('button', { class: 'btn', onclick: () => {
            keyOut.textContent = 'Testing…';
            keyOut.className = 'small muted';
            D.testWordnik(keyInput.value.trim()).then((m) => { keyOut.textContent = '✔ ' + m; keyOut.className = 'small ok-text'; })
              .catch((e) => { keyOut.textContent = '✖ ' + e.message; keyOut.className = 'small bad-text'; });
          } }, 'Test')),
        keyOut,
        */
        h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: settings.autoCheck, onchange: (e) => { settings.autoCheck = e.target.checked; Store.saveSettings(settings); } }),
          ' Check words as soon as they are added (words are always checked before a turn is submitted)')),
      installCard(),
      appearanceCard(),
      myWordsCard(),
      h('section', { class: 'card' },
        h('h2', null, 'Data'),
        h('p', { class: 'muted small' }, 'Everything is stored only in this browser (localStorage): games ' + kb(usage.games) + ', word lists ' + kb((usage.listWords || 0) + (usage.listMasks || 0)) +
          ', recent lookups ' + kb(usage.recent) + ', ' + Store.countRulings() + ' word ruling(s). Use Export in History to back up or move to another device.'),
        h('div', { class: 'row wrap' },
          h('button', { class: 'btn', onclick: () => { Store.clearRecentWords(); toast('Recent lookups cleared'); render(); } }, 'Clear recent lookups'),
          h('button', { class: 'btn', onclick: () => { if (confirm('Forget all your word rulings?')) { Store.clearRulings(); if (!rescoreActiveGames().length) toast('Rulings cleared'); render(); } } }, 'Clear word rulings'),
          h('button', { class: 'btn danger', onclick: () => {
            if (!confirm('Delete ALL games and history from this browser? Export first if you want a backup.')) return;
            games = []; activeId = null; save(); toast('All games deleted'); render();
          } }, 'Delete all games'))),
      h('section', { class: 'card' },
        h('h2', null, 'About'),
        h('p', { class: 'small' }, h('strong', null, 'Version ' + APP_VERSION)),
        h('p', { class: 'small muted' }, 'Unofficial score keeper. SCRABBLE® is a trademark of Hasbro, Inc. in the US and Canada and of Mattel elsewhere; this app is not affiliated with them or with any of the word sources. Word sources can be incomplete or use different dictionaries — for tournament play, use the official dictionary.')));
  }

  // ---------------------------------------------------------------- rules view
  // Scoring rules as implemented, with the official sources they were checked against.
  const RULE_REFERENCES = [
    { label: 'Hasbro, SCRABBLE® Crossword Game — Game Rules (2003), US & Canada', url: 'https://www.hasbro.com/common/instruct/Scrabble_(2003).pdf' },
    { label: 'Mattel, SCRABBLE® How to Play — instruction sheet 53639 (other countries)', url: 'https://service.mattel.com/instruction_sheets/53639-ENG.pdf' },
    { label: 'Hasbro Consumer Care — letter values and tile distribution (total face value 187)', url: 'https://hasbro-new.custhelp.com/app/answers/detail/a_id/55/' },
  ];

  function renderRules(root) {
    const rule = (title, text) => h('li', null, h('strong', null, title + ': '), text);
    add(root,
      h('section', { class: 'card' },
        h('h2', null, 'Scoring'),
        h('ul', { class: 'rules' },
          rule('Letter values', 'A E I O U L N S T R = 1 · D G = 2 · B C M P = 3 · F H V W Y = 4 · K = 5 · J X = 8 · Q Z = 10 · blank = 0.'),
          rule('Premium letter squares', 'double letter (light blue) doubles that tile; triple letter (dark blue) triples it. They are counted before any word premium.'),
          rule('Premium word squares', 'double word (pink / light red) doubles the whole word; triple word (red / dark red) triples it. Two word squares in one word multiply: 4× (double + double), 9× (triple + triple).'),
          rule('Only new tiles', 'premium squares count only on the turn a tile is placed on them; later they are worth face value. Mark only the squares under the tiles you placed this turn.'),
          rule('Blanks', 'score 0, even on a letter premium, but a word with a blank on a word premium is still doubled or tripled.'),
          rule('Several words in one turn', 'every word formed or modified is scored; a shared tile counts, with its premium, in each word. Enter each word separately.'),
          rule('Bingo', 'playing all 7 tiles in one turn adds 50 points after doubling or tripling.'),
          rule('Invalid words', 'if a challenged word is not acceptable, the player takes the tiles back and loses the turn (recorded here as a 0-point turn).')),
        h('h3', null, 'Letter and word premiums in the same word'),
        h('ol', { class: 'rules' },
          h('li', null, h('strong', null, 'Each tile: '), 'multiply its value by its letter premium (×2 double letter, ×3 triple letter, otherwise ×1). A blank is always 0.'),
          h('li', null, h('strong', null, 'Add '), 'the tile scores together.'),
          h('li', null, h('strong', null, 'Multiply the total '), 'by each word premium in the word (×2 double word, ×3 triple word). Several word premiums multiply together: ×4 for two doubles, ×9 for two triples, ×6 for a double and a triple.'),
          h('li', null, h('strong', null, 'Bingo: '), 'if all 7 tiles were used, add 50 after step 3. The bonus is never doubled or tripled.')),
        h('p', { class: 'small muted' }, 'Premiums count only for tiles placed this turn; tiles already on the board count at face value.'),
        h('p', null, h('strong', null, 'Example: '), 'QUIZ with Q on a triple letter and Z on a double word: Q 10×3 = 30, U 1, I 1, Z 10 (its square is a word premium, so the tile counts once). Sum 42, ×2 = ', h('strong', null, '84'), '.'),
        h('p', null, h('strong', null, 'Official example (Mattel): '), 'CONQUEST across two triple-word squares with Q on a double letter: C 3 + O 1 + N 1 + Q 10×2 = 20 + U 1 + E 1 + S 1 + T 1 = 29, ×3 ×3 = ', h('strong', null, '261'), '.')),
      h('section', { class: 'card' },
        h('h2', null, 'End of the game'),
        h('ul', { class: 'rules' },
          rule('Unplayed tiles', "each player's score is reduced by the value of their unplayed tiles; a player who used all their tiles adds the total of everyone else's unplayed tiles."),
          rule('Ties', 'the player with the higher score before unplayed tiles were added or deducted wins.'))),
      h('section', { class: 'card' },
        h('h2', null, 'Sources'),
        h('p', { class: 'small muted' }, 'These rules were checked against the official rules (December 2026):'),
        h('ul', { class: 'rules small' }, RULE_REFERENCES.map((r) => h('li', null, extLink(r.url, r.label)))),
        h('p', { class: 'small muted' }, 'Clubs and tournaments may use their own rules for details such as the end of the game; agree on house rules before you play.')));
  }

  // ---------------------------------------------------------------- boot
  if (document.documentElement.classList.contains('framed')) return; // see frame-guard.js: never run inside a frame
  paintThemeToggle();
  setupInstallable();
  draft = draftFor(activeGame());

  // Another tab, or the installed app next to a browser tab, changed the saved data: reload it instead of
  // overwriting it on our next save (localStorage "storage" events only fire in the *other* windows).
  window.addEventListener('storage', (e) => {
    const K = Store.KEYS;
    if (e.key === null || e.key === K.games || e.key === K.active) {
      const prevGame = activeGame();
      const prevTurns = prevGame ? prevGame.turns.length : -1;
      games = Store.loadGames();
      activeId = Store.loadActiveId();
      const g = activeGame();
      // keep what is being typed unless the turn it belongs to was played elsewhere
      if (!g || !prevGame || g.id !== prevGame.id || g.turns.length !== prevTurns) draft = draftFor(g);
      render();
      toast('Updated from another window');
    } else if (e.key === K.settings) {
      const theme = settings.theme;
      settings = Store.loadSettings();
      if (settings.theme !== theme && window.Theme) window.Theme.apply(settings.theme);
      render();
    } else if (e.key === K.rulings) {
      render();
    }
  });
  for (const type of ['input', 'change', 'click']) document.addEventListener(type, draftChanged, true);
  const flushDraft = () => { clearTimeout(draftTimer); persistDraft(); };
  window.addEventListener('pagehide', flushDraft);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') flushDraft(); });
  if (window.matchMedia) {
    // theme.js re-applies "System" when the device switches; keep the toggle label and Settings in step
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = () => { paintThemeToggle(); if (view === 'settings') render(); };
    if (mq.addEventListener) mq.addEventListener('change', onChange); else if (mq.addListener) mq.addListener(onChange);
  }
  document.querySelectorAll('.tabs button').forEach((b) => b.addEventListener('click', () => go(b.dataset.view)));
  const initial = location.hash.slice(1);
  view = VIEWS[initial] ? initial : 'game';
  render();
  // Load (or download once) the word lists in the background so the first check is fast.
  setTimeout(() => { D.ensureLists().then(softRefresh, (e) => console.warn('Word lists not available:', e.message)); }, 500);
})();
