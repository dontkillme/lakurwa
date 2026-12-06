// La Kurwa - security modes (Staff window → mode; c.guardMode, saved):
//   'bar'    bar protection (default): LK.securityAI (ai.js) - fights, thieves, rats, troublemakers, the post / the
//            entrance; also intercepts a roaming ghoul on its way into the bar (LK.ghoulHeadingIn)
//   'follow' follow owner: stays near the owner; attacks only whoever attacks the owner (ghouls and anyone else)
//   'stay'   stay ground: stands at his post (or where he was when the mode was set) and deals with ghouls, brawlers
//            and known thieves up to LK.GUARD.stayRange tiles around it
//   'road'   road protection: patrols the road near the bar and attacks any ghoul (snapped feral / roaming) within
//            LK.GUARD.roadRange tiles; road guards walk together in groups of at most LK.GUARD.groupMax
// A guard never chases far out of his area (LK.guardLeash) unless the target is attacking him.
'use strict';

LK.GUARD = {
  stayRange: 5,       // tiles around the post ('stay')
  roadRange: 5,       // tiles around him ('road')
  followGap: 2.5,     // tiles: he catches up with the owner when further away ('follow')
  followRange: 6,     // tiles: attackers of the owner this close to the owner
  leash: 8,           // tiles: he lets go of a target this far out of his area (unless it attacks him)
  groupMax: 3,        // road guards walking together
  roadSpan: 25,       // tiles: the stretch of road around the bar entrance he patrols
  patrolMin: 8,       // tiles: the next patrol point is at least this far
  intercept: 10,      // tiles from the entrance: bar guards go for a roaming ghoul heading in
  waitMax: 6, walkOn: 12   // s: a road leader waits this long for the others, then walks on for this long
};
LK.GUARD_MODES = ['bar', 'follow', 'stay', 'road'];
LK.guardMode = c => (c && LK.GUARD_MODES.includes(c.guardMode)) ? c.guardMode : 'bar';
const gdist = (a, b) => LK.dist(a.x, a.y, b.x, b.y);
const isGhoulThreat = o => o.active && LK.feralOn && LK.feralOn(o);
// a roaming ghoul walking into the bar (ghouls.js sets feral.toBar), near the entrance: bar guards intercept it
LK.ghoulHeadingIn = function (o) {
  if (!o || !o.roamer || !o.active || !o.feral || !o.feral.toBar) return false;
  const ent = LK.state.world.entrances()[0];
  return !!ent && LK.dist(o.x, o.y, ent.outside[0] + 0.5, ent.outside[1] + 0.5) <= LK.GUARD.intercept;
};
LK.setGuardMode = function (c, mode) {
  if (!c || !LK.GUARD_MODES.includes(mode)) return false;
  if (LK.guardMode(c) === 'stay' && mode !== 'stay' && c.guardPostAuto) { c.guardPost = null; c.guardPostAuto = false; }   // the spot "stay" made up is not his bar post
  c.guardMode = mode;
  // stays where he is (📍 moves it) - unless he is away on a trip: then where he stands when he is back (LK.guardAI)
  if (mode === 'stay' && !c.guardPost && !c.trip && !c.away) { c.guardPost = { x: c.tx, y: c.ty }; c.guardPostAuto = true; }
  c.hostile = null; c.path = []; c.speedMul = 1; LK.dropJob(c);
  return true;
};
// the post of a 'stay' guard
const postOf = c => c.guardPost || { x: c.tx, y: c.ty };
const postPt = c => { const p = postOf(c); return { x: p.x + 0.5, y: p.y + 0.5 }; };

