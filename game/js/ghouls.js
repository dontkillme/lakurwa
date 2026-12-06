// La Kurwa - ghouls: travellers that come in groups of 2-3, not often.
// Regular ghouls are ordinary guests who tip better (Kenney's zombie sheet). Feral ghouls look and walk the same (their
// sheet differs only by orange-red instead of yellow eyes - tools/make_zombie_feral.py), come in and sit down like guests, then snap and
// attack everybody: guests take more damage than staff, and every hit on a guest costs the bar reputation.
// ROAMING ghouls (LK.ROAMER, at most 3 on the map): lone ferals that wander the land outside (not the road), go for
// anybody who comes close, now and then wander into the bar and hunt there, and leave after a day or two. Security and
// the altar's protector rat only go for a roamer while it is inside the bar (LK.ghoulInBar); hits outside the bar cost
// no reputation.
'use strict';

LK.GHOUL = {
  firstAt: 1440 + 19 * 60,   // the first group: day 2 at 19:00 (game minutes; fixed - no dice before it)
  every: [2160, 5040],       // then one group every 1.5-3.5 game days
  size: [2, 3],              // ghouls per group
  feralChance: 0.3,          // the whole group is feral
  mixedChance: 0.15,         // one feral hides among regular ghouls (else: all regular)
  str: [4, 8], sta: [5, 9],  // both kinds alike - the stats don't give them away
  fighting: [5, 25], feralFighting: [30, 50],
  snapDelay: [1, 3],         // feral: seconds in the bar before he snaps ...
  snapLate: [90, 150],       // ... or this long after showing up, wherever he is
  earlyChance: 0.35,         // a feral who doesn't wait for the bar: snaps on the way at someone outside ...
  earlyRange: 4,             // ... this close (tiles)
  huntRange: 12,             // tiles: whom a feral goes for
  giveUp: 20,                // s with nobody to attack -> he leaves
  clientDmg: 1.8,            // a feral's damage × this against guests (staff and the owner: normal)
  repHit: 0.8,               // reputation lost for every hit on a guest
  repKO: 2,                  // ... and for every guest knocked out
  tip: [0.12, 0.25],         // a regular ghoul tips this share of the price when he likes it ...
  tipMeh: 0.05               // ... and this when he doesn't
};
LK.ROAMER = {
  max: 3,                    // roaming ghouls on the map at the same time
  firstAt: 1440 + 22 * 60,   // the first one: day 2 at 22:00 (game minutes)
  every: [240, 720],         // then a try every 4-12 game hours (only while fewer than max roam)
  life: [1080, 2880],        // game minutes on the map (18-48 h), then he leaves by an exit
  aggro: 4,                  // tiles: outside the bar he goes for whoever comes this close
  barChance: 0.03,           // per wandering decision outside: into the bar
  barStay: [20, 45],         // s prowling inside before going out again (when nobody is to hit)
  radius: 14,                // tiles: how far one wandering step goes
  fighting: [30, 50]
};
LK.isGhoul = c => !!(c && c.ghoul);
LK.isRoamer = c => !!(c && c.roamer);
// security and the protector rat deal with a roaming ghoul only inside the bar (group ferals: anywhere near)
LK.ghoulInBar = c => !LK.isRoamer(c) || LK.state.world.isBar(c.tx, c.ty);
// a fighter c should let go of t: a roamer that left the bar and is not attacking c himself
LK.roamerOutOfBounds = (c, t) => LK.isRoamer(t) && !LK.state.world.isBar(t.tx, t.ty) && t.hostile !== c && !(t.feral && t.feral.toBar);
LK.isFeral = c => !!(c && c.ghoul === 'feral');
LK.feralOn = c => LK.isFeral(c) && !!c.feral && !!c.feral.on && !c.feral.done;   // snapped and still hunting (done = beaten / bored, leaving)

