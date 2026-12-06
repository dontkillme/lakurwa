// La Kurwa - core: namespace, utilities, assets, isometric math
'use strict';
var LK = window.LK || {};
window.LK = LK;

// the game's version (semantic: major.minor.patch) - main menu, About, game menu, saves, release README (tools/build.js)
LK.VERSION = '1.1.0';

LK.GFX = '../gfx/';
LK.TW = 128;           // screen tile width at zoom 1
LK.TH = 64;            // screen tile height at zoom 1

// ---------- utils ----------
LK.rand = Math.random;
LK.rint = (a, b) => a + Math.floor(Math.random() * (b - a + 1));
LK.pick = arr => arr[Math.floor(Math.random() * arr.length)];
LK.clamp = (v, a, b) => v < a ? a : v > b ? b : v;
LK.dist = (ax, ay, bx, by) => Math.hypot(ax - bx, ay - by);
LK.uid = (() => { let n = 1; LK.uidPeek = () => n; LK.uidSet = v => { n = Math.max(n, v); }; return () => n++; })();   // uidSet: after loading a save
LK.fmt = n => (Math.round(n * 10) / 10).toString();
LK.money = n => Math.round(n) + ' M';
// deterministic hash of two integers -> [0, 1). 32-bit integer math (Math.imul): the old float version
// lost precision and only returned values below 0.5
LK.hash = (x, y) => {
  let h = Math.imul(x | 0, 374761393) ^ Math.imul(y | 0, 668265263);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
};

// ---------- assets (lazy loaded) ----------
LK.images = {};
LK.img = function (path) {
  let im = LK.images[path];
  if (!im) { im = new Image(); im.src = LK.GFX + path; LK.images[path] = im; }
  return im.complete && im.naturalWidth ? im : null;
};
// sprite name "base_DIR" -> image; the folder comes from data/sprites.js (gfx/Isometric or gfx/custom)
LK.DIR_RE = /_(N|E|S|W|NE|NW|SE|SW)$/i;   // case-insensitive: _e and _E (the file's own case is used for loading)
LK.spriteBase = name => name.replace(LK.DIR_RE, '');
// path (relative to gfx/) of sprite "base_DIR"
LK.isoPath = function (name) {
  const e = LK.SPRITES && LK.SPRITES[LK.spriteBase(name)];
  return (e ? e.folder : 'Isometric') + '/' + name + '.png';
};
LK.iso = name => LK.img(LK.isoPath(name));
// sprite name for ground/floor tile (x,y): `base` may be a list of variants; sprites without
// rotations are used as they are, Kenney sprites get a rotation (fixed `dir` or varied per tile)
LK.groundName = function (base, x, y, dir) {
  if (Array.isArray(base)) base = base[Math.floor(LK.hash(x * 7 + 3, y * 13 + 1) * base.length) % base.length];
  const e = LK.SPRITES && LK.SPRITES[base];
  if (e && e.dirs.length === 1 && e.dirs[0] === '') return base;
  return base + '_' + (dir || ['E', 'N', 'S', 'W'][Math.floor(LK.hash(x, y) * 4)]);
};
// full sprite name of a furniture definition in rotation `rot`
LK.furnSprite = (d, rot) => {
  const dir = d.dirs && d.dirs.length ? d.dirs[(rot || 0) % d.dirs.length] : '';
  return d.sprite + (dir ? '_' + dir : '');
};