// whom guard c should go for in his mode (not 'bar' - that is LK.securityAI); null = nobody
LK.guardThreat = function (c) {
  const S = LK.state, G = LK.GUARD, mode = LK.guardMode(c);
  let best = null, bd = 1e9;
  const consider = (o, d) => { if (d < bd) { bd = d; best = o; } };
  for (const o of S.chars) {
    if (o === c || !o.active || o.kind === 'gone' || o.invulnerable || o.inTent || o.isStaff && o.isStaff() || o.kind === 'player') continue;
    if (mode === 'follow') {
      const p = S.player;
      if (p && o.hostile === p && gdist(o, p) <= G.followRange) consider(o, gdist(o, c));
    } else if (mode === 'stay') {
      const d = gdist(o, postPt(c));
      const brawler = o.kind === 'client' && o.hostile && !(S.ring && S.ring.ids.includes(o.id)) && !isGhoulThreat(o.hostile);   // not the ring's fighters, not a guest defending himself from a ghoul
      if (d <= G.stayRange && (isGhoulThreat(o) || brawler || (LK.knownThief && LK.knownThief(o)))) consider(o, d);
    } else if (mode === 'road') {
      const d = gdist(o, c);
      if (d <= G.roadRange && isGhoulThreat(o)) consider(o, d);
    }
  }
  return best;
};
// true = guard c lets go of his target t (it left his area and is not attacking him)
LK.guardLeash = function (c, t) {
  if (!t || t.hostile === c) return false;
  const G = LK.GUARD, mode = LK.guardMode(c);
  if (mode === 'bar') return LK.roamerOutOfBounds ? LK.roamerOutOfBounds(c, t) : false;
  if (mode === 'follow') return !LK.state.player || gdist(t, LK.state.player) > G.leash;
  if (mode === 'stay') return gdist(t, postPt(c)) > G.stayRange + 3;
  if (mode === 'road') {
    const ent = LK.state.world.entrances()[0];
    return gdist(t, c) > G.leash || (!!ent && LK.dist(t.x, t.y, ent.outside[0] + 0.5, ent.outside[1] + 0.5) > G.roadSpan + G.leash);   // not beyond the stretch he patrols
  }
  return false;
};
// road guards in groups of at most groupMax (by id): { leader, members }
LK.roadGroup = function (c) {
  const all = LK.state.chars.filter(o => o.kind === 'employee' && o.task === 'security' && LK.guardMode(o) === 'road' && o.active && !o.trip)
    .sort((a, b) => a.id - b.id);
  const i = all.indexOf(c);
  if (i < 0) return { leader: c, members: [c] };
  const g = Math.floor(i / LK.GUARD.groupMax), members = all.slice(g * LK.GUARD.groupMax, g * LK.GUARD.groupMax + LK.GUARD.groupMax);
  return { leader: members[0], members };
};
// the road tiles near the bar entrance he patrols (cached per world)
function patrolTiles() {
  const w = LK.state.world, ent = w.entrances()[0];
  if (w._patrol && w._patrolFor === w.road) return w._patrol;
  const cx = ent ? ent.outside[0] : w.W / 2, cy = ent ? ent.outside[1] : w.H / 2, out = [];
  for (let y = 0; y < w.H; y++) for (let x = 0; x < w.W; x++) if (w.isRoad(x, y) && w.walkable(x, y) && LK.dist(x, y, cx, cy) <= LK.GUARD.roadSpan) out.push([x, y]);
  w._patrol = out; w._patrolFor = w.road;
  return out;
}
LK.roadPatrolTiles = patrolTiles;