// ---------- spawning ----------
// a group walks in at an entry point (roads: world.js); mix: 'regular' | 'feral' | 'mixed' (default rolled from LK.GHOUL);
// forceStop (dev / tests): they come into the bar for sure
LK.spawnGhouls = function (n, mix, forceStop) {
  const S = LK.state, w = S.world, G = LK.GHOUL;
  n = n || LK.rint(G.size[0], G.size[1]);
  if (!mix) { const r = Math.random(); mix = r < G.feralChance ? 'feral' : r < G.feralChance + G.mixedChance ? 'mixed' : 'regular'; }
  const feralIdx = mix === 'mixed' ? LK.rint(0, n - 1) : -1;
  const gate = LK.entryGate(), exit = LK.passExit(gate);           // the whole group: same way in, same way out
  const ent = w.entrances()[0];
  // ferals are drawn to the bar; regular ghouls stop by like any traveller
  const stop = !!ent && w.objsWithTag('counter', true).length > 0 && (forceStop || mix !== 'regular' || Math.random() < LK.stopChance().total);
  const group = [];
  for (let i = 0; i < n; i++) {
    const feral = mix === 'feral' || i === feralIdx;
    const female = Math.random() < 0.4;
    const c = new LK.Char('client', { female, sheet: 'ghoul' + (female ? 'Female' : 'Male') + (feral ? 'Feral' : ''), hue: 0, x: gate.x, y: gate.y,
      str: LK.rint(G.str[0], G.str[1]), sta: LK.rint(G.sta[0], G.sta[1]),
      skills: { fighting: feral ? LK.rint(G.feralFighting[0], G.feralFighting[1]) : LK.rint(G.fighting[0], G.fighting[1]) } });
    LK.clientBasics(c);
    if (group.length) { c.rounds = group[0].rounds; c.longStay = group[0].longStay; }   // they came together, they leave together
    c.ghoul = feral ? 'feral' : 'regular';
    if (feral) c.feral = { on: false, snapAt: S.simT + LK.rint(G.snapLate[0], G.snapLate[1]), early: Math.random() < G.earlyChance };
    LK.placeAtGate(c, gate, i);                                // spread out around the entry, road first
    LK.setExit(c, exit);
    if (stop && c.goRoad(ent.inside[0], ent.inside[1])) c.ai = { state: 'toBar' };
    else { c.goExit(); c.ai = { state: 'travel' }; }
    S.chars.push(c); group.push(c);
  }
  // the same words for both kinds - the log doesn't give them away either
  LK.log(LK.t(stop ? 'log.ghoulsComing' : 'log.ghoulsPassing', { n }), stop ? 'warn' : undefined);
  return group;
};
// called by LK.spawner (so the tests' noSpawn switches it off too)
LK.ghoulSpawner = function () {
  const S = LK.state, G = LK.GHOUL;
  if (S.nextGhouls == null) S.nextGhouls = Math.max(G.firstAt, S.time + 720);   // new game / old save
  if (S.time < S.nextGhouls || LK.intro) return;
  let clients = 0; for (const c of S.chars) if (c.kind === 'client') clients++;
  if (clients > 24) { S.nextGhouls = S.time + 60; return; }                       // a full road: a bit later
  LK.spawnGhouls();
  S.nextGhouls = S.time + LK.rint(G.every[0], G.every[1]);
};

