/* Applies the saved colour theme before the first paint (loaded synchronously in <head>; an
   inline script would be blocked by the Content-Security-Policy). Same rules as
   src/utils/theme.js: the rentit-theme cookie is the source of truth (it survives the
   Clear-Site-Data "storage" sent on /login); localStorage is read only when the cookie is missing.
   "light" / "dark" set <html data-theme>; anything else follows the device. */
(function () {
  var choice = null;
  try {
    var match = String(document.cookie || '').match(/(?:^|;\s*)rentit-theme=([^;]*)/);
    if (match) choice = decodeURIComponent(match[1]);
  } catch (error) {
    choice = null;
  }
  if (choice !== 'light' && choice !== 'dark' && choice !== 'system') {
    try {
      choice = window.localStorage.getItem('rentit-theme');
    } catch (error) {
      choice = null;
    }
  }
  if (choice !== 'light' && choice !== 'dark') return;
  document.documentElement.setAttribute('data-theme', choice);
  var metas = document.querySelectorAll('meta[name="theme-color"]');
  for (var i = 0; i < metas.length; i += 1) {
    var forScheme = metas[i].getAttribute('data-scheme');
    var source = document.querySelector('meta[name="theme-color"][data-scheme="' + choice + '"]');
    if (forScheme !== choice && source) metas[i].setAttribute('content', source.getAttribute('data-default'));
  }
})();
