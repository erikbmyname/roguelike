// Your ships. You fly one (phase "piloted") and can jump to any other; the rest follow a program
// built from the same shards. Their orders are whole jobs ("survey the nearest unknown star"), so flying,
// avoiding rocks and docking cost nothing, and shards only buy judgment.
//
// A program is { rules: [{ when, act }], order: { act, loop }, otherwise: { act, loop } | null }:
//   rules      exceptions, checked first and from the top. Each uses an IF shard.
//   order      the job. Free. Done once, or again and again if it holds a LOOP shard.
//   otherwise  what to do when nothing above applies. Uses an ELSE shard.
//
// Time only passes when the player moves or waits. A ship isn't simulated in between: it has
// one next event (`until`), and `advance` handles the events that have come due. Its position
// in between is worked out when something wants to draw it.
//
// Pure logic, no DOM, so tests run it in Node.
import { starInCell, starCellAt, STAR_CELL, Galaxy } from "./galaxy.js?v=23";
import { StarSystem } from "./system.js?v=23";
import { huskPosts } from "./husks.js?v=23";
import { TERRAIN } from "./tiles.js?v=23";
import { hash2 } from "./rng.js?v=23";
import { SHARDS } from "./rules.js?v=23";
import { shipStats, validLoadout, defaultLoadout } from "./ships.js?v=23";
import { SERVICES, BERTHS, MAX_DESIGNS, planFor, replaces, newStation, validStation, designOf } from "./stations.js?v=23";

export const DAY = 10; // clock ticks
// What the player's own movement costs, per tile.
export const TICKS = { system: 1, stars: DAY, region: 64 * DAY };

export const MAX_WEAR = 10;
const HIT = 0.2; // share of a full hull lost each time a husk spots the ship
const SPOT_CHANCE = 0.25; // per husk, per survey
const WEAR = 1; // per survey...
const LOOP_WEAR = 2; // ...or this much when a LOOP drives it
const RESTART_WEAR = 4; // wear left after a breakdown
const SURVEY_RANGE = 40; // star-map tiles
const SURVEY_TIME = 15 * DAY;
const REPAIR_TIME = 10 * DAY;
const ADRIFT_TIME = 20 * DAY;
const WATCH_TIME = 15 * DAY; // how often husks get a chance at a ship parked in their system
export const JUMP_RECHARGE = 20 * DAY;
const CROWD = 4;
const ROMAN = ["II", "III", "IV", "V", "VI", "VII", "VIII", "IX"];
const markName = (base, mark) => (mark > 1 ? `${base} ${ROMAN[mark - 2] ?? mark}` : base);

// What the first explorer is built from. Armed, because you may wake up in it.
const EXPLORER_LOADOUT = { name: "Pathfinder", hull: "corvette", modules: { nose: "laser_m", wings: "laser_s", engines: "ion_m", util: "sensor_s" } };

// test(ship, husks in the system it is surveying)
export const TRIP_CONDITIONS = {
  hull_low: { label: "its hull is under 40%", test: (s) => s.hull < s.maxHull * 0.4 },
  wear_high: { label: "its wear is 60% or more", test: (s) => s.wear >= MAX_WEAR * 0.6 },
  spotted: { label: "a husk has spotted it", test: (s) => !!s.spotted },
  crowded: { label: `${CROWD} or more husks are here`, test: (s, husks) => husks >= CROWD },
};

export const TRIP_ACTIONS = {
  dock: { label: "dock for repairs" },
  skip: { label: "break off and skip this star" },
  hold: { label: "stop and wait for me" },
};

// Jobs, for the order and the ELSE line.
export const ORDERS = {
  survey: { label: "survey the nearest unknown star", survey: true },
  coreward: { label: "survey toward the core", survey: true },
};
export const ELSE_ACTIONS = { dock: TRIP_ACTIONS.dock, ...ORDERS };

export const newProgram = () => ({ rules: [], order: { act: "survey", loop: false }, otherwise: null });

export const usedByProgram = (p) => ({
  if: p.rules.length,
  else: p.otherwise ? 1 : 0,
  loop: (p.order.loop ? 1 : 0) + (p.otherwise?.loop ? 1 : 0),
});

