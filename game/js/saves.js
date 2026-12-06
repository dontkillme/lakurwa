// La Kurwa - saving and loading: 3 save slots + the morning autosave, stored in IndexedDB
// (localStorage when IndexedDB is not available), only after the storage notice was accepted.
//
// A save is the FULL game: the world (ground, rooms, walls, furniture with its state, puddles), every character
// (guests with their orders and seats, staff, thieves mid-heist, tenants, rats, the merchants, the Order's
// soldiers), orders, recipes, storage, money, the clock, the rent, tents, the rat altar ...
// The game state is a graph (a guest points to his order, the order to the guest and the recipe, a tent to its
// tenant ...). LK.encodeGame turns it into plain JSON: characters, furniture objects, orders and recipes are
// stored once in tables and everything else points to them as { $c: id } / { $o: id } / { $q: id } / { $r: i }.
// Things that cannot be stored (functions = what someone is doing right now: jobs, work in progress) are
// dropped; LK.decodeGame cleans up so everybody simply picks up a new job.
'use strict';

LK.SAVE_SLOTS = ['slot1', 'slot2', 'slot3'];
LK.SAVE_AUTO = 'auto';
LK.SAVE_BG = 'bg';                      // written when the app goes to the background (its own slot: never over the morning autosave)
LK.SAVE_VERSION = 2;

// ---------------------------------------------------------------- encode / decode
const SKIP_CHAR = new Set(['job', 'work', 'repathT', 'thinkT']);           // what he is doing right now (has functions)
LK.encodeGame = function () {
  const S = LK.state, w = S.world;
  const chars = [...new Set(S.chars.concat(S.applicants || []))];
  const charSet = new Set(chars), objSet = new Set(w.objects), ordSet = new Set(S.orders);
  const recIdx = new Map(S.recipes.map((r, i) => [r, i]));
  const enc = (v, self, skip) => {
    if (v === null || v === undefined) return v === undefined ? undefined : null;
    if (typeof v === 'function') return undefined;
    if (typeof v !== 'object') return typeof v === 'number' && !isFinite(v) ? null : v;
    if (v !== self) {
      if (charSet.has(v)) return { $c: v.id };
      if (objSet.has(v)) return { $o: v.id };
      if (ordSet.has(v)) return { $q: v.id };
      if (recIdx.has(v)) return { $r: recIdx.get(v) };
      if (v instanceof LK.Char) return null;                   // somebody who is not in the game any more
    }
    if (Array.isArray(v)) return v.map(x => { const e = enc(x); return e === undefined ? null : e; });
    if (v instanceof Set || v instanceof Map || (typeof HTMLElement !== 'undefined' && v instanceof HTMLElement)) return undefined;
    const out = {};
    for (const k of Object.keys(v)) {
      if (k[0] === '_' || (skip && skip.has(k))) continue;
      const e = enc(v[k]);
      if (e !== undefined) out[k] = e;
    }
    return out;
  };
  const def = w.toDef();
  delete def.objects;
  const rest = {};
  for (const k of Object.keys(S)) if (!['world', 'chars', 'orders', 'recipes', 'applicants', 'projectiles'].includes(k)) rest[k] = S[k];
  return {
    v: LK.SAVE_VERSION,
    mapId: LK.mapId,
    world: def,
    edgeOverride: Object.assign({}, w.edgeOverride),
    objects: w.objects.map(o => enc(o, o)),
    decals: enc(w.decals),
    chars: chars.map(c => enc(c, c, SKIP_CHAR)),
    applicants: (S.applicants || []).map(c => c.id),
    orders: S.orders.map(o => enc(o, o)),
    recipes: S.recipes.map(r => enc(r, r)),
    state: enc(rest),
    cam: { x: LK.cam.x, y: LK.cam.y, z: LK.cam.z },
    uid: LK.uidPeek ? LK.uidPeek() : 0
  };
};