// ---------- pre-scaled sprites (render performance) ----------
// Drawing a big image smaller (Kenney sprites 256×512 at 0.4–0.7×, character frames) makes the browser filter it
// on every frame - the most expensive part of a frame. LK.blit keeps a copy of each sprite already scaled to the
// size it is drawn at and draws that 1:1 at whole pixels. Only on the map canvas (SCALE_CACHE.ctx, set by
// LK.Render.init) and only while the zoom stands still (LK.scaleCacheFrame, every frame): while zooming, building
// copies for every step would cost more than it saves. At most `max` copies; a new zoom starts over.
LK.SCALE_CACHE = { on: true, max: 3000, settle: 250, ctx: null, z: null, zAt: 0, stable: false, n: 0, maps: new WeakMap() };
LK.clearScaleCache = () => { const C = LK.SCALE_CACHE; C.maps = new WeakMap(); C.n = 0; };
LK.scaleCacheFrame = function (z) {
  const C = LK.SCALE_CACHE, now = Date.now();
  if (z !== C.z) { C.z = z; C.zAt = now; C.stable = false; LK.clearScaleCache(); }
  else C.stable = now - C.zAt >= C.settle;
};
// drawImage(im, sx, sy, sw, sh, dx, dy, dw, dh) through the cache
LK.blit = function (ctx, im, sx, sy, sw, sh, dx, dy, dw, dh) {
  const C = LK.SCALE_CACHE;
  const W = Math.round(dw), H = Math.round(dh);
  if (!C.on || ctx !== C.ctx || !C.stable || W < 1 || H < 1 || W * H > 1e6) return ctx.drawImage(im, sx, sy, sw, sh, dx, dy, dw, dh);
  let m = C.maps.get(im);
  if (!m) { m = new Map(); C.maps.set(im, m); }
  const k = sx + ',' + sy + ',' + sw + ',' + sh + ',' + W + ',' + H;
  let cv = m.get(k);
  if (!cv) {
    if (C.n >= C.max) { LK.clearScaleCache(); m = new Map(); C.maps.set(im, m); }
    cv = document.createElement('canvas'); cv.width = W; cv.height = H;
    const g = cv.getContext('2d'); g.imageSmoothingQuality = 'high';
    g.drawImage(im, sx, sy, sw, sh, 0, 0, W, H);
    m.set(k, cv); C.n++;
  }
  ctx.drawImage(cv, Math.round(dx), Math.round(dy));
};

