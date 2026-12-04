// La Kurwa - the rat, and the rat altar.
// A rat (kind 'rat', drawn in code: LK.drawRat) wanders the map. Near the storage room it sneaks in and
// nibbles food (ingredients of kind 'food'), then runs off the map with it. Hit it (owner F, security) and it
// drops what it took (back into the storage) and runs away (it also chews on dropped boxes with food - boxes.js): the first few tiles at a normal pace (so the one who
// hit it can catch up), then very, very fast. Hit it a second time and it dies: a dead rat (decal 'deadRat') that
// the owner (E) or maintenance staff pick up as rat meat and carry into the storage.
// The rat altar (furniture tag 'ratAltar', merchant sometimes, 900 M) can stand anywhere, but guests who see it
// don't like it (reputation). The owner restocks it every day with one bottle of orzechówka (E next to it).
// While it is stocked the rat does not steal: when a thief is in the storage room the rat rushes there from
// anywhere on the map, hits him with a baseball bat (half his health), raises the alarm and runs away.
'use strict';

LK.RAT = {
  max: 3,                    // rats on the map at the same time (only one protects, see LK.protectorRat)
  gnawDmg: 10, gnawTime: 3, gnawChance: 0.6,   // rats gnaw an empty altar (chance per decision when within 10 tiles)
  spawnEvery: [300, 700],    // seconds between rats (when there is none)
  hp: 12,
  hitsToKill: 2,             // the second hit kills it
  fleeSlowTiles: 3, fleeSlowSpeed: 1.1,   // after a hit: this many tiles at this pace before the fast run
  meat: 1,                   // rat meat (ingredient 'rat') from a dead rat
  pickTime: 1.5,             // seconds to pick a dead rat up
  wander: [3, 8],            // tiles per wander walk
  wanderSpeed: 1.0, sneakSpeed: 1.15, fleeSpeed: 3.2, rushSpeed: 2.6,   // × normal walking speed
  smellRange: 9,             // tiles to the storage room: he goes for the food
  nibble: [5, 9],            // seconds of nibbling
  take: [1, 2],              // food units taken
  batHit: 0.5,               // share of the thief's max health taken by the baseball bat
  ghoulCooldown: 30,         // feral ghouls (ghouls.js): s between two rounds of swings (hit and run, then again)
  ghoulHits: 3,              // swings per round, each at a different feral (fewer when fewer attack)
  ghoulRushMax: 12,          // s: can't get to that feral -> leaves him out of this round
  retreat: 6,                // tiles the rat runs off after hitting a feral ghoul (it stays on the map)
  altarChance: 0.35,         // the merchant has a rat altar this often
  seeRange: 4.5,             // guests this close to the altar (and not behind a wall... roughly) see it
  seenRep: 1,                // reputation lost per guest who sees it
  seenMood: 12,
  // the storage only through a window (bars don't stop a rat); no window: it gnaws one into an outer storage wall
  squeeze: 1.5,              // s to get through a window
  gnawWall: [10, 16]         // s to gnaw a window into the wall
};

const rcheb = (ax, ay, bx, by) => Math.max(Math.abs(ax - bx), Math.abs(ay - by));
LK.isRat = c => !!(c && c.kind === 'rat');
LK.ratAltars = () => LK.state.world.objsWithTag('ratAltar', true);   // cached per tag (world.js)
LK.altarActive = () => LK.ratAltars().some(o => o.stocked);
// the one rat that protects the storage: a dev protector rat, else (stocked altar) the oldest rat on the map
LK.protectorRat = function () {
  const rats = LK.state.chars.filter(c => c.kind === 'rat' && c.ai.state !== 'flee');
  return rats.find(c => c.guardian) || (LK.altarActive() ? rats.sort((a, b) => a.id - b.id)[0] : null) || null;
};
LK.ownsAltar = () => LK.ratAltars().length > 0 || Object.entries(LK.state.furn).some(([k, n]) => n > 0 && LK.FURNITURE[k] && LK.FURNITURE[k].tags.includes('ratAltar'));

