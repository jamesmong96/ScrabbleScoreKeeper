/* Pure scoring logic. No DOM access, so it can be unit-tested in Node. */
(function (root) {
  'use strict';

  const LETTER_VALUES = {
    A: 1, B: 3, C: 3, D: 2, E: 1, F: 4, G: 2, H: 4, I: 1, J: 8, K: 5, L: 1, M: 3,
    N: 1, O: 1, P: 3, Q: 10, R: 1, S: 1, T: 1, U: 1, V: 4, W: 4, X: 8, Y: 4, Z: 10,
  };
  const BINGO_BONUS = 50;
  const MAX_WORD_LENGTH = 15;
  const PREMIUMS = ['', 'DL', 'TL', 'DW', 'TW'];

  /** Uppercase, letters only, capped at board width. */
  function normalizeWord(s) {
    return String(s == null ? '' : s).toUpperCase().replace(/[^A-Z]/g, '').slice(0, MAX_WORD_LENGTH);
  }

  /** Rack letters may also include "?" for an unplayed blank tile. */
  function normalizeRack(s) {
    return String(s == null ? '' : s).toUpperCase().replace(/[^A-Z?]/g, '').slice(0, 7);
  }

  function letterValue(ch) {
    return LETTER_VALUES[ch] || 0;
  }

  /**
   * Build tile objects for a word, preserving premium/blank markings of the
   * previous tiles at the same positions (so editing a word keeps markings).
   */
  function tilesFromWord(word, prevTiles) {
    const prev = prevTiles || [];
    return normalizeWord(word).split('').map((ch, i) => ({
      ch,
      blank: prev[i] ? !!prev[i].blank : false,
      prem: prev[i] && PREMIUMS.includes(prev[i].prem) ? prev[i].prem : '',
    }));
  }

  /** Score a single word from its tiles (letter premiums, then word multipliers). */
  function scoreTiles(tiles) {
    let sum = 0;
    let wordMult = 1;
    for (const t of tiles || []) {
      const base = t.blank ? 0 : letterValue(t.ch);
      const letterMult = t.prem === 'DL' ? 2 : t.prem === 'TL' ? 3 : 1;
      sum += base * letterMult;
      if (t.prem === 'DW') wordMult *= 2;
      else if (t.prem === 'TW') wordMult *= 3;
    }
    return sum * wordMult;
  }

  function scoreTurn(words, bingo) {
    return (words || []).reduce((a, w) => a + (Number(w.score) || 0), 0) + (bingo ? BINGO_BONUS : 0);
  }

  function rackValue(rack) {
    return normalizeRack(rack).split('').reduce((a, c) => a + letterValue(c), 0);
  }

  /**
   * End-of-game adjustments. Each player loses the value of their remaining tiles.
   * If exactly one player emptied their rack, they gain the sum of everyone else's tiles.
   * @param {string[]} racks remaining letters per player ("" = went out)
   * @returns {number[]} adjustment per player
   */
  function endGameAdjustments(racks) {
    const norm = racks.map(normalizeRack);
    const vals = norm.map(rackValue);
    const outCount = norm.filter((r) => r.length === 0).length;
    const total = vals.reduce((a, b) => a + b, 0);
    return norm.map((r, i) => (r.length === 0 ? (outCount === 1 ? total : 0) : 0 - vals[i]));
  }

  /** Total score per player, including end-of-game adjustments. */
  function playerTotals(game) {
    const totals = game.players.map(() => 0);
    for (const t of game.turns) {
      if (t.player >= 0 && t.player < totals.length) totals[t.player] += Number(t.total) || 0;
    }
    if (Array.isArray(game.endAdjust)) {
      game.endAdjust.forEach((e, i) => {
        if (i < totals.length) totals[i] += Number(e.adj) || 0;
      });
    }
    return totals;
  }

  /** Whose turn is next: the player after whoever played last. */
  function currentPlayerIndex(game) {
    const n = game.players.length;
    if (!n) return 0;
    if (!game.turns.length) return 0;
    return (game.turns[game.turns.length - 1].player + 1) % n;
  }

  /** Indices of the winning player(s) (ties return multiple). */
  function winners(game) {
    const totals = playerTotals(game);
    if (!totals.length) return [];
    const max = Math.max(...totals);
    let tied = totals.map((t, i) => (t === max ? i : -1)).filter((i) => i >= 0);
    // Official rule (Hasbro): "In case of a tie, the player with the highest score before adding or
    // deducting unplayed letters wins." Still tied after that = a shared win.
    if (tied.length > 1 && Array.isArray(game.endAdjust)) {
      const before = (i) => totals[i] - (Number(game.endAdjust[i] && game.endAdjust[i].adj) || 0);
      const best = Math.max(...tied.map(before));
      tied = tied.filter((i) => before(i) === best);
    }
    return tied;
  }

  /** True when the final scores were level and the official tie-break decided the winner. */
  function wonOnTieBreak(game) {
    const totals = playerTotals(game);
    const max = Math.max(...totals);
    return totals.filter((t) => t === max).length > 1 && winners(game).length === 1;
  }

  const api = {
    BINGO_BONUS,
    normalizeWord, normalizeRack, letterValue, tilesFromWord, scoreTiles, scoreTurn,
    endGameAdjustments, playerTotals, currentPlayerIndex, winners, wonOnTieBreak,
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Scoring = api;
})(typeof window !== 'undefined' ? window : globalThis);