// Draw an isometric sprite whose footprint centre is at screen (sx,sy).
// anchor 'tile': 256x512 Kenney layout, tile centre at (128,437), scaled 0.5 * big
// anchor 'bottom': bottom-centre of the image sits on the tile centre (+dy), scaled by `scale`
// anchor 'auto' (default): 'tile' for 256x512 images, otherwise 'bottom'
const e_base_len = name => LK.spriteBase(name).length;
LK.drawIso = function (ctx, name, sx, sy, z, opt) {
  const im = LK.iso(name);
  if (!im) return;
  opt = opt || {};
  const e = LK.SPRITES && LK.SPRITES[LK.spriteBase(name)];
  const anchor = opt.anchor && opt.anchor !== 'auto' ? opt.anchor
    : e && e.ax != null ? 'point' : (im.width === 256 && im.height === 512 ? 'tile' : 'bottom');
  const dx = (opt.dx || 0) * z, dy = (opt.dy || 0) * z;
  if (anchor === 'point') {
    // sliced sprites (data/sprites.js ax/ay/scale): pixel (ax,ay) sits on the tile centre
    const s = z * ((e && e.scale) || 1) * (opt.big || 1);
    LK.blit(ctx, im, 0, 0, im.width, im.height, sx - (e ? e.ax : im.width / 2) * s + dx, sy - (e ? e.ay : im.height) * s + dy, im.width * s, im.height * s);
  } else if (anchor === 'tile') {
    const s = 0.5 * z * (opt.big || 1);
    // draw only the visible part of the mostly empty 256x512 image (bounding box from data/sprites.js)
    const bb = e && e.bb && e.bb[name.length > e_base_len(name) ? name.slice(e_base_len(name) + 1) : ''];
    if (bb) LK.blit(ctx, im, bb[0], bb[1], bb[2], bb[3], sx + (bb[0] - 128) * s + dx, sy + (bb[1] - 437) * s + dy, bb[2] * s, bb[3] * s);
    else LK.blit(ctx, im, 0, 0, 256, 512, sx - 128 * s + dx, sy - 437 * s + dy, 256 * s, 512 * s);
  } else {
    const s = (opt.scale || 1.15) * z;
    const w = im.width * s, h = im.height * s;
    LK.blit(ctx, im, 0, 0, im.width, im.height, sx - w / 2 + dx, sy + (opt.dy == null ? 14 : opt.dy) * z - h, w, h);
  }
};
// the screen rectangle of an object's main sprite { x0, y0, x1, y1 } (the same placement as drawIso; for tapping /
// clicking what you see - tall things like the workbench or a distiller reach a tile or two up the screen)
LK.furnScreenRect = function (o) {
  const d = LK.FURNITURE[o.type] || {}, name = LK.furnSprite(d, o.rot || 0), z = LK.cam.z;
  const [sx, sy] = LK.toScreen(o.x + 0.5, o.y + 0.5);
  const im = LK.iso && LK.iso(name), e = LK.SPRITES && LK.SPRITES[LK.spriteBase(name)];
  const W = (im && im.width) || (e && e.w) || 0, H = (im && im.height) || (e && e.h) || 0;
  const anchor = d.anchor && d.anchor !== 'auto' ? d.anchor : e && e.ax != null ? 'point' : (W === 256 && H === 512 ? 'tile' : 'bottom');
  const dx = (d.dx || 0) * z, dy = (d.dy || 0) * z;
  if (anchor === 'point' && W) { const s = z * ((e && e.scale) || 1) * (d.big || 1); const x0 = sx - (e ? e.ax : W / 2) * s + dx, y0 = sy - (e ? e.ay : H) * s + dy; return { x0, y0, x1: x0 + W * s, y1: y0 + H * s }; }
  if (anchor === 'tile') {
    const s = 0.5 * z * (d.big || 1), dir = name.length > LK.spriteBase(name).length ? name.slice(LK.spriteBase(name).length + 1) : '';
    const bb = (e && e.bb && e.bb[dir]) || [0, 0, 256, 512];
    const x0 = sx + (bb[0] - 128) * s + dx, y0 = sy + (bb[1] - 437) * s + dy;
    return { x0, y0, x1: x0 + bb[2] * s, y1: y0 + bb[3] * s };
  }
  if (W) { const s = (d.scale || 1.15) * z, w = W * s, h = H * s, y1 = sy + (d.dy == null ? 14 : d.dy) * z; return { x0: sx - w / 2 + dx, y0: y1 - h, x1: sx + w / 2 + dx, y1 }; }
  return { x0: sx - 32 * z, y0: sy - 64 * z, x1: sx + 32 * z, y1: sy + 16 * z };
};
// the object the player taps / clicks at screen point (px, py): the front-most one whose picture is there
// (the object standing on that ground tile always counts); null = none
// an object that is not drawn right now (picked mushrooms, something growing back unseen - as in render.js)
LK.objHidden = function (o) {
  const def = LK.FURNITURE[o.type] || {};
  return !!((def.produce && def.produce.hideEmpty && o.built && o.prodNext != null && !(o.prod >= 1)) || (def.harvest && def.harvest.hide && LK.regrowing && LK.regrowing(o)));
};
// ok(o): only objects that pass count (e.g. "can be picked up": a tree in front must not hide the well behind it)
LK.objAtScreen = function (px, py, ok) {
  const w = LK.state.world, [fx, fy] = LK.toTile(px, py), x = Math.floor(fx), y = Math.floor(fy);
  const pass = o => !!o && !LK.objHidden(o) && (!ok || ok(o));
  const own = LK.objOnTile ? LK.objOnTile(x, y) : w.objAt(x, y);
  let best = pass(own) ? own : null, bk = best ? best.x + best.y : -1e9;
  for (let dy2 = 0; dy2 <= 3; dy2++) for (let dx2 = 0; dx2 <= 3; dx2++) {     // sprites reach up the screen = towards smaller x + y
    if (!dx2 && !dy2) continue;
    const o = w.objAt(x + dx2, y + dy2);
    if (!pass(o) || o.x + o.y <= bk) continue;
    const r = LK.furnScreenRect(o);
    if (px >= r.x0 && px <= r.x1 && py >= r.y0 && py <= r.y1) { best = o; bk = o.x + o.y; }
  }
  return best || null;
};
// Furniture may consist of several sprites: `parts: [{ sprite, dx, dy, tx, ty, block }]`.
//   dx, dy  pixel offset of the part's anchor from the main sprite's (screen px at zoom 1), scaled with `big`
//   tx, ty  optional map tile of the part (relative) - used for draw order and, with `block`, for walking
// drawFurn draws everything (thumbnails, previews, ghosts); the map renderer sorts the parts itself.
LK.drawFurnMain = (ctx, d, rot, sx, sy, z) => LK.drawIso(ctx, LK.furnSprite(d, rot), sx, sy, z, d);
LK.drawFurnPart = function (ctx, d, p, sx, sy, z) {
  const k = z * (d.big || 1);
  LK.drawIso(ctx, p.sprite, sx + (p.dx || 0) * k, sy + (p.dy || 0) * k, z, { big: d.big, scale: d.scale });
};
LK.drawFurn = function (ctx, d, rot, sx, sy, z) {
  const parts = d.parts || [];
  // parts on tiles further back are drawn first
  const back = parts.filter(p => (p.tx || 0) + (p.ty || 0) < 0), front = parts.filter(p => (p.tx || 0) + (p.ty || 0) >= 0);
  for (const p of back) LK.drawFurnPart(ctx, d, p, sx, sy, z);
  LK.drawFurnMain(ctx, d, rot, sx, sy, z);
  for (const p of front) LK.drawFurnPart(ctx, d, p, sx, sy, z);
};

