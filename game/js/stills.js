// La Kurwa - stations that make drinks from ingredients by themselves (tag 'still': water distiller, alcohol distiller).
//
// Data (data/furniture.js): still: { recipes: { id: { in: { ingredient: amount }, out: { ingredient: amount }, time: s } } }
//   time = seconds of game time at normal speed (2× / 4× make it faster), in/out = ingredients (storage S.stock).
// How it works (state on the object: o.still = { cur, out, queue, auto }):
//   - E at the station opens its window (ui.stillPanel): pick a recipe → "Make" adds it to the queue (max LK.STILL.queueMax),
//     "Auto" makes it again and again. Queue first, then the auto recipe.
//   - A batch STARTS only when nothing made is waiting in the station and the storage has all the ingredients; they are
//     taken from the storage then (not when queued). Starting: right away when the owner picks it at the station,
//     when somebody collects the previous batch, or later by the owner / maintenance staff (action 'stillStart')
//     once the ingredients are there again. While nobody starts it, it waits.
//   - It works by itself (nobody has to stand there): cur.t counts up in LK.stillUpdate.
//   - Done: the drinks wait in the station (o.still.out) until the owner or maintenance staff collect them (action
//     'stillCollect': into the hands, then carried into the storage like gathered water).
//   - Picked up / destroyed: a running batch's ingredients and what is waiting go back into the storage.
'use strict';

LK.STILL = { queueMax: 5, collectWork: 2, startWork: 2, merchantChance: 0.4 };

LK.stills = () => LK.state.world.objsWithTag('still', true);
LK.stillDef = o => ((LK.FURNITURE[o && o.type] || {}).still) || null;
LK.isStill = o => !!LK.stillDef(o);
LK.stillState = o => (o.still = o.still || { cur: null, out: {}, queue: [], auto: null });
LK.stillRecipe = (o, id) => { const d = LK.stillDef(o); return d && d.recipes && d.recipes[id] || null; };
LK.stillRecipeIds = o => Object.keys((LK.stillDef(o) || {}).recipes || {}).filter(id => LK.stillRecipeOk(LK.stillRecipe(o, id)));
// a recipe whose items all exist (a map may remove an item)
LK.stillRecipeOk = r => !!r && Object.keys(r.in || {}).concat(Object.keys(r.out || {})).every(k => LK.INGREDIENTS[k]);
// "Clean water" / "Rusty wine": the name of the (first) output
LK.stillRecipeName = (o, id) => { const r = LK.stillRecipe(o, id), k = r && Object.keys(r.out || {})[0]; return k ? LK.ingName(k) : id; };
// "2 L Dirty water + 4 kg Fruits", "3× Rusty wine" (litres / kilos as L / kg, everything else counted)
LK.ingUnitShort = k => ({ litre: 'L', kg: 'kg' })[(LK.INGREDIENTS[k] || {}).unit] || '×';
LK.amountText = obj => Object.entries(obj || {}).map(([k, n]) => { const u = LK.ingUnitShort(k);
  const name = u === '×' ? LK.ingName(k) : LK.ingName(k).replace(/\s*1\s?(kg|l|L)$/, '');   // "Potatoes 1kg" → "Potatoes"
  return LK.fmt(n) + (u === '×' ? '× ' : ' ' + u + ' ') + name; }).join(' + ');
LK.timeText = s => Math.floor(s / 60) + ':' + String(Math.round(s % 60)).padStart(2, '0');
LK.stillOutCount = o => Object.values(LK.stillState(o).out).reduce((a, n) => a + n, 0);
LK.stillHasInputs = r => Object.entries(r.in || {}).every(([k, n]) => (LK.state.stock[k] || 0) >= n - 1e-6);
// the next recipe to make: the queue first, then the auto recipe
// (recipes that no longer exist - changed data, another map - are dropped here)
LK.stillNext = o => {
  const s = LK.stillState(o), ok = id => LK.stillRecipeOk(LK.stillRecipe(o, id));
  if (s.queue.some(id => !ok(id))) s.queue = s.queue.filter(ok);
  if (s.auto && !ok(s.auto)) s.auto = null;
  return s.queue[0] || s.auto || null;
};
// what it is doing: 'busy' | 'done' (waiting to be collected) | 'ready' (can start) | 'noInputs' | 'idle'
LK.stillStatus = function (o) {
  const s = LK.stillState(o);
  if (s.cur) return 'busy';
  if (LK.stillOutCount(o) > 0) return 'done';
  const id = LK.stillNext(o), r = id && LK.stillRecipe(o, id);
  if (!r) return 'idle';
  return LK.stillHasInputs(r) ? 'ready' : 'noInputs';
};
LK.stillCanStart = o => !!o.built && LK.stillStatus(o) === 'ready';

