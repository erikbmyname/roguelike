// Turn-based ship combat. Pure logic with no randomness and no DOM, so the same rules from
// the same position always play out the same way: a different result comes from what you changed.
//
// A unit is { side, x, y, hull, shield, heat, range, speed, weapons, program, ... }. Each turn
// it takes one decision, from its program (see rules.js) or from the player. `Units` keeps
// ships in a coarse grid so looking for a target only checks nearby cells, never every ship.
import { decide, lineText, lineName, LOW } from "./rules.js?v=31";
import { shipStats, weaponsOf, defaultLoadout } from "./ships.js?v=31";

export const MAX_HEAT = 10;
export const COOLING = 2; // heat lost at the end of every turn
export const FIRE_HEAT = 3;
export const RETREAT_HEAT = 3;
export const VENT = 6;
export const RESTART_HEAT = 4; // heat left after an overheated ship has sat out a turn
export const WAKE_RANGE = 9; // a sleeping husk notices you this close...
export const BUSY_RANGE = 5; // ...or this close once you're fighting another
export const SIGHT = 13; // further than this and a ship has lost its target

export const distance = (a, b) => Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y));

// --- Ships in space -------------------------------------------------------------------

const CELL = 8;
const key = (cx, cy) => (cx + 32768) * 65536 + (cy + 32768);

export class Units {
  // walkable(x, y): whether terrain lets a ship through.
  constructor(walkable = () => true) {
    this.walkable = walkable;
    this.cells = new Map();
    this.all = new Set();
  }

  add(u) {
    this.all.add(u);
    const k = key(Math.floor(u.x / CELL), Math.floor(u.y / CELL));
    if (!this.cells.has(k)) this.cells.set(k, []);
    this.cells.get(k).push(u);
    u.cell = k;
  }

  remove(u) {
    if (!this.all.delete(u)) return;
    const list = this.cells.get(u.cell);
    list.splice(list.indexOf(u), 1);
    if (!list.length) this.cells.delete(u.cell);
  }

  move(u, x, y) {
    u.x = x;
    u.y = y;
    if (key(Math.floor(x / CELL), Math.floor(y / CELL)) === u.cell) return;
    this.remove(u);
    this.add(u);
  }

  // Calls fn for each unit in the cells that overlap the square of `radius` around (x, y).
  near(x, y, radius, fn) {
    for (let cy = Math.floor((y - radius) / CELL); cy <= Math.floor((y + radius) / CELL); cy++) {
      for (let cx = Math.floor((x - radius) / CELL); cx <= Math.floor((x + radius) / CELL); cx++) {
        const list = this.cells.get(key(cx, cy));
        if (list) for (const u of list) fn(u);
      }
    }
  }

  at(x, y) {
    return this.cells.get(key(Math.floor(x / CELL), Math.floor(y / CELL)))?.find((u) => u.x === x && u.y === y) ?? null;
  }

  nearestEnemy(me, radius = SIGHT) {
    let best = null, bestD = radius + 1;
    this.near(me.x, me.y, radius, (u) => {
      if (u.side === me.side || u.asleep || u.hull <= 0) return;
      const d = distance(me, u);
      if (d < bestD) { best = u; bestD = d; }
    });
    return best;
  }

  free(x, y) {
    return this.walkable(x, y) && !this.at(x, y);
  }
}

// --- Building units -------------------------------------------------------------------

// The player's ship as a unit. `range` is where every gun can hit; longer guns can still
// fire from further out.
export function heroUnit(loadout, program, pos) {
  const s = shipStats(loadout);
  const weapons = weaponsOf(loadout);
  return unit({
    side: "player", name: loadout.name, ...pos, program, weapons,
    range: weapons.length ? Math.min(...weapons.map((w) => w.range)) : 0,
    speed: Math.max(1, Math.min(3, Math.round(s.cruise / 2))),
    hull: 20 + s.armor, shield: s.shield,
  });
}