export function tripLineText(p, line) {
  const act = (l) => `${l.loop ? "LOOP " : ""}${ELSE_ACTIONS[l.act].label}`;
  if (line === "recall") return "Your recall";
  if (line === "order") return act(p.order);
  if (line === "else") return `ELSE ${act(p.otherwise)}`;
  return `IF ${TRIP_CONDITIONS[p.rules[line].when].label} THEN ${TRIP_ACTIONS[p.rules[line].act].label}`;
}

// Fix up a program from storage. `spare` is what's left of the shards you own; it's used up.
function validProgram(p, spare) {
  const out = newProgram();
  if (!p || typeof p !== "object") return out;
  const take = (k) => spare[k] > 0 && !!spare[k]--;
  for (const r of Array.isArray(p.rules) ? p.rules : []) {
    if (r && Object.hasOwn(TRIP_CONDITIONS, r.when) && Object.hasOwn(TRIP_ACTIONS, r.act) && take("if")) out.rules.push({ when: r.when, act: r.act });
  }
  if (p.order && Object.hasOwn(ORDERS, p.order.act)) out.order = { act: p.order.act, loop: !!p.order.loop && take("loop") };
  if (p.otherwise && Object.hasOwn(ELSE_ACTIONS, p.otherwise.act) && take("else")) {
    out.otherwise = { act: p.otherwise.act, loop: !!p.otherwise.loop && !!ORDERS[p.otherwise.act] && take("loop") };
  }
  return out;
}

const keyOf = (p) => `${p.x},${p.y}`;
const maxHullOf = (loadout) => 20 + shipStats(loadout).armor; // the same as in a fight, see combat.js
const hasShards = (ship) => Object.values(usedByProgram(ship.program)).some(Boolean);
const gap = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const copy = (o) => JSON.parse(JSON.stringify(o));
export const shardList = (n) => Object.keys(SHARDS).filter((k) => n[k] > 0).map((k) => `${n[k]} ${SHARDS[k].word}`).join(", ");
const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

export class Fleet {
  // cleared(): the player's record of destroyed husks, { star seed: { husk id: ... } }.
  // spare: shards not used by the player's own ship, for checking saved programs.
  // pool(): the same, up to date, for the stations that hand them out.
  // flagship: the loadout of the ship you start in.
  constructor(seed, { saved = null, flagship = defaultLoadout("scout"), cleared = () => ({}), spare = { if: 0, else: 0, loop: 0 }, pool = () => spare } = {}) {
    this.seed = seed;
    this.cleared = cleared;
    this.pool = pool;
    this.facts = new Map(); // star seed -> what a survey finds there
    this.reports = []; // news since the last takeReports()
    const ok = saved && saved.seed === seed && Array.isArray(saved.ships) && (saved.ships.length || saved.stations) && saved.known && saved.home;
    this.time = ok ? Number(saved.time) || 0 : 0;
    this.known = ok ? saved.known : {}; // "x,y" of a star -> 1 visited by you, 2 surveyed
    this.home = ok ? saved.home : this.findHome();
    this.wrecks = ok && Array.isArray(saved.wrecks) ? saved.wrecks : []; // { x, y, seed, name, shards }
    this.news = ok && Array.isArray(saved.news) ? saved.news : []; // the last few reports: { day, text, fix? }
    this.jumpAt = ok ? saved.jumpAt ?? null : null; // when you can jump again, or null for now
    this.owed = ok && saved.owed ? { ...saved.owed } : {}; // design -> ships of it lost and not rebuilt
    this.marks = ok && saved.marks ? { ...saved.marks } : {}; // design -> the highest mark built
    this.known[keyOf(this.home)] ??= 2;
    const left = { ...spare };
    // Shards in wrecks come out of the pool too. If the numbers don't add up, forget the wrecks.
    for (const w of this.wrecks) for (const k of Object.keys(SHARDS)) left[k] -= w.shards?.[k] ?? 0;
    if (Object.values(left).some((n) => n < 0)) {
      this.wrecks = [];
      Object.assign(left, spare);
    }
    this.ships = ok ? saved.ships.map((s) => this.restore(s, left, saved.built)) : [this.launchShip({ base: "Pathfinder", loadout: EXPLORER_LOADOUT })];
    // A new game, or a save from before your own ship was part of the fleet.
    if (!ok || (!saved.stations && !saved.ships.some((s) => s.loadout))) {
      const { x, y } = new Galaxy(seed).spawn;
      this.ships.push({ ...this.launchShip({ base: flagship.name, loadout: flagship, flagship: true }), x, y, phase: "piloted" });
    }
    const stations = ok && Array.isArray(saved.stations) ? saved.stations : [];
    this.stations = stations.map((s) => validStation(s, left, validProgram)).filter(Boolean);
    if (!this.stationAt(this.home)) this.openHome();
  }

