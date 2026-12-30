/*
 * Compact storage format for saved games (the app works with the readable form in memory).
 *
 * Game:  { i: id, c: createdAt (base36 ms), f?: finishedAt (base36), a?: 1 if in progress,
 *          p: [player names], t: "turn;turn;…", n?: { turnIndex: note }, e?: [[rack, adjustment], …] }
 * Turn:  player digit, then
 *          WORDscore,WORDscore[*]   a play (* = 50-point bingo); the turn total is recalculated
 *          !WORDscore,WORDscore[*]  words played but recorded as not valid: 0 points (bingo kept so the
 *                                   turn can be restored if a disputed word is accepted later)
 *        A finished game also freezes each word's final tag as a suffix after its score:
 *          v valid · x invalid · m my word list · d disputed (undecided) · dm disputed → my word list ·
 *          dx disputed → invalid · u could not be checked.   e.g. "0AARTI5dm,QI11v"
 *          #points                  a score typed in directly (may be negative)
 *          -                        pass
 *          x                        exchange
 * Example: "0QUIXOTIC26,QZXV32;1#30;0-;1AARTI5*;0!QZXV32"
 */
(function (root) {
  'use strict';

  const BINGO_BONUS = 50;
  const STATUS_CODE = { valid: 'v', invalid: 'x', mine: 'm', disputed: 'd', 'disputed-mine': 'dm', 'disputed-invalid': 'dx', unknown: 'u' };
  const CODE_STATUS = Object.fromEntries(Object.entries(STATUS_CODE).map(([k, v]) => [v, k]));

  function encodeTurn(t) {
    const p = String(t.player | 0);
    const words = (t.words || []).map((w) => w.word + (Math.max(0, w.score | 0)) + (STATUS_CODE[w.status] || '')).join(',');
    switch (t.type) {
      case 'play': return p + words + (t.bingo ? '*' : '');
      case 'void': return p + '!' + words + (t.bingo ? '*' : '');
      case 'score': return p + '#' + (t.total | 0);
      case 'exchange': return p + 'x';
      default: return p + '-';
    }
  }

  function decodeTurn(s) {
    const player = parseInt(s[0], 10) || 0;
    const rest = s.slice(1);
    if (rest === '-') return { type: 'pass', player, total: 0 };
    if (rest === 'x') return { type: 'exchange', player, total: 0 };
    if (rest[0] === '#') return { type: 'score', player, total: parseInt(rest.slice(1), 10) || 0 };
    const parseWords = (body) => (body ? body.split(',').map((x) => {
      const m = /^([A-Z]+)(\d+)([a-z]*)$/.exec(x);
      if (!m) return null;
      const w = { word: m[1], score: Number(m[2]) };
      if (CODE_STATUS[m[3]]) w.status = CODE_STATUS[m[3]];
      return w;
    }).filter(Boolean) : []);
    if (rest[0] === '!') {
      const vb = rest.endsWith('*');
      const vt = { type: 'void', player, total: 0, words: parseWords(rest.slice(1, vb ? -1 : undefined)) };
      if (vb) vt.bingo = true;
      return vt;
    }
    const bingo = rest.endsWith('*');
    const words = parseWords(bingo ? rest.slice(0, -1) : rest);
    const turn = { type: 'play', player, total: words.reduce((a, w) => a + w.score, 0) + (bingo ? BINGO_BONUS : 0), words };
    if (bingo) turn.bingo = true;
    return turn;
  }

  function encodeGame(g) {
    const o = { i: g.id, c: (Number(g.createdAt) || 0).toString(36), p: g.players.map((x) => x.name), t: g.turns.map(encodeTurn).join(';') };
    if (g.finishedAt) o.f = Number(g.finishedAt).toString(36);
    if (g.status === 'active') o.a = 1;
    const notes = {};
    g.turns.forEach((t, i) => { if (t.type === 'score' && t.note) notes[i] = t.note; });
    if (Object.keys(notes).length) o.n = notes;
    if (Array.isArray(g.endAdjust)) o.e = g.endAdjust.map((e) => [e.rack || '', e.adj | 0]);
    return o;
  }

  function decodeGame(o) {
    const turns = o.t ? o.t.split(';').map(decodeTurn) : [];
    if (o.n && typeof o.n === 'object') {
      for (const [i, note] of Object.entries(o.n)) if (turns[i] && turns[i].type === 'score') turns[i].note = String(note).slice(0, 100);
    }
    return {
      id: String(o.i),
      createdAt: parseInt(o.c, 36) || 0,
      finishedAt: o.f ? parseInt(o.f, 36) || null : null,
      status: o.a ? 'active' : 'finished',
      players: o.p.map((name) => ({ name: String(name) })),
      turns,
      endAdjust: Array.isArray(o.e) ? o.e.map((e) => ({ rack: String(e[0] || ''), adj: Number(e[1]) || 0 })) : null,
    };
  }

  function isCompact(o) {
    return !!o && typeof o === 'object' && typeof o.t === 'string' && Array.isArray(o.p);
  }

  const api = { encodeTurn, decodeTurn, encodeGame, decodeGame, isCompact, STATUSES: Object.keys(STATUS_CODE) };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.GameCodec = api;
})(typeof window !== 'undefined' ? window : globalThis);