// ---------- characters ----------
LK.FRAMES = ('idle jump fall duck hit climb0 climb1 cheer0 cheer1 back slide interact switch0 switch1 kick side shove ' +
  'shoveBack talk attackKick hang hold show behindBack run0 run1 run2 attack0 attack1 attack2 think down drag hurt wide ' +
  'rope walk0 walk1 walk2 walk3 walk4 walk5 walk6 walk7 fallDown').split(' ');
LK.FRAME_INDEX = {};
LK.FRAMES.forEach((n, i) => LK.FRAME_INDEX[n] = i);
LK.SHEETS = {
  maleAdventurer: 'characters/character_maleAdventurer_sheetHD.png',
  femaleAdventurer: 'characters/character_femaleAdventurer_sheetHD.png',
  malePerson: 'characters/character_malePerson_sheetHD.png',
  femalePerson: 'characters/character_femalePerson_sheetHD.png',
  soldier: 'characters/character_soldier_sheetHD.png',  // Order of the Holy Flame (tools/make_soldier_sheet.py)
  // ghouls (js/ghouls.js): Kenney's zombie (gfx/new_characters, CC0); feral ones: the same with orange-red eyes
  // (tools/make_zombie_feral.py). Male / female keys kept so older saves load - both use the zombie
  ghoulMale: 'new_characters/character_zombie_sheetHD.png',
  ghoulFemale: 'new_characters/character_zombie_sheetHD.png',
  ghoulMaleFeral: 'characters/character_zombieFeral_sheetHD.png',
  ghoulFemaleFeral: 'characters/character_zombieFeral_sheetHD.png'
};
LK.tinted = {};
// returns a canvas/img with hue shift; built once per (sheet,hue)
LK.sheet = function (sheet, hue) {
  const key = sheet + '|' + (hue || 0);
  if (LK.tinted[key]) return LK.tinted[key];
  const im = LK.img(LK.SHEETS[sheet]);
  if (!im) return null;
  if (!hue) { LK.tinted[key] = im; return im; }
  const c = document.createElement('canvas');
  c.width = im.width; c.height = im.height;
  const g = c.getContext('2d');
  g.filter = 'hue-rotate(' + hue + 'deg) saturate(0.8)';
  g.drawImage(im, 0, 0);
  LK.tinted[key] = c;
  return c;
};
LK.drawChar = function (ctx, sheet, hue, frame, sx, sy, z, flip, rot, alpha) {
  const im = LK.sheet(sheet, hue);
  if (!im) return;
  const i = LK.FRAME_INDEX[frame] || 0;
  const fx = (i % 9) * 192, fy = Math.floor(i / 9) * 256;
  const s = 0.36 * z;
  ctx.save();
  ctx.translate(Math.round(sx), Math.round(sy));                // whole pixels: the pre-scaled frame is copied 1:1 (LK.blit)
  if (alpha != null) ctx.globalAlpha = alpha;
  if (rot) ctx.rotate(rot);
  if (flip) ctx.scale(-1, 1);
  LK.blit(ctx, im, fx, fy, 192, 256, -96 * s, -250 * s, 192 * s, 256 * s);
  ctx.restore();
};