// ---------------------------------------------------------------- loading untrusted data safely
// A save may come from a file somebody sent (Load from file) or from storage that held such a file's game. So every
// load: LK.scrubData (no dangerous keys, no < > in any text), LK.checkSave (the shape), typed checks while decoding
// (numbers are numbers, kinds / item keys are known, characters keep their own methods) - and when it still fails,
// the game that was running is put back (LK.decodeGame is all-or-nothing).
// (LK.scrubData and LK.cleanMapDef: core.js)
const isObj = v => !!v && typeof v === 'object' && !Array.isArray(v);
const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
const numOr = (v, d) => { const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN; return isFinite(n) ? n : d; };
// null = looks like a save this version can load; else why not ('newer' | 'broken')
LK.checkSave = function (d) {
  if (!isObj(d) || !isObj(d.world) || !Array.isArray(d.world.ground) || !Array.isArray(d.world.rooms)) return 'broken';
  if (typeof d.v === 'number' && d.v > LK.SAVE_VERSION) return 'newer';
  if (d.v === LK.SAVE_VERSION) return ['chars', 'objects', 'orders', 'recipes'].every(k => Array.isArray(d[k])) && d.chars.every(isObj) && d.objects.every(isObj) && d.orders.every(isObj) && d.recipes.every(isObj) &&
    isObj(d.state) && isFinite(d.state.money) && isFinite(d.state.day) && isFinite(d.state.time) ? null : 'broken';
  // the old format (LK.restoreLegacy): money, day and the storage at the top level
  return (d.v == null || d.v === 1) && typeof d.money === 'number' && typeof d.day === 'number' && isObj(d.stock) ? null : 'broken';
};
// { key: amount } with known keys and sane numbers only
const cleanCounts = (o, table) => { const out = {}; if (isObj(o)) for (const k of Object.keys(o)) { const n = numOr(o[k], NaN); if (own(table, k) && n >= 0 && n < 1e7) out[k] = n; } return out; };
LK.cleanCargo = cg => ({ stock: cleanCounts(cg && cg.stock, LK.INGREDIENTS), goods: cleanCounts(cg && cg.goods, LK.GOODS), furn: cleanCounts(cg && cg.furn, LK.FURNITURE) });
const CHAR_KINDS = new Set(['player', 'employee', 'client', 'merchant', 'order', 'rat', 'prophet']);
const cleanShop = list => (Array.isArray(list) ? list : []).filter(it => isObj(it) && ['stock', 'goods', 'furn', 'plan'].includes(it.cat) && typeof it.key === 'string' &&
  (it.cat === 'plan' || own({ stock: LK.INGREDIENTS, goods: LK.GOODS, furn: LK.FURNITURE }[it.cat], it.key)))
  .map(it => ({ cat: it.cat, key: it.key, name: String(it.name || it.key), base: Math.max(0, numOr(it.base, 0)), f: LK.clamp(numOr(it.f, 1), 0.1, 10), qty: Math.max(0, Math.floor(numOr(it.qty, 0))) }));
