// Shared helpers for the end-to-end tests (jsdom).
// The word lists are not stored in this repo: they are downloaded once from the same pinned commit the app
// uses, verified against the SHA-256 hashes in js/dictionary.js, and kept in tests/.cache (git-ignored).
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { JSDOM } = require('jsdom');

const APP = path.join(__dirname, '..', '..');
const CACHE = path.join(APP, 'tests', '.cache');
const APP_SCRIPTS = ['frame-guard.js', 'theme.js', 'scoring.js', 'gamecodec.js', 'storage.js', 'wordlist.js', 'dictionary.js', 'app.js'];

/** Pinned commit, base URL and { file: sha256 } exactly as the app has them. */
function pinnedLists() {
  const src = fs.readFileSync(path.join(APP, 'js', 'dictionary.js'), 'utf8');
  const commit = /const COMMIT = '([0-9a-f]{40})'/.exec(src)[1];
  const files = {};
  for (const m of src.matchAll(/file: '([^']+)', sha256: '([0-9a-f]{64})'/g)) files[m[1]] = m[2];
  if (Object.keys(files).length !== 7) throw new Error('expected 7 pinned lists in js/dictionary.js');
  const raw = 'https://raw.githubusercontent.com/kamilmielnik/scrabble-dictionaries/' + commit + '/english/';
  return { commit, raw, files };
}

const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');

/** Make sure all pinned lists are in the local cache (download + verify if needed). Returns the folder. */
async function ensureLists() {
  const { commit, raw, files } = pinnedLists();
  const dir = path.join(CACHE, 'lists-' + commit.slice(0, 12));
  fs.mkdirSync(dir, { recursive: true });
  await Promise.all(Object.entries(files).map(async ([file, hash]) => {
    const dest = path.join(dir, file);
    if (fs.existsSync(dest) && sha256(fs.readFileSync(dest)) === hash) return;
    const res = await fetch(raw + file);
    if (!res.ok) throw new Error('download failed: ' + file + ' HTTP ' + res.status);
    const buf = Buffer.from(await res.arrayBuffer());
    if (sha256(buf) !== hash) throw new Error('hash mismatch for ' + file);
    fs.writeFileSync(dest, buf);
  }));
  return dir;
}

/**
 * The word lists as the app stores them in localStorage, built once by the app itself (so the format is exactly
 * the app's) and cached on disk. Most tests start from these instead of downloading + building 13 MB every time.
 * Keyed by the code that defines the format, so a change to it rebuilds the cache.
 */
async function storedLists(listsDir) {
  const key = sha256(Buffer.concat(['wordlist.js', 'dictionary.js', 'storage.js'].map((f) => fs.readFileSync(path.join(APP, 'js', f))))).slice(0, 16);
  const file = path.join(CACHE, 'stored-lists-' + key + '.json');
  if (fs.existsSync(file)) return JSON.parse(fs.readFileSync(file, 'utf8'));
  const app = bootApp({ listsDir });
  await listsLoaded(app.w);
  await sleep(50);
  const out = {};
  for (const k of ['sk.listWords.v1', 'sk.listMasks.v1', 'sk.listMeta.v1']) out[k] = app.w.localStorage.getItem(k);
  app.w.close();
  fs.writeFileSync(file, JSON.stringify(out));
  return out;
}

/** Start the app with the word lists already stored (fast path for tests not about downloading). */
async function bootWithLists(o) {
  const listsDir = await ensureLists();
  const lists = await storedLists(listsDir);
  const app = bootApp(Object.assign({}, o, { listsDir, storage: Object.assign({}, lists, (o && o.storage) || {}) }));
  await app.w.Dictionary.ensureLists(); // decode now (the app would do it 0.5 s after start-up)
  return app;
}

/** index.html without its <script> tags (the tests evaluate the app scripts themselves). */
const appHtml = () => fs.readFileSync(path.join(APP, 'index.html'), 'utf8').replace(/<script src="[^"]+"><\/script>/g, '');

/** Response-like object for the stubbed fetch. */
function response(status, body) {
  const buf = Buffer.isBuffer(body) ? body : Buffer.from(body);
  return {
    ok: status < 400, status, headers: { get: () => null },
    text: async () => buf.toString('utf8'), json: async () => JSON.parse(buf.toString('utf8')),
    arrayBuffer: async () => buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength),
  };
}

/** Give a jsdom window the Web APIs the app needs that jsdom lacks. */
function withWebApis(win) {
  Object.defineProperty(win, 'crypto', { value: crypto.webcrypto, configurable: true });
  win.TextDecoder = TextDecoder;
}

/**
 * Start the app in a fresh jsdom window.
 * @param {{listsDir:string, storage?:Object<string,string>, onFetch?:Function}} o
 *   storage: localStorage contents to start with; onFetch(url) may return a response to override the lists.
 */
function bootApp(o) {
  const { raw } = pinnedLists();
  const dom = new JSDOM(appHtml(), { url: 'https://example.github.io/app/', runScripts: 'outside-only', pretendToBeVisual: true });
  const w = dom.window;
  withWebApis(w);
  w.confirm = () => true;
  const calls = [];
  w.fetch = async (url, init) => {
    calls.push(url);
    const custom = o.onFetch && (await o.onFetch(url, init));
    if (custom) return custom;
    if (url.startsWith(raw)) return response(200, fs.readFileSync(path.join(o.listsDir, url.slice(raw.length))));
    throw new Error('unexpected fetch ' + url);
  };
  for (const [k, v] of Object.entries(o.storage || {})) w.localStorage.setItem(k, v);
  for (const f of APP_SCRIPTS) w.eval(fs.readFileSync(path.join(APP, 'js', f), 'utf8'));
  return { w, dom, calls, ...ui(w) };
}

/** Small DOM helpers bound to a window. */
function ui(w) {
  const $ = (s) => w.document.querySelector(s);
  const $$ = (s) => Array.from(w.document.querySelectorAll(s));
  // find a button by its accessible name: aria-label if set, otherwise its text
  const btn = (text) => {
    const b = $$('button').find((x) => (x.getAttribute('aria-label') || x.textContent.trim()) === text);
    if (!b) throw new Error('button not found: ' + text);
    return b;
  };
  const type = (el, v) => { el.value = v; el.dispatchEvent(new w.Event('input', { bubbles: true })); };
  return { $, $$, btn, type };
}

/** Copy every localStorage key (to "reopen the app" in a new window). */
function storageOf(w) {
  const out = {};
  for (let i = 0; i < w.localStorage.length; i++) { const k = w.localStorage.key(i); out[k] = w.localStorage.getItem(k); }
  return out;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Wait until the word lists are loaded into localStorage. */
async function listsLoaded(w, timeoutMs = 60000) {
  const t0 = Date.now();
  while (!w.localStorage.getItem('sk.listWords.v1')) {
    if (Date.now() - t0 > timeoutMs) throw new Error('word lists did not load');
    await sleep(50);
  }
}

module.exports = { APP, APP_SCRIPTS, pinnedLists, ensureLists, storedLists, bootWithLists, appHtml, response, withWebApis, bootApp, ui, storageOf, sleep, listsLoaded };