// a character (how he looks: sheet + hue) standing, fitted into a small canvas - staff / stats windows
LK.drawPortrait = function (cv, c) {
  const g = cv.getContext('2d'), base = LK.img(LK.SHEETS[c.sheet]);
  const draw = () => {
    const im = LK.sheet(c.sheet, c.hue);
    if (!im) return;
    g.clearRect(0, 0, cv.width, cv.height);
    const z = cv.height / 230 / 0.36;                      // drawChar scale 0.36*z, frame 256 px with feet at 250
    LK.drawChar(g, c.sheet, c.hue, 'idle', cv.width / 2, cv.height + 6 * z * 0.36, z);
  };
  if (!base || base.complete) draw(); else base.addEventListener('load', () => { delete LK.tinted[c.sheet + '|' + (c.hue || 0)]; draw(); }, { once: true });
};

// item icons (generic items sheet, coords from the xml)
// item icons: keys of LK.ICON_ATLAS (data/sprites.js, "i001".."i163") or the aliases below
LK.ICON_ALIAS = { aid: 'i102', beer: 'i008', money: 'i158', wine: 'i127', bowl: 'i128', mug: 'i134' };
LK.iconRect = key => LK.ICON_ATLAS && LK.ICON_ATLAS[LK.ICON_ALIAS[key] || key];
LK.ICON_SHEET = 'items/genericItems_spritesheet_colored.png';
// icons that are single image files (not on the sheet): key -> [path under gfx/, width, height]
LK.ICON_FILES = { axe: ['items/icon_axe.png', 112, 127], sledgehammer: ['items/icon_sledgehammer.png', 122, 169], fruits: ['items/icon_fruits.png', 106, 97] };
LK.iconKnown = key => !!(LK.ICON_FILES[key] || LK.iconRect(key));
LK.drawIcon = function (ctx, key, sx, sy, size) {
  const f = LK.ICON_FILES[key];
  if (f) {
    const fi = LK.img(f[0]);
    if (!fi || !fi.complete || !fi.naturalWidth) return;
    const fs = size / Math.max(f[1], f[2]);
    LK.blit(ctx, fi, 0, 0, fi.naturalWidth, fi.naturalHeight, sx - f[1] * fs / 2, sy - f[2] * fs, f[1] * fs, f[2] * fs);
    return;
  }
  const im = LK.img(LK.ICON_SHEET);
  const r = LK.iconRect(key);
  if (!im || !r) return;
  const s = size / Math.max(r[2], r[3]);
  LK.blit(ctx, im, r[0], r[1], r[2], r[3], sx - r[2] * s / 2, sy - r[3] * s, r[2] * s, r[3] * s);
};
// HTML version (CSS sprite) for panels
// small picture of a furniture piece in a <canvas> (UI tables): the opaque part of its main sprite
// (Kenney sprites: bounding box from the sprite index, no pixel reading - works from file://)
LK.furnThumb = function (cv, key) {
  const d = LK.FURNITURE[key];
  if (!d) return;
  const name = LK.furnSprite(d, 0), im = LK.iso(name);
  if (!im) return;
  const draw = () => {
    if (!im.naturalWidth) return;
    const e = LK.SPRITES[LK.spriteBase(name)] || {};
    const dir = name.length > LK.spriteBase(name).length ? name.slice(LK.spriteBase(name).length + 1) : '';
    const bb = (e.bb && e.bb[dir]) || [0, 0, im.naturalWidth, im.naturalHeight];
    const g = cv.getContext('2d'), s = Math.min(cv.width / bb[2], cv.height / bb[3]);
    g.clearRect(0, 0, cv.width, cv.height);
    g.drawImage(im, bb[0], bb[1], bb[2], bb[3], (cv.width - bb[2] * s) / 2, (cv.height - bb[3] * s) / 2, bb[2] * s, bb[3] * s);
  };
  if (im.complete) draw(); else im.addEventListener('load', draw, { once: true });
};
LK.iconHTML = function (key, size) {
  const f = LK.ICON_FILES[key];
  if (f) {
    const fs = (size || 20) / Math.max(f[1], f[2]);
    return '<span class="icon" style="width:' + Math.round(f[1] * fs) + 'px;height:' + Math.round(f[2] * fs) + 'px;background:url(' + LK.GFX + f[0] + ') center / contain no-repeat"></span>';
  }
  const r = LK.iconRect(key);
  if (!r) return '';
  size = size || 20;
  const s = size / Math.max(r[2], r[3]);
  return '<span class="icon" style="width:' + Math.round(r[2] * s) + 'px;height:' + Math.round(r[3] * s) + 'px;background:url(' + LK.GFX + LK.ICON_SHEET +
    ') -' + (r[0] * s) + 'px -' + (r[1] * s) + 'px / ' + (1024 * s) + 'px ' + (2048 * s) + 'px no-repeat"></span>';
};

