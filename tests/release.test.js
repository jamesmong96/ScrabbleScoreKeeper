// Release checks: catches the easy-to-miss mistakes when publishing.
// Run with: npm test (or node --test tests/)
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const localLinks = Array.from(html.matchAll(/(?:src|href)="([^"#:]+)"/g)).map((m) => m[1]);

test('every local link in index.html uses the same ?v= version', () => {
  const versions = new Set(localLinks.map((u) => (/\?v=([^&"]+)/.exec(u) || [])[1]));
  assert.equal(versions.size, 1, 'mixed or missing versions: ' + JSON.stringify(localLinks));
  assert.ok(!versions.has(undefined), 'a link has no ?v=: ' + localLinks.filter((u) => !u.includes('?v=')).join(', '));
});

test('every file linked from index.html exists', () => {
  for (const u of localLinks) assert.ok(fs.existsSync(path.join(ROOT, u.split('?')[0])), 'missing: ' + u);
});

test('the manifest is valid and its icons exist', () => {
  const man = JSON.parse(fs.readFileSync(path.join(ROOT, 'manifest.webmanifest'), 'utf8'));
  for (const k of ['name', 'short_name', 'start_url', 'display', 'icons']) assert.ok(man[k], 'manifest needs ' + k);
  assert.ok(man.icons.some((i) => i.sizes === '192x192') && man.icons.some((i) => i.sizes === '512x512'), '192 and 512 px icons');
  assert.ok(man.icons.some((i) => i.purpose === 'maskable'), 'a maskable icon');
  for (const i of man.icons) assert.ok(fs.existsSync(path.join(ROOT, i.src)), 'missing icon: ' + i.src);
});

test('the service worker parses and names its cache', () => {
  const sw = fs.readFileSync(path.join(ROOT, 'sw.js'), 'utf8');
  new Function(sw); // syntax check
  assert.match(sw, /const CACHE = 'sk-app-\d+'/);
});

test('the Content-Security-Policy keeps scripts and network access locked down', () => {
  const csp = /http-equiv="Content-Security-Policy"\s+content="([^"]+)"/.exec(html)[1];
  assert.match(csp, /script-src 'self'(;|$)/);
  assert.match(csp, /object-src 'none'/);
  assert.doesNotMatch(csp, /unsafe-inline|unsafe-eval/);
  assert.match(csp, /connect-src https:\/\/raw\.githubusercontent\.com;/);
});