// Husks are built like the hull that suits their part of the galaxy (see dangerAt in region.js),
// whatever you fly.
export const TIER_HULLS = ["scout", "corvette", "frigate", "cruiser"];
export const HUSK_MINDS = {
  doubting: { rules: [{ when: "in_range", act: "fire", loop: 0 }], otherwise: { act: "approach", loop: 0 } },
  obsessed: { rules: [{ when: "in_range", act: "fire", loop: 2 }], otherwise: { act: "approach", loop: 0 } },
};

// tough: 0 to 6, each worth 10% more hull.
export function huskUnit(hullId, mind, tough, pos) {
  const ref = shipStats(defaultLoadout(hullId));
  return unit({
    side: "husk", name: "Husk", asleep: true, ...pos, mind, program: HUSK_MINDS[mind],
    weapons: [{ range: 5, damage: Math.max(1, Math.floor((20 + ref.armor + ref.shield) / 11)) }],
    range: 5, speed: 2,
    hull: Math.round(ref.damage * 3.5 * (1 + 0.1 * Math.min(tough, 6))), shield: 0,
  });
}

function unit(u) {
  return { facing: 0, heat: 0, maxHeat: MAX_HEAT, overheated: false, braced: false, hit: false, seen: new Set(), ...u, maxHull: u.hull, maxShield: u.shield };
}

// --- One turn -------------------------------------------------------------------------

const DIRS = [[0, -1], [1, -1], [1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1]]; // facing order

// One tile toward (sign 1) or away from (sign -1) a target, sliding round obstacles. Greedy:
// it looks at the 8 neighbours and never searches for a path.
function stepRelative(units, u, foe, sign) {
  const score = (x, y) => sign * (Math.max(Math.abs(x - foe.x), Math.abs(y - foe.y)) + Math.hypot(x - foe.x, y - foe.y) / 100);
  let best = null, bestScore = score(u.x, u.y);
  DIRS.forEach(([dx, dy], f) => {
    const s = score(u.x + dx, u.y + dy);
    if (s < bestScore && units.free(u.x + dx, u.y + dy)) { best = f; bestScore = s; }
  });
  if (best === null) return false;
  u.facing = best;
  units.move(u, u.x + DIRS[best][0], u.y + DIRS[best][1]);
  return true;
}

function face(u, foe) {
  if (foe.x === u.x && foe.y === u.y) return;
  u.facing = (Math.round(Math.atan2(foe.x - u.x, u.y - foe.y) / (Math.PI / 4)) + 8) % 8;
}

function hurt(foe, damage) {
  // An overheated ship is wide open: double damage, and its shields are down.
  let left = foe.overheated ? damage * 2 : foe.braced ? Math.ceil(damage / 4) : damage;
  const total = left;
  const soak = foe.overheated ? 0 : Math.min(foe.shield, left);
  foe.shield -= soak;
  left -= soak;
  foe.hull = Math.max(0, foe.hull - left);
  foe.hit = true;
  return total;
}

// Does an action once. Returns { ok, dealt, why }: `ok` false means the turn was wasted.
function perform(units, u, foe, decision) {
  switch (decision.act) {
    case "fire": {
      const d = distance(u, foe);
      const damage = u.weapons.reduce((sum, w) => sum + (w.range >= d ? w.damage : 0), 0);
      face(u, foe);
      if (!u.weapons.length) return { ok: false, dealt: 0, why: "no weapons fitted" };
      u.heat += FIRE_HEAT;
      if (!damage) return { ok: false, dealt: 0, why: "out of range" };
      return { ok: true, dealt: hurt(foe, damage) };
    }
    case "approach":
    case "retreat": {
      const away = decision.act === "retreat";
      if (away) u.heat += RETREAT_HEAT;
      let moved = 0;
      for (let i = 0; i < u.speed + (away ? 1 : 0); i++) {
        if (!away && distance(u, foe) <= 1) break;
        if (!stepRelative(units, u, foe, away ? -1 : 1)) break;
        moved++;
      }
      return { ok: moved > 0, dealt: 0, why: moved ? "" : away ? "cornered" : "no way closer" };
    }
    case "move": { // by hand only: decision.dir, sliding along walls
      const [dx, dy] = decision.dir;
      let moved = 0;
      for (let i = 0; i < u.speed; i++) {
        const go = [[dx, dy], ...(dx && dy ? [[dx, 0], [0, dy]] : [])].find(([x, y]) => units.free(u.x + x, u.y + y));
        if (!go) break;
        u.facing = DIRS.findIndex(([x, y]) => x === go[0] && y === go[1]);
        units.move(u, u.x + go[0], u.y + go[1]);
        moved++;
      }
      return { ok: moved > 0, dealt: 0, why: moved ? "" : "blocked" };
    }
    case "vent":
      u.heat = Math.max(0, u.heat - VENT);
      return { ok: true, dealt: 0 };
    case "brace":
      u.braced = true;
      return { ok: true, dealt: 0 };
  }
  throw new Error(`Unknown action ${decision.act}`);
}

