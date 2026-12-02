// La Kurwa - dropped boxes.
// The owner can put down what he carries (Q, touch button "Drop"): a box (furniture 'dropBox', tag 'dropBox', nosell)
// with exactly those goods (o.box = { stock, goods, furn }) appears on his tile (or the next free one). Nothing is
// stored by dropping it, not even in the storage room: somebody has to pick the box up again (E; maintenance staff
// pick up boxes inside the bar building when there is room in the storage) and carry it into the storage.
// Staff who carry goods into a full storage leave what does not fit in a box on the floor there (LK.unloadCargo).
// Boxes are the thieves' first target (thief.js: LK.thiefBoxTarget, up to LK.BOX.stealTime[1] s to take them) and
// rats chew on boxes with food or textile in them, destroying a little at a time (rats.js: state 'boxNibble').
'use strict';

LK.BOX = {
  type: 'dropBox',
  pickTime: 1.5,                 // seconds to pick a box up
  stealTime: [2, 6],             // a thief needs 2 s + 0.2 s per item, at most 6 s
  ratSmell: 12,                  // tiles: a rat smells a box with something edible this far
  ratChance: 0.5,                // ... and goes for it with this chance per decision
  ratStay: [15, 30],             // seconds it chews there
  ratBiteEvery: 3,               // one bite every N seconds
  ratBite: [0.1, 0.3],           // food units destroyed per bite
  ratChew: ['textile'],          // goods rats chew too (1 piece, ratChewChance per bite)
  ratChewChance: 0.25
};

LK.isBox = o => !!(o && o.type === LK.BOX.type && o.box);
LK.boxes = () => LK.state.world.objects.filter(LK.isBox);
LK.boxCount = o => LK.itemCount(o.box.stock, o.box.goods, o.box.furn);
LK.boxEmpty = o => LK.boxCount(o) <= 0;
LK.cargoText = cg => [].concat(
  Object.entries(cg.stock || {}).map(([k, n]) => LK.fmt(n) + '× ' + LK.ingName(k)),
  Object.entries(cg.goods || {}).map(([k, n]) => n + '× ' + LK.goodName(k)),
  Object.entries(cg.furn || {}).map(([k, n]) => n + '× ' + LK.furnName(k))).join(', ');
const mergeInto = (to, from) => {
  for (const cat of ['stock', 'goods', 'furn']) for (const [k, n] of Object.entries(from[cat] || {})) {
    if (n <= 1e-6) continue;
    to[cat][k] = Math.round(((to[cat][k] || 0) + n) * 10) / 10;
  }
};
const cleanCargo = cg => { for (const cat of ['stock', 'goods', 'furn']) for (const k of Object.keys(cg[cat])) if (cg[cat][k] <= 1e-6) delete cg[cat][k]; };

// where c can put a box down: his tile, a box already there (it gets merged), else a free neighbour tile
LK.dropSpot = function (c) {
  const w = LK.state.world;
  const ok = (x, y) => { const o = w.objAt(x, y); return w.inb(x, y) && w.walkable(x, y) && (!o || LK.isBox(o)); };
  if (ok(c.tx, c.ty)) return [c.tx, c.ty];
  for (const [dx, dy] of [[0, 1], [1, 0], [0, -1], [-1, 0], [1, 1], [-1, 1], [1, -1], [-1, -1]]) {
    const x = c.tx + dx, y = c.ty + dy;
    if (ok(x, y) && LK.openNeighbour(c.tx, c.ty, x, y)) return [x, y];
  }
  return null;
};
// c puts down everything he carries (Q). why 'full': an employee found the storage full (economy.js LK.unloadCargo) -
// he leaves the rest on the floor; a maintenance worker picks the box up once there is room. Returns the box or null
LK.dropCargo = function (c, why) {
  const S = LK.state, w = S.world;
  if (!c || !c.active) return null;
  if (!c.cargo || LK.cargoLoad(c.cargo) <= 0) { c.say(LK.t('say.nothingToDrop'), 1.2); return null; }
  const spot = LK.dropSpot(c);
  if (!spot) { c.say(LK.t('say.noRoomDrop'), 1.5); return null; }
  let o = w.objAt(spot[0], spot[1]);
  if (!LK.isBox(o)) { o = w.addObject(LK.BOX.type, spot[0], spot[1], LK.rint(0, 3), true); o.box = LK.emptyCargo(); }
  const text = LK.cargoText(c.cargo);
  mergeInto(o.box, c.cargo);
  c.cargo = LK.emptyCargo(); c.load = 0; c.fullWarned = false;
  if (c.restockFor) c.restockFor = null;
  c.say(LK.t(why === 'full' ? 'say.droppedFull' : 'say.dropped'), 1.5);
  LK.log(LK.t(why === 'full' ? 'log.droppedFull' : 'log.dropped', { name: c.name, items: text }), 'warn');
  if (LK.ui && LK.ui.buildMode) LK.ui.renderBuildBar();      // the ✋ counts in the build bar
  return o;
};
// c takes the whole box into his hands (stored when he walks into the storage room)
LK.pickBox = function (c, o) {
  const w = LK.state.world;
  if (!LK.isBox(o) || !w.objects.includes(o)) return false;
  c.cargo = c.cargo || LK.emptyCargo();
  const text = LK.cargoText(o.box);
  mergeInto(c.cargo, o.box);
  c.load = LK.cargoLoad(c.cargo);
  LK.removeBox(o);
  c.say(LK.t('say.boxPicked'), 1.2);
  LK.log(LK.t('log.boxPicked', { name: c.name, items: text }), 'good');
  if (c.load > c.carryCap) c.say(LK.t('say.heavy', { load: Math.round(c.load), cap: c.carryCap }));
  if (c.kind === 'player' && w.room(c.tx, c.ty) === 'S') LK.unloadCargo(c);   // picked up in the storage room: stored now
  if (LK.ui && LK.ui.buildMode) LK.ui.renderBuildBar();
  return true;
};
LK.removeBox = function (o) {
  const S = LK.state;
  S.world.removeObject(o);
  for (const c of S.chars) if (c.job && c.job.target === o) LK.dropJob(c);
  if (LK.ui && LK.ui.itemMenu && LK.ui.itemMenu.o === o) LK.ui.closeItemMenu();
};

