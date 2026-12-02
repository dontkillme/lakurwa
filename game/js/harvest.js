// La Kurwa - harvesting with tools (the owner, E): the tool is the weapon he carries (Stats → weapon).
//   axe (tool 'chop')                     trees, stumps, fences, boats → wood (+ metal scrap from fences / boats)
//   pickaxe, sledgehammer (tool 'break')  rocks, stalagmites, walls outside the bar (ruins) → building materials
// Furniture data (data/furniture.js): actions: ['chop'] | ['break'] plus
//   harvest: { tool: 'chop' | 'break', work: base seconds, yield: { goodsKey: [lo, hi] }, leaves: furniture key left behind (a tree → stump) }
// Goods data (data/items.js): tool: 'chop' | 'break', toolSpeed (1 = normal; the sledgehammer is faster).
// What comes out is carried into the storage like bought goods. The bar's own walls are never broken here
// (build mode does that). Staff don't harvest (they would clear the whole map).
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
LK.rollYield = function (y) {
  const out = {};
  for (const [k, [lo, hi]] of Object.entries(y || {})) { const n = LK.rint(lo, hi); if (n > 0 && LK.GOODS[k]) out[k] = n; }
  return out;
};
LK.yieldText = out => Object.entries(out).map(([k, n]) => n + ' × ' + LK.goodName(k)).join(', ');
// put harvested goods into c's hands (carried into the storage when he walks in)
LK.giveHarvest = function (c, out, from) {
  if (!Object.keys(out).length) { c.say(LK.t('say.harvestNothing'), 1.5); return; }
  c.cargo = c.cargo || LK.emptyCargo();
  for (const [k, n] of Object.entries(out)) c.cargo.goods[k] = (c.cargo.goods[k] || 0) + n;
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

// ---------- actions on objects (produce.js runs them: job 'objAction') ----------
for (const tool of ['chop', 'break']) {
  LK.OBJ_ACTIONS[tool] = {
    staff: false,
    label: o => LK.t('act.' + tool, { name: LK.furnName(o.type) }),
    can(o, c) {
      const h = (LK.FURNITURE[o.type] || {}).harvest;
      return !!h && h.tool === tool && o.built && LK.toolOf(c) === tool && !LK.state.world.isBar(o.x, o.y);
    },
    time: (o, c) => LK.harvestTime(LK.FURNITURE[o.type].harvest.work || 6, c),
    run(o, c) {
      const h = LK.FURNITURE[o.type].harvest, name = LK.furnName(o.type);
      LK.replaceObject(o, h.leaves);
      LK.giveHarvest(c, LK.rollYield(h.yield), name);
      c.gainXp('fighting', 0.1);
      return true;
    }
  };
}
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
