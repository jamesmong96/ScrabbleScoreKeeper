/*
 * Clickjacking protection. GitHub Pages can't send X-Frame-Options or a CSP frame-ancestors header
 * (and frame-ancestors is ignored in a <meta> CSP), so the app refuses to run inside a frame:
 * it tries to break out to the top window, and otherwise stays hidden and does not start.
 * Loaded first, synchronously, in <head>. app.js also checks the "framed" class before booting.
 */
(function () {
  'use strict';
  var framed;
  try {
    framed = window.top !== window.self;
  } catch (e) {
    framed = true; // accessing window.top threw: we are framed by another origin
  }
  if (!framed) return;
  document.documentElement.classList.add('framed');
  try {
    window.top.location.replace(window.location.href);
  } catch (e) {
    // top-level navigation blocked (e.g. sandboxed frame): stay hidden
  }
})();