  // Your home port, holding the designs of the ships you have. Before Build 22 it replaced lost
  // ships by itself, so finish any it had promised.
  openHome() {
    const lost = this.ships.find((s) => s.phase === "lost");
    const station = newStation({ ...this.home, name: this.stationName(this.home) }, this.ships.map((s) => this.designFrom(s))
      .filter((d, i, all) => all.findIndex((o) => o.name === d.name) === i));
    this.stations.unshift(station);
    this.ships = this.ships.filter((s) => s.phase !== "lost");
    if (lost) {
      this.marks[lost.base] = lost.mark;
      station.job = { act: "build", line: "order", design: { ...designOf(station, lost.base), launch: false }, start: lost.start, until: lost.until };
    }
  }

  toJSON() {
    const { seed, time, jumpAt, known, home, wrecks, news, ships, stations, owed, marks } = this;
    return { seed, time, jumpAt, known, home, wrecks, news, ships, stations, owed, marks };
  }

  // A ship from storage. Explorers saved before Build 21 have no loadout; `built` counted them.
  restore(s, spare, built) {
    const loadout = s.loadout ? validLoadout(s.loadout) : { ...EXPLORER_LOADOUT, name: s.name };
    const maxHull = maxHullOf(loadout);
    const ship = { base: "Pathfinder", mark: Number(built) || 1, flagship: false, at: null, ...s, loadout, maxHull, hull: Math.min(s.hull, maxHull), program: validProgram(s.program, spare) };
    if (ship.phase === "waiting") ship.until ??= this.nextWatch(ship);
    ship.wants = s.wants ? validProgram(s.wants, { if: Infinity, else: Infinity, loop: Infinity }) : null;
    return ship;
  }

  // --- The map ---

  star(p) {
    return starCellAt(this.seed, p.x, p.y);
  }

  // The star exactly at a spot, or null in open space.
  starAt(p) {
    const s = this.star(p);
    return s && s.x === p.x && s.y === p.y ? s : null;
  }

  placeName(p) {
    return this.starAt(p)?.name ?? (keyOf(p) === keyOf(this.home) ? "home" : "open space");
  }

  // What a survey of a star finds. Read straight from the system's seed, so it's what you
  // will really see there.
  factsOf(star) {
    let f = this.facts.get(star.seed);
    if (!f) {
      const sys = new StarSystem({ ...star, nebula: null });
      const count = (test) => sys.bodies.filter(test).length;
      f = {
        planets: count((b) => b.kind.enter === "land" && b.kind !== TERRAIN.MOON),
        moons: count((b) => b.kind === TERRAIN.MOON),
        stations: count((b) => b.kind === TERRAIN.STATION),
        belts: sys.belts.length,
        posts: huskPosts(sys).map((p) => p.id),
      };
      this.facts.set(star.seed, f);
    }
    return f;
  }

  husksAt(star) {
    const cleared = this.cleared()[star.seed] ?? {};
    return this.factsOf(star).posts.filter((id) => !(id in cleared));
  }

  describe(star) {
    const f = this.factsOf(star), husks = this.husksAt(star).length;
    return [plural(f.planets, "planet"), f.stations && plural(f.stations, "station"), f.belts && plural(f.belts, "asteroid belt"), husks ? plural(husks, "husk") : "no husks"].filter(Boolean).join(", ");
  }

  visit(star) {
    this.known[keyOf(star)] ??= 1;
  }

  // The station system nearest to where you start.
  findHome() {
    const g = new Galaxy(this.seed), s = g.spawn;
    const stars = this.starsNear(s, 150);
    const { x, y } = stars.find((t) => this.factsOf(t).stations) ?? stars[0] ?? s;
    return { x, y };
  }

  // Stars within `range` tiles, nearest first.
  starsNear(p, range) {
    const out = [];
    const cx = Math.floor(p.x / STAR_CELL), cy = Math.floor(p.y / STAR_CELL), r = Math.ceil(range / STAR_CELL);
    for (let y = cy - r; y <= cy + r; y++) {
      for (let x = cx - r; x <= cx + r; x++) {
        const s = starInCell(this.seed, x, y);
        if (s && gap(s, p) <= range) out.push(s);
      }
    }
    return out.sort((a, b) => gap(a, p) - gap(b, p));
  }