// a character record from a save onto a fresh character: never its methods / accessors, numbers stay numbers
function fillChar(c, cd, T) {
  for (const k of Object.keys(cd)) {
    if (k in LK.Char.prototype) continue;                        // update, say, tx … belong to the game, not to the save
    const v = cd[k], t = typeof T[k];
    c[k] = t === 'number' ? numOr(v, T[k]) : t === 'boolean' ? !!v : t === 'string' ? String(v == null ? T[k] : v) : v;
  }
  if (!isObj(c.skills)) c.skills = {};
  for (const sk of LK.SKILLS) c.skills[sk] = LK.clamp(numOr(c.skills[sk], 0), 0, 100);
  for (const k of ['str', 'sta', 'int']) c[k] = LK.clamp(numOr(c[k], 5), 1, 20);
  if (!Array.isArray(c.path)) c.path = [];
  if (c.cargo != null) c.cargo = LK.cleanCargo(c.cargo);
  if (c.shop != null) c.shop = cleanShop(c.shop);
  if (c.weapon != null && !(typeof c.weapon === 'string' && own(LK.GOODS, c.weapon))) c.weapon = null;
  if (c.task != null && !LK.TASKS.includes(c.task)) c.task = 'idle';
  if (!isObj(c.ai)) c.ai = { state: 'idle' };
  if (c.guardPost != null && !(isObj(c.guardPost) && isFinite(c.guardPost.x) && isFinite(c.guardPost.y))) c.guardPost = null;
}
LK.decodeGame = function (raw) {
  const d = LK.scrubData(raw), why = LK.checkSave(d);
  if (why) { LK.log(LK.t(why === 'newer' ? 'log.saveNewer' : 'log.saveBroken'), 'bad'); return false; }
  const prev = { state: LK.state, mapId: LK.mapId, cam: Object.assign({}, LK.cam) };
  try {
    const ok = d.v === LK.SAVE_VERSION ? decodeV2(d) : LK.restoreLegacy(d);
    const S = LK.state;
    if (!ok || !(S.player instanceof LK.Char) || S.player.kind !== 'player' || !S.chars.includes(S.player) || !isFinite(S.money) || !isFinite(S.time) || !isFinite(S.day)) throw new Error('not a usable game');
    LK.playedT = 0;
    return true;
  } catch (e) {
    // put the game back that was running (nothing of the broken save stays)
    if (prev.state) { LK.state = prev.state; LK.mapId = prev.mapId; LK.useMapData(prev.state.world.def); Object.assign(LK.cam, prev.cam); if (LK.Render) LK.Render.dirty = true; }
    if (typeof console !== 'undefined') console.warn('La Kurwa: save not loaded:', e);
    LK.log(LK.t('log.saveBroken'), 'bad');
    return false;
  }
};
function decodeV2(d) {
  if (typeof d.mapId === 'string' && /^[\w:.-]{1,60}$/.test(d.mapId)) LK.mapId = d.mapId;
  const def = LK.cleanMapDef(Object.assign({}, d.world, { objects: [], edgeOverride: d.edgeOverride || d.world.edgeOverride }));
  if (!def) throw new Error('no map');
  LK.newGame(def);
  const S = LK.state, w = S.world;
  // 1. create the things that others point to
  const chars = new Map(), objs = new Map(), ords = new Map();
  const T = { client: new LK.Char('client', {}) };              // what a character's fields look like (types)
  for (const cd of d.chars) {
    if (!CHAR_KINDS.has(cd.kind) || !isFinite(cd.id) || typeof cd.id !== 'number') continue;
    const c = Object.create(LK.Char.prototype); fillChar(c, cd, T.client); chars.set(c.id, c);
  }
  w.objects = d.objects.filter(od => typeof od.id === 'number' && typeof od.type === 'string' && own(LK.FURNITURE, od.type) && w.inb(Math.floor(numOr(od.x, -1)), Math.floor(numOr(od.y, -1))))
    .map(od => {
      const o = Object.assign({}, od, { x: Math.floor(od.x), y: Math.floor(od.y), rot: (Math.floor(numOr(od.rot, 0)) % 4 + 4) % 4, hp: LK.clamp(numOr(od.hp, 100), 0, 100), built: od.built !== false });
      for (const k of ['rentPrice', 'rentIncome', 'prod', 'prodNext', 'regrowAt']) if (o[k] != null) o[k] = numOr(o[k], 0);
      if (o.box != null) o.box = LK.cleanCargo(o.box);
      objs.set(o.id, o); return o;
    });
  for (const od of d.orders) {
    if (typeof od.id !== 'number' || !['drink', 'dish'].includes(od.kind) || typeof od.state !== 'string' || !/^[\w-]{1,24}$/.test(od.state)) continue;
    const o = Object.assign({}, od); ords.set(o.id, o);
  }
  const recipes = d.recipes.map((r, i) => Object.assign({}, r, { id: typeof r.id === 'string' && /^[\w-]{1,40}$/.test(r.id) ? r.id : 'r' + i, name: String(r.name == null ? '?' : r.name).slice(0, 60),
    kind: r.kind === 'dish' ? 'dish' : 'drink', price: Math.max(0, Math.round(numOr(r.price, 1))), enabled: r.enabled !== false,
    soldToday: Math.max(0, numOr(r.soldToday, 0)), soldYesterday: Math.max(0, numOr(r.soldYesterday, 0)),
    parts: Object.fromEntries(Object.entries(cleanCounts(r.parts, LK.INGREDIENTS)).filter(([, n]) => n > 0).map(([k, n]) => [k, Math.min(n, 99)])) }));
  // 2. resolve the pointers everywhere
  const dec = v => {
    if (v === null || typeof v !== 'object') return v;
    if (Array.isArray(v)) { for (let i = 0; i < v.length; i++) v[i] = dec(v[i]); return v; }
    if ('$c' in v && Object.keys(v).length === 1) return chars.get(v.$c) || null;
    if ('$o' in v && Object.keys(v).length === 1) return objs.get(v.$o) || null;
    if ('$q' in v && Object.keys(v).length === 1) return ords.get(v.$q) || null;
    if ('$r' in v && Object.keys(v).length === 1) return recipes[v.$r] || null;
    for (const k of Object.keys(v)) v[k] = dec(v[k]);
    return v;
  };
  for (const c of chars.values()) for (const k of Object.keys(c)) c[k] = dec(c[k]);
  for (const o of w.objects) for (const k of Object.keys(o)) o[k] = dec(o[k]);
  for (const o of ords.values()) for (const k of Object.keys(o)) o[k] = dec(o[k]);
  for (const r of recipes) for (const k of Object.keys(r)) r[k] = dec(r[k]);
  const state = dec(isObj(d.state) ? d.state : {});
  // 3. put the game together: the state's own fields keep their types (a fresh game shows what they are)
  for (const k of ['world', 'chars', 'orders', 'recipes', 'applicants', 'projectiles']) delete state[k];
  for (const k of Object.keys(state)) {
    const cur = S[k], v = state[k];
    if (typeof cur === 'number') state[k] = numOr(v, cur);
    else if (typeof cur === 'boolean') state[k] = !!v;
    else if (Array.isArray(cur) && !Array.isArray(v)) state[k] = cur;
    else if (isObj(cur) && !isObj(v)) state[k] = cur;
  }
  state.stock = cleanCounts(state.stock, LK.INGREDIENTS); state.goods = cleanCounts(state.goods, LK.GOODS); state.furn = cleanCounts(state.furn, LK.FURNITURE);
  if (state.furnCrafted != null) state.furnCrafted = cleanCounts(state.furnCrafted, LK.FURNITURE);
  if (state.desired != null) state.desired = Object.fromEntries(Object.entries(isObj(state.desired) ? state.desired : {}).filter(([k]) => { const [cat, key] = k.split(':'); return (cat === 'stock' && own(LK.INGREDIENTS, key)) || (cat === 'goods' && own(LK.GOODS, key)); }).map(([k, v]) => [k, Math.max(0, Math.floor(numOr(v, 0)))]));
  if (isObj(state.today)) for (const k of Object.keys(state.today)) state.today[k] = numOr(state.today[k], 0);
  if (state.tentPrice != null) state.tentPrice = Math.max(1, numOr(state.tentPrice, LK.TENT ? LK.TENT.defaultPrice : 120));
  if (state.merchants != null) state.merchants = (Array.isArray(state.merchants) ? state.merchants : []).filter(m => m instanceof LK.Char);
  for (const k of ['player', 'player2']) if (state[k] != null && !(state[k] instanceof LK.Char)) delete state[k];
  Object.assign(S, state);
  { // the Order's rent state: numbers, and a squad only when it is made of real characters
    const o = isObj(S.order) ? S.order : {}, sq = o.squad;
    S.order = Object.assign(o, { warnings: Math.max(0, numOr(o.warnings, 0)), paidStreak: Math.max(0, numOr(o.paidStreak, 0)), nextDay: Math.max(1, numOr(o.nextDay, LK.RENT.everyDays)), goodRepH: Math.max(0, numOr(o.goodRepH, 0)),
      squad: isObj(sq) && Array.isArray(sq.members) && sq.members.length && sq.members.every(m => m instanceof LK.Char) ? sq : null });
  }
  S.recipes = recipes.filter(r => Object.keys(r.parts).length);
  S.orders = [...ords.values()].filter(o => o.client instanceof LK.Char && isObj(o.recipe) && isObj(o.recipe.parts));
  const appl = new Set(d.applicants || []);
  S.applicants = [...appl].map(id => chars.get(id)).filter(Boolean);
  S.chars = [...chars.values()].filter(c => !appl.has(c.id));
  S.projectiles = [];
  w.decals = (Array.isArray(d.decals) ? d.decals : []).filter(x => isObj(x) && w.inb(Math.floor(numOr(x.x, -1)), Math.floor(numOr(x.y, -1))) && typeof x.type === 'string');
  w.markDirty(); w.rebuildWalls();
  // 4. what people were doing right now is gone: everybody picks a new job
  for (const c of S.chars) if (c.dragging && c.kind !== 'player') { const v = c.dragging; LK.dropDrag(c); v.rescued = false; }   // their drag job is gone: let go, someone rescues him again
  for (const c of S.chars) {
    c.job = null; c.work = null; c.path = c.path || [];
    c.frozen = false; c.pose = null; c.whack = null; c.animLock = 0;
    if (c.climb) { c.x = c.climb.fx + 0.5; c.y = c.climb.fy + 0.5; c.climb = null; if (['climbIn', 'climbOut'].includes(c.ai && c.ai.state)) c.ai = { state: 'leaving' }; }
    if (c.ai && c.ai.state === 'whack') c.ai = { state: 'wander', t: 0 };
    // rats: their timed states (squeezing through a window, gnawing a wall / an altar, nibbling) lived in the work
    // timer that is gone now - back to wandering (else they would be stuck, or finish at once)
    if (c.kind === 'rat' && c.ai && ['squeeze', 'gnawWall', 'nibble', 'gnaw', 'boxNibble'].includes(c.ai.state)) c.ai = { state: 'wander', t: 1 };
    if (c.kind === 'employee') c.wage = LK.wageFor(c);
  }
  for (const o of S.orders) {                                // half-made orders go back to the counter / kitchen
    if (o.worker && o.worker.carry === o) o.worker.carry = null;
    if (['prep', 'cooking', 'carry'].includes(o.state)) LK.refundOrder(o);   // the stock was saved after they were used
    if (['prep', 'cooking', 'cooking-wait', 'carry'].includes(o.state)) o.state = o.kind === 'drink' ? 'bar' : 'kitchen';   // taken already: just make it
    if (o.state === 'placed' || o.state === 'bar' || o.state === 'kitchen') o.worker = null;
  }
  for (const c of S.chars) if (c.carry && !S.orders.includes(c.carry)) c.carry = null;
  for (const o of w.objects) o.rummage = false;
  if (LK.whacks) LK.whacks.length = 0;
  if (!S.player || S.player.kind !== 'player' || !S.chars.includes(S.player)) S.player = S.chars.find(c => c.kind === 'player' && !c.p2);   // the owner must be an owner
  if (LK.uidSet) LK.uidSet(Math.max(d.uid || 0, ...S.chars.map(c => c.id), ...w.objects.map(o => o.id), ...S.orders.map(o => o.id), ...S.applicants.map(c => c.id)) + 1);
  if (isObj(d.cam)) { LK.cam.z = LK.clamp(numOr(d.cam.z, 1), 0.35, 1.8); LK.cam.x = numOr(d.cam.x, 0); LK.cam.y = numOr(d.cam.y, 0); }
  LK.fx.length = 0; if (LK.particles) LK.particles.length = 0;
  if (LK.ensureCraftState) LK.ensureCraftState(S);           // saves from before crafting
  if ('merchant' in state || !Array.isArray(S.merchants)) {     // saves from before several merchants (S.merchant + S.merchantLeaveAt)
    const m = state.merchant, list = (Array.isArray(S.merchants) ? S.merchants : []).filter(x => x && S.chars.includes(x));
    if (m && S.chars.includes(m) && !list.includes(m)) { m.leaveAt = S.merchantLeaveAt != null ? S.merchantLeaveAt : S.time; m.look = 0; list.push(m); }
    for (const x of list) if (!x.spot) x.spot = [x.tx, x.ty];
    S.merchants = list; delete S.merchant; delete S.merchantLeaveAt;
  }
  if (LK.ui && LK.ui.setSpeed) LK.ui.setSpeed(S.speed || 0);   // the speed buttons show the loaded speed (a paused save stays paused)
  if (LK.ui) { LK.ui.resetModes && LK.ui.resetModes(); LK.ui.close && LK.ui.close(); LK.ui.pstHTML = null; LK.ui.trayHTML = null; }
  return true;
}