// Takes a unit's whole turn. `decision` comes from decide() or the player; null drifts.
// Returns { shutdown } or { times, dealt, ok, why, overheated }.
export function takeTurn(units, u, foe, decision) {
  u.braced = false;
  const result = { shutdown: false, times: 0, dealt: 0, ok: true, why: "", overheated: false };
  if (u.overheated) {
    u.overheated = false;
    u.heat = RESTART_HEAT;
    u.hit = false;
    result.shutdown = true;
    return result;
  }
  if (decision) {
    for (let i = 0; i < Math.max(1, decision.loop || 1); i++) {
      // A LOOP keeps going only while its own line is still the one that applies.
      if (i > 0 && (foe.hull <= 0 || decide(u.program, u, foe, distance(u, foe))?.rule !== decision.rule)) break;
      const r = perform(units, u, foe, decision);
      u.heat += i; // each repeat runs hotter than the last
      result.times++;
      result.dealt += r.dealt;
      if (!r.ok && i === 0) { result.ok = false; result.why = r.why; }
      if (u.heat >= u.maxHeat) {
        u.heat = u.maxHeat;
        u.overheated = result.overheated = true;
      }
      if (!r.ok || u.overheated) break;
    }
  }
  if (!u.overheated) u.heat = Math.max(0, u.heat - COOLING);
  if (!u.hit && u.shield < u.maxShield) u.shield = Math.min(u.maxShield, u.shield + Math.ceil(u.maxShield / 10));
  u.hit = false;
  return result;
}

// --- The player's fight ---------------------------------------------------------------

// What a ship does when none of its rules apply.
export const INSTINCT = { act: "approach", loop: 0, rule: null };

export class Fight {
  // foes: the husks already awake, or null to wake the nearest.
  constructor(units, hero, foes = null) {
    this.units = units;
    this.hero = hero;
    this.foes = foes ?? [];
    this.history = []; // one entry per player turn, for the loss report
    this.over = null; // "won", "lost" or "escaped"
    if (!foes) this.wake();
  }

  // Wakes sleeping husks near the hero: any within BUSY_RANGE, and the nearest within WAKE_RANGE
  // if nothing else is awake. Returns the new ones.
  wake() {
    let found = [];
    this.units.near(this.hero.x, this.hero.y, WAKE_RANGE, (u) => {
      if (u.side === "husk" && u.hull > 0 && !this.foes.includes(u) && distance(u, this.hero) <= WAKE_RANGE) found.push(u);
    });
    const close = found.filter((u) => distance(u, this.hero) <= BUSY_RANGE);
    found = close.length || this.foes.length ? close : found.sort((a, b) => distance(a, this.hero) - distance(b, this.hero)).slice(0, 1);
    for (const u of found) {
      this.foes.push(u);
      u.asleep = false;
    }
    return found;
  }

  get target() {
    return this.units.nearestEnemy(this.hero);
  }