// ---------- roaming ghouls ----------
LK.roamers = () => LK.state.chars.filter(c => c.roamer && c.kind !== 'gone');
// a lone feral at an entry point who leaves the road at once to roam; null when max already roam
LK.spawnRoamer = function () {
  const S = LK.state, R = LK.ROAMER, G = LK.GHOUL;
  if (LK.roamers().length >= R.max) return null;
  const gate = LK.entryGate(), female = Math.random() < 0.4;
  const c = new LK.Char('client', { female, sheet: 'ghoul' + (female ? 'Female' : 'Male') + 'Feral', hue: 0, x: gate.x, y: gate.y,
    str: LK.rint(G.str[0], G.str[1]), sta: LK.rint(G.sta[0], G.sta[1]), skills: { fighting: LK.rint(R.fighting[0], R.fighting[1]) } });
  LK.clientBasics(c);
  c.ghoul = 'feral'; c.roamer = true;
  c.feral = { on: true, roam: true, idleT: 0, lookT: 0.5 };
  c.visited = true; c.recorded = true;                           // never counts for the reputation as a guest
  c.roamUntil = S.time + LK.rint(R.life[0], R.life[1]);
  LK.placeAtGate(c, gate, 0);
  LK.setExit(c, LK.passExit(gate));
  c.ai = { state: 'feral' };
  S.chars.push(c);
  LK.log(LK.t('log.roamerSeen'), 'warn');
  return c;
};
// called by LK.spawner (noSpawn in the tests switches it off)
LK.roamerSpawner = function () {
  const S = LK.state, R = LK.ROAMER;
  if (S.nextRoamer == null) S.nextRoamer = Math.max(R.firstAt, S.time + 720);
  if (S.time < S.nextRoamer || LK.intro) return;
  LK.spawnRoamer();
  S.nextRoamer = S.time + LK.rint(R.every[0], R.every[1]);
};
// a random walkable tile outside the bar within R.radius of c (null: none)
// (a few random tries instead of scanning every outside tile of the map)
function roamSpot(c) {
  const w = LK.state.world, R = LK.ROAMER;
  for (let i = 0; i < 24; i++) {
    const x = c.tx + LK.rint(-R.radius, R.radius), y = c.ty + LK.rint(-R.radius, R.radius);
    if (w.inb(x, y) && w.room(x, y) === '.' && w.walkable(x, y) && !w.objAt(x, y)) return [x, y];
  }
  return null;
}
// runs from LK.feralAI for roamers; false = the ordinary guest AI goes on (leaving)
LK.roamerAI = function (c, dt) {
  const S = LK.state, w = S.world, R = LK.ROAMER, F = c.feral;
  if (c.frozen) return true;                                   // in the rat's bat scene (rats.js)
  if (F.done) return false;
  if (c.ai.state === 'toExit') { F.done = true; c.hostile = null; return false; }   // knocked out and woke up: leaves
  const inBar = w.isBar(c.tx, c.ty);
  if (inBar) F.toBar = false;                                  // arrived (security intercepts on the way: guards.js)
  if (inBar && !F.inBar) { F.inBar = true; F.barUntil = S.simT + LK.rint(R.barStay[0], R.barStay[1]); LK.log(LK.t('log.roamerIn', { name: c.name }), 'bad'); }
  if (!inBar) F.inBar = false;
  if (S.time > c.roamUntil && !c.hostile) { F.done = true; LK.clientLeave(c); return true; }   // time to move on
  const t = c.hostile;
  if (t && t.active && t.kind !== 'gone' && !t.inTent && (inBar || LK.dist(t.x, t.y, c.x, c.y) <= R.aggro * 2.5)) {   // outside: gives up a chase that runs away
    F.idleT = 0;
    LK.fightStep(c, dt);
    if (c.attackCd > 0) F.attacked = true;
    if (!c.hostile && t.active) (F.skip || (F.skip = {}))[t.id] = S.simT + 5;
    return true;
  }
  c.hostile = null;
  F.lookT -= dt;
  if (F.lookT <= 0) {
    F.lookT = 0.5;
    const n = LK.feralTarget(c, inBar ? LK.GHOUL.huntRange : R.aggro);
    if (n) { c.hostile = n; F.idleT = 0; if (!inBar) F.toBar = false; if (Math.random() < 0.4) c.say(LK.t('say.feralGrowl'), 1.2); return true; }   // (off to somebody: no longer heading in)
  }
  // nobody to hit: wander
  if (!c.path.length && Math.random() < dt * 0.5) {
    const ent = w.entrances()[0];
    if (inBar) {
      if (S.simT > F.barUntil && ent) c.goTo(ent.outside[0], ent.outside[1]);   // out again
      else { const p = w.randomFree('B', (x, y) => w.walkable(x, y)); if (p) c.goTo(p[0], p[1]); }
    } else if (ent && Math.random() < R.barChance) { if (c.goTo(ent.inside[0], ent.inside[1])) F.toBar = true; }
    else { F.toBar = false; const p = roamSpot(c); if (p) c.goTo(p[0], p[1]); }
  }
  return true;
};

