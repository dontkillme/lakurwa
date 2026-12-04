// La Kurwa - "What's new" page in the main menu (notes: data/whatsnew.js).
// The browser remembers the last version the player has seen (localStorage LK.WHATSNEW_KEY, written only after the
// storage notice was accepted). Reaching the main menu with another (or no) version: the page opens once by itself.
// The main menu's "What's new" button opens it any time. Hash `whatsnew` forces it, `nowhatsnew` suppresses it.
'use strict';

LK.WHATSNEW_KEY = 'lakurwa_seen_version';
LK.whatsNew = {
  seen() { try { return localStorage.getItem(LK.WHATSNEW_KEY); } catch (e) { return null; } },
  markSeen() { try { if (LK.consent && LK.consent.given()) localStorage.setItem(LK.WHATSNEW_KEY, LK.VERSION); } catch (e) { /* storage blocked */ } },
  isNew() { return this.seen() !== LK.VERSION; },
  // the notes of version v (default: the current one; else the newest there is)
  entry(v) { const L = LK.WHATSNEW || []; return L.find(e => e.v === (v || LK.VERSION)) || L[0] || null; },
  items: e => (e && (e[LK.lang] || e.en)) || [],
  html() {
    const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
    const e = this.entry(), older = (LK.WHATSNEW || []).filter(x => x !== e);
    if (!e) return '<p>' + esc(LK.t('whatsnew.none')) + '</p>';
    let h = '<h2 class="wnTitle">' + esc(LK.t('whatsnew.title', { v: e.v })) + '</h2>' + (e.date ? '<p class="wnDate">' + esc(e.date) + '</p>' : '') +
      '<ul class="wnList">' + this.items(e).map(i => '<li>' + esc(i) + '</li>').join('') + '</ul>';
    if (older.length) h += '<details class="wnOlder"><summary>' + esc(LK.t('whatsnew.older')) + '</summary>' +
      older.map(x => '<h3>v' + esc(x.v) + (x.date ? ' <small>' + esc(x.date) + '</small>' : '') + '</h3><ul class="wnList">' + this.items(x).map(i => '<li>' + esc(i) + '</li>').join('') + '</ul>').join('') + '</details>';
    return h;
  },
  open() { LK.splashPage(this.html(), 'whatsnew'); this.markSeen(); },
  // main menu shown (main.js LK.boot): open by itself for a new version
  maybeShow() {
    const h = typeof location !== 'undefined' ? location.hash : '';
    const force = /(^#|,)whatsnew(,|$)/.test(h);
    if (!force && (/nowhatsnew|autostart|demo|intro=|splash=/.test(h) || !this.isNew())) return false;
    this.open();
    return true;
  }
};
