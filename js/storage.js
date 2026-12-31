/* All persistence lives here. Everything is stored in the browser's localStorage. */
(function (root) {
  'use strict';

  const KEYS = {
    games: 'sk.games.v1',
    active: 'sk.activeGame.v1',
    drafts: 'sk.drafts.v1',
    settings: 'sk.settings.v1',
    recent: 'sk.recent.v1',
    rulings: 'sk.rulings.v1',
    listWords: 'sk.listWords.v1',
    listMasks: 'sk.listMasks.v1',
    listMeta: 'sk.listMeta.v1',
  };
  const RECENT_MAX = 30;

  const DEFAULT_SETTINGS = {
    autoCheck: true,
    theme: 'system', // 'system' | 'light' | 'dark' (applied by js/theme.js)
    // WORDNIK: wordnikKey: '',
    verdictSources: null, // null = all sources count toward the verdict
    lastPlayers: ['', ''],
  };

  function read(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      return raw == null ? fallback : JSON.parse(raw);
    } catch (e) {
      console.warn('Could not read', key, e);
      return fallback;
    }
  }

  function write(key, value, quiet) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
      return true;
    } catch (e) {
      console.error('Could not save', key, e);
      if (!quiet) root.dispatchEvent(new CustomEvent('storage-error', { detail: e }));
      return false;
    }
  }

  function remove(key) {
    try { localStorage.removeItem(key); } catch (e) { /* ignore */ }
  }

  const Store = {
    KEYS,
    DEFAULT_SETTINGS,

    loadSettings() {
      const s = read(KEYS.settings, {});
      return Object.assign({}, DEFAULT_SETTINGS, s && typeof s === 'object' ? s : {});
    },
    saveSettings(s) { return write(KEYS.settings, s); },

    // Games are stored in the compact format from gamecodec.js.
    loadGames() {
      const g = read(KEYS.games, []);
      if (!Array.isArray(g)) return [];
      return g.filter(root.GameCodec.isCompact).map((x) => {
        try { return root.GameCodec.decodeGame(x); } catch (e) { console.warn('Skipping unreadable game', e); return null; }
      }).filter(Boolean);
    },
    saveGames(games) { return write(KEYS.games, games.map(root.GameCodec.encodeGame)); },

    loadActiveId() { return read(KEYS.active, null); },

    // ---- the turn being entered, per game in progress: { gameId: { turnNo, draft } }
    loadDrafts() {
      const d = read(KEYS.drafts, {});
      return d && typeof d === 'object' && !Array.isArray(d) ? d : {};
    },
    saveDrafts(map) {
      if (Object.keys(map).length) write(KEYS.drafts, map, true);
      else remove(KEYS.drafts);
    },
    saveActiveId(id) { return write(KEYS.active, id); },

    // ---- words looked up on the Check word page, newest first (results are recalculated when shown)
    recentWords() {
      const r = read(KEYS.recent, []);
      return Array.isArray(r) ? r.filter((w) => typeof w === 'string') : [];
    },
    addRecentWord(word) {
      write(KEYS.recent, [word].concat(this.recentWords().filter((w) => w !== word)).slice(0, RECENT_MAX), true);
    },
    clearRecentWords() { remove(KEYS.recent); },

    // ---- the user's own rulings for disputed words: { WORD: true|false }
    getRuling(word) {
      const r = read(KEYS.rulings, {})[word];
      return typeof r === 'boolean' ? r : undefined;
    },
    setRuling(word, value) {
      const all = read(KEYS.rulings, {});
      if (typeof value === 'boolean') all[word] = value;
      else delete all[word];
      write(KEYS.rulings, all);
    },
    allRulings() { return Object.assign({}, read(KEYS.rulings, {})); },
    countRulings() { return Object.keys(read(KEYS.rulings, {})).length; },
    clearRulings() { remove(KEYS.rulings); },

    // ---- merged word lists (front-coded words + per-word list bitmask; plain strings, not JSON)
    loadLists() {
      try {
        const words = localStorage.getItem(KEYS.listWords);
        const masks = localStorage.getItem(KEYS.listMasks);
        return words && masks ? { words, masks } : null;
      } catch (e) { return null; }
    },
    hasLists() {
      try { return localStorage.getItem(KEYS.listWords) != null; } catch (e) { return false; }
    },
    saveLists(packed, meta) {
      try {
        localStorage.setItem(KEYS.listWords, packed.words);
        localStorage.setItem(KEYS.listMasks, packed.masks);
        localStorage.setItem(KEYS.listMeta, JSON.stringify(meta));
        return true;
      } catch (e) {
        remove(KEYS.listWords); remove(KEYS.listMasks);
        write(KEYS.listMeta, meta, true);
        return false;
      }
    },
    loadListMeta() { return read(KEYS.listMeta, null); },
    removeLists() { remove(KEYS.listWords); remove(KEYS.listMasks); remove(KEYS.listMeta); },

    /** Approximate characters used by this app in localStorage, per key. */
    usage() {
      const out = {};
      try {
        for (const [name, k] of Object.entries(KEYS)) out[name] = (localStorage.getItem(k) || '').length;
      } catch (e) { /* ignore */ }
      return out;
    },
  };

  root.Store = Store;
})(window);