  // The line of the mind that would act now, or null.
  next() {
    const foe = this.target;
    return foe && !this.hero.overheated ? decide(this.hero.program, this.hero, foe, distance(this.hero, foe)) : null;
  }

  // Plays the player's decision and then every foe's turn. Returns events for the screen:
  // { unit, foe, decision, result, from }.
  turn(decision) {
    const { hero, units } = this;
    const foe = this.target;
    const events = [];
    const play = (u, target, d) => {
      const from = { x: u.x, y: u.y };
      const result = takeTurn(units, u, target, d);
      events.push({ unit: u, foe: target, decision: d, result, from });
      return result;
    };
    const entry = {
      turn: this.history.length + 1,
      hull: hero.hull, maxHull: hero.maxHull, heat: hero.heat, distance: distance(hero, foe), inRange: distance(hero, foe) <= hero.range,
      rule: decision?.rule ?? null, act: decision?.act ?? null, loop: decision?.loop ?? 0,
      line: decision?.rule != null ? lineText(hero.program, decision.rule) : null,
      // Low hull: did the line that ran answer it, or is there one it never got to?
      forLowHull: hero.program.rules[decision?.rule]?.when === "hull_low",
      hasLowHull: hero.program.rules.some((r) => r.when === "hull_low"),
    };
    Object.assign(entry, play(hero, foe, decision));
    const before = hero.hull + hero.shield;
    for (const f of [...this.foes]) {
      if (f.hull <= 0 || hero.hull <= 0) continue;
      const d = distance(f, hero) <= SIGHT ? decide(f.program, f, hero, distance(f, hero)) : null;
      const r = play(f, hero, d);
      if (d && !r.shutdown) f.seen.add(d.rule); // you learn a husk's rules by watching it
    }
    entry.taken = before - hero.hull - hero.shield;
    entry.hullAfter = hero.hull;
    this.history.push(entry);
    for (const f of this.foes) if (f.hull <= 0) units.remove(f);
    for (const f of this.foes) f.asleep = distance(f, hero) > SIGHT;
    this.foes = this.foes.filter((f) => f.hull > 0 && !f.asleep);
    if (hero.hull <= 0) this.over = "lost";
    else {
      this.wake();
      if (!this.foes.length) this.over = events.some((e) => e.foe.side === "husk" && e.foe.hull <= 0) ? "won" : "escaped";
    }
    return events;
  }
}

// How a fight would go from here if the hero only followed its rules (or INSTINCT when none applies).
// `sleepers` are husks that could wake and join in. With no foes, the nearest sleeper wakes first.
// There are no dice, so this is what would happen. Returns { won, hull }: won is null if neither
// side wins. Nothing you pass in is changed.
export function forecast(hero, foes, walkable, sleepers = []) {
  const units = new Units(walkable), me = { ...hero, asleep: false };
  units.add(me);
  const clone = (f) => { const c = { ...f, seen: new Set() }; units.add(c); return c; };
  const awake = foes.map(clone);
  sleepers.forEach(clone);
  const fight = new Fight(units, me, awake.length ? awake : null);
  for (let i = 0; i < 80 && !fight.over; i++) fight.turn(me.overheated ? null : fight.next() ?? INSTINCT);
  return { won: fight.over === "won" ? true : fight.over === "lost" ? false : null, hull: Math.ceil(me.hull) };
}

// The same for a sleeping husk, if you fly straight at it from where you are.
export function forecastAsleep(hero, husk, walkable, sleepers = []) {
  const d = Math.max(1, distance(hero, husk)), k = Math.min(1, WAKE_RANGE / d);
  const at = { x: husk.x + Math.round((hero.x - husk.x) * k), y: husk.y + Math.round((hero.y - husk.y) * k) };
  const heat = Math.max(0, hero.heat - COOLING * Math.ceil(Math.max(0, d - WAKE_RANGE))); // it cools on the way
  return forecast({ ...hero, ...at, heat, overheated: false }, [{ ...husk, asleep: false }], walkable, sleepers.filter((u) => u !== husk));
}

