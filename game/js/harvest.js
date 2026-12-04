// La Kurwa - harvesting with tools (the owner, E): the tool is the weapon he carries (Stats → weapon).
//   axe (tool 'chop')                     trees, stumps, fences, boats → wood (+ metal scrap from fences / boats)
//   pickaxe, sledgehammer (tool 'break')  rocks, stalagmites, walls outside the bar (ruins) → building materials
//   axe on a wild cactus (action 'cutJuice')  cactus juice; the cactus stays and grows juice again (produce.js: regrow)
// Furniture data (data/furniture.js, editor: Furniture tab → Harvesting): actions: ['chop'] | ['break'] | ['pick'] plus
//   harvest: { tool: 'chop' (axe) | 'break' (pickaxe / sledgehammer) | 'hand' (no tool, action 'pick'),
//              work: base seconds, yield: { key: [lo, hi] } - goods (wood, scrap…) or ingredients (cactus juice, mushrooms…),
//              after: 'remove' (default: gone, `leaves` stays in its place) | 'regrow' (stays, harvestable again `hours` later;
//                     `hide`: not drawn meanwhile) | 'respawn' (gone - `leaves` meanwhile - and the same thing is back `hours` later),
//              leaves: furniture key left behind (a tree → stump), hours: regrow / respawn time in game hours,
//              staff: maintenance staff do it too by hand ('hand'); with a tool, maintenance staff carrying it harvest only
//                     food / drink (all of the yield ingredients: LK.harvestIsFood) - trees, rocks… stay the owner's job }
// Goods data (data/items.js): tool: 'chop' | 'break', toolSpeed (1 = normal; the sledgehammer is faster).
// What comes out is carried into the storage like bought goods. The bar's own walls are never broken here
// (build mode does that). Staff never chop / break wood, scrap or materials (they would clear the whole map); a maintenance
// worker given an axe (Staff window → weapon) cuts cactus juice.
// Also here: the "stump with axe" on the map - E pulls the axe out (a free first axe), the stump stays.
'use strict';

LK.HARVEST = {
  // a wall edge outside the bar: fence pieces are chopped, everything else is broken
  wall: { break: { work: 8, yield: { materials: [1, 2] } }, chop: { work: 5, yield: { wood: [1, 1], scrap: [0, 1] } } },
  pullAxeWork: 2
};
// the tool character c carries ('chop' | 'break' | null) and how fast it works
LK.toolOf = c => { const g = c && c.weapon && LK.GOODS[c.weapon]; return g && g.tool ? g.tool : null; };
LK.toolSpeed = c => (c && c.weapon && LK.GOODS[c.weapon] && LK.GOODS[c.weapon].toolSpeed) || 1;
// "Axe" / "Pickaxe or Sledgehammer" - the goods that do this kind of work
LK.toolNames = tool => Object.keys(LK.GOODS).filter(k => LK.GOODS[k].tool === tool).map(k => LK.goodName(k)).join(LK.t('word.or'));
// seconds: strength and fighting skill (handling a heavy tool) and the tool's own speed
LK.harvestTime = (base, c) => base / (c.speedFactor('fighting') * (0.7 + (c.str || 5) * 0.06) * LK.toolSpeed(c));
// the action key for a harvest tool, and the after-harvest mode (default 'remove')
LK.HARVEST_ACTIONS = { chop: 'chop', break: 'break', hand: 'pick' };
LK.harvestAction = h => LK.HARVEST_ACTIONS[(h && h.tool) || 'chop'];
LK.harvestAfter = h => (h && (h.after === 'regrow' || h.after === 'respawn') ? h.after : 'remove');
// yields: goods or ingredients (keys never clash, see the data test)
LK.yieldCat = k => (LK.GOODS[k] ? 'goods' : LK.INGREDIENTS[k] ? 'stock' : null);
LK.yieldName = k => (LK.GOODS[k] ? LK.goodName(k) : LK.ingName(k));
LK.rollYield = function (y) {
  const out = {};
  for (const [k, [lo, hi]] of Object.entries(y || {})) { const n = LK.rint(lo, hi); if (n > 0 && LK.yieldCat(k)) out[k] = n; }
  return out;
};
LK.yieldText = out => Object.entries(out).map(([k, n]) => n + ' × ' + LK.yieldName(k)).join(', ');
// put harvested goods into c's hands (carried into the storage when he walks in)
LK.giveHarvest = function (c, out, from) {
  if (!Object.keys(out).length) { c.say(LK.t('say.harvestNothing'), 1.5); return; }
  c.cargo = c.cargo || LK.emptyCargo();
  for (const [k, n] of Object.entries(out)) { const cat = LK.yieldCat(k); c.cargo[cat][k] = (c.cargo[cat][k] || 0) + n; }
  c.load = LK.cargoLoad(c.cargo);
  c.say('+' + LK.yieldText(out), 2);
  LK.log(LK.t('log.harvested', { who: c.name, what: LK.yieldText(out), name: from }), 'good');
  if (c.load > c.carryCap) c.say(LK.t('say.heavy', { load: Math.round(c.load), cap: c.carryCap }));
};
// replace object o by `type` (or nothing): jobs aimed at it end, an open item menu closes
LK.replaceObject = function (o, type) {
  const S = LK.state, w = S.world;
  w.removeObject(o);
  for (const c of S.chars) if (c.job && c.job.target === o && c.job.type !== 'objAction') LK.dropJob(c);
  if (LK.ui && LK.ui.itemMenu && LK.ui.itemMenu.o === o) LK.ui.closeItemMenu();
  return type && LK.FURNITURE[type] ? w.addObject(type, o.x, o.y, o.rot, true) : null;
};

