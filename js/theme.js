/*
 * Light / dark theme. Loaded synchronously in <head> so the right theme is applied before the page
 * is drawn (no flash). The preference ("system", "light" or "dark") lives in the app settings;
 * "system" follows the device and updates live when the device switches.
 * The resolved theme is set as <html data-theme="light|dark">; css/styles.css does the rest.
 */
(function () {
  'use strict';
  var SETTINGS_KEY = 'sk.settings.v1';
  var THEME_COLORS = { light: '#1f5f4a', dark: '#14382c' }; // browser UI colour (mobile address bar)
  var mq = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;

  function pref() {
    try {
      var s = JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}');
      return s && (s.theme === 'light' || s.theme === 'dark') ? s.theme : 'system';
    } catch (e) {
      return 'system';
    }
  }

  function resolve(p) {
    return p === 'system' ? (mq && mq.matches ? 'dark' : 'light') : p;
  }

  /** Apply a preference (or the saved one). Returns the resolved theme. */
  function apply(p) {
    var theme = resolve(p || pref());
    document.documentElement.setAttribute('data-theme', theme);
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', THEME_COLORS[theme]);
    return theme;
  }

  apply();
  if (mq) {
    var onChange = function () { if (pref() === 'system') apply('system'); };
    if (mq.addEventListener) mq.addEventListener('change', onChange);
    else if (mq.addListener) mq.addListener(onChange);
  }

  window.Theme = { pref: pref, apply: apply, current: function () { return resolve(pref()); } };
})();
