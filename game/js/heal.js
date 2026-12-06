// La Kurwa - employees heal at an aid kit (furniture tag 'aid').
//   An employee below LK.HEAL.below of his health walks to the nearest free, reachable aid kit when his work does not
//   need him right now; below LK.HEAL.critical he goes even when it does. There he heals LK.HEAL.rate of his max HP
//   per second (chunks of 1 s, job 'heal'), until he is whole. He stops early - but only after he got back at least
//   LK.HEAL.minGain of his max HP - when his work needs him (LK.taskNeeded): security a thief / fight / rat in the bar,
//   the cook a dish waiting, the bartender an order waiting, anybody a knocked-out colleague. After stopping early
//   he does not go back for LK.HEAL.cooldown s (no running to and fro). One person per aid kit.
//   (Knocked-out staff dragged to an aid kit wake up faster - chars.js; that is separate.)
'use strict';

LK.HEAL = { below: 0.6, critical: 0.25, rate: 0.025, minGain: 0.1, chunk: 1, cooldown: 20 };

// does c's job need him right now?
LK.taskNeeded = function (c) {
  const S = LK.state, w = S.world;
  if (S.chars.some(v => v.isStaff() && v !== c && v.ko > 0 && !v.dragBy && !v.rescued)) return true;   // a colleague to rescue
  if (c.task === 'cook') return S.orders.some(o => o.state === 'kitchen' && !o.worker);
  if (c.task === 'bartender') return S.orders.some(o => (o.state === 'placed' || o.state === 'bar') && !o.worker);
  if (c.task === 'security' && LK.guardMode && LK.guardMode(c) !== 'bar') return !!LK.guardThreat(c);   // follow / stay / road (guards.js)
  if (c.task === 'security') {
    if (S.chars.some(o => LK.knownThief && LK.knownThief(o) && o.active)) return true;
    if (S.chars.some(o => o.active && ((o.kind === 'client' && o.hostile && LK.ghoulInBar(o) && (w.isBar(o.tx, o.ty) || (o.hostile.isStaff && o.hostile.isStaff()))) ||
      (LK.feralOn && LK.feralOn(o) && (o.roamer ? w.isBar(o.tx, o.ty) || (LK.ghoulHeadingIn && LK.ghoulHeadingIn(o)) : LK.dist(o.x, o.y, c.x, c.y) < 15))))) return true;
    if (!(LK.altarActive && LK.altarActive()) && S.chars.some(o => o.kind === 'rat' && !o.guardian && o.active && LK.ratCatchable && LK.ratCatchable(o) && w.isBar(o.tx, o.ty))) return true;
  }
  return false;
};
const healingAt = (kit, except) => LK.state.chars.some(o => o !== except && o.job && o.job.type === 'heal' && o.job.kit === kit);
// the nearest built aid kit nobody heals at that c can walk to
LK.freeAidKit = function (c) {
  const w = LK.state.world;
  return w.objsWithTag('aid', true).filter(o => !healingAt(o, c))
    .sort((a, b) => LK.dist(a.x, a.y, c.x, c.y) - LK.dist(b.x, b.y, c.x, c.y))
    .find(o => w.findPath(c.tx, c.ty, LK.besideGoal(o), o.x, o.y) !== null) || null;
};
// employeeAI: start healing when hurt (true = he goes)
LK.healCheck = function (c) {
  const H = LK.HEAL, S = LK.state;
  if (c.kind !== 'employee' || c.hostile || c.ko > 0 || c.hp >= c.maxHp * H.below) return false;
  if (c.healPause && S.simT < c.healPause) return false;
  if (c.hp >= c.maxHp * H.critical && LK.taskNeeded(c)) return false;
  const kit = LK.freeAidKit(c);
  if (!kit) { c.healPause = S.simT + 5; return false; }            // none free / reachable: look again in a few seconds
  c.job = LK.newJob('heal', { kit, gained: 0 });
  c.say(LK.t('say.healGo'), 2);
  return true;
};
LK.JOBS = LK.JOBS || {};
LK.JOBS.heal = function (c, j) {
  const H = LK.HEAL, w = LK.state.world, kit = j.kit;
  if (!w.objects.includes(kit) || !kit.built) return 'done';
  if (j.phase === 'go') {
    const r = LK.jobGo(c, j, LK.besideGoal(kit), kit.x, kit.y);
    if (r === 'fail') return 'fail';
    if (r) j.phase = 'heal';
    return;
  }
  if (!LK.besideGoal(kit)(c.tx, c.ty)) { j.phase = 'go'; return; }
  if (c.hp >= c.maxHp - 0.5) { c.hp = c.maxHp; c.say(LK.t('say.healed'), 1.5); return 'done'; }
  if (j.gained >= c.maxHp * H.minGain - 1e-6 && LK.taskNeeded(c)) {       // healed enough to go back: duty calls
    c.say(LK.t('say.healStop'), 2);
    c.healPause = LK.state.simT + H.cooldown;
    return 'done';
  }
  c.faceTo(kit.x + 0.5, kit.y + 0.5);
  c.startWork(H.chunk, LK.t('work.healing'), () => {
    const add = Math.min(c.maxHp - c.hp, c.maxHp * H.rate * H.chunk);
    c.hp += add; j.gained += add;
  }, 'interact');
};