// grows back (after 'regrow'): not harvestable until o.regrowAt (game time)
LK.regrowing = o => o.regrowAt != null && LK.state.time < o.regrowAt;

// ---------- actions on objects (produce.js runs them: job 'objAction') ----------
// 'chop' (axe), 'break' (pickaxe / sledgehammer), 'pick' (by hand) - the furniture's `harvest` says what comes out and what happens after
// food and drink only: everything it gives is an ingredient (cactus juice, mushrooms…) - not wood, scrap, materials
LK.harvestIsFood = o => { const y = ((LK.FURNITURE[o.type] || {}).harvest || {}).yield || {}, k = Object.keys(y); return k.length > 0 && k.every(g => LK.INGREDIENTS[g] && !LK.GOODS[g]); };
for (const [tool, act] of Object.entries(LK.HARVEST_ACTIONS)) {
  LK.OBJ_ACTIONS[act] = {
    // by hand: staff may (harvest.staff); with a tool: maintenance staff carrying that tool (Staff window → weapon), but
    // only for food / drink - never trees, fences, boats, rocks (the owner does those)
    staff: tool === 'hand' ? true : o => LK.harvestIsFood(o),
    stores: o => Object.values(((LK.FURNITURE[o.type] || {}).harvest || {}).yield || {}).reduce((a, r) => a + (r[1] || 0), 0),
    tool: tool === 'hand' ? null : tool,                       // LK.idleObjSay: "I need: Axe"
    label: o => LK.t('act.' + act, { name: LK.furnName(o.type) }),
    can(o, c) {
      const h = (LK.FURNITURE[o.type] || {}).harvest;
      if (!h || ((h.tool || 'chop') !== tool) || !o.built || LK.state.world.isBar(o.x, o.y) || LK.regrowing(o)) return false;
      if (tool === 'hand') return c.kind === 'player' || !!h.staff;
      return LK.toolOf(c) === tool;
    },
    time: (o, c) => { const w = LK.FURNITURE[o.type].harvest.work || 6; return tool === 'hand' ? w : LK.harvestTime(w, c); },
    run(o, c) { return LK.doHarvest(o, c); }
  };
}
// harvest object o (character c): what comes out goes into c's hands; then removed / grows back / comes back later
LK.doHarvest = function (o, c) {
  const S = LK.state, h = LK.FURNITURE[o.type].harvest, name = LK.furnName(o.type), after = LK.harvestAfter(h);
  const hours = Math.max(0, +h.hours || 0);
  if (after === 'regrow') o.regrowAt = S.time + hours * 60;
  else {
    if (after === 'respawn') (S.respawns = S.respawns || []).push({ type: o.type, x: o.x, y: o.y, rot: o.rot || 0, at: S.time + hours * 60, leaves: h.leaves || null });
    LK.replaceObject(o, h.leaves);
  }
  LK.giveHarvest(c, LK.rollYield(h.yield), name);
  if (h.tool !== 'hand') c.gainXp('fighting', 0.1);
  return true;
};
// things that come back (after 'respawn'): checked once a game minute (main.js). The spot must be free or hold only
// what was left behind; something else built there = it doesn't come back; someone standing there = a minute later.
LK.respawnUpdate = function () {
  const S = LK.state, w = S.world, list = S.respawns;
  if (!list || !list.length) return;
  S.respawns = list.filter(r => {
    if (S.time < r.at) return true;
    if (!LK.FURNITURE[r.type]) return false;
    const cur = w.objAt(r.x, r.y);
    if (cur && cur.type !== r.leaves) return false;
    if (LK.FURNITURE[r.type].block && S.chars.some(c => c.kind !== 'gone' && c.tx === r.x && c.ty === r.y)) return true;
    if (cur) LK.replaceObject(cur, r.type); else w.addObject(r.type, r.x, r.y, r.rot, true);
    const o = w.objAt(r.x, r.y); if (o) o.rot = r.rot;
    return false;
  });
};
// a wild cactus (furniture with produce + actions ['cutJuice']): cut the juice out with the axe - the cactus stays,
// the juice grows back (produce: regrow). The owner, or maintenance staff carrying an axe (Staff window → weapon);
// `tool` tells LK.idleObjSay what is missing.
LK.OBJ_ACTIONS.cutJuice = {
  staff: true, tool: 'chop', work: 4, stores: o => Math.floor(o.prod || 0),
  label(o) { const p = LK.FURNITURE[o.type].produce; return LK.t('act.cutJuice', { n: Math.floor(o.prod || 0), unit: LK.prodUnit(p), name: LK.furnName(o.type) }); },
  can: (o, c) => o.built && (o.prod || 0) >= 1 && LK.toolOf(c) === 'chop' && !LK.state.world.isBar(o.x, o.y),
  time: (o, c) => LK.harvestTime(LK.OBJ_ACTIONS.cutJuice.work, c),
  run(o, c) {
    if (!LK.OBJ_ACTIONS.gather.run(o, c)) return false;           // into his hands, regrow timer (produce.js)
    c.gainXp('fighting', 0.1);
    return true;
  }
};
LK.OBJ_ACTIONS.pullAxe = {
  staff: false, work: LK.HARVEST.pullAxeWork,
  label: () => LK.t('act.pullAxe'),
  can: (o, c) => c.kind === 'player' && o.built && !!LK.GOODS.axe,
  time: () => LK.HARVEST.pullAxeWork,
  run(o, c) {
    LK.replaceObject(o, 'stump');
    LK.giveHarvest(c, { axe: 1 }, LK.furnName(o.type));
    c.say(LK.t('say.pulledAxe'), 2);
    return true;
  }
};