// ---------- feral ghouls ----------
// whom a feral goes for: the nearest active person within huntRange - guests, staff, the owner, merchants,
// the prophet; never another feral, the Order, rats, or someone in a tent / away
LK.feralTarget = function (c, range) {
  const S = LK.state, G = LK.GHOUL, F = c.feral || {};
  let best = null, bd = range || G.huntRange;
  for (const o of S.chars) {
    if (o === c || !o.active || o.invulnerable || o.inTent || LK.isFeral(o)) continue;
    if (o.kind !== 'client' && o.kind !== 'employee' && o.kind !== 'player' && o.kind !== 'merchant' && o.kind !== 'prophet') continue;
    if (F.skip && F.skip[o.id] > S.simT) continue;              // could not get to him a moment ago
    const d = LK.dist(o.x, o.y, c.x, c.y);
    if (d < bd) { bd = d; best = o; }
  }
  return best;
};
// he snaps: no more pretending (first = whom he goes for first, e.g. the one who hit him)
LK.feralSnap = function (c, first) {
  const S = LK.state, F = c.feral || (c.feral = {});
  if (F.on) return;
  F.on = true; F.idleT = 0; F.lookT = 0.5;
  if (c.order) { const o = c.order; c.order = null; LK.failOrder(o); }
  LK.releaseSeat(c);
  c.visited = true; c.recorded = true;                         // his mood never counts for the reputation
  c.dodge = null; c.work = null;
  c.say(LK.t('say.feralSnap'), 2.5);
  LK.log(LK.t('log.feralSnap', { name: c.name }), 'bad');
  const t = first && first.active ? first : LK.feralTarget(c);
  if (t) c.hostile = t;
  LK.fightStarted(c);                                          // counts as a fight of the day
  c.ai = { state: 'feral' };                                   // shown as "hunting"
  // the guests around are scared stiff
  for (const o of S.chars) if (o.kind === 'client' && o !== c && !LK.isFeral(o) && LK.dist(o.x, o.y, c.x, c.y) < 6) o.mood -= 10;
};
// runs first in LK.clientAI for feral ghouls; false = the ordinary guest AI goes on
LK.feralAI = function (c, dt) {
  const S = LK.state, w = S.world, G = LK.GHOUL;
  const F = c.feral || (c.feral = { on: false, snapAt: S.simT + G.snapLate[0] });
  if (c.roamer) return LK.roamerAI(c, dt);
  if (!F.on) {
    if (F.hold) return false;                                  // dev / screenshots: keeps pretending until LK.feralSnap
    // passing for a guest: once inside the bar he snaps within seconds
    if (c.visited && !F.inBar) { F.inBar = true; F.snapAt = Math.min(F.snapAt, S.simT + G.snapDelay[0] + Math.random() * (G.snapDelay[1] - G.snapDelay[0])); }
    if (S.simT >= F.snapAt && LK.feralTarget(c)) { LK.feralSnap(c); return true; }
    // an impatient one goes for somebody outside the bar on the way in
    if (F.early && !c.visited && (F.lookT = (F.lookT || 0) - dt) <= 0) {
      F.lookT = 0.5;
      const o = LK.feralTarget(c);
      if (o && !w.isBar(o.tx, o.ty) && LK.dist(o.x, o.y, c.x, c.y) <= G.earlyRange) { LK.feralSnap(c, o); return true; }
    }
    return false;
  }
  if (c.frozen) return true;                                   // in the rat's bat scene (rats.js)
  if (F.done) return false;                                    // beaten or bored: he leaves like any guest
  if (c.ai.state === 'toExit') { F.done = true; c.hostile = null; return false; }   // knocked out and woke up (LK.onWake)
  const t = c.hostile;
  if (t && t.active && t.kind !== 'gone' && !t.inTent) {
    F.idleT = 0;
    LK.fightStep(c, dt);
    if (c.attackCd > 0) F.attacked = true;                     // he has swung at somebody: the altar rat may come (rats.js)
    if (!c.hostile && t.active) (F.skip || (F.skip = {}))[t.id] = S.simT + 5;   // no way to him: someone else for now
    return true;
  }
  c.hostile = null;
  F.lookT -= dt;
  if (F.lookT <= 0) {
    F.lookT = 0.5;
    const n = LK.feralTarget(c);
    if (n) { c.hostile = n; F.idleT = 0; if (Math.random() < 0.3) c.say(LK.t('say.feralGrowl'), 1.2); return true; }
  }
  F.idleT = (F.idleT || 0) + dt;
  if (F.idleT > G.giveUp) { F.done = true; c.say(LK.t('say.feralGrowl'), 1.5); LK.clientLeave(c); return true; }
  // nobody in reach: prowl through the bar
  if (!c.path.length && Math.random() < dt * 0.6) {
    const p = w.randomFree('B', (x, y) => w.walkable(x, y));
    if (p) c.goTo(p[0], p[1]);
  }
  return true;
};

