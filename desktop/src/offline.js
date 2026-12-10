// Opens the live Lumen site. If the internet is down, shows "No internet" with a Try again button,
// and tries again by itself when the computer comes back online.
(function () {
  'use strict';
  var app = window.__LUMEN_DESKTOP__ || {};
  var origin = app.origin || 'https://d30bqvn809xoi1.cloudfront.net';
  var note = document.getElementById('offline');
  var retry = document.getElementById('retry');
  var trying = document.getElementById('trying');
  var busy = false;

  function show(offline) {
    note.hidden = !offline;
    retry.disabled = busy;
    trying.hidden = !busy;
  }

  // Any answer from the site (even an error page) means the internet works. no-cors is enough to
  // tell a real answer from no connection, and it reads nothing.
  function reachable() {
    var stop = new AbortController();
    var timer = setTimeout(function () { stop.abort(); }, 8000);
    return fetch(origin + '/manifest.webmanifest', { mode: 'no-cors', cache: 'no-store', signal: stop.signal })
      .then(function () { return true; }, function () { return false; })
      .finally(function () { clearTimeout(timer); });
  }

  function open() {
    if (busy) return;
    busy = true;
    show(!note.hidden);
    reachable().then(function (ok) {
      if (ok) {
        location.replace(origin + '/');
        return;
      }
      busy = false;
      show(true);
      retry.focus();
    });
  }

  retry.addEventListener('click', open);
  window.addEventListener('online', open);
  open();
})();