  targetFor(ship, act) {
    const taken = new Set(ship.skipped);
    for (const s of this.ships) if (s !== ship && s.to) taken.add(keyOf(s.to));
    const stars = this.starsNear(ship, SURVEY_RANGE).filter((s) => !this.known[keyOf(s)] && !taken.has(keyOf(s)));
    if (act !== "coreward") return stars[0] ?? null;
    // Toward the core: the most progress for the distance flown.
    const progress = (s) => Math.hypot(ship.x, ship.y) - Math.hypot(s.x, s.y);
    const closer = stars.filter((s) => progress(s) > 0);
    return closer.sort((a, b) => gap(a, ship) - 1.5 * progress(a) - (gap(b, ship) - 1.5 * progress(b)))[0] ?? null;
  }

  nearestDock(p) {
    let best = this.home, bestD = gap(this.home, p);
    for (const k of Object.keys(this.known)) {
      const [x, y] = k.split(",").map(Number);
      const d = Math.hypot(x - p.x, y - p.y);
      if (d >= bestD) continue;
      const star = this.star({ x, y });
      if (star && this.factsOf(star).stations) { best = { x, y }; bestD = d; }
    }
    return best;
  }

  // --- Ships ---

  // phase: "piloted" (you're aboard), "docked" or "waiting" (idle), "travel", "survey",
  // "repair" or "adrift". `at` is where in a system you left it, if you did.
  // `wants` is the program a newly built ship is still waiting to get the shards for.
  // Ships of one design share a `base` name and count up in `mark`: Pathfinder, Pathfinder II...
  launchShip({ base, mark = 1, loadout, flagship = false, x = this.home.x, y = this.home.y }) {
    const name = markName(base, mark), maxHull = maxHullOf(loadout);
    return {
      name, base, mark, flagship, loadout: { ...loadout, name }, program: newProgram(),
      x, y, at: null, hull: maxHull, maxHull, wear: 0,
      phase: "docked", from: null, to: null, start: 0, until: null,
      line: null, done: {}, hits: [], spotted: false, recalled: false, skipped: [], trips: 0, surveyed: 0, wants: null,
    };
  }

  // Shards in use by other ships and stations, or lying in wrecks.
  lent() {
    const out = Object.fromEntries(Object.keys(SHARDS).map((k) => [k, 0]));
    for (const u of [...[...this.ships, ...this.stations].map((s) => usedByProgram(s.program)), ...this.wrecks.map((w) => w.shards)]) for (const k in out) out[k] += u[k] ?? 0;
    return out;
  }

  canRefit(ship) {
    return ["docked", "repair", "piloted"].includes(ship.phase);
  }

  isIdle(ship) {
    return ship.phase === "docked" || ship.phase === "waiting";
  }

  // --- The ship you fly ---

  get pilot() {
    return this.ships.find((s) => s.phase === "piloted") ?? null;
  }

  // No ship left to fly and none being built: the run is over.
  get over() {
    return !this.ships.length && !this.stations.some((s) => s.job?.act === "build");
  }

  // With no ship left, lets time pass until a station finishes one. Returns it, or null.
  awaitBuild() {
    this.think();
    while (!this.ships.length && !this.over) this.advance(this.nextEvent() - this.time);
    return this.ships[0] ?? null;
  }

  // The nearest ship to wake up in when yours is destroyed, or null.
  refuge(from) {
    return this.ships.filter((s) => s.phase !== "piloted").sort((a, b) => gap(this.position(a), from) - gap(this.position(b), from))[0] ?? null;
  }

  canJump(ship) {
    return this.jumpAt === null && this.ships.includes(ship) && ship.phase !== "piloted";
  }

  refit(ship, loadout) {
    const health = ship.hull / ship.maxHull;
    if (loadout.name !== ship.name) Object.assign(ship, { name: loadout.name, base: loadout.name, mark: 1 });
    ship.loadout = loadout;
    ship.maxHull = maxHullOf(loadout);
    ship.hull = Math.ceil(ship.maxHull * health); // refitting doesn't patch damage
  }

