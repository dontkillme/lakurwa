// La Kurwa - loads the language files listed in lang/index.js (LK.LANG_FILES). A file of its own (not an inline
// <script>) so the pages can forbid inline scripts (Content-Security-Policy in index.html / editor.html).
if (typeof document !== 'undefined' && document.write) LK.LANG_FILES.forEach(f => document.write('<script src="lang/' + f + '.js"><\/script>'));
