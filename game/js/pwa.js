// La Kurwa - progressive web app: the service worker (sw.js: offline play) and the "Install" button.
//   LK.pwa.register(): only over http / https (not file://) and only after the storage notice was accepted
//     (main.js calls it in the consent callback) - the worker keeps the game files in the browser's cache.
//   Install: browsers that offer it fire 'beforeinstallprompt'; the main menu then shows "📲 Install" (#mInstall).
//     Not shown when already running as an installed app. iPhone / iPad: Share → "Add to Home Screen" (no event).
'use strict';

LK.pwa = {
  deferred: null,                                   // the browser's install prompt, kept until the button is clicked
  canWork: () => typeof navigator !== 'undefined' && 'serviceWorker' in navigator && typeof location !== 'undefined' && /^https?:$/.test(location.protocol),
  installed: () => typeof window !== 'undefined' && !!((window.matchMedia && window.matchMedia('(display-mode: standalone), (display-mode: fullscreen)').matches) || (typeof navigator !== 'undefined' && navigator.standalone)),
  register() {
    if (!this.canWork() || this.reg) return false;
    this.reg = navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' })   // sw.js and its sw-files.js are always checked fresh
      .catch(e => { console.warn('Service worker not registered:', e); return null; });
    return true;
  },
  showButton() {
    const b = typeof document !== 'undefined' && document.getElementById('mInstall');
    if (!b) return;
    b.classList.toggle('hidden', !this.deferred || this.installed());
  },
  async install() {
    const d = this.deferred;
    if (!d) return;
    this.deferred = null;
    d.prompt();
    try { await d.userChoice; } catch (e) { /* closed */ }
    this.showButton();
  }
};

if (typeof window !== 'undefined' && window.addEventListener) {
  window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); LK.pwa.deferred = e; LK.pwa.showButton(); });
  window.addEventListener('appinstalled', () => { LK.pwa.deferred = null; LK.pwa.showButton(); if (LK.log && LK.state) LK.log(LK.t('pwa.installed'), 'good'); });
}
