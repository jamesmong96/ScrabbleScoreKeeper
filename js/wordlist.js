/*
 * Compact storage for several overlapping word lists.
 *
 * All lists are merged into one sorted list of unique words, stored with "front coding":
 * each word is one char (code 48 + length of prefix shared with the previous word) followed by
 * the rest of the word. Words are A–Z only, so prefix chars ('0'..'>') never collide with letters.
 * A second string holds one char per word: code 0x100 + bitmask of the lists containing that word.
 * Seven lists (~1.6M words in total) shrink to ~1.2M characters, which fits in localStorage.
 */
(function (root) {
  'use strict';

  const MASK_BASE = 0x100; // supports up to 15 lists without touching surrogate code points

  /** Parse a downloaded list: uppercase, A–Z only, 2..maxLen letters, unique, sorted. */
  function parseList(text, maxLen) {
    const max = maxLen || 15;
    const set = new Set();
    for (const line of String(text).split(/\r?\n/)) {
      const w = line.trim().toUpperCase();
      if (w.length >= 2 && w.length <= max && /^[A-Z]+$/.test(w)) set.add(w);
    }
    return Array.from(set).sort();
  }

  function encode(sortedWords) {
    const out = [];
    let prev = '';
    for (const w of sortedWords) {
      let n = 0;
      const max = Math.min(prev.length, w.length - 1, 14);
      while (n < max && prev[n] === w[n]) n++;
      out.push(String.fromCharCode(48 + n) + w.slice(n));
      prev = w;
    }
    return out.join('');
  }

  function decode(s) {
    const words = [];
    let prev = '';
    let i = 0;
    while (i < s.length) {
      const n = s.charCodeAt(i) - 48;
      let j = i + 1;
      while (j < s.length && s.charCodeAt(j) >= 65) j++;
      const w = prev.slice(0, n) + s.slice(i + 1, j);
      words.push(w);
      prev = w;
      i = j;
    }
    return words;
  }

  /**
   * Merge lists into {words, masks}: words = sorted union, masks[i] = bitmask of lists containing words[i].
   * @param {string[][]} lists sorted word arrays; bit k corresponds to lists[k]
   */
  function merge(lists) {
    const map = new Map();
    lists.forEach((list, k) => {
      if (!list) return;
      const bit = 1 << k;
      for (const w of list) map.set(w, (map.get(w) || 0) | bit);
    });
    const words = Array.from(map.keys()).sort();
    return { words, masks: words.map((w) => map.get(w)) };
  }

  function pack(merged) {
    return {
      words: encode(merged.words),
      masks: merged.masks.map((m) => String.fromCharCode(MASK_BASE + m)).join(''),
    };
  }

  /** Returns a lookup object: maskOf(word) -> bitmask (0 when not in any list). */
  function unpack(packed) {
    const words = decode(packed.words);
    const masks = packed.masks;
    if (words.length !== masks.length) throw new Error('stored word lists are corrupted');
    return makeIndex(words, (i) => masks.charCodeAt(i) - MASK_BASE);
  }

  function makeIndex(words, maskAt) {
    return {
      size: words.length,
      maskOf(word) {
        let lo = 0;
        let hi = words.length - 1;
        while (lo <= hi) {
          const mid = (lo + hi) >> 1;
          const w = words[mid];
          if (w === word) return maskAt(mid);
          if (w < word) lo = mid + 1; else hi = mid - 1;
        }
        return 0;
      },
    };
  }

  const api = { parseList, encode, decode, merge, pack, unpack };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.WordList = api;
})(typeof window !== 'undefined' ? window : globalThis);