  // Moves you to another ship. The one you leave follows its own program from where it is, or
  // stays put if it holds no shards. `dock`: it was near a station, so it docks there.
  // After a loss there is no ship to leave, and no recharge to wait for.
  jump(to, { dock = false } = {}) {
    const from = this.pilot;
    if (from ? !this.canJump(to) : !this.ships.includes(to)) return false;
    Object.assign(to, this.position(to, true), { at: null, line: null, done: {}, recalled: false, wants: null });
    this.settle(to, "piloted");
    this.jumpAt = this.time + JUMP_RECHARGE;
    if (!from) return true;
    Object.assign(from, { line: null, done: {}, recalled: dock && !hasShards(from) });
    if (dock) {
      this.berth(from);
      this.say(`You leave ${from.name} docked at ${this.placeName(from)}.`);
    } else {
      this.settle(from, "waiting");
      if (hasShards(from)) this.next(from);
      else this.say(`${from.name} has no shards of its own, so it stays where you left it, at ${this.placeName(from)}${from.until === null ? "" : ", exposed to the husks there"}.`);
    }
    this.advance(0);
    return true;
  }

  // The ship you were flying was destroyed.
  losePilot() {
    const ship = this.pilot;
    this.lose(ship, `${ship.name} was destroyed at ${this.placeName(ship)} with you aboard.`);
  }

  // Takes every shard back: the player started over.
  strip() {
    for (const s of this.ships) {
      s.program = newProgram();
      s.done = {};
      if (typeof s.line === "number" || s.line === "else") s.line = "order";
    }
    for (const s of this.stations) {
      s.program.rules = [];
      s.program.otherwise = null;
      s.program.order.loop = false;
    }
    this.wrecks = [];
  }

  say(text, extra = {}) {
    const r = { day: Math.floor(this.time / DAY), text, ...extra };
    this.reports.push(r);
    this.news.unshift(r);
    this.news.length = Math.min(this.news.length, 12);
  }

  takeReports() {
    const r = this.reports;
    this.reports = [];
    return r;
  }

  // The player sends an idle ship out to follow its program.
  sendOut(ship) {
    if (!this.isIdle(ship)) return;
    ship.done = {};
    ship.recalled = false;
    ship.wants = null; // go as it is
    this.next(ship);
  }

  // The player calls a ship back, whatever its program says.
  recall(ship) {
    if (["docked", "repair", "adrift"].includes(ship.phase)) return;
    Object.assign(ship, this.position(ship, true));
    ship.recalled = true;
    this.act(ship, "recall", "dock");
  }

  // Where a ship is on the star map now. `whole` rounds to a tile.
  position(ship, whole = false) {
    if (ship.phase !== "travel") return { x: ship.x, y: ship.y };
    const t = Math.min(1, (this.time - ship.start) / Math.max(1, ship.until - ship.start));
    const p = { x: ship.from.x + (ship.to.x - ship.from.x) * t, y: ship.from.y + (ship.to.y - ship.from.y) * t };
    return whole ? { x: Math.round(p.x), y: Math.round(p.y) } : p;
  }

  // --- Following the program ---

  // Which line applies: { line, act }, or null. `rulesOnly` is for checking whether a rule
  // interrupts a survey that is under way.
  decide(ship, rulesOnly = false) {
    const { rules, order, otherwise } = ship.program;
    const husks = ship.phase === "survey" ? this.husksAt(this.star(ship)).length : 0;
    const possible = (act) =>
      act === "hold" ? true
      : act === "skip" ? ship.phase === "survey"
      : act === "dock" ? !(ship.phase === "docked" && ship.hull === ship.maxHull && !ship.wear)
      : !!this.targetFor(ship, act);
    for (let i = 0; i < rules.length; i++) {
      if (TRIP_CONDITIONS[rules[i].when].test(ship, husks) && possible(rules[i].act)) return { line: i, act: rules[i].act };
    }
    if (rulesOnly) return null;
    if (!ship.done.order && possible(order.act)) return { line: "order", act: order.act };
    if (otherwise && !ship.done.else && possible(otherwise.act)) return { line: "else", act: otherwise.act };
    return null;
  }

  next(ship) {
    const d = this.decide(ship);
    if (d) return this.act(ship, d.line, d.act);
    const finished = ship.done.order;
    const wasDocked = ship.phase === "docked";
    this.settle(ship, wasDocked ? "docked" : "waiting");
    this.say(`${ship.name} is waiting for orders: ${finished ? "it has done its job once, and has no LOOP to repeat it" : "there's no unknown star within reach"}.`, { needsYou: true });
  }

  settle(ship, phase) {
    Object.assign(ship, { phase, until: null, to: null, from: null, hits: [], spotted: false });
    if (phase === "waiting") ship.until = this.nextWatch(ship);
  }