// guardian (dev): this rat protects the storage even without a stocked altar
LK.spawnRat = function (guardian) {
  const S = LK.state, w = S.world;
  const g = LK.entryGate();                                 // rats come in where travellers do (roads: world.js)
  const r = new LK.Char('rat', { name: LK.t('name.rat'), x: g.x, y: g.y, str: 2, sta: 2, int: 2, skills: { fighting: 10 } });
  r.maxHp = r.hp = LK.RAT.hp; r.carryCap = 99;
  r.ai = { state: 'wander', t: 0 };
  r.ratLoot = {};
  if (guardian) { r.guardian = true; r.name = LK.t('name.ratGuard'); }
  S.chars.push(r);
  return r;
};
// ---------- the way into the storage: windows ----------
// an outer storage wall a rat can gnaw a window into, nearest to r first: { key, in: [x,y] storage, out: [x,y] outside }
LK.ratWallSpot = function (r) {
  const w = LK.state.world, list = [];
  for (const [x, y] of w.roomTiles('S')) {
    if (!w.walkable(x, y)) continue;
    for (const [dx, dy, side] of [[0, -1, 'N'], [0, 1, 'S'], [-1, 0, 'W'], [1, 0, 'E']]) {
      const ox = x + dx, oy = y + dy, key = w.edgeKey(x, y, side), e = w.edges[key];
      if (!w.inb(ox, oy) || w.room(ox, oy) !== '.' || !w.walkable(ox, oy) || w.objAt(ox, oy)) continue;
      if (!e || e.kind !== 'wall') continue;                   // a plain wall to the outside (not a door, window, ruin)
      list.push({ key, in: [x, y], out: [ox, oy] });
    }
  }
  list.sort((a, b) => LK.dist(a.out[0], a.out[1], r.tx, r.ty) - LK.dist(b.out[0], b.out[1], r.tx, r.ty));
  return list.slice(0, 4).find(v => r.findPathOk(v.out)) || null;   // the 4 nearest only (path finding is not free)
};
// the storage window r goes through: from outside (dir 'in') the nearest reachable one; from inside ('out') too
function ratWindow(r, dir) {
  const wins = LK.storageWindows ? LK.storageWindows() : [];
  const end = v => dir === 'in' ? v.out : v.in;
  return wins.filter(v => r.findPathOk(end(v))).sort((a, b) => LK.dist(end(a)[0], end(a)[1], r.tx, r.ty) - LK.dist(end(b)[0], end(b)[1], r.tx, r.ty))[0] || null;
}
// squeeze through window `win` ('in' | 'out'), then then()
function ratSqueeze(r, win, dir, then) {
  const [fx, fy] = dir === 'in' ? win.out : win.in, [tx, ty] = dir === 'in' ? win.in : win.out;
  r.x = fx + 0.5; r.y = fy + 0.5; r.path = [];
  r.climb = { fx, fy, tx, ty };
  r.faceTo(tx + 0.5, ty + 0.5);
  r.ai = { state: 'squeeze', then };
  r.startWork(LK.RAT.squeeze, '', () => {
    r.climb = null;
    if (!(LK.storageWindows() || []).some(v => v.key === win.key)) { r.x = fx + 0.5; r.y = fy + 0.5; r.ai = { state: 'wander', t: 1 }; return; }   // the window was walled up meanwhile
    r.x = tx + 0.5; r.y = ty + 0.5; then();
  }, 'idle');
}
// into the storage: by a window, or gnaw one first; false: no way (then it doesn't go)
function ratGoStorage(r) {
  const win = ratWindow(r, 'in');
  if (win && r.goTo(win.out[0], win.out[1])) { r.speedMul = LK.RAT.sneakSpeed; r.ai = { state: 'toWin', win }; return true; }
  const spot = LK.ratWallSpot(r);
  if (spot && r.goTo(spot.out[0], spot.out[1])) { r.speedMul = LK.RAT.sneakSpeed; r.ai = { state: 'gnawWall', spot }; return true; }
  return false;
}
// a storage tile to nibble at, from where r is (inside)
function ratInside(r) {
  const w = LK.state.world, free = w.roomTiles('S').filter(([x, y]) => w.walkable(x, y) && !w.objAt(x, y));
  const t = free.length && LK.pick(free);
  if (t && r.goTo(t[0], t[1])) r.ai = { state: 'sneak' };
  else { r.ai = { state: 'sneak' }; r.path = []; }
}
const ratLootEmpty = r => !Object.keys(r.ratLoot || {}).length;
const ratLootText = r => Object.entries(r.ratLoot).map(([k, n]) => n + '× ' + LK.ingName(k)).join(', ');
// flee off the map (by the nearest exit), very fast; slow: after a hit, the first LK.RAT.fleeSlowTiles tiles at a normal pace
function flee(r, slow) {
  r.speedMul = slow ? LK.RAT.fleeSlowSpeed : LK.RAT.fleeSpeed; r.running = false;
  r.ai = { state: 'flee', slow: !!slow, fromX: r.x, fromY: r.y };
  LK.leaveByNearest(r);
  if (!r.goTo(r.exitX, r.exitY)) r.kind = 'gone';
}
const stopChasing = r => { for (const c of LK.state.chars) if (c.hostile === r) { c.hostile = null; c.path = []; } };
// a hit rat that has not sped up yet can still be caught (security keeps chasing it)
LK.ratCatchable = r => r.ai.state !== 'flee' || !!r.ai.slow;
// hit by anyone: drops the food (back into the storage) and runs; the second hit kills it
LK.ratHit = function (r, by) {
  const S = LK.state;
  if (r.kind !== 'rat' || r.whack) return;                  // gone already / swinging the bat
  r.hurtT = 0.3;
  r.ratHits = (r.ratHits || 0) + 1;
  if (r.ratHits < LK.RAT.hitsToKill) LK.fx.push({ type: 'hit', x: r.x, y: r.y, t: 0.5, text: LK.t('label.squeak') });   // the last one: SPLAT!
  if (!ratLootEmpty(r)) {
    const text = ratLootText(r);
    for (const [k, n] of Object.entries(r.ratLoot)) S.stock[k] = Math.round(((S.stock[k] || 0) + n) * 10) / 10;
    r.ratLoot = {};
    LK.log(LK.t('log.ratDropped', { items: text, by: by ? by.name : '?' }), 'good');
  }
  r.work = null;
  if (r.climb) { r.x = r.climb.fx + 0.5; r.y = r.climb.fy + 0.5; r.climb = null; }   // hit in the window: drops back
  if (r.ratHits >= LK.RAT.hitsToKill) { ratDie(r, by); return; }
  r.say(LK.t('say.ratSqueak'), 1.2);
  flee(r, true);                                            // a few steps at a normal pace, then very fast
};
// dead: it lies where it fell until someone picks it up (LK.pickDeadRat)
function ratDie(r, by) {
  const S = LK.state, w = S.world;
  r.kind = 'gone'; r.path = []; r.work = null;
  stopChasing(r);
  const x = Math.max(0, Math.min(w.W - 1, Math.floor(r.x))), y = Math.max(0, Math.min(w.H - 1, Math.floor(r.y)));
  w.decals.push({ x, y, type: 'deadRat', fx: r.x, fy: r.y, flip: !!r.flip, t: 0 });
  LK.fx.push({ type: 'hit', x: r.x, y: r.y - 0.2, t: 1, text: LK.t('label.ratDead') });
  LK.log(LK.t('log.ratKilled', { by: by ? by.name : '?' }), 'good');
}
LK.isDeadRat = d => !!(d && d.type === 'deadRat');
// c picks up a dead rat: rat meat into his hands (stored when he walks into the storage room)
LK.pickDeadRat = function (c, d) {
  const w = LK.state.world;
  if (!w.decals.includes(d)) return false;
  w.decals = w.decals.filter(x => x !== d);
  c.cargo = c.cargo || LK.emptyCargo();
  c.cargo.stock.rat = (c.cargo.stock.rat || 0) + LK.RAT.meat;
  c.load = LK.cargoLoad(c.cargo);
  c.say(LK.t('say.ratPicked'), 1.5);
  LK.log(LK.t('log.ratPicked', { name: c.name, n: LK.RAT.meat, item: LK.ingName('rat') }), 'good');
  return true;
};