// E on a box (owner), and maintenance staff with nothing to fix: boxes inside the bar building, when the storage
// has room for all of it (otherwise they would only carry it around)
LK.OBJ_ACTIONS.pickBox = {
  staff: true, work: LK.BOX.pickTime,
  label: o => LK.t('act.pickBox', { n: Math.ceil(LK.boxCount(o)) }),
  can(o, c) {
    if (!LK.isBox(o)) return false;
    if (c.kind === 'player') return true;
    return c.kind === 'employee' && c.task === 'maintenance' && LK.state.world.isBar(o.x, o.y) && LK.storageFree() >= LK.boxCount(o) &&
      !(c.cargo && LK.cargoLoad(c.cargo) > 0);
  },
  time: () => LK.BOX.pickTime,
  run: (o, c) => LK.pickBox(c, o)
};

// ---------- thieves (thief.js): boxes first ----------
// the box a thief goes for: the nearest reachable one (anywhere - left outside is the easiest)
LK.thiefBoxTarget = function (c) {
  const w = LK.state.world;
  const list = LK.boxes().filter(o => !LK.boxEmpty(o) && !LK.state.chars.some(t => t !== c && LK.isThief(t) && t.ai.target && t.ai.target.obj === o))
    .sort((a, b) => LK.dist(a.x, a.y, c.x, c.y) - LK.dist(b.x, b.y, c.x, c.y));
  for (const o of list) if (w.findPath(c.tx, c.ty, LK.besideGoal(o), o.x, o.y) !== null) return { obj: o, x: o.x, y: o.y, box: true };
  return null;
};
LK.boxStealTime = o => LK.clamp(LK.BOX.stealTime[0] + LK.boxCount(o) * 0.2, LK.BOX.stealTime[0], LK.BOX.stealTime[1]);
// the thief empties the box into his loot, as far as he can carry (LK.THIEF.maxLoad); an empty box is gone
LK.thiefTakeBox = function (c, o) {
  if (!LK.isBox(o) || !LK.state.world.objects.includes(o)) return false;
  const l = c.thief.loot, max = LK.THIEF.maxLoad;
  l.furn = l.furn || {};
  const W = { stock: LK.WEIGHT.stock, goods: LK.WEIGHT.goods, furn: LK.WEIGHT.furn };
  let took = false;
  for (const cat of ['goods', 'stock', 'furn']) {           // the small valuable things first
    for (const k of Object.keys(o.box[cat])) {
      while (o.box[cat][k] > 1e-6) {
        const unit = Math.min(1, o.box[cat][k]);
        if (LK.lootWeight(l) + unit * W[cat] > max + 1e-6) break;
        o.box[cat][k] = Math.round((o.box[cat][k] - unit) * 10) / 10;
        l[cat][k] = Math.round(((l[cat][k] || 0) + unit) * 10) / 10;
        took = true;
      }
    }
  }
  cleanCargo(o.box);
  c.load = LK.lootWeight(l);
  if (LK.boxEmpty(o)) LK.removeBox(o);
  return took;
};

// ---------- rats (rats.js): chewing on a box ----------
LK.boxEdible = o => Object.entries(o.box.stock).filter(([k, n]) => n > 1e-6 && LK.INGREDIENTS[k] && LK.INGREDIENTS[k].kind === 'food').map(([k]) => ['stock', k])
  .concat(LK.BOX.ratChew.filter(k => (o.box.goods[k] || 0) > 0).map(k => ['goods', k]));
// a box with something edible a rat (at r) smells, or null
LK.ratBoxTarget = function (r) {
  return LK.boxes().filter(o => LK.boxEdible(o).length && LK.dist(o.x, o.y, r.tx, r.ty) < LK.BOX.ratSmell)
    .sort((a, b) => LK.dist(a.x, a.y, r.x, r.y) - LK.dist(b.x, b.y, r.x, r.y))[0] || null;
};
// one bite: a little food (or a piece of textile now and then) is gone for good. Returns what was destroyed or null
LK.ratBiteBox = function (o) {
  const B = LK.BOX, ed = LK.boxEdible(o);
  if (!ed.length) return null;
  const [cat, k] = LK.pick(ed);
  let n;
  if (cat === 'stock') {
    n = Math.min(o.box.stock[k], Math.round((B.ratBite[0] + Math.random() * (B.ratBite[1] - B.ratBite[0])) * 10) / 10);
    o.box.stock[k] = Math.round((o.box.stock[k] - n) * 10) / 10;
  } else {
    if (Math.random() >= B.ratChewChance) return { cat, k, n: 0 };
    n = 1; o.box.goods[k] -= 1;
  }
  cleanCargo(o.box);
  if (LK.boxEmpty(o)) LK.removeBox(o);
  return { cat, k, n };
};