  // When husks next get a chance at a ship that's sitting in their system, or null if it's safe.
  nextWatch(ship) {
    const star = this.starAt(ship);
    return star && this.husksAt(star).length ? this.time + WATCH_TIME : null;
  }

  // Into a dock: repairs first, if it needs any.
  berth(ship) {
    const worn = ship.hull < ship.maxHull || ship.wear > 0;
    this.settle(ship, "repair");
    ship.at = null;
    ship.start = this.time;
    ship.until = this.time + (worn ? REPAIR_TIME : 0);
  }

  act(ship, line, act) {
    ship.line = line;
    const byRule = typeof line === "number" ? ` (rule ${line + 1})` : "";
    if (act === "hold") {
      this.settle(ship, "waiting");
      return this.say(`${ship.name} stops and waits for you${byRule}: ${TRIP_CONDITIONS[ship.program.rules[line].when].label}.`, { needsYou: true });
    }
    if (act === "skip") {
      const star = this.star(ship);
      ship.skipped = [...ship.skipped, keyOf(star)].slice(-200);
      this.say(`${ship.name} breaks off its survey of ${star.name}${byRule}.`);
      this.settle(ship, "waiting");
      return this.next(ship);
    }
    if (act === "dock") {
      const dock = this.nearestDock(ship);
      if (line !== "recall") this.say(`${ship.name} heads for the station at ${this.star(dock)?.name ?? "home"}${byRule}.`);
      return this.travel(ship, dock);
    }
    this.travel(ship, this.targetFor(ship, act));
  }

  travel(ship, to) {
    const from = { x: ship.x, y: ship.y };
    Object.assign(ship, { phase: "travel", at: null, from, to: { x: to.x, y: to.y }, start: this.time, until: this.time + Math.ceil(gap(from, to) * DAY), hits: [], spotted: false });
  }

  // --- Time ---

  // When the next thing happens to any ship, or your jump recharges, or null.
  nextEvent() {
    let t = this.jumpAt;
    for (const s of this.ships) if (s.until !== null && (t === null || s.until < t)) t = s.until;
    for (const { job } of this.stations) if (job && (t === null || job.until < t)) t = job.until;
    return t;
  }

  // Moves the clock on, handling everything that comes due in order.
  advance(ticks) {
    const end = this.time + ticks;
    if (ticks > 0) this.think(); // you may have changed something since
    for (let t = this.nextEvent(); t !== null && t <= end; t = this.nextEvent()) {
      this.time = Math.max(this.time, t);
      const ship = this.ships.find((s) => s.until === t), station = this.stations.find((s) => s.job?.until === t);
      if (ship) this.event(ship);
      else if (station) this.finishJob(station);
      else {
        this.jumpAt = null;
        this.say("Your jump has recharged. You can move to another ship.");
      }
      this.think();
    }
    this.time = end;
  }

  event(ship) {
    switch (ship.phase) {
      case "travel": {
        Object.assign(ship, ship.to);
        const surveying = ORDERS[ship.line === "order" ? ship.program.order.act : ship.line === "else" ? ship.program.otherwise.act : ""];
        if (surveying) return this.startSurvey(ship);
        return this.berth(ship);
      }
      case "repair": {
        ship.hull = ship.maxHull;
        ship.wear = 0;
        this.settle(ship, "docked");
        if (!ship.recalled && this.decide(ship)) return this.next(ship);
        ship.recalled = false;
        return this.say(`${ship.name} is docked at ${this.star(ship)?.name ?? "home"}, repaired and waiting for orders.`, { needsYou: true });
      }
      case "survey": return this.surveyEvent(ship);
      case "waiting": return this.watchEvent(ship);
      case "adrift":
        this.settle(ship, "waiting");
        return this.next(ship);
    }
  }

  startSurvey(ship) {
    const star = this.star(ship);
    // You may have got here first.
    if (this.known[keyOf(star)]) {
      this.settle(ship, "waiting");
      return this.next(ship);
    }
    ship.trips++;
    const hits = this.husksAt(star).filter((id) => hash2(id, ship.trips, star.seed ^ 0x5b07) < SPOT_CHANCE);
    Object.assign(ship, { phase: "survey", start: this.time, end: this.time + SURVEY_TIME });
    ship.hits = hits.map((_, i) => this.time + Math.round((SURVEY_TIME * (i + 1)) / (hits.length + 1)));
    ship.until = ship.hits[0] ?? ship.end;
    const d = this.decide(ship, true);
    if (d) this.act(ship, d.line, d.act);
  }