// ---------- walls outside the bar ----------
// which tool a wall edge needs: fences are chopped, the rest broken; null = not harvestable
LK.wallTool = function (e) {
  if (!e) return null;
  if (/fence/i.test(e.sprite || '')) return 'chop';
  return LK.edgeBlocksKind(e.kind) ? 'break' : null;
};
// the wall edge between owner p and the selected field (mouse tile / the tile he faces) when that field is next to
// him (not diagonal) and neither side belongs to the bar: { key, edge, tool } or null
LK.wallTarget = function (p) {
  const S = LK.state, w = S.world;
  const cands = [LK.mouseTile ? LK.mouseTile() : null, LK.facingTile ? LK.facingTile(p) : null];
  for (const t of cands) {
    if (!t) continue;
    const dx = t[0] - p.tx, dy = t[1] - p.ty;
    if (Math.abs(dx) + Math.abs(dy) !== 1) continue;
    const side = dx === 1 ? 'E' : dx === -1 ? 'W' : dy === 1 ? 'S' : 'N';
    const key = w.edgeKey(p.tx, p.ty, side), e = w.edges[key];
    const tool = LK.wallTool(e);
    if (!tool || w.isBar(p.tx, p.ty) || w.isBar(t[0], t[1])) continue;
    return { key, edge: e, tool, x: t[0], y: t[1] };
  }
  return null;
};
// the owner pressed E: break / chop the wall next to him. true = handled (started or told why not)
LK.tryHarvestWall = function (p) {
  const tool = LK.toolOf(p);
  if (!tool) return false;
  const t = LK.wallTarget(p);
  if (!t) return false;
  if (t.tool !== tool) { p.say(LK.t('say.needTool', { tool: LK.toolNames(t.tool) }), 1.8); return true; }
  LK.dropJob(p);
  p.job = LK.newJob('harvestWall', { key: t.key, tool, x: t.x, y: t.y });
  return true;
};
LK.JOBS = LK.JOBS || {};
LK.JOBS.harvestWall = function (c, j) {
  const w = LK.state.world;
  if (!w.edges[j.key] || LK.wallTool(w.edges[j.key]) !== j.tool || LK.toolOf(c) !== j.tool) return 'done';
  if (j.phase === 'go') {
    j.phase = 'wait';
    c.faceTo(j.x + 0.5, j.y + 0.5);
    const H = LK.HARVEST.wall[j.tool];
    c.startWork(LK.harvestTime(H.work, c), LK.t(j.tool === 'chop' ? 'act.chopWall' : 'act.breakWall'), () => {
      j.phase = 'end';
      if (!w.edges[j.key] || LK.toolOf(c) !== j.tool) return;
      w.edgeOverride[j.key] = 'none';
      w.rebuildWalls(); w.markDirty();
      LK.giveHarvest(c, LK.rollYield(H.yield), LK.t(j.tool === 'chop' ? 'label.fence' : 'label.wall'));
      c.gainXp('fighting', 0.1);
    }, 'interact');
  }
  return j.phase === 'end' ? 'done' : undefined;
};