// what the rat does
LK.ratAI = function (r, dt) {
  const S = LK.state, w = S.world, a = r.ai, R = LK.RAT;
  if (!r.active) return;
  if (r.batT > 0) r.batT -= dt;
  if (r.climb && a.state !== 'squeeze') { r.x = r.climb.fx + 0.5; r.y = r.climb.fy + 0.5; r.climb = null; }   // left the window some other way (e.g. became the protector)
  if (a.state === 'whack') return;                         // the bat scene runs on real time (LK.updateWhacks)
  if (a.state === 'flee') {
    if (a.slow && LK.dist(r.x, r.y, a.fromX, a.fromY) >= R.fleeSlowTiles) {   // far enough: now it really runs
      a.slow = false; r.speedMul = R.fleeSpeed;
      stopChasing(r);                                      // nobody chases it across the map
    }
    if (!r.path.length) {
      if (!ratLootEmpty(r) && !r.reported) { r.reported = true; LK.log(LK.t('log.ratEscaped', { items: ratLootText(r) }), 'bad'); }
      r.kind = 'gone';
    }
    return;
  }
  const guard = r.guardian || LK.altarActive();             // r.guardian: dev protector rat (no altar needed); stocked altar: no rat steals
  // ---- the protector (only one rat): a thief in the storage room? a feral ghoul attacking people (ghouls.js)?
  if (guard && LK.protectorRat() === r) {
    let thief = S.chars.find(t => LK.isThief(t) && t.active && w.room(t.tx, t.ty) === 'S' && ['heist', 'search', 'toWindow'].includes(t.ai.state));
    if (!thief && a.state === 'rush' && a.ghoul) {             // keeps going for the feral it chose ...
      const f = a.thief;
      if (LK.feralOn(f) && f.active && !f.frozen && LK.ghoulInBar(f) && a.t < R.ghoulRushMax) thief = f;   // a roamer that left the bar: let him go
      else if (a.t >= R.ghoulRushMax) (r.batRound || (r.batRound = { hit: [], skip: [] })).skip.push(f.id);   // ... unless it can't get to him
    }
    if (!thief && LK.feralBatTarget && !(r.ghoulBatAt > S.simT)) thief = LK.feralBatTarget(r);   // hit and run: again after LK.RAT.ghoulCooldown
    if (!thief && r.batRound) { r.batRound = null; r.ghoulBatAt = S.simT + R.ghoulCooldown; }  // nobody left for this round: cooldown
    if (thief) {
      if (a.state !== 'rush' || a.thief !== thief) { r.ai = { state: 'rush', thief, repath: 0, t: 0, ghoul: !LK.isThief(thief) }; r.work = null; r.say(LK.t('say.ratRush'), 1.5); }
      const b = r.ai;
      b.repath -= dt; b.t += dt;
      r.speedMul = R.rushSpeed;
      // in reach: 1.5 tiles, or standing on a neighbouring tile with nowhere closer to go (as in LK.fightStep) - never through a wall
      if ((LK.dist(r.x, r.y, thief.x, thief.y) <= 1.5 || (!r.path.length && rcheb(r.tx, r.ty, thief.tx, thief.ty) <= 1)) && LK.canHit(r, thief)) { ratWhack(r, thief); return; }
      if (b.repath <= 0 || !r.path.length) { b.repath = 0.5; if (!r.goAdjacent(thief.tx, thief.ty)) r.goTo(thief.tx, thief.ty); }
      return;
    }
    if (a.state === 'rush') r.ai = { state: 'wander', t: 0 };
  }
  // ---- after the bat on a feral ghoul: running off a few tiles, then back to wandering
  if (a.state === 'retreat') {
    if (!r.path.length) { r.speedMul = R.wanderSpeed; r.ai = { state: 'wander', t: 1 }; }
    return;
  }
  // ---- thief rat: nibbling in the storage
  if (a.state === 'nibble') {
    if (guard) { r.work = null; r.ai = { state: 'wander', t: 0 }; return; }   // the altar got stocked meanwhile: no stealing
    if (!r.work) {
      // done: take some food and run
      const food = Object.entries(S.stock).filter(([k, n]) => n >= 1 && LK.INGREDIENTS[k] && LK.INGREDIENTS[k].kind === 'food');
      if (food.length) {
        const [k] = LK.pick(food), n = Math.min(Math.floor(S.stock[k]), LK.rint(R.take[0], R.take[1]));
        S.stock[k] = Math.round((S.stock[k] - n) * 10) / 10; if (S.stock[k] <= 1e-6) delete S.stock[k];
        r.ratLoot[k] = (r.ratLoot[k] || 0) + n;
      }
      const win = w.room(r.tx, r.ty) === 'S' && ratWindow(r, 'out');   // out the way it came: a window
      if (win && r.goTo(win.in[0], win.in[1])) { r.speedMul = R.sneakSpeed; r.ai = { state: 'toWinOut', win }; }
      else flee(r);
    }
    return;
  }
  // ---- windows: to it, through it, gnawing one
  if (a.state === 'squeeze') {
    if (r.climb && r.work) { const k = Math.min(1, r.work.t / r.work.dur); r.x = r.climb.fx + 0.5 + (r.climb.tx - r.climb.fx) * k; r.y = r.climb.fy + 0.5 + (r.climb.ty - r.climb.fy) * k; }
    else if (!r.work) { if (r.climb) { r.x = r.climb.fx + 0.5; r.y = r.climb.fy + 0.5; r.climb = null; } r.ai = { state: 'wander', t: 1 }; }   // interrupted
    return;
  }
  if (a.state === 'toWin' || a.state === 'toWinOut') {
    if (a.state === 'toWin' && guard) { r.ai = { state: 'wander', t: 0 }; return; }
    if (r.path.length) return;
    const out = a.state === 'toWinOut', [ex, ey] = out ? a.win.in : a.win.out;
    if (r.tx !== ex || r.ty !== ey || !(LK.storageWindows() || []).some(v => v.key === a.win.key)) { if (out) flee(r); else r.ai = { state: 'wander', t: 1 }; return; }
    ratSqueeze(r, a.win, out ? 'out' : 'in', out ? () => flee(r) : () => ratInside(r));
    return;
  }
  if (a.state === 'gnawWall') {
    const sp = a.spot, e = w.edges[sp.key];
    if (guard || !e || e.kind !== 'wall') { r.work = null; r.ai = { state: 'wander', t: 1 }; return; }   // stocked altar / wall gone
    if (r.path.length) return;
    if (!a.started) {
      if (r.tx !== sp.out[0] || r.ty !== sp.out[1]) { r.ai = { state: 'wander', t: 1 }; return; }
      a.started = true; r.faceTo(sp.in[0] + 0.5, sp.in[1] + 0.5);
      r.startWork(LK.rint(R.gnawWall[0], R.gnawWall[1]), '', null, 'idle');
      if (!S.wallGnawWarned || S.simT - S.wallGnawWarned > 60) { S.wallGnawWarned = S.simT; LK.log(LK.t('log.ratGnawWall'), 'warn'); }
      return;
    }
    if (!r.work) {
      w.edgeOverride[sp.key] = 'window';                       // a hole in the wall: a window from now on
      w.rebuildWalls(); w.markDirty();
      LK.fx.push({ type: 'hit', x: sp.out[0] + 0.5, y: sp.out[1] + 0.5, t: 1, text: LK.t('label.ratHole') });
      LK.log(LK.t('log.ratMadeWindow'), 'bad');
      const win = (LK.storageWindows() || []).find(v => v.key === sp.key);
      if (win) ratSqueeze(r, win, 'in', () => ratInside(r)); else r.ai = { state: 'wander', t: 1 };
    }
    return;
  }
  if (a.state === 'sneak') {
    if (guard) { r.ai = { state: 'wander', t: 0 }; return; }
    if (!r.path.length) {
      if (w.room(r.tx, r.ty) !== 'S') { r.ai = { state: 'wander', t: 0 }; return; }
      r.ai = { state: 'nibble' };
      r.startWork(LK.rint(R.nibble[0], R.nibble[1]), '', null, 'idle');
    }
    return;
  }
  // ---- chewing on a dropped box (boxes.js): a little food (or textile) is destroyed every few seconds
  if (a.state === 'boxNibble') {
    const o = a.box, B = LK.BOX;
    if (guard || !o || !w.objects.includes(o) || !LK.boxEdible(o).length) { r.work = null; r.ai = { state: 'wander', t: 1 }; return; }
    if (r.path.length) return;
    if (!a.started) {
      if (rcheb(r.tx, r.ty, o.x, o.y) > 1) { r.ai = { state: 'wander', t: 1 }; return; }
      a.started = true; a.t = 0; a.biteT = B.ratBiteEvery; r.faceTo(o.x + 0.5, o.y + 0.5);
      if (!o.ratWarned) { o.ratWarned = true; LK.log(LK.t('log.ratBox'), 'warn'); }
    }
    a.t += dt; a.biteT -= dt;
    if (!r.work) r.startWork(99, '', null, 'idle');           // the chewing look
    if (a.biteT <= 0) {
      a.biteT = B.ratBiteEvery;
      const bit = LK.ratBiteBox(o);
      if (bit && bit.n > 0) LK.fx.push({ type: 'hit', x: o.x + 0.5, y: o.y + 0.5, t: 0.6, text: '-' + LK.fmt(bit.n) + ' ' + (bit.cat === 'stock' ? LK.ingName(bit.k) : LK.goodName(bit.k)) });
    }
    if (a.t >= a.dur) { r.work = null; r.ai = { state: 'wander', t: 2 }; }
    return;
  }
  // ---- gnawing the (empty) altar
  if (a.state === 'gnaw') {
    const o = a.altar;
    if (!o || !w.objects.includes(o) || o.stocked) { r.work = null; r.ai = { state: 'wander', t: 0 }; return; }
    if (r.path.length) return;
    if (!a.started) { a.started = true; r.faceTo(o.x + 0.5, o.y + 0.5); r.startWork(R.gnawTime, '', null, 'idle'); return; }
    if (!r.work) {
      LK.fx.push({ type: 'hit', x: o.x + 0.5, y: o.y + 0.5, t: 0.6, text: '-' + R.gnawDmg });
      if (!S.gnawWarned) { S.gnawWarned = true; LK.log(LK.t('log.altarGnawed'), 'warn'); }
      LK.damageObject(o, R.gnawDmg);
      r.ai = { state: 'wander', t: 2 };
    }
    return;
  }
  // ---- wandering
  if (r.path.length) return;
  a.t = (a.t || 0) - dt;
  if (a.t > 0) return;
  a.t = 1 + Math.random() * 3;                        // sniffing around between walks
  r.speedMul = R.wanderSpeed;
  const store = w.roomTiles('S'), hasFood = Object.entries(S.stock).some(([k, n]) => n >= 1 && LK.INGREDIENTS[k] && LK.INGREDIENTS[k].kind === 'food');
  const near = store.length && store.some(([x, y]) => LK.dist(x, y, r.tx, r.ty) < R.smellRange);
  // a dropped box with food in it (boxes.js): easier than the storage
  const box = !guard && LK.ratBoxTarget && LK.ratBoxTarget(r);
  if (box && Math.random() < LK.BOX.ratChance && (r.goAdjacent(box.x, box.y) || r.goTo(box.x, box.y))) {
    r.speedMul = R.sneakSpeed;
    r.ai = { state: 'boxNibble', box, dur: LK.rint(LK.BOX.ratStay[0], LK.BOX.ratStay[1]) };
    return;
  }
  if (!guard && near && hasFood && Math.random() < 0.6) {
    if (w.room(r.tx, r.ty) === 'S') { r.speedMul = R.sneakSpeed; ratInside(r); return; }   // already inside (e.g. after a chase)
    if (ratGoStorage(r)) return;                               // through a window - or it gnaws one
  }
  // an altar nobody stocked: the rats gnaw it
  if (!guard) {
    const alt = w.objsWithTag('ratAltar', true).find(o => !o.stocked && LK.dist(o.x, o.y, r.tx, r.ty) < 10);
    if (alt && Math.random() < R.gnawChance && r.goAdjacent(alt.x, alt.y)) { r.ai = { state: 'gnaw', altar: alt }; return; }
  }
  // a random walk; without a storage nearby he drifts towards it
  const target = store.length && !guard && Math.random() < 0.5 ? LK.pick(store) : null;
  for (let i = 0; i < 8; i++) {
    const d = LK.rint(R.wander[0], R.wander[1]), ang = Math.random() * Math.PI * 2;
    let x = Math.round(r.tx + Math.cos(ang) * d), y = Math.round(r.ty + Math.sin(ang) * d);
    if (target) { x = Math.round((x + target[0]) / 2); y = Math.round((y + target[1]) / 2); }
    if (w.inb(x, y) && w.walkable(x, y) && r.goTo(x, y)) return;
  }
};
// the guardian rat: one epic swing of the baseball bat (a little scene on real time, like the thrown cup),
// then the alarm and the rat is gone. Both freeze while it plays (c.frozen, see chars.js).
LK.WHACK = { windup: 1.1, swing: 0.28, hold: 0.9 };
LK.whacks = [];
function ratWhack(r, thief) {
  if (r.whack) return;
  r.path = []; thief.path = []; thief.work = null;
  r.frozen = true; thief.frozen = true;
  r.faceTo(thief.x, thief.y); thief.faceTo(r.x, r.y);
  r.ai = { state: 'whack' };
  r.whack = { t: 0, phase: 'windup', thief };
  r.say(LK.t('say.ratRush'), 1.6);
  thief.say(LK.t('say.thiefWhat'), 1.6);
  LK.fx.push({ type: 'crash', x: thief.x, y: thief.y, t: 1.0, text: '!', small: true });
  LK.whacks.push(r);
}
LK.whackStart = (r, thief) => ratWhack(r, thief);    // dev / screenshots
function whackImpact(r, thief) {
  const dmg = thief.maxHp * LK.RAT.batHit;
  if (!(thief.ko > 0)) { thief.hp -= dmg; thief.hurtT = 0.6; }
  thief.pose = 'hurt';
  LK.fx.push({ type: 'crash', x: thief.x, y: thief.y, t: 1.8, dur: 1.8, text: LK.t('label.bonk'), lift: 135 });   // above his head
  LK.fx.push({ type: 'ring', x: thief.x, y: thief.y, t: 0.45, dur: 0.45, h: 60 });
  LK.fx.push({ type: 'hit', x: thief.x, y: thief.y - 0.3, t: 1.4, text: '-' + Math.round(dmg), big: true });
  LK.fx.push({ type: 'dizzy', x: thief.x, y: thief.y, t: 2.6, follow: thief });
  if (LK.fxBurst) { LK.fxBurst(thief.x, thief.y, 70, 16, 'star'); LK.fxBurst(thief.x, thief.y, 50, 10, 'shard'); }
  LK.shake = Math.max(LK.shake || 0, 0.8);
  LK.log(LK.t(LK.isFeral && LK.isFeral(thief) ? 'log.ratBatGhoul' : 'log.ratBat', { thief: thief.name }), 'good');
}
// after the bat on a feral ghoul: run a few tiles away from him (not off the map - it comes back after the cooldown)
function ratRetreat(r, from) {
  const w = LK.state.world, R = LK.RAT;
  let ux = r.x - from.x, uy = r.y - from.y; const l = Math.hypot(ux, uy) || 1; ux /= l; uy /= l;
  r.speedMul = R.fleeSpeed; r.running = false;
  for (let d = R.retreat; d >= 2; d--) for (const turn of [0, 0.6, -0.6, 1.2, -1.2]) {
    const c = Math.cos(turn), sn = Math.sin(turn), x = Math.round(r.x + (ux * c - uy * sn) * d - 0.5), y = Math.round(r.y + (ux * sn + uy * c) * d - 0.5);
    if (w.inb(x, y) && w.walkable(x, y) && r.goTo(x, y)) { r.ai = { state: 'retreat' }; return; }
  }
  r.speedMul = R.wanderSpeed; r.ai = { state: 'wander', t: 1 };
}
// called every frame with real seconds from LK.updateEffects (fx.js)
LK.updateWhacks = function (dt) {
  if (!LK.whacks.length) return;
  const W = LK.WHACK;
  for (const r of LK.whacks) {
    const k = r.whack, th = k.thief;
    k.t += dt;
    if (k.phase === 'windup' && k.t >= W.windup) { k.phase = 'swing'; k.t = 0; }
    else if (k.phase === 'swing' && k.t >= W.swing) { k.phase = 'hold'; k.t = 0; whackImpact(r, th); }
    else if (k.phase === 'hold' && k.t >= W.hold) {
      k.done = true;
      r.frozen = false; th.frozen = false; th.pose = null; r.whack = null;
      if (th.hp <= 0 && !(th.ko > 0)) LK.knockOut(th, r);
      if (LK.isFeral && LK.isFeral(th)) {
        // a round: up to LK.RAT.ghoulHits swings, each at a different feral; then run and cool down
        const rd = r.batRound || (r.batRound = { hit: [], skip: [] });
        rd.hit.push(th.id);
        if (rd.hit.length < LK.RAT.ghoulHits && LK.feralBatTarget(r)) { r.ai = { state: 'wander', t: 0 }; r.say(LK.t('say.ratRush'), 1); }   // straight to the next one (ratAI)
        else { r.batRound = null; r.ghoulBatAt = LK.state.simT + LK.RAT.ghoulCooldown; ratRetreat(r, th); }   // hit and run, back after the cooldown
      }
      else { LK.thiefSpotted(th, r); flee(r); }        // a thief: the alarm, and the rat is gone
    }
  }
  LK.whacks = LK.whacks.filter(r => r.whack && !r.whack.done);
};
// bat angle / rat size for the drawing
LK.whackPose = function (r) {
  const k = r.whack, W = LK.WHACK;
  if (!k) return null;
  // angles: 0 = pointing forward (at the thief), -PI/2 = straight up, < -PI/2 = back over the shoulder
  if (k.phase === 'windup') { const p = Math.min(1, k.t / W.windup), e = 1 - Math.pow(1 - p, 3); return { ang: -0.9 - 1.5 * e + Math.sin(k.t * 45) * 0.07 * p, grow: 1 + 0.6 * e, trail: false }; }
  if (k.phase === 'swing') { const p = Math.min(1, k.t / W.swing); return { ang: -2.4 + 3.0 * p * p, grow: 1.6 - 0.15 * p, trail: true }; }
  return { ang: -2.0, grow: 1.45 - Math.min(0.45, k.t * 0.6), trail: false };   // bat on the shoulder
};