  // A ship parked among husks is as easy to spot as one surveying.
  watchEvent(ship) {
    const star = this.starAt(ship);
    ship.trips++;
    const hits = this.husksAt(star).filter((id) => hash2(id, ship.trips, star.seed ^ 0x5b07) < SPOT_CHANCE).length;
    ship.until = this.nextWatch(ship);
    if (!hits) return;
    if (this.hurt(ship, HIT * hits, "parked")) return;
    ship.spotted = true;
    const d = this.decide(ship, true);
    if (d && d.act !== "hold") return this.act(ship, d.line, d.act);
    this.say(`Husks are shooting at ${ship.name} while it sits at ${star.name}. Hull ${ship.hull} of ${ship.maxHull}.`, { needsYou: true });
  }

  surveyEvent(ship) {
    const star = this.star(ship);
    if (ship.hits.length) {
      ship.hits.shift();
      ship.until = ship.hits[0] ?? ship.end;
      if (this.hurt(ship, HIT, "husks")) return;
      ship.spotted = true;
      const d = this.decide(ship, true);
      if (d) this.act(ship, d.line, d.act);
      return;
    }
    // Finished.
    this.known[keyOf(star)] = 2;
    ship.surveyed++;
    const line = ship.line === "else" ? ship.program.otherwise : ship.program.order;
    if (!line.loop) ship.done[ship.line] = true;
    ship.wear = Math.min(MAX_WEAR, ship.wear + (line.loop ? LOOP_WEAR : WEAR));
    this.say(`${ship.name} surveyed ${star.name}: ${this.describe(star)}.`, { survey: star.name });
    if (ship.wear >= MAX_WEAR) {
      ship.wear = RESTART_WEAR;
      if (this.husksAt(star).length && this.hurt(ship, HIT * 2, "breakdown")) return;
      this.settle(ship, "adrift");
      ship.start = this.time;
      ship.until = this.time + ADRIFT_TIME;
      return this.say(`${ship.name} wore out and broke down at ${star.name}. It is adrift for ${ADRIFT_TIME / DAY} days while it patches itself up.`);
    }
    this.settle(ship, "waiting");
    this.next(ship);
  }

  // `damage` is a share of its full hull. Returns true if that destroyed the ship.
  hurt(ship, damage, cause) {
    ship.hull = Math.max(0, ship.hull - Math.round(ship.maxHull * damage));
    if (ship.hull > 0) return false;
    const { text, fix } = explainTripLoss(ship, cause);
    this.lose(ship, `${ship.name} was lost at ${this.placeName(ship)}. ${text}`, fix);
    return true;
  }

  lose(ship, text, fix) {
    const star = this.starAt(ship), { at } = ship;
    if (hasShards(ship)) {
      this.wrecks.push({ x: star.x, y: star.y, seed: star.seed, name: ship.name, shards: usedByProgram(ship.program), at });
      text += at ? " Its shards are in the wreck." : " Its shards are in the wreck, near where you arrive in that system.";
    }
    this.owed[ship.base] = (this.owed[ship.base] ?? 0) + 1;
    this.marks[ship.base] = Math.max(this.marks[ship.base] ?? 1, ship.mark);
    if (!this.stations.some((s) => replaces(s, ship.base))) text += " No station is set to replace it.";
    this.say(text, { ...(fix && { fix }), lost: true, needsYou: true });
    this.ships = this.ships.filter((s) => s !== ship);
  }

  salvage(wreck) {
    this.wrecks = this.wrecks.filter((w) => w !== wreck);
  }

  // --- Your stations (see stations.js) ---

  // All the stations around one star count as one.
  stationAt(p) {
    return this.stations.find((s) => s.x === p.x && s.y === p.y) ?? null;
  }

  stationName(p) {
    return `${this.placeName(p)} Station`;
  }

  // Docking at a station makes it yours. It starts with the designs your home port has.
  claim(p) {
    const mine = this.stationAt(p);
    if (mine) return mine;
    const station = newStation({ x: p.x, y: p.y, name: this.stationName(p) }, copy(this.stationAt(this.home).designs));
    this.stations.push(station);
    return station;
  }