// road protection: the group's leader walks from one road tile near the bar to another at a calm pace and stops
// while someone is behind; the others keep to free tiles right next to him
function roadPatrol(c) {
  const S = LK.state, w = S.world, G = LK.GUARD, grp = LK.roadGroup(c), lead = grp.leader;
  if (lead !== c) {
    c.speedMul = 1;
    const end = c.path.length ? c.path[c.path.length - 1] : [c.tx, c.ty];
    if (gdist(c, lead) <= 1.9 && !c.path.length) return true;
    if (c.path.length && Math.max(Math.abs(end[0] - lead.tx), Math.abs(end[1] - lead.ty)) <= 1) return true;   // already heading next to him
    const taken = new Set(grp.members.filter(o => o !== c).map(o => { const e = o.path.length ? o.path[o.path.length - 1] : [o.tx, o.ty]; return e[0] + ',' + e[1]; }));
    c.goWhere((x, y) => Math.max(Math.abs(x - lead.tx), Math.abs(y - lead.ty)) === 1 && w.walkable(x, y) && !taken.has(x + ',' + y), lead.tx, lead.ty);
    return true;
  }
  // wait for the others - those who walk with him (not one who fights, heals, drags somebody…), and not for ever:
  // after LK.GUARD.waitMax s he walks on for a while (somebody shut in or held up must not stop the patrol)
  const behind = grp.members.some(o => o !== c && !o.job && !o.hostile && !o.work && gdist(o, c) > 3);
  c.waitT = behind ? (c.waitT || 0) + 0.4 : 0;
  if (behind && c.waitT < G.waitMax) { c.path = []; c.say && Math.random() < 0.02 && c.say(LK.t('say.guardWait'), 1); return true; }
  if (c.waitT > G.waitMax + G.walkOn) c.waitT = 0;
  c.speedMul = grp.members.length > 1 ? 0.8 : 1;                 // a calm pace the others can keep
  if (c.path.length) return true;
  const tiles = patrolTiles();
  for (let i = 0; tiles.length && i < 12; i++) {
    const [x, y] = LK.pick(tiles);
    if (LK.dist(x, y, c.tx, c.ty) >= G.patrolMin && c.goTo(x, y)) return true;
  }
  return true;
}
// employeeAI for a security worker not in 'bar' mode; true = handled
LK.guardAI = function (c) {
  const S = LK.state, w = S.world, G = LK.GUARD, mode = LK.guardMode(c);
  const t = LK.guardThreat(c);
  if (t) {
    c.hostile = t; LK.dropJob(c); c.speedMul = 1;
    c.say(LK.t(mode === 'follow' ? 'say.guardOwner' : LK.isGhoul && LK.isGhoul(t) ? 'say.guardGhoul' : 'say.breakUp'), 1.5);
    return true;
  }
  if (mode === 'road') return roadPatrol(c);
  c.speedMul = 1;
  if (c.path.length) return true;
  if (mode === 'follow') {
    const p = S.player;
    if (p && p.active && gdist(c, p) > G.followGap) c.goWhere((x, y) => Math.max(Math.abs(x - p.tx), Math.abs(y - p.ty)) <= 1 && w.walkable(x, y) && !(x === p.tx && y === p.ty), p.tx, p.ty);
    return true;
  }
  if (mode === 'stay') {
    if (!c.guardPost) { c.guardPost = { x: c.tx, y: c.ty }; c.guardPostAuto = true; }   // the mode was set while he was away: here
    const gp = c.guardPost;
    if (c.tx === gp.x && c.ty === gp.y) return true;
    if (c.postRetry > S.simT) return true;                       // could not get there a moment ago: not every think
    // something built on the spot / somebody standing there: next to it (never into furniture). The post the player
    // chose is never changed here - no way right now (a door being rebuilt): he waits and tries again
    const blocked = !w.walkable(gp.x, gp.y) || S.chars.some(o => o !== c && o.active && o.tx === gp.x && o.ty === gp.y);
    if (blocked && Math.max(Math.abs(c.tx - gp.x), Math.abs(c.ty - gp.y)) <= 1 && w.walkable(c.tx, c.ty)) return true;
    const ok = blocked ? c.goWhere((x, y) => Math.max(Math.abs(x - gp.x), Math.abs(y - gp.y)) === 1 && w.walkable(x, y) && !w.objAt(x, y), gp.x, gp.y) : c.goTo(gp.x, gp.y);
    if (!ok) c.postRetry = S.simT + 3;
    return true;
  }
  return false;
};