// rats come now and then; with a stocked altar there is always one around
LK.ratSpawner = function (dt) {
  const S = LK.state;
  const rats = S.chars.filter(c => c.kind === 'rat').length;
  if (S.nextRat == null) S.nextRat = S.simT + LK.rint(LK.RAT.spawnEvery[0], LK.RAT.spawnEvery[1]);
  if (rats >= LK.RAT.max) return;
  if (S.simT >= S.nextRat || (LK.altarActive() && !LK.protectorRat())) {
    LK.spawnRat();
    S.nextRat = S.simT + LK.rint(LK.RAT.spawnEvery[0], LK.RAT.spawnEvery[1]);
  }
};

// guests who see the altar don't like it (each guest once)
LK.altarWatch = function () {
  const S = LK.state, w = S.world, altars = LK.ratAltars();
  if (!altars.length) return;
  for (const c of S.chars) {
    if (c.kind !== 'client' || c.sawAltar || !c.active || c.inTent) continue;
    const o = altars.find(o => LK.dist(o.x + 0.5, o.y + 0.5, c.x, c.y) <= LK.RAT.seeRange && (w.room(o.x, o.y) === w.room(c.tx, c.ty) || rcheb(o.x, o.y, c.tx, c.ty) <= 1));
    if (!o) continue;
    c.sawAltar = true;
    c.mood -= LK.RAT.seenMood;
    S.rep = LK.clamp(S.rep - LK.RAT.seenRep, 0, 100);
    c.say(LK.t('say.sawAltar'), 2.5);
    LK.log(LK.t('log.sawAltar', { name: c.name, rep: LK.RAT.seenRep }), 'bad');
  }
};
// the owner puts a bottle of orzechówka on the altar (E next to it); returns true if E was used for that
LK.stockAltar = function (p, target) {      // target: a given altar (item menu), else the one next to p
  const S = LK.state, o = target || LK.ratAltars().find(o => rcheb(o.x, o.y, p.tx, p.ty) <= 1);
  if (!o) return false;
  if (o.stocked) { p.say(LK.t('say.altarFull'), 1.5); return true; }
  if ((S.stock.orzechowka || 0) < 1) { p.say(LK.t('say.altarNoBottle'), 2); LK.log(LK.t('log.altarNoBottle'), 'warn'); return true; }
  S.stock.orzechowka = Math.round((S.stock.orzechowka - 1) * 10) / 10; if (S.stock.orzechowka <= 1e-6) delete S.stock.orzechowka;
  o.stocked = true;
  p.say(LK.t('say.altarStocked'), 2);
  LK.log(LK.t('log.altarStocked'), 'good');
  return true;
};
// every morning the rat has drunk it
LK.ratNewDay = function () {
  const alts = LK.ratAltars();
  if (!alts.length) return;
  const was = alts.some(o => o.stocked);
  for (const o of alts) o.stocked = false;
  LK.log(LK.t(was ? 'log.altarEmptied' : 'log.altarEmpty'), 'warn');
};