  designFrom(ship) {
    return { name: ship.base, loadout: { ...copy(ship.loadout), name: ship.base }, program: copy(ship.program), launch: !ship.flagship, flagship: ship.flagship };
  }

  canScan(station, ship) {
    return this.canRefit(ship) && ship.x === station.x && ship.y === station.y && (station.designs.length < MAX_DESIGNS || !!designOf(station, ship.base));
  }

  // Stores a ship's hull, modules and program as a design, replacing the one of that name.
  scan(station, ship) {
    if (!this.canScan(station, ship)) return;
    const design = this.designFrom(ship), old = designOf(station, ship.base);
    if (old) Object.assign(old, design, { launch: old.launch });
    else station.designs.push(design);
  }

  // Ships of a design that you have or that are being built.
  count(name) {
    return this.ships.filter((s) => s.base === name).length + this.stations.filter((s) => s.job?.design?.name === name).length;
  }

  berths() {
    return BERTHS * this.stations.length;
  }

  berthsUsed() {
    return this.ships.length + this.stations.filter((s) => s.job?.act === "build").length;
  }

  // Shards a program still needs before a ship can run it, or null if there are enough spare.
  missing(program) {
    const pool = this.pool(), lent = this.lent(), out = {};
    for (const [k, n] of Object.entries(usedByProgram(program))) if (n > Math.max(0, pool[k] - lent[k])) out[k] = n - Math.max(0, pool[k] - lent[k]);
    return Object.keys(out).length ? out : null;
  }

  // New ships whose shards have turned up set out, and free stations pick their next job. This
  // only depends on things that change in an event or by your hand, so it runs after those.
  think() {
    for (const s of this.ships) {
      if (!s.wants || s.phase !== "docked" || this.missing(s.wants)) continue;
      this.say(`${s.name} has its shards and sets out from ${this.placeName(s)}.`);
      this.fit(s);
    }
    for (const s of this.stations) {
      if (s.job) continue;
      const plan = planFor(this, s);
      if (!plan) continue;
      const { days, ...job } = SERVICES[plan.act].start(this, s, plan);
      s.job = { act: plan.act, line: plan.line, ...job, start: this.time, until: this.time + days * DAY };
      if (plan.line === "order") s.armed = false;
    }
  }

  fit(ship) {
    ship.program = ship.wants;
    ship.wants = null;
    this.next(ship);
  }

  finishJob(station) {
    const { job } = station;
    station.job = null;
    SERVICES[job.act].finish(this, station, job);
  }

  // A station has built a ship.
  commission(station, design) {
    const alive = this.ships.filter((s) => s.base === design.name).map((s) => s.mark);
    const mark = Math.max(0, this.marks[design.name] ?? 0, ...alive) + 1;
    this.marks[design.name] = mark;
    const ship = this.launchShip({ base: design.name, mark, loadout: design.loadout, flagship: design.flagship && !this.ships.some((s) => s.flagship), x: station.x, y: station.y });
    this.ships.push(ship);
    const built = `${station.name} has built ${ship.name}`;
    if (!design.launch) return this.say(`${built}. It is docked there.`);
    ship.wants = copy(design.program);
    const missing = this.missing(ship.wants);
    if (missing) return this.say(`${built}. It waits there for more shards: ${shardList(missing)}.`, { needsYou: true });
    this.say(`${built} and sends it out.`);
    this.fit(ship);
  }
}

// Why a ship was lost: which line kept it out there, and what would have helped.
export function explainTripLoss(ship, cause) {
  const { rules } = ship.program;
  const has = (when) => rules.some((r) => r.when === when && r.act === "dock");
  if (cause === "parked") {
    return {
      text: "It sat in a system with husks, and nothing made it leave.",
      fix: has("hull_low") ? "Clear the husks before you leave a ship there." : "Leave ships near a station, or give them: IF its hull is under 40% THEN dock for repairs.",
    };
  }
  const line = `"${tripLineText(ship.program, ship.line)}"`;
  if (cause === "breakdown") {
    return {
      text: `${line} ran until the ship wore out, and husks found it broken down.`,
      fix: has("wear_high") ? "Clear the husks from the systems you send it to." : "Give it: IF its wear is 60% or more THEN dock for repairs.",
    };
  }
  return {
    text: `${line} kept it surveying while husks shot at it.`,
    fix: has("hull_low") ? "Move its low hull rule to the top." : "Give it: IF its hull is under 40% THEN dock for repairs.",
  };
}
