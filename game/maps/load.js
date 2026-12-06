// La Kurwa - loads the map files listed in maps/index.js (LK.MAP_FILES). A file of its own (not an inline <script>)
// so the pages can forbid inline scripts (Content-Security-Policy in index.html / editor.html).
if (typeof document !== 'undefined' && document.write) LK.MAP_FILES.forEach(f => document.write('<script src="maps/' + f + '.js"><\/script>'));