// saves from before the full save (version 1: money, storage, staff ... no guests)
LK.restoreLegacy = function (d) {
  const def = d && LK.cleanMapDef(d.world);
  if (!def) return false;
  LK.newGame(def);
  const S = LK.state;
  if (d.tentPrice != null) S.tentPrice = Math.max(1, numOr(d.tentPrice, 120));
  Object.assign(S, { money: numOr(d.money, S.money), rep: LK.clamp(numOr(d.rep, 50), 0, 100), stock: cleanCounts(d.stock, LK.INGREDIENTS), goods: cleanCounts(d.goods, LK.GOODS), furn: cleanCounts(d.furn, LK.FURNITURE),
    recipes: (Array.isArray(d.recipes) ? d.recipes : []).filter(isObj).map((r, i) => ({ id: typeof r.id === 'string' && /^[\w-]{1,40}$/.test(r.id) ? r.id : 'r' + i, name: String(r.name == null ? '?' : r.name).slice(0, 60), kind: r.kind === 'dish' ? 'dish' : 'drink', price: Math.max(0, Math.round(numOr(r.price, 1))), enabled: r.enabled !== false, parts: cleanCounts(r.parts, LK.INGREDIENTS) })),
    time: numOr(d.time, S.time), day: Math.max(1, Math.floor(numOr(d.day, 1))), brokeDays: numOr(d.brokeDays, 0), history: Array.isArray(d.history) ? d.history : [], today: S.today });
  const od = isObj(d.order) ? d.order : {};
  S.order = { warnings: Math.max(0, numOr(od.warnings, 0)), paidStreak: Math.max(0, numOr(od.paidStreak, 0)), nextDay: Math.max(1, numOr(od.nextDay, LK.RENT.everyDays)), goodRepH: Math.max(0, numOr(od.goodRepH, 0)), squad: null };
  S.recipes = S.recipes.map(r => { for (const k in r.parts) if (!LK.INGREDIENTS[k]) delete r.parts[k]; return r; }).filter(r => Object.keys(r.parts).length);
  S.chars = [];
  for (const cd of (Array.isArray(d.chars) ? d.chars : []).filter(isObj)) {
    if (cd.kind !== 'player' && cd.kind !== 'employee') continue;
    const c = new LK.Char(cd.kind, { name: typeof cd.name === 'string' ? cd.name : undefined, female: !!cd.female, sheet: typeof cd.sheet === 'string' && own(LK.SHEETS, cd.sheet) ? cd.sheet : undefined,
      hue: numOr(cd.hue, 0), str: LK.clamp(numOr(cd.str, 5), 1, 20), sta: LK.clamp(numOr(cd.sta, 5), 1, 20), int: LK.clamp(numOr(cd.int, 5), 1, 20) });
    for (const sk of LK.SKILLS) c.skills[sk] = LK.clamp(numOr(cd.skills && cd.skills[sk], 0), 0, 100);
    Object.assign(c, { x: numOr(cd.x, c.x), y: numOr(cd.y, c.y), task: LK.TASKS.includes(cd.task) ? cd.task : 'idle', weapon: typeof cd.weapon === 'string' && own(LK.GOODS, cd.weapon) ? cd.weapon : null, cargo: LK.cleanCargo(cd.cargo), p2: !!cd.p2 });
    c.recalc(); c.hp = LK.clamp(numOr(cd.hp, c.maxHp), 1, c.maxHp); c.load = LK.cargoLoad(c.cargo);
    if (c.kind === 'employee') c.wage = LK.wageFor(c);
    if (isObj(cd.guardPost) && isFinite(cd.guardPost.x) && isFinite(cd.guardPost.y)) c.guardPost = { x: cd.guardPost.x, y: cd.guardPost.y };
    if (typeof cd.guardMode === 'string') c.guardMode = cd.guardMode;          // security mode (guards.js; unknown = bar)
    S.chars.push(c);
    if (c.kind === 'player' && !c.p2) S.player = c;
    if (c.p2) S.player2 = c;
  }
  return true;
};