// the altar's protector rat (rats.js) goes for the nearest feral who has started attacking people
// (not one it already hit in this round, nor one it could not get to: r.batRound.hit / skip)
LK.feralBatTarget = function (r) {
  const hit = r.batRound ? r.batRound.hit.concat(r.batRound.skip || []) : null;
  let best = null, bd = 1e9;
  for (const c of LK.state.chars) {
    if (!LK.feralOn(c) || !c.active || !c.feral.attacked || c.frozen || !LK.ghoulInBar(c) || (hit && hit.includes(c.id))) continue;
    const d = LK.dist(c.x, c.y, r.x, r.y);
    if (d < bd) { bd = d; best = c; }
  }
  return best;
};

// ---------- hooks (chars.js attack, ai.js LK.onHit / deliver, main.js LK.onKO) ----------
// damage factor: a snapped feral hits guests harder, staff and the owner normally
LK.ghoulDmg = (a, t) => (LK.feralOn(a) && t.kind === 'client' && !LK.isFeral(t) ? LK.GHOUL.clientDmg : 1);
LK.ghoulOnHit = function (a, t) {
  const S = LK.state;
  if (LK.isFeral(t) && !LK.feralOn(t) && t.active) LK.feralSnap(t, a);   // poke a feral and find out
  if (!LK.feralOn(a) || t.kind !== 'client' || LK.isFeral(t)) return;
  if (a.roamer && !S.world.isBar(t.tx, t.ty)) return;          // a roamer out on the land: not your bar's fault
  // a guest attacked in your bar: the word gets around
  S.rep = LK.clamp(S.rep - LK.GHOUL.repHit, 0, 100);
  t.mood = Math.min(t.mood, 20);
  if (!a.feral.logged) { a.feral.logged = true; LK.log(LK.t('log.feralGuests', { name: a.name }), 'bad'); }
};
LK.ghoulOnKO = function (c, by) {
  if (LK.feralOn(by) && c.kind === 'client' && !LK.isFeral(c) && !(by.roamer && !LK.state.world.isBar(c.tx, c.ty))) LK.state.rep = LK.clamp(LK.state.rep - LK.GHOUL.repKO, 0, 100);
};
// a regular ghoul's tip when served (on top of the bartender's tips); returns the amount
LK.ghoulTip = function (c, r) {
  if (!c || c.ghoul !== 'regular') return 0;
  const S = LK.state, G = LK.GHOUL;
  const like = LK.prefScore(c.prefs, r) * 18 + 6 + LK.clamp((c.budget - r.price / LK.fairPrice(r)) * 18, -25, 12);
  const share = like > 0 ? G.tip[0] + Math.random() * (G.tip[1] - G.tip[0]) : G.tipMeh;
  const tip = Math.round(r.price * share * 10) / 10;
  if (tip < 0.5) return 0;
  S.money += tip; S.today.income += tip; S.today.tips = (S.today.tips || 0) + tip;
  return tip;
};
