/* Applies the saved colour theme before the first paint (loaded synchronously in <head>; an
   inline script would be blocked by the Content-Security-Policy). Same rules as
   src/utils/theme.js: "light" / "dark" set <html data-theme>; anything else follows the device. */
(function () {
  var choice = null;
  try {
    choice = window.localStorage.getItem('rentit-theme');
  } catch (error) {
    choice = null;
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