// short description shown in the slot list
LK.saveMeta = function () {
  const S = LK.state;
  const m = Math.floor(S.time % 1440), clock = String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0');
  return { version: LK.VERSION, savedAt: Date.now(), day: S.day, clock, money: Math.round(S.money), rep: Math.round(S.rep),
    guests: S.chars.filter(c => c.kind === 'client' && !c.roamer && S.world.isBar(c.tx, c.ty)).length,
    staff: S.chars.filter(c => c.kind === 'employee').length, map: S.world.def.name || LK.mapId };
};

// ---------------------------------------------------------------- storage: IndexedDB + a copy in localStorage
// Mobile browsers (Android, PWAs in the background) close IndexedDB connections, and may evict a site's storage.
// So: the connection is dropped when the browser closes it and every operation retries once on a fresh one; every
// save is ALSO written to localStorage (LS + key, saves are small) and reading takes the newer of the two copies;
// the browser is asked to keep the storage (persistent, LK.saveStore.persist). Export / import to a file: below.
LK.saveStore = {
  DB: 'lakurwa', STORE: 'saves', LS: 'lakurwa_save_',
  allowed() { return !LK.consent || LK.consent.given(); },
  TIMEOUT: 4000,                                              // ms: a database that never answers must not hang the menus
  idb() {
    if (this._db) return this._db;
    this._db = new Promise((res, rej) => {
      if (typeof indexedDB === 'undefined' || !indexedDB) return rej(new Error('no IndexedDB'));
      const to = setTimeout(() => rej(new Error('IndexedDB does not answer')), this.TIMEOUT);
      let req;
      try { req = indexedDB.open(this.DB, 1); } catch (e) { clearTimeout(to); return rej(e); }
      req.onupgradeneeded = () => req.result.createObjectStore(this.STORE);
      req.onsuccess = () => {
        clearTimeout(to);
        const db = req.result;
        db.onclose = () => { this._db = null; };                       // closed by the browser (Android, storage pressure)
        db.onversionchange = () => { try { db.close(); } catch (e) { /* closing */ } this._db = null; };
        res(db);
      };
      req.onerror = () => { clearTimeout(to); rej(req.error || new Error('IndexedDB')); };
      req.onblocked = () => { clearTimeout(to); rej(new Error('IndexedDB blocked')); };
    }).catch(e => { this._db = null; throw e; });
    return this._db;
  },
  async tx1(mode, fn) {
    const db = await this.idb();
    return new Promise((res, rej) => {
      let t;
      const to = setTimeout(() => rej(new Error('IndexedDB does not answer')), this.TIMEOUT);
      try { t = db.transaction(this.STORE, mode); } catch (e) { clearTimeout(to); return rej(e); }   // "The database connection is closing"
      const r = fn(t.objectStore(this.STORE));
      t.oncomplete = () => { clearTimeout(to); res(r && r.result); };
      t.onerror = t.onabort = () => { clearTimeout(to); rej(t.error || new Error('IndexedDB')); };
    });
  },
  // one retry on a fresh connection (the old one may have been closed under us)
  async tx(mode, fn) {
    try { return await this.tx1(mode, fn); }
    catch (e) {
      const old = this._db; this._db = null;
      if (old) old.then(db => { try { db.close(); } catch (e2) { /* gone */ } }, () => {});
      return await this.tx1(mode, fn);
    }
  },
  lsGet(key) { try { return JSON.parse(localStorage.getItem(this.LS + key) || 'null'); } catch (e) { return null; } },
  lsPut(key, rec) { try { localStorage.setItem(this.LS + key, JSON.stringify(rec)); return true; } catch (e) { return false; } },
  // saved in IndexedDB and/or the localStorage copy; fails only when neither worked
  async put(key, rec) {
    if (!this.allowed()) throw new Error(LK.t('save.noConsent'));
    const copy = this.lsPut(key, rec);
    let err = null;
    try { await this.tx('readwrite', st => st.put(rec, key)); } catch (e) { err = e; }
    if (err && !copy) throw err;
    if (err) { this.lastWarn = err.message; if (LK.log) LK.log(LK.t('log.saveBackupOnly', { err: err.message }), 'warn'); }
    return true;
  },
  // the newer of the two copies (by meta.savedAt); either alone when the other is missing or broken
  // strict: throw when the database could not be read (the caller must know "empty" from "unreadable")
  async get(key, strict) {
    if (!this.allowed()) return null;
    let a = null;
    try { a = (await this.tx('readonly', st => st.get(key))) || null; } catch (e) { if (strict && typeof indexedDB !== 'undefined' && indexedDB) throw e; a = null; }
    const b = this.lsGet(key), t = r => (r && r.meta && r.meta.savedAt) || 0;
    if (a && b) return t(b) > t(a) ? b : a;
    return a || b;
  },
  async del(key) {
    try { localStorage.removeItem(this.LS + key); } catch (e) { /* ignore */ }
    try { await this.tx('readwrite', st => st.delete(key)); } catch (e) { /* the copy is gone anyway */ }
  },
  // ask the browser not to evict the saves (installed PWAs usually get it); once per session, after the consent
  persist() {
    if (this._persistAsked || !this.allowed() || typeof navigator === 'undefined' || !navigator.storage || !navigator.storage.persist) return;
    this._persistAsked = true;
    navigator.storage.persisted().then(p => p || navigator.storage.persist()).then(p => { this.persistent = !!p; }).catch(() => {});
  }
};