// --- Why did I lose? ------------------------------------------------------------------

const times = (n) => (n === 1 ? "once" : n === 2 ? "twice" : `${n} times`);
const who = (rule) => (rule === null ? "You" : lineName(rule));

// Reads a lost fight's history and works out what cost the most hull. Returns
// { findings: [{ rule, line, cost, text, fix }] worst first, byLine: [totals per decider] }.
// `rule` is null when the player was flying by hand.
export function explainLoss(history) {
  const groups = new Map();
  const add = (kind, h, cost) => {
    const k = `${kind}|${h.rule}|${h.line}`;
    const g = groups.get(k) ?? { kind, rule: h.rule, line: h.line, first: h, cost: 0, n: 0, why: h.why };
    g.cost += cost;
    g.n++;
    groups.set(k, g);
  };
  history.forEach((h, i) => {
    if (h.shutdown) return;
    const next = history[i + 1];
    if (h.act === "move" && h.inRange) add("idle", h, h.taken);
    else if (h.overheated) add("overheat", h, h.taken + (next?.shutdown ? next.taken : 0));
    else if (!h.ok) add("wasted", h, h.taken);
    else if (h.hull / h.maxHull < LOW && (h.act === "fire" || h.act === "approach") && !h.forLowHull) add("lowhull", h, h.taken);
  });
  const findings = [...groups.values()].filter((g) => g.cost > 0).sort((a, b) => b.cost - a.cost).map((g) => {
    const name = who(g.rule);
    const base = { rule: g.rule, line: g.line, cost: g.cost };
    if (g.kind === "overheat") return { ...base,
      text: `${name} overheated the ship ${times(g.n)}, first on turn ${g.first.turn}. You sat out the next turn taking double damage, and it cost you ${g.cost}.`,
      fix: g.first.loop ? "Repeat fewer times, or put a rule above it that vents when heat is high." : "Put a rule above it that vents when heat is high, or vent by hand." };
    if (g.kind === "idle") return { ...base,
      text: `You moved by hand ${times(g.n)} with the enemy in range. Moving takes your whole turn, so you didn't shoot, and it cost you ${g.cost}.`,
      fix: "Press Space to let your rules take a turn, or P to let them fight." };
    if (g.kind === "wasted") return { ...base,
      text: `${name} wasted a turn ${times(g.n)} (${g.why}), which cost you ${g.cost}.`,
      fix: g.why === "out of range" ? "Only fire when the enemy is in range." : g.why === "no weapons fitted" ? "Fit a weapon in the shipyard." : "Give the ship something else to do there." };
    return { ...base,
      text: `Your hull fell under 40% by turn ${g.first.turn} and ${g.rule === null ? "you" : name} kept ${g.first.act === "fire" ? "firing" : "closing in"}. That cost you ${g.cost}.`,
      fix: g.rule !== null && g.first.hasLowHull ? "Move your low hull rule above it, so it gets its turn." : "Add a rule for low hull, such as retreat or brace, above it." };
  });
  const byLine = new Map();
  for (const h of history) {
    const k = h.shutdown ? "shutdown" : `${h.rule}|${h.line}`;
    const t = byLine.get(k) ?? { rule: h.rule, line: h.line, shutdown: h.shutdown, turns: 0, dealt: 0, taken: 0 };
    t.turns++;
    t.dealt += h.dealt;
    t.taken += h.taken;
    byLine.set(k, t);
  }
  const totals = [...byLine.values()].sort((a, b) => b.taken - a.taken);
  if (!findings.length) {
    const worst = totals.find((t) => !t.shutdown) ?? totals[0];
    findings.push({ rule: worst.rule, line: worst.line, cost: worst.taken,
      text: `${who(worst.rule)} made the call on ${worst.turns} turn${worst.turns === 1 ? "" : "s"}, dealing ${worst.dealt} and taking ${worst.taken}. The husk simply won that trade.`,
      fix: "Deal damage faster, or fire first from further away." });
  }
  return { findings, byLine: totals };
}