// ---------------- drawing (no rat graphics in the packs: drawn here) ----------------
// sx,sy = feet on screen; opt.idol = the golden statue on the altar
LK.drawRat = function (ctx, c, sx, sy, z, opt) {
  opt = opt || {};
  const pose = c && LK.whackPose(c), dead = !!opt.dead;
  const s = z * (opt.scale || 1) * (pose ? pose.grow : 1), t = c ? c.animT || 0 : 0, moving = c && !dead && (c.path.length > 0);
  const fast = c && c.speedMul > 1.5, f = (c && c.flip) || opt.flip ? -1 : 1;
  const body = opt.idol ? '#c9a14a' : dead ? '#5e534b' : '#6e5d50', dark = opt.idol ? '#8a6a26' : '#4b3e35', pink = opt.idol ? '#e0c070' : '#d89a9a';
  const bob = moving ? Math.sin(t * (fast ? 40 : 18)) * 1.5 * s : 0;
  ctx.save();
  if (dead) { ctx.translate(sx, sy - 17 * s); ctx.scale(f, -1); }   // on its back, legs up
  else { ctx.translate(sx, sy - bob); ctx.scale(f, 1); }
  // tail
  ctx.strokeStyle = pink; ctx.lineWidth = 2 * s; ctx.lineCap = 'round';
  ctx.beginPath(); ctx.moveTo(-12 * s, -6 * s);
  const wig = Math.sin(t * (moving ? 14 : 3)) * 4 * s;
  ctx.bezierCurveTo(-22 * s, -4 * s + wig, -26 * s, -12 * s - wig, -32 * s, -8 * s + wig);
  ctx.stroke();
  // legs
  ctx.strokeStyle = dark; ctx.lineWidth = 2.2 * s;
  const step = moving ? Math.sin(t * (fast ? 40 : 18)) * 3 * s : 0;
  for (const [lx, ph] of [[-7, 1], [6, -1]]) { ctx.beginPath(); ctx.moveTo(lx * s, -4 * s); ctx.lineTo(lx * s + step * ph, 0); ctx.stroke(); }
  // body + head
  ctx.fillStyle = body;
  ctx.beginPath(); ctx.ellipse(-2 * s, -8 * s, 13 * s, 7.5 * s, 0, 0, Math.PI * 2); ctx.fill();
  ctx.beginPath(); ctx.ellipse(11 * s, -10 * s, 7 * s, 5.5 * s, -0.25, 0, Math.PI * 2); ctx.fill();
  ctx.beginPath(); ctx.moveTo(15 * s, -12 * s); ctx.lineTo(22 * s, -8 * s); ctx.lineTo(15 * s, -7 * s); ctx.fill();   // snout
  ctx.fillStyle = pink;
  ctx.beginPath(); ctx.arc(22 * s, -8.5 * s, 1.6 * s, 0, Math.PI * 2); ctx.fill();                                       // nose
  ctx.beginPath(); ctx.ellipse(8 * s, -16 * s, 3.2 * s, 4 * s, -0.3, 0, Math.PI * 2); ctx.fill();                       // ear
  ctx.fillStyle = opt.idol ? '#5a3a00' : '#111';
  if (dead) {                                                                                                           // X eye
    ctx.strokeStyle = '#111'; ctx.lineWidth = 1.2 * s;
    ctx.beginPath(); ctx.moveTo(12.5 * s, -13 * s); ctx.lineTo(15.5 * s, -10 * s); ctx.moveTo(15.5 * s, -13 * s); ctx.lineTo(12.5 * s, -10 * s); ctx.stroke();
  } else { ctx.beginPath(); ctx.arc(14 * s, -11.5 * s, 1.3 * s, 0, Math.PI * 2); ctx.fill(); }                          // eye
  // the baseball bat (with a motion trail during the swing)
  if (pose || (c && c.batT > 0)) {
    const ang = pose ? pose.ang : -2.2 + (1 - c.batT / 0.6) * 2.6;
    const bat = (a, alpha) => {
      ctx.save(); ctx.translate(10 * s, -12 * s); ctx.rotate(a); ctx.globalAlpha = alpha;
      ctx.fillStyle = '#9a6a3a'; ctx.strokeStyle = '#4a2a10'; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(0, -1.6 * s); ctx.lineTo(30 * s, -4 * s); ctx.lineTo(31 * s, 0); ctx.lineTo(30 * s, 4 * s); ctx.lineTo(0, 1.6 * s); ctx.closePath(); ctx.fill(); ctx.stroke();
      ctx.restore();
    };
    if (pose && pose.trail) for (let i = 4; i >= 1; i--) bat(ang - i * 0.32, 0.12 * (5 - i));
    bat(ang, 1);
  }
  ctx.restore();
};
// a dead rat on the ground (decal 'deadRat'): on its back, with a small shadow
LK.drawDeadRat = function (ctx, d, sx, sy, z) {
  ctx.fillStyle = 'rgba(0,0,0,0.28)';
  ctx.beginPath(); ctx.ellipse(sx - 2 * z, sy - 1 * z, 18 * z, 5 * z, 0, 0, Math.PI * 2); ctx.fill();
  LK.drawRat(ctx, null, sx, sy, z, { dead: true, flip: d.flip });
};
// the altar's decoration on top of its stone: the golden rat idol and, when stocked, a bottle
LK.drawAltarDecor = function (ctx, o, sx, sy, z) {
  LK.drawRat(ctx, null, sx - 4 * z, sy - 34 * z, z, { idol: true, scale: 0.9 });
  if (o.stocked) {
    ctx.fillStyle = '#7a4a1a'; ctx.strokeStyle = '#2a1a08'; ctx.lineWidth = 1;
    ctx.fillRect(sx + 14 * z, sy - 52 * z, 6 * z, 14 * z); ctx.strokeRect(sx + 14 * z, sy - 52 * z, 6 * z, 14 * z);
    ctx.fillRect(sx + 15.5 * z, sy - 57 * z, 3 * z, 5 * z);
    ctx.fillStyle = 'rgba(255,200,90,0.25)';
    ctx.beginPath(); ctx.ellipse(sx, sy - 40 * z, 26 * z, 16 * z, 0, 0, Math.PI * 2); ctx.fill();   // a faint glow
  }
};