// ---------------------------------------------------------------- backups outside the browser: export / import a file
LK.saveFileName = (key, meta) => 'la-kurwa-' + (key || 'game') + (meta && meta.day ? '-day' + meta.day : '') + '.json';
// download a save record (or the running game when rec is null) as a .json file
LK.exportSave = async function (key) {
  const rec = key ? await LK.saveStore.get(key) : { meta: LK.saveMeta(), data: LK.encodeGame() };
  if (!rec || !rec.data) return false;
  const blob = new Blob([JSON.stringify({ lakurwa: 1, version: LK.VERSION, key: key || 'game', ...rec })], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = LK.saveFileName(key, rec.meta);
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  LK.log(LK.t('log.saveExported', { file: a.download }), 'good');
  return true;
};
// read a save file (text): the record { meta, data } or null when it is not a La Kurwa save
LK.parseSaveFile = function (text) {
  try {
    const d = JSON.parse(text);
    const rec = d && d.data && d.meta ? { meta: d.meta, data: d.data } : null;
    return rec && rec.data.world && Array.isArray(rec.data.chars) ? rec : null;
  } catch (e) { return null; }
};
// load a save file straight into the game (the player saves it into a slot himself); true = loaded
LK.loadFromFile = function (text) {
  const rec = LK.parseSaveFile(text);
  if (!rec || LK.checkSave(LK.scrubData(rec.data)) === 'broken') { LK.log(LK.t('log.importBad'), 'bad'); return false; }
  if (LK.checkSave(LK.scrubData(rec.data))) return LK.decodeGame(rec.data);   // from a newer version: says so
  if (LK.intro && LK.introAbort) LK.introAbort();
  const ok = LK.decodeGame(rec.data);
  if (ok) LK.log(LK.t('log.fileLoaded'), 'good');
  return ok;
};
// import a save file into slot `key` (stored like a normal save); true = done
LK.importSave = async function (text, key) {
  const rec = LK.parseSaveFile(text);
  if (!rec) { LK.log(LK.t('log.importBad'), 'bad'); return false; }
  rec.meta = Object.assign({}, rec.meta, { imported: true });
  await LK.saveStore.put(key, rec);
  LK.saveCache = null;
  LK.log(LK.t('log.importDone', { slot: LK.slotName(key) }), 'good');
  return true;
};

// ---------------------------------------------------------------- slots
// every slot: { key, meta } (meta = null for an empty slot); the old single save (localStorage
// 'lakurwa_save', version 1) moves into slot 1 the first time
LK.listSaves = async function () {
  await LK.migrateOldSave();
  const out = [];
  for (const key of LK.SAVE_SLOTS.concat([LK.SAVE_AUTO, LK.SAVE_BG])) {
    const rec = await LK.saveStore.get(key);
    out.push({ key, meta: rec ? rec.meta : null });
  }
  LK.saveCache = out;
  return out;
};
LK.migrateOldSave = async function () {
  let old = null;
  try { if (LK.saveStore.allowed()) old = localStorage.getItem('lakurwa_save'); } catch (e) { /* ignore */ }
  if (!old) return;
  try {
    const d = JSON.parse(old);
    // into the first slot that is surely empty (a slot that cannot be read is not "empty"); none: the old save stays where it is
    let free = null;
    for (const key of LK.SAVE_SLOTS) if (!free && !(await LK.saveStore.get(key, true))) free = key;
    if (!free) return;
    await LK.saveStore.put(free, { meta: { savedAt: Date.now(), day: d.day, money: Math.round(d.money), rep: Math.round(d.rep), old: true }, data: d });
    localStorage.removeItem('lakurwa_save');
  } catch (e) { /* keep it */ }
};
LK.saveTo = async function (key, quiet) {
  const rec = { meta: LK.saveMeta(), data: LK.encodeGame() };
  try {
    await LK.saveStore.put(key, rec);
    if (!quiet) LK.log(LK.t('log.savedSlot', { slot: LK.slotName(key) }), 'good');
    LK.saveCache = null;
    return true;
  } catch (e) {
    LK.log(LK.t('log.saveFailed', { err: e.message }), 'bad');
    if (LK.ui && LK.ui.saveFailedOffer) LK.ui.saveFailedOffer(e.message);   // keep the progress: download it as a file
    return false;
  }
};
// the app goes to the background (phones may kill it there): a quiet save into its own slot (LK.SAVE_BG - the morning
// autosave stays a restore point), at most once a minute. Only a game the player really plays: not the map behind
// the main menu, not the introduction, not a game started by a dev link (#autostart), not during a load, and not
// before LK.BG_MIN_PLAY seconds were played since it was started / loaded (a fresh game must not replace the last one)
LK.BG_MIN_PLAY = 30;
LK.autosaveHidden = function () {
  const S = LK.state;
  if (!S || S.over || LK.intro || !LK.playing || LK._loading || !LK.saveStore.allowed()) return false;
  if (!((LK.playedT || 0) >= LK.BG_MIN_PLAY)) return false;
  const now = Date.now();
  if (LK._hiddenSaveAt && now - LK._hiddenSaveAt < 60000) return false;
  LK._hiddenSaveAt = now;
  LK.saveTo(LK.SAVE_BG, true);
  return true;
};
if (typeof document !== 'undefined' && document.addEventListener) {
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') LK.autosaveHidden(); });
  if (typeof window !== 'undefined' && window.addEventListener) window.addEventListener('pagehide', () => LK.autosaveHidden());
}
LK.loadFrom = async function (key) {
  LK._loading = (LK._loading || 0) + 1;                      // no background autosave while a load is under way
  let rec;
  try { rec = await LK.saveStore.get(key); } finally { LK._loading--; }
  if (!rec || !rec.data) { LK.log(LK.t('log.noSave'), 'warn'); return false; }
  if (LK.checkSave(LK.scrubData(rec.data))) return LK.decodeGame(rec.data);   // not loadable: says why, the running game (and an introduction) stay
  if (LK.intro && LK.introAbort) LK.introAbort();          // the loaded game replaces the introduction
  const ok = LK.decodeGame(rec.data);
  if (ok) LK.log(LK.t('log.loadedSlot', { slot: LK.slotName(key) }), 'good');
  return ok;
};
LK.slotName = key => key === LK.SAVE_AUTO ? LK.t('save.auto') : key === LK.SAVE_BG ? LK.t('save.bg') : LK.t('save.slot', { n: LK.SAVE_SLOTS.indexOf(key) + 1 });
// the newest save of all (main menu "Continue")
LK.latestSave = async function () {
  const list = await LK.listSaves();
  return list.filter(s => s.meta).sort((a, b) => b.meta.savedAt - a.meta.savedAt)[0] || null;
};
// kept for the old calls: autosave every morning
LK.save = function (auto) { return LK.saveTo(auto ? LK.SAVE_AUTO : 'slot1', !!auto); };
LK.hasSave = () => !!(LK.saveCache && LK.saveCache.some(s => s.meta));