// start the next batch: the ingredients leave the storage now
LK.stillStart = function (o, c) {
  if (!LK.stillCanStart(o)) return false;
  const S = LK.state, s = LK.stillState(o), id = LK.stillNext(o), r = LK.stillRecipe(o, id);
  for (const [k, n] of Object.entries(r.in)) S.stock[k] = Math.round(((S.stock[k] || 0) - n) * 10) / 10;
  if (s.queue[0] === id) s.queue.shift();
  s.cur = { r: id, t: 0, time: r.time || 60 };
  LK.log(LK.t('log.stillStart', { who: c ? c.name : '', name: LK.furnName(o.type), what: LK.stillRecipeName(o, id), time: LK.timeText(s.cur.time) }), 'good');
  LK.stillChanged(o);
  return true;
};
// every simulation step (main.js): running batches count up, a finished one waits to be collected
LK.stillUpdate = function (dt) {
  for (const o of LK.stills()) {
    const s = o.still;
    if (!s || !s.cur) continue;
    s.cur.t += dt;
    if (s.cur.t < s.cur.time) continue;
    const r = LK.stillRecipe(o, s.cur.r);
    if (r && LK.stillRecipeOk(r)) for (const [k, n] of Object.entries(r.out)) s.out[k] = Math.round(((s.out[k] || 0) + n) * 10) / 10;
    LK.log(LK.t('log.stillDone', { name: LK.furnName(o.type), what: LK.amountText(r ? r.out : {}) }), 'good');
    s.cur = null;
    LK.stillChanged(o);
  }
};
// c takes what was made into his hands (carried into the storage); the next batch starts if it can
LK.stillCollect = function (o, c) {
  const s = LK.stillState(o);
  if (!(LK.stillOutCount(o) > 0)) return false;
  c.cargo = c.cargo || LK.emptyCargo();
  const text = LK.amountText(s.out);
  for (const [k, n] of Object.entries(s.out)) c.cargo.stock[k] = Math.round(((c.cargo.stock[k] || 0) + n) * 10) / 10;
  c.load = LK.cargoLoad(c.cargo);
  s.out = {};
  LK.log(LK.t('log.stillCollect', { who: c.name, what: text, name: LK.furnName(o.type) }), 'good');
  if (c.kind === 'player') c.say('+' + text, 2);
  if (c.load > c.carryCap) c.say(LK.t('say.heavy', { load: Math.round(c.load), cap: c.carryCap }));
  LK.stillStart(o, c);
  LK.stillChanged(o);
  return true;
};
// the owner picked a recipe in the window: into the queue, started at once if it can
LK.queueStill = function (o, id, c) {
  const s = LK.stillState(o);
  if (!LK.stillRecipe(o, id)) return { ok: false, why: 'no' };
  if (s.queue.length >= LK.STILL.queueMax) return { ok: false, why: 'full' };
  s.queue.push(id);
  const started = LK.stillStart(o, c);
  LK.stillChanged(o);
  return { ok: true, started };
};
LK.unqueueStill = (o, i) => { const s = LK.stillState(o); s.queue.splice(i, 1); LK.stillChanged(o); };
// auto: make recipe id again and again (null = off)
LK.setStillAuto = function (o, id, c) {
  const s = LK.stillState(o);
  s.auto = id && LK.stillRecipe(o, id) ? id : null;
  LK.stillStart(o, c);
  LK.stillChanged(o);
};
// picked up or destroyed: the running batch's ingredients and what is waiting go back into the storage
LK.stillRefund = function (o) {
  const S = LK.state, s = o.still;
  if (!s) return;
  const r = s.cur && LK.stillRecipe(o, s.cur.r);
  if (r) for (const [k, n] of Object.entries(r.in)) S.stock[k] = Math.round(((S.stock[k] || 0) + n) * 10) / 10;
  for (const [k, n] of Object.entries(s.out || {})) S.stock[k] = Math.round(((S.stock[k] || 0) + n) * 10) / 10;
  o.still = null;
};
LK.stillChanged = o => { if (LK.ui && LK.ui.panel === 'still' && LK.ui.stillObj === o) LK.ui.renderPanel(); };
// the label over the station (render.js)
LK.stillLabel = function (o) {
  const s = o.still;
  if (!s) return null;
  const st = LK.stillStatus(o);
  if (st === 'busy') return { text: '⚗ ' + Math.floor(s.cur.t / s.cur.time * 100) + ' %', color: '#9df' };
  if (st === 'done') return { text: '✔ ' + LK.amountText(s.out), color: '#9e9' };
  if (st === 'noInputs') return { text: '⚠ ' + LK.t('still.noInputsShort'), color: '#fc8' };
  if (st === 'ready') return { text: '▶ ' + LK.t('still.readyShort'), color: '#fd8' };
  return null;
};

// ---------- actions (produce.js runs them: job 'objAction'; maintenance staff do them when nothing needs fixing) ----------
LK.OBJ_ACTIONS.stillCollect = {
  staff: true, work: LK.STILL.collectWork, skill: 'tinkering', stores: o => Math.ceil(LK.stillOutCount(o)),
  label: o => LK.t('act.stillCollect', { what: LK.amountText(LK.stillState(o).out) }),
  can: o => !!o.built && LK.isStill(o) && LK.stillOutCount(o) > 0,
  run: (o, c) => LK.stillCollect(o, c)
};
LK.OBJ_ACTIONS.stillStart = {
  staff: true, work: LK.STILL.startWork, skill: 'tinkering',
  label: o => LK.t('act.stillStart', { what: LK.stillRecipeName(o, LK.stillNext(o)) }),
  can: o => LK.isStill(o) && LK.stillCanStart(o),
  run: (o, c) => LK.stillStart(o, c)
};