// ---------- editor test data ----------
// editor.html "Test in game" stores data in localStorage; the game uses it instead of the files.
LK.MOD_KEY = 'lakurwa_mod';
LK.getMod = function () { try { return JSON.parse(localStorage.getItem(LK.MOD_KEY) || 'null'); } catch (e) { return null; } };
LK.applyMods = function () {
  const m = LK.getMod();
  LK.modActive = !!(m && m.active);
  if (!LK.modActive) return false;
  if (m.furniture) LK.FURNITURE = m.furniture;
  if (m.ingredients) LK.INGREDIENTS = m.ingredients;
  if (m.goods) LK.GOODS = m.goods;
  if (m.sprites) Object.assign(LK.SPRITES, m.sprites);
  if (m.maps) Object.assign(LK.MAPS, m.maps);
  // imported graphics not yet written to gfx/custom travel as data URLs
  if (m.images) for (const [path, url] of Object.entries(m.images)) { const im = new Image(); im.src = url; LK.images[path] = im; }
  return true;
};
// ---------- untrusted data: map files, save files (somebody may have sent them) ----------
// LK.scrubData: a deep copy without dangerous keys (__proto__ …, odd characters) and without < > in any text.
const BAD_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const KEY_OK = /^[\p{L}\p{N}_$ :,.+\-]{1,80}$/u;
LK.scrubData = function (v, depth) {
  depth = depth || 0;
  if (depth > 60) return null;
  if (typeof v === 'string') return (v.length > 4000 ? v.slice(0, 4000) : v).replace(/[<>]/g, '');
  if (typeof v === 'number') return isFinite(v) ? v : 0;
  if (typeof v === 'boolean' || v === null) return v;
  if (Array.isArray(v)) return v.map(x => { const r = LK.scrubData(x, depth + 1); return r === undefined ? null : r; });
  if (typeof v !== 'object') return undefined;
  const out = {};
  for (const k of Object.keys(v)) {
    if (BAD_KEYS.has(k) || !KEY_OK.test(k)) continue;
    const r = LK.scrubData(v[k], depth + 1);
    if (r !== undefined) out[k] = r;
  }
  return out;
};
// A map's own furniture / ingredients / goods blocks: item keys are plain identifiers, text fields are text, the
// fields that name things (sprite, kind, unit …) carry no quotes or markup, every other value is a number / flag.
LK.ITEM_KEY = /^[A-Za-z0-9_-]{1,40}$/;
const SAFE_WORD = /^[^<>"'&`\\\x00-\x1f]{0,60}$/;
const TEXT_FIELDS = new Set(['name', 'desc']), WORD_FIELDS = new Set(['sprite', 'kind', 'type', 'unit', 'icon', 'tech', 'anchor', 'cat', 'item', 'tool', 'after', 'leaves', 'side']);
const LIST_FIELDS = new Set(['tags', 'dirs', 'actions']);
function cleanEntry(v, key, depth) {
  if (v === null) return null;                                // null = "removed on this map"
  if (depth > 8) return undefined;
  if (typeof v === 'string') {
    if (TEXT_FIELDS.has(key)) return v.replace(/[\r\n\u2028\u2029]/g, ' ').slice(0, 200);
    if (WORD_FIELDS.has(key)) return SAFE_WORD.test(v) && (key !== 'cat' || ['stock', 'goods', 'furn'].includes(v)) ? v : undefined;
    const n = Number(v);
    return v.trim() !== '' && isFinite(n) ? n : undefined;    // anything else is a number (price, time …)
  }
  if (typeof v === 'number') return isFinite(v) ? v : undefined;
  if (typeof v === 'boolean') return v;
  if (Array.isArray(v)) {
    if (LIST_FIELDS.has(key)) return v.filter(x => typeof x === 'string' && SAFE_WORD.test(x));
    return v.map(x => cleanEntry(x, key, depth + 1)).filter(x => x !== undefined && x !== null);
  }
  if (typeof v !== 'object') return undefined;
  const out = {};
  for (const [k, x] of Object.entries(v)) { if (!LK.ITEM_KEY.test(k)) continue; const r = cleanEntry(x, k, depth + 1); if (r !== undefined) out[k] = r; }
  return out;
}
// a map definition from a file / a save, made safe (a cleaned copy; null = not a map)
LK.cleanMapDef = function (raw) {
  const d = LK.scrubData(raw);
  if (!d || typeof d !== 'object' || Array.isArray(d) || !Array.isArray(d.ground) || !Array.isArray(d.rooms)) return null;
  const num = (v, dflt) => { const n = typeof v === 'number' ? v : Number(v); return isFinite(n) ? n : dflt; };
  for (const kind of Object.keys(LK.DATA_KINDS)) {
    if (d[kind] == null) continue;
    const blk = {};
    if (typeof d[kind] === 'object' && !Array.isArray(d[kind])) for (const [k, v] of Object.entries(d[kind])) {
      if (!LK.ITEM_KEY.test(k)) continue;
      if (v === null) blk[k] = null; else if (v && typeof v === 'object' && !Array.isArray(v)) blk[k] = cleanEntry(v, null, 0);
    }
    if (Object.keys(blk).length) d[kind] = blk; else delete d[kind];
  }
  if (d.name != null) d.name = String(d.name).replace(/[\r\n\u2028\u2029]/g, ' ').slice(0, 60);
  for (const f of ['ground', 'rooms', 'floors', 'road']) if (d[f] != null) d[f] = (Array.isArray(d[f]) ? d[f] : []).map(r => String(r == null ? '' : r).replace(/[^A-Za-z0-9.,=~#^ \-]/g, '.').slice(0, 400)).slice(0, 400);
  const side = s => ['N', 'S', 'W', 'E'].includes(s) ? s : 'N';
  if (d.objects != null) d.objects = (Array.isArray(d.objects) ? d.objects : []).filter(o => o && typeof o === 'object' && typeof o.type === 'string' && LK.ITEM_KEY.test(o.type))
    .map(o => Object.assign({}, o, { x: Math.floor(num(o.x, 0)), y: Math.floor(num(o.y, 0)) }, o.rot != null ? { rot: (Math.floor(num(o.rot, 0)) % 4 + 4) % 4 } : null));
  for (const f of ['doors', 'windows']) if (d[f] != null) d[f] = (Array.isArray(d[f]) ? d[f] : []).filter(o => o && typeof o === 'object').map(o => ({ x: Math.floor(num(o.x, 0)), y: Math.floor(num(o.y, 0)), side: side(o.side) }));
  if (d.gates != null) d.gates = (Array.isArray(d.gates) ? d.gates : []).filter(o => o && typeof o === 'object').map(o => ({ x: Math.floor(num(o.x, 0)), y: Math.floor(num(o.y, 0)), type: SAFE_WORD.test(String(o.type)) ? String(o.type) : 'both' }));
  if (d.route != null) d.route = (Array.isArray(d.route) ? d.route : []).map(v => Math.floor(num(v, 0)));
  for (const f of ['playerStart', 'merchantSpot']) if (d[f] != null) { if (d[f] && typeof d[f] === 'object') d[f] = { x: Math.floor(num(d[f].x, 0)), y: Math.floor(num(d[f].y, 0)) }; else delete d[f]; }
  if (d.edgeOverride != null) { const eo = {}; if (typeof d.edgeOverride === 'object') for (const [k, v] of Object.entries(d.edgeOverride)) if (/^-?\d+,-?\d+,[NW]$/.test(k) && typeof v === 'string' && SAFE_WORD.test(v)) eo[k] = v; d.edgeOverride = eo; }
  return d;
};

// ---------- per-map furniture and items ----------
// data/furniture.js and data/items.js hold the DEFAULT lists. A map may change them for itself with its own blocks
// (in the map file): furniture / ingredients / goods = { key: entry | null }:
//   a new key adds an item, an existing key changes only the fields it names (a field set to null is removed),
//   null removes the item on that map. A map without blocks uses the default lists.
// LK.useMapData(def) makes LK.FURNITURE / LK.INGREDIENTS / LK.GOODS the merged lists (new game, loading a save -
// the saved map carries its blocks - , the New game previews, the editor's map scope).
LK.DATA_KINDS = { furniture: 'FURNITURE', ingredients: 'INGREDIENTS', goods: 'GOODS' };
LK.DATA_BASE = null;      // the default lists, captured on first use (after the editor's test data, LK.applyMods)
LK.dataBase = () => LK.DATA_BASE || (LK.DATA_BASE = { furniture: LK.FURNITURE, ingredients: LK.INGREDIENTS, goods: LK.GOODS });
LK.mergeData = function (base, over) {
  if (!over || !Object.keys(over).length) return base;
  const out = Object.assign({}, base);
  for (const [k, v] of Object.entries(over)) {
    if (!LK.ITEM_KEY.test(k)) continue;                       // item keys are plain identifiers (they end up in the page)
    if (v === null) { delete out[k]; continue; }
    if (!v || typeof v !== 'object') continue;
    const e = out[k] ? Object.assign({}, out[k]) : {};
    for (const [f, fv] of Object.entries(v)) { if (fv === null) delete e[f]; else e[f] = JSON.parse(JSON.stringify(fv)); }
    if (v.name != null || !base[k]) e.ownName = true;          // the map's own name wins over the language files (i18n.js)
    out[k] = e;
  }
  return out;
};
LK.useMapData = function (def) {
  const B = LK.dataBase();
  for (const [kind, name] of Object.entries(LK.DATA_KINDS)) LK[name] = LK.mergeData(B[kind], def && def[kind]);
  LK.mapData = def && (def.furniture || def.ingredients || def.goods) ? { furniture: def.furniture, ingredients: def.ingredients, goods: def.goods } : null;
  LK.finalizeData();
};
// run fn with map def's lists active, then put the current ones back (New game previews)
LK.withMapData = function (def, fn) {
  const keep = { F: LK.FURNITURE, I: LK.INGREDIENTS, G: LK.GOODS, m: LK.mapData };
  LK.useMapData(def);
  try { return fn(); } finally { LK.FURNITURE = keep.F; LK.INGREDIENTS = keep.I; LK.GOODS = keep.G; LK.mapData = keep.m; LK.finalizeData(); }
};
// derived tables
LK.finalizeData = function () {
  const types = kind => [...new Set(Object.values(LK.INGREDIENTS).filter(d => d.kind === kind).map(d => d.type))];
  LK.DRINK_TYPES = types('drink');
  LK.FOOD_TYPES = types('food');
};

// ---------- isometric camera ----------
LK.cam = { x: 0, y: 0, z: 0.8 };
// tile coords (continuous, tile centre = x+0.5) -> screen
// The view is offset by whole pixels only (the camera itself glides smoothly): the cached ground chunks and the
// pre-scaled sprites (LK.blit) then land on whole pixels and the browser does not filter them every frame.
LK.viewOffset = () => [Math.round(LK.view.w / 2 - LK.cam.x), Math.round(LK.view.h / 2 - LK.cam.y)];
LK.toScreen = function (tx, ty) {
  const z = LK.cam.z, [ox, oy] = LK.viewOffset();
  return [(tx - ty) * LK.TW / 2 * z + ox, (tx + ty) * LK.TH / 2 * z + oy];
};
LK.toTile = function (sx, sy) {
  const z = LK.cam.z, [ox, oy] = LK.viewOffset();
  const a = (sx - ox) / (LK.TW / 2 * z);
  const b = (sy - oy) / (LK.TH / 2 * z);
  return [(a + b) / 2, (b - a) / 2];
};
LK.centerOn = function (tx, ty) {
  const z = LK.cam.z;
  LK.cam.x = (tx - ty) * LK.TW / 2 * z;
  LK.cam.y = (tx + ty) * LK.TH / 2 * z;
};
LK.view = { w: 800, h: 600 };

// ---------- message log ----------
LK.log = function (msg, cls) {
  const el = document.getElementById('log');
  if (!el) return;
  const d = document.createElement('div');
  d.className = 'msg ' + (cls || '');
  d.textContent = (LK.state ? LK.clockText() + '  ' : '') + msg;
  el.prepend(d);
  while (el.children.length > 40) el.lastChild.remove();
};
