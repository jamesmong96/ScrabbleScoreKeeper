/*
 * Word checking against seven word lists (latest editions) from github.com/kamilmielnik/scrabble-dictionaries.
 * The lists are downloaded once, from a pinned commit, verified against SHA-256 hashes, size-capped,
 * and stored together in localStorage (see wordlist.js). Each list's answer is shown; if the counted
 * lists disagree, the word is "disputed".
 *
 * WORDNIK (disabled until a valid API key is available): the online Wordnik source is commented out
 * below. To re-enable it, uncomment the blocks marked "WORDNIK", the Wordnik section in app.js, and add
 * https://api.wordnik.com back to connect-src in index.html. Wordnik answers would also need a small
 * per-word cache again (the old Store.getLookup/setLookup), since the lists no longer use one.
 */
(function (root) {
  'use strict';

  // Pinned upstream commit: the files at this commit never change. To update the lists, change the
  // commit and every sha256 below (see README "Updating the word lists").
  const COMMIT = 'f5390ebf98e407b5f0022c4058510e43bbb8f3b9'; // 2026-12-27
  const REPO = 'https://github.com/kamilmielnik/scrabble-dictionaries/tree/' + COMMIT + '/english';
  const RAW = 'https://raw.githubusercontent.com/kamilmielnik/scrabble-dictionaries/' + COMMIT + '/english/';

  const MAX_FILE_BYTES = 5 * 1024 * 1024; // each list is < 3 MB; anything bigger is rejected while downloading
  const MAX_STORED_CHARS = 1500000; // merged lists are ~1.19M chars; never let them crowd out saved games
  const DOWNLOAD_TIMEOUT_MS = 120000;

  // Bit order matters for stored masks: only ever append to this list.
  const LISTS = [
    { id: 'csw24', file: 'csw24.txt', sha256: '9404d94766b8df97662899c67a245c69d0c96e4742592125ac269cbb16ddb544', name: 'Collins Scrabble Words 2024', short: 'CSW24', note: 'International / UK tournament list' },
    { id: 'nwl2023', file: 'nwl2023.txt', sha256: 'd2225debdec597fa6c136aabd2fb13a4ef6ae4569d21e8641ad0766de1d72f25', name: 'NASPA Word List 2023', short: 'NWL23', note: 'North American tournament list' },
    { id: 'wow24', file: 'wow24.txt', sha256: '0020e0e3edd11be605ae2e86930f920abc0d42f01333ebaf713a94452bb82c0f', name: 'WGPO Official Words 2024', short: 'WOW24', note: 'Word Game Players Organization (North America)' },
    { id: 'nswl2023', file: 'nswl2023.txt', sha256: '4922f36c12145f3fab3f3413ac9ea53ba5dfef33f3afc46b622f85f7e7b21ffa', name: 'NASPA School Word List 2023', short: 'NSWL23', note: 'School list (offensive words removed)' },
    { id: 'ospd5', file: 'ospd5.txt', sha256: '9ea973618a1ec6f7318bced153884878d4a49a6eae698828954e779a567ea8cf', name: 'Official Scrabble Players Dictionary 5', short: 'OSPD5', note: 'Home & school; this copy has words up to 12 letters', maxLen: 12 },
    { id: 'enable2k', file: 'enable2k.txt', sha256: 'f4f942ef4b3f063c986dde7c698e59ee870d423c778af0ff0dffe0d44c179d2e', name: 'ENABLE2K', short: 'ENABLE', note: 'Public-domain list' },
    { id: 'wwf', file: 'words-with-friends.txt', sha256: 'ae15dee3e3b42e4baebfc7faee0e0aaba460b850e98ca8b012c058114ea5b145', name: 'Words With Friends', short: 'WWF', note: 'Words With Friends list' },
  ];
  const LIST_IDS = LISTS.map((l) => l.id);

  const SOURCES = LISTS.map((l) => Object.assign({ kind: 'list', home: RAW + l.file }, l));
  /* WORDNIK
  SOURCES.push({ id: 'wordnik', kind: 'api', name: 'Wordnik', short: 'Wordnik', home: 'https://www.wordnik.com/', note: 'Online check; needs your free API key' });
  */
  const ALL_IDS = SOURCES.map((s) => s.id);

  const OFFICIAL_LINKS = [
    { label: 'Collins Scrabble Words (international)', url: () => 'https://scrabble.collinsdictionary.com/' },
    { label: 'Merriam-Webster (US)', url: (w) => 'https://www.merriam-webster.com/dictionary/' + encodeURIComponent(w.toLowerCase()) },
  ];

  async function fetchWithTimeout(url, init, ms) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), ms || 10000);
    try {
      return await fetch(url, Object.assign({ signal: ctrl.signal, credentials: 'omit', referrerPolicy: 'no-referrer' }, init || {}));
    } catch (e) {
      throw new Error(e.name === 'AbortError' ? 'timed out' : 'network error');
    } finally {
      clearTimeout(timer);
    }
  }

  // ------------------------------------------------------------ safe download
  /** Read a response body, aborting as soon as it exceeds maxBytes. */
  async function readCapped(res, maxBytes) {
    const declared = Number(res.headers && res.headers.get && res.headers.get('content-length'));
    if (declared > maxBytes) throw new Error('file too large (' + declared + ' bytes)');
    if (res.body && typeof res.body.getReader === 'function') {
      const reader = res.body.getReader();
      const chunks = [];
      let total = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        total += value.byteLength;
        if (total > maxBytes) {
          reader.cancel().catch(() => {});
          throw new Error('file too large (over ' + maxBytes + ' bytes)');
        }
        chunks.push(value);
      }
      const out = new Uint8Array(total);
      let pos = 0;
      for (const c of chunks) { out.set(c, pos); pos += c.byteLength; }
      return out;
    }
    const buf = new Uint8Array(await res.arrayBuffer());
    if (buf.byteLength > maxBytes) throw new Error('file too large (' + buf.byteLength + ' bytes)');
    return buf;
  }

  async function sha256Hex(bytes) {
    const subtle = root.crypto && root.crypto.subtle;
    // Fail closed: without Web Crypto (e.g. the page opened from file://) the lists can't be verified.
    if (!subtle) throw new Error('cannot verify downloads here; open the app over https:// or http://localhost');
    const digest = new Uint8Array(await subtle.digest('SHA-256', bytes));
    return Array.from(digest, (b) => b.toString(16).padStart(2, '0')).join('');
  }

  /** Download one list from the pinned commit, enforce the size cap and verify its hash. */
  async function downloadList(l) {
    const res = await fetchWithTimeout(RAW + l.file, null, DOWNLOAD_TIMEOUT_MS);
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const bytes = await readCapped(res, MAX_FILE_BYTES);
    const hash = await sha256Hex(bytes);
    if (hash !== l.sha256) throw new Error('file failed the integrity check (unexpected content)');
    return root.WordList.parseList(new TextDecoder('utf-8').decode(bytes), 15);
  }

  // ------------------------------------------------------------ word lists (local)
  let index = null; // { size, maskOf(word) }
  let listMeta = null; // { ids, commit, counts: {id: n}, failed: {id: msg}, unique, downloadedAt, memoryOnly? }
  let loading = null;

  function listsInfo() {
    const meta = listMeta || root.Store.loadListMeta();
    return { inMemory: !!index, stored: root.Store.hasLists(), meta, uniqueWords: index ? index.size : meta && meta.unique };
  }

  /** Stored lists are reused only if they came from the same lists at the same pinned commit. */
  function metaMatches(meta) {
    return meta && Array.isArray(meta.ids) && meta.ids.join() === LIST_IDS.join() && meta.commit === COMMIT;
  }

  /**
   * Load the lists from localStorage, or download them (in parallel) and store them.
   * @param {{redownload?: boolean, onProgress?: (done:number, total:number) => void}} [opts]
   */
  function ensureLists(opts) {
    const o = opts || {};
    if (index && !o.redownload) return Promise.resolve(index);
    if (loading) return loading;
    loading = (async () => {
      if (!o.redownload) {
        const meta = root.Store.loadListMeta();
        const packed = metaMatches(meta) && root.Store.loadLists();
        if (packed) {
          index = root.WordList.unpack(packed);
          listMeta = meta;
          if (!Object.keys(meta.failed || {}).length) return index;
          // some lists failed last time: fall through and try again
        }
      }
      let done = 0;
      const results = await Promise.allSettled(LISTS.map(async (l) => {
        const words = await downloadList(l);
        if (o.onProgress) o.onProgress(++done, LISTS.length);
        return words;
      }));
      const lists = results.map((r) => (r.status === 'fulfilled' ? r.value : null));
      if (lists.every((l) => !l)) throw new Error('could not download any word list (' + results[0].reason.message + ')');
      // Give the page a chance to respond between the heavier steps (keeps phones from freezing).
      const breathe = () => new Promise((r) => setTimeout(r, 0));
      await breathe();
      const merged = root.WordList.merge(lists);
      await breathe();
      const meta = { ids: LIST_IDS, commit: COMMIT, counts: {}, failed: {}, unique: merged.words.length, downloadedAt: Date.now() };
      results.forEach((r, k) => {
        if (r.status === 'fulfilled') meta.counts[LIST_IDS[k]] = r.value.length;
        else meta.failed[LIST_IDS[k]] = r.reason.message;
      });
      index = root.WordList.indexFrom(merged);
      listMeta = meta;
      await breathe();
      const packed = root.WordList.pack(merged);
      const size = packed.words.length + packed.masks.length;
      if (size > MAX_STORED_CHARS) {
        meta.memoryOnly = 'lists are larger than the ' + MAX_STORED_CHARS.toLocaleString() + '-character storage budget';
        root.Store.removeLists();
        console.warn('Word lists kept in memory only:', meta.memoryOnly);
      } else if (!root.Store.saveLists(packed, meta)) {
        meta.memoryOnly = 'browser storage is full';
        console.warn('Word lists kept in memory only (localStorage full)');
      }
      return index;
    })();
    loading.finally(() => { loading = null; }).catch(() => {});
    return loading;
  }

  function removeLists() {
    index = null;
    listMeta = null;
    root.Store.removeLists();
  }

  function listResults(idx, word) {
    const out = {};
    const mask = idx.maskOf(word);
    LISTS.forEach((l, k) => {
      if (listMeta && listMeta.failed && listMeta.failed[l.id]) out[l.id] = { status: 'error', detail: 'list failed to download: ' + listMeta.failed[l.id] };
      else if (l.maxLen && word.length > l.maxLen) out[l.id] = { status: 'unavailable', detail: 'this copy only has words up to ' + l.maxLen + ' letters' };
      else out[l.id] = { status: mask & (1 << k) ? 'valid' : 'invalid' };
    });
    return out;
  }

  /**
   * Synchronous results from the local lists, for displaying saved games (which store only the
   * words). Returns null until the lists are loaded.
   */
  function localResults(rawWord) {
    const word = root.Scoring.normalizeWord(rawWord);
    if (!index || word.length < 2) return null;
    return listResults(index, word);
    /* WORDNIK: also show a cached Wordnik answer
    const cached = root.Store.getLookup(word);
    const wn = cached && cached.results && cached.results.wordnik;
    return Object.assign(listResults(index, word), {
      wordnik: wn && (wn.status === 'valid' || wn.status === 'invalid') ? wn : { status: 'unavailable', detail: 'not checked' },
    });
    */
  }

  async function checkLists(word) {
    let out = {};
    try {
      out = listResults(await ensureLists(), word);
    } catch (e) {
      LISTS.forEach((l) => { out[l.id] = { status: 'error', detail: 'word lists unavailable: ' + e.message }; });
    }
    return out;
  }

  /* WORDNIK
  async function checkWordnik(word, settings) {
    const key = settings && settings.wordnikKey;
    if (!key) return { status: 'unavailable', detail: 'add your free Wordnik API key in Settings' };
    try {
      const url = 'https://api.wordnik.com/v4/word.json/' + encodeURIComponent(word.toLowerCase()) +
        '/scrabbleScore?api_key=' + encodeURIComponent(key);
      const res = await fetchWithTimeout(url);
      if (res.status === 404) return { status: 'invalid' };
      if (res.status === 401 || res.status === 403) throw new Error('API key rejected');
      if (res.status === 429) throw new Error('rate limit reached, try later');
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const data = await res.json().catch(() => null);
      return { status: data && Number(data.value) > 0 ? 'valid' : 'invalid' };
    } catch (e) {
      return { status: 'error', detail: e.message };
    }
  }

  async function testWordnik(key) {
    const r = await checkWordnik('QI', { wordnikKey: key });
    if (r.status === 'valid') return 'Key works';
    if (r.status === 'invalid') throw new Error('Key accepted, but Wordnik did not recognise QI');
    throw new Error(r.detail || 'failed');
  }
  */

  // ------------------------------------------------------------ consensus
  /** Source ids that count toward the verdict (default: all). */
  function countedIds(settings) {
    const ids = settings && Array.isArray(settings.verdictSources) ? settings.verdictSources.filter((id) => ALL_IDS.includes(id)) : null;
    return ids && ids.length ? ids : ALL_IDS;
  }

  /**
   * @param {Object<string,{status:string}>} results by source id
   * @param {object} [settings] uses settings.verdictSources
   */
  function consensus(results, settings) {
    const counted = countedIds(settings);
    const validBy = [];
    const invalidBy = [];
    for (const s of SOURCES) {
      if (!counted.includes(s.id)) continue;
      const r = results && results[s.id];
      if (!r) continue;
      if (r.status === 'valid') validBy.push(s.short);
      else if (r.status === 'invalid') invalidBy.push(s.short);
    }
    const answered = validBy.length + invalidBy.length;
    let verdict = 'unknown';
    if (validBy.length && invalidBy.length) verdict = 'disputed';
    else if (validBy.length) verdict = 'valid';
    else if (invalidBy.length) verdict = 'invalid';
    return { verdict, answered, total: counted.length, validBy, invalidBy, counted };
  }

  function effectiveValidity(verdict, ruling) {
    if (typeof ruling === 'boolean') return ruling;
    if (verdict === 'valid') return true;
    if (verdict === 'invalid') return false;
    return null;
  }

  // ------------------------------------------------------------ main entry
  const inflight = new Map();

  /** Check a word against every source. */
  async function check(rawWord, settings, opts) {
    const o = opts || {};
    const word = root.Scoring.normalizeWord(rawWord);
    if (word.length < 2) throw new Error('Words must be at least 2 letters');
    const key = word + (o.force ? '!' : '');
    if (inflight.has(key)) return inflight.get(key);

    const p = (async () => {
      const results = await checkLists(word);
      /* WORDNIK: online answers (valid/invalid) are cached; errors are retried next time
      const cached = (!o.force && root.Store.getLookup(word)) || null;
      const hit = cached && cached.results && cached.results.wordnik;
      results.wordnik = hit && (hit.status === 'valid' || hit.status === 'invalid')
        ? Object.assign({}, hit, { cached: true }) : await checkWordnik(word, settings);
      */
      return { word, results, checkedAt: Date.now(), consensus: consensus(results, settings), ruling: root.Store.getRuling(word) };
    })();
    inflight.set(key, p);
    try { return await p; } finally { inflight.delete(key); }
  }

  root.Dictionary = {
    SOURCES, LISTS, OFFICIAL_LINKS, REPO, ALL_IDS, COMMIT,
    check, localResults, consensus, countedIds, effectiveValidity, ensureLists, removeLists, listsInfo,
    // WORDNIK: testWordnik,
  };
})(window);
