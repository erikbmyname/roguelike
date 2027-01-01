// Your ships. You fly one (phase "piloted") and can jump to any other; the rest follow a program
// of their own. Their orders are whole jobs ("survey the nearest unknown star"), so flying,
// avoiding rocks and docking cost nothing, and shards only buy judgment. Every program can use
// all the shards you own at once (see rules.js).
//
// A program is { rules: [{ when, act }], order: { act, loop }, otherwise: { act, loop } | null }:
//   rules      exceptions, checked first and from the top. Each counts as an IF.
//   order      the job. Free. Done once, or again and again if it has a LOOP.
//   otherwise  what to do when nothing above applies. Counts as an ELSE.
//
// Time only passes when the player moves or waits. A ship isn't simulated in between: it has
// one next event (`until`), and `advance` handles the events that have come due. Its position
// in between is worked out when something wants to draw it.
//
// Pure logic, no DOM, so tests run it in Node.
import { starInCell, starCellAt, STAR_CELL, Galaxy } from "./galaxy.js?v=31";
import { StarSystem } from "./system.js?v=31";
import { huskPosts } from "./husks.js?v=31";
import { TERRAIN } from "./tiles.js?v=31";
import { hash2 } from "./rng.js?v=31";
import { dangerAt } from "./region.js?v=31";
import { GOODS, MARKETS, FEE, marketKind, priceAt, sells, costOf, incomeOf, affordable, push, pressureNow, held, cargoText, validCargo, money } from "./goods.js?v=31";
import { shipStats, validLoadout, defaultLoadout } from "./ships.js?v=31";
import { SERVICES, BERTHS, MAX_DESIGNS, planFor, designPrice, replaces, newStation, validStation, designOf } from "./stations.js?v=31";

export const DAY = 10; // clock ticks
// What the player's own movement costs, per tile.
export const TICKS = { system: 1, stars: DAY, region: 64 * DAY };

export const MAX_WEAR = 10;
const HIT = 0.15; // share of a full hull lost each time a husk spots a corvette in the outer arms...
const HIT_HULLS = [60, 120, 240, 480]; // ...and, per danger tier, the hull that loses that much
const SPOT_CHANCE = 0.2; // per husk, per survey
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
export const START_CREDITS = 1000;
const TIER_PAY = [1, 2, 4, 8];
const LOAD_TIME = 2 * DAY; // at each end of a trade
const PRICE_WATCH = 15 * DAY; // how long a trader waits before it looks at prices again
const TRADE_RANGE = 120; // star-map tiles between a ship, where it buys and where it sells
const TRADE_CHOICES = 14; // nearest stations it compares
const MIN_PROFIT = 60;
const ARRIVAL_CHANCE = 0.1; // per husk, each time a trader flies in
export const CHARTER = 1500; // for a second station, and CHARTER_STEP more for each after
const CHARTER_STEP = 1000;
const MAX_NEWS = 14, MAX_TRADE_NEWS = 4;
const ROMAN = ["II", "III", "IV", "V", "VI", "VII", "VIII", "IX"];
export const NAME_LENGTH = 24;
const markName = (base, mark) => (mark > 1 ? `${base} ${ROMAN[mark - 2] ?? mark}` : base);

// What the first explorer is built from. Armed, because you may wake up in it.
const EXPLORER_LOADOUT = { name: "Pathfinder", hull: "corvette", modules: { nose: "laser_m", wings: "laser_s", engines: "ion_m", util: "sensor_s" } };

const HAULER_LOADOUT = { name: "Packrat", hull: "corvette", modules: { nose: null, wings: "laser_s", engines: "ion_m", util: "cargo_s" } };

// test(ship, husks in the system it is surveying, fleet)
export const TRIP_CONDITIONS = {
  hull_low: { label: "its hull is under 40%", test: (s) => s.hull < s.maxHull * 0.4 },
  wear_high: { label: "its wear is 60% or more", test: (s) => s.wear >= MAX_WEAR * 0.6 },
  spotted: { label: "a husk has spotted it", test: (s) => !!s.spotted },
  crowded: { label: `${CROWD} or more husks are here`, test: (s, husks) => husks >= CROWD },
  loaded: { label: "it is carrying cargo", test: (s) => held(s.cargo) > 0 },
  poor: { label: "you have under 500 cr", test: (s, husks, fleet) => fleet.credits < 500 },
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
  haul: { label: "trade between stations you know" },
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

// Fix up a program from storage, so it uses only known parts and no more shards than `pool`.
function validProgram(p, pool) {
  const out = newProgram();
  if (!p || typeof p !== "object") return out;
  const left = { ...pool };
  const take = (k) => left[k] > 0 && !!left[k]--;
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
// Does it have any IF, ELSE or LOOP? Without one it can't act by itself.
export const hasShards = (ship) => Object.values(usedByProgram(ship.program)).some(Boolean);
const gap = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const copy = (o) => JSON.parse(JSON.stringify(o));
const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

export class Fleet {
  // cleared(): the player's record of destroyed husks, { star seed: { husk id: ... } }.
  // pool: the shards you own, for checking saved programs.
  // flagship: the loadout of the ship you start in.
  constructor(seed, { saved = null, flagship = defaultLoadout("scout"), cleared = () => ({}), pool = { if: 0, else: 0, loop: 0 } } = {}) {
    this.seed = seed;
    this.cleared = cleared;
    this.facts = new Map(); // star seed -> what a survey finds there
    this.reports = []; // news since the last takeReports()
    const ok = saved && saved.seed === seed && Array.isArray(saved.ships) && (saved.ships.length || saved.stations) && saved.known && saved.home;
    this.time = ok ? Number(saved.time) || 0 : 0;
    this.known = ok ? saved.known : {}; // "x,y" of a star -> 1 visited by you, 2 surveyed
    this.home = ok ? saved.home : this.findHome();
    this.news = ok && Array.isArray(saved.news) ? saved.news : []; // the last few reports: { day, text, fix? }
    this.jumpAt = ok ? saved.jumpAt ?? null : null; // when you can jump again, or null for now
    this.owed = ok && saved.owed ? { ...saved.owed } : {}; // design -> ships of it lost and not rebuilt
    this.marks = ok && saved.marks ? { ...saved.marks } : {}; // design -> the highest mark built
    this.credits = ok && Number.isFinite(saved.credits) ? saved.credits : START_CREDITS;
    this.trades = ok && saved.trades ? { ...saved.trades } : {}; // "x,y" -> { good: { v, day } }, see goods.js
    this.stats = { sold: 0, hauled: 0, entered: 0, ...(ok ? saved.stats : null) };
    this.goals = ok && Array.isArray(saved.goals) ? saved.goals : []; // the ones you've met, see goals.js
    this.ports = []; // the markets you know, and the stars already checked for one
    this.portsSeen = new Set();
    this.known[keyOf(this.home)] ??= 2;
    this.ships = ok ? saved.ships.map((s) => this.restore(s, pool, saved.built)) : [this.launchShip({ base: "Pathfinder", loadout: EXPLORER_LOADOUT })];
    // A new game, or a save from before your own ship was part of the fleet.
    if (!ok || (!saved.stations && !saved.ships.some((s) => s.loadout))) {
      const { x, y } = new Galaxy(seed).spawn;
      this.ships.push({ ...this.launchShip({ base: flagship.name, loadout: flagship, flagship: true }), x, y, phase: "piloted" });
    }
    const stations = ok && Array.isArray(saved.stations) ? saved.stations : [];
    this.stations = stations.map((s) => validStation(s, pool, validProgram)).filter(Boolean);
    if (!this.stationAt(this.home)) this.openHome();
    // New games, and saves from before there was trade, get a design for a trading ship.
    const { designs } = this.stationAt(this.home);
    if (!(ok && Number.isFinite(saved.credits)) && designs.length < MAX_DESIGNS && !designs.some((d) => d.name === "Packrat")) {
      designs.push({ name: "Packrat", loadout: copy(HAULER_LOADOUT), program: { ...newProgram(), order: { act: "haul", loop: false } }, launch: true, flagship: false });
    }
    // Before Build 24 a new ship could be stuck in dock waiting for shards. Send those out.
    if (ok) for (const s of this.ships) if (s.phase === "docked" && saved.ships.some((o) => o.wants && o.name === s.name)) this.sendOut(s);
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
    const { seed, time, jumpAt, known, home, news, ships, stations, owed, marks, credits, trades, stats, goals } = this;
    return { seed, time, jumpAt, known, home, news, ships, stations, owed, marks, credits, trades, stats, goals };
  }

  // A ship from storage. Explorers saved before Build 21 have no loadout; `built` counted them.
  restore({ wants, ...s }, pool, built) {
    const loadout = s.loadout ? validLoadout(s.loadout) : { ...EXPLORER_LOADOUT, name: s.name };
    const maxHull = maxHullOf(loadout);
    const ship = { base: "Pathfinder", mark: Number(built) || 1, flagship: false, at: null, ...s, loadout, maxHull, hull: Math.min(s.hull, maxHull), program: validProgram(wants ?? s.program, pool),
      cargo: validCargo(s.cargo), paid: Number(s.paid) || 0, earned: Number(s.earned) || 0, stalled: !!s.stalled, trade: s.trade && Object.hasOwn(GOODS, s.trade.good) ? s.trade : null };
    if (ship.phase === "waiting") ship.until ??= this.nextWatch(ship);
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
        market: marketKind(sys.bodies, star.seed),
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
    return [plural(f.planets, "planet"), f.stations && `${plural(f.stations, "station")} (${MARKETS[f.market].name.toLowerCase()})`, f.belts && plural(f.belts, "asteroid belt"), husks ? plural(husks, "husk") : "no husks"].filter(Boolean).join(", ");
  }

  // You enter a system yourself. Returns what its chart earns you, if you're the first there.
  visit(star) {
    this.stats.entered++;
    if (this.known[keyOf(star)]) return 0;
    this.known[keyOf(star)] = 1;
    const pay = Math.round(this.chartValue(star) / 2);
    this.credits += pay;
    return pay;
  }

  chartValue(star) {
    const f = this.factsOf(star);
    return 90 + 30 * f.planets + (f.stations ? 120 : 0);
  }

  // A full survey is worth more where it's dangerous. Just looking in isn't.
  surveyPay(star) {
    return this.chartValue(star) * TIER_PAY[dangerAt(star.x, star.y).tier - 1];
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
  // Ships of one design share a `base` name and count up in `mark`: Pathfinder, Pathfinder II...
  launchShip({ base, mark = 1, loadout, flagship = false, x = this.home.x, y = this.home.y }) {
    const name = markName(base, mark), maxHull = maxHullOf(loadout);
    return {
      name, base, mark, flagship, loadout: { ...loadout, name }, program: newProgram(),
      x, y, at: null, hull: maxHull, maxHull, wear: 0,
      phase: "docked", from: null, to: null, start: 0, until: null,
      line: null, done: {}, hits: [], spotted: false, recalled: false, skipped: [], trips: 0, surveyed: 0,
      cargo: {}, paid: 0, earned: 0, trade: null, stalled: false,
    };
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
    return !this.ships.length && !this.stations.some((s) => s.job?.act === "build") && !this.lifeline();
  }

  // The cheapest ship your stations can build with the money you have: { station, design }, or null.
  lifeline() {
    const all = this.stations.flatMap((station) => station.designs.map((design) => ({ station, design, price: designPrice(design) })));
    return all.filter((o) => o.price <= this.credits).sort((a, b) => a.price - b.price)[0] ?? null;
  }

  // With no ship left, lets time pass until a station finishes one. Returns it, or null.
  awaitBuild() {
    this.think();
    if (!this.ships.length && !this.stations.some((s) => s.job)) {
      // Nobody is building one, so your crew spends what's left on the cheapest ship it can.
      const last = this.lifeline();
      if (last) this.startJob(last.station, { act: "build", design: last.design.name, line: null });
    }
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

  // Names a ship. It keeps its design, so stations still count it and can still replace it.
  // A blank name brings back the one it was built with.
  rename(ship, text) {
    ship.name = text.trim().slice(0, NAME_LENGTH).trim() || markName(ship.base, ship.mark);
    ship.loadout.name = ship.name;
  }

  // Moves you to another ship. The one you leave follows its own program from where it is, or
  // stays put if it has no IF, ELSE or LOOP. `dock`: it was near a station, so it docks there.
  // After a loss there is no ship to leave, and no recharge to wait for.
  jump(to, { dock = false } = {}) {
    const from = this.pilot;
    if (from ? !this.canJump(to) : !this.ships.includes(to)) return false;
    Object.assign(to, this.position(to, true), { at: null, line: null, done: {}, recalled: false, trade: null, stalled: false });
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
      else this.say(`${from.name} has no IF, ELSE or LOOP of its own, so it stays where you left it, at ${this.placeName(from)}${from.until === null ? "" : ", exposed to the husks there"}.`);
    }
    this.advance(0);
    return true;
  }

  // The ship you were flying was destroyed.
  losePilot() {
    const ship = this.pilot;
    this.lose(ship, `${ship.name} was destroyed at ${this.placeName(ship)} with you aboard.`);
  }

  // The player started over and lost every shard, so no program can use any.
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
      for (const d of [...s.designs, s.job?.design]) if (d) d.program = newProgram();
    }
  }

  say(text, extra = {}) {
    const r = { day: Math.floor(this.time / DAY), text, ...extra };
    this.reports.push(r);
    this.news.unshift(r);
    // Sales are frequent, so they only push out older sales.
    let sales = 0;
    this.news = this.news.filter((n) => !n.trade || ++sales <= MAX_TRADE_NEWS).slice(0, MAX_NEWS);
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
      : act === "haul" ? !!this.planTrade(ship)
      : act === "dock" ? !(ship.phase === "docked" && ship.hull === ship.maxHull && !ship.wear)
      : !!this.targetFor(ship, act);
    for (let i = 0; i < rules.length; i++) {
      if (TRIP_CONDITIONS[rules[i].when].test(ship, husks, this) && possible(rules[i].act)) return { line: i, act: rules[i].act };
    }
    if (rulesOnly) return null;
    if (!ship.done.order && possible(order.act)) return { line: "order", act: order.act };
    if (otherwise && !ship.done.else && possible(otherwise.act)) return { line: "else", act: otherwise.act };
    return null;
  }

  next(ship) {
    const d = this.decide(ship);
    if (d) return this.act(ship, d.line, d.act);
    const finished = ship.done.order, { order, otherwise } = ship.program;
    // A trader that has just sold its cargo is still in dock.
    const wasDocked = ship.phase === "docked" || (ship.phase === "market" && !!this.market(ship)), trader = order.act === "haul" || otherwise?.act === "haul";
    // Prices come back, so a trader with a LOOP looks again later.
    if (trader && [order, otherwise].some((l) => l?.act === "haul" && l.loop) && this.findPorts().length > 1) {
      if (!ship.stalled) this.say(`${ship.name} finds no trade worth making and waits for better prices.`, { trade: true });
      ship.stalled = true;
      this.settle(ship, "market");
      ship.start = this.time;
      ship.until = this.time + PRICE_WATCH;
      return;
    }
    this.settle(ship, wasDocked ? "docked" : "waiting");
    const why = finished ? "it has done its job once, and has no LOOP to repeat it"
      : order.act !== "haul" ? "there's no unknown star within reach"
      : this.findPorts().length < 2 ? "it can't trade until you find a second station"
      : "no trade it can afford is worth making";
    this.say(`${ship.name} is waiting for orders: ${why}.`, { needsYou: true });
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
    ship.trade = null;
    ship.stalled = false;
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
    if (act === "haul") {
      const { step, good, to } = this.planTrade(ship);
      ship.trade = { step, good, to: keyOf(to) };
      return this.travel(ship, to);
    }
    this.travel(ship, this.targetFor(ship, act));
  }

  // --- Trade (see goods.js) ---

  get day() {
    return this.time / DAY;
  }

  // The market at a star: { x, y, name, kind, seed }, or null.
  market(p) {
    const star = this.starAt(p), kind = star && this.factsOf(star).market;
    return kind ? { x: star.x, y: star.y, name: star.name, kind, seed: star.seed } : null;
  }

  // Every market you know.
  findPorts() {
    for (const k of Object.keys(this.known)) {
      if (this.portsSeen.has(k)) continue;
      this.portsSeen.add(k);
      const [x, y] = k.split(",").map(Number), m = this.market({ x, y });
      if (m) this.ports.push(m);
    }
    return this.ports;
  }

  price(market, good) {
    return priceAt(market, good, this.day, this.trades[keyOf(market)]?.[good]);
  }

  fee(market) {
    return this.stationAt(market) ? 0 : FEE; // free where you own the station
  }

  hold(ship) {
    return shipStats(ship.loadout).cargo;
  }

  room(ship) {
    return Math.max(0, this.hold(ship) - held(ship.cargo));
  }

  // The most of a good a ship can buy, spending up to `credits`.
  canBuy(ship, market, good, credits = this.credits) {
    return sells(market.kind, good) ? Math.min(this.room(ship), affordable(this.price(market, good), good, credits, this.fee(market))) : 0;
  }

  shove(market, good, n) {
    const t = (this.trades[keyOf(market)] ??= {});
    t[good] = { v: pressureNow(t[good], this.day) + push(good, n), day: this.day };
  }

  // Returns what it cost.
  buy(ship, market, good, n) {
    n = Math.min(n, this.canBuy(ship, market, good));
    if (n <= 0) return 0;
    const cost = costOf(this.price(market, good), good, n, this.fee(market));
    this.credits -= cost;
    ship.paid += cost;
    ship.cargo[good] = (ship.cargo[good] ?? 0) + n;
    this.shove(market, good, n);
    return cost;
  }

  // Returns { income, profit }, counting what the cargo cost.
  sell(ship, market, good, n) {
    n = Math.min(n, ship.cargo[good] ?? 0);
    if (n <= 0) return { income: 0, profit: 0 };
    const income = incomeOf(this.price(market, good), good, n, this.fee(market));
    const paid = (ship.paid * n) / held(ship.cargo);
    ship.paid -= paid;
    ship.cargo[good] -= n;
    if (!ship.cargo[good]) delete ship.cargo[good];
    this.credits += income;
    this.stats.sold += income;
    this.shove(market, good, -n);
    return { income, profit: Math.round(income - paid) };
  }

  // Where a trader goes next: { step: "buy" or "sell", good, to }, or null. A loaded ship sells. An
  // empty one picks the pair of stations that earns most per day.
  planTrade(ship) {
    const near = this.findPorts().map((m) => ({ m, d: gap(m, ship) })).sort((a, b) => a.d - b.d);
    let best = null, bestRate = 0;
    const consider = (rate, plan) => { if (rate > bestRate) { best = plan; bestRate = rate; } };
    const goods = Object.keys(ship.cargo);
    if (goods.length) {
      for (const { m, d } of near.slice(0, TRADE_CHOICES * 2)) {
        if (goods.every((g) => sells(m.kind, g)) && near.length > 1) continue; // that's where it came from
        const income = goods.reduce((sum, g) => sum + incomeOf(this.price(m, g), g, ship.cargo[g], this.fee(m)), 0);
// Any profit beats any loss. The 20 days stop it dumping the lot at the nearest door.
        const profit = income - ship.paid;
        consider(profit > 0 ? 1 + profit / (d + 20) : income / (income + ship.paid) / (d + 20), { step: "sell", good: goods[0], to: m });
      }
      return best;
    }
    const choices = near.slice(0, TRADE_CHOICES).filter(({ d }) => d <= TRADE_RANGE);
    const taken = new Set(this.ships.filter((s) => s !== ship && s.trade).map((s) => `${s.trade.good}|${s.trade.to}`));
    const room = this.hold(ship), purse = this.credits / 2;
    for (const { m: from, d } of choices) {
      for (const good of Object.keys(GOODS)) {
        if (!sells(from.kind, good) || taken.has(`${good}|${keyOf(from)}`)) continue;
        const price = this.price(from, good), n = Math.min(room, affordable(price, good, purse, this.fee(from)));
        if (!n) continue;
        const cost = costOf(price, good, n, this.fee(from));
        for (const { m: to } of choices) {
          const leg = gap(from, to);
          if (to === from || leg > TRADE_RANGE || sells(to.kind, good) || taken.has(`${good}|${keyOf(to)}`)) continue;
          const profit = incomeOf(this.price(to, good), good, n, this.fee(to)) - cost;
          if (profit >= MIN_PROFIT) consider(profit / (d + leg + (2 * LOAD_TIME) / DAY), { step: "buy", good, to: from });
        }
      }
    }
    return best;
  }

  // A trader reaches a station: it buys or sells, and spends a while loading.
  arriveTrade(ship) {
    const market = this.market(ship), { step, good } = ship.trade;
    ship.trips++;
    const star = this.star(ship);
    const hits = this.husksAt(star).filter((id) => hash2(id, ship.trips, star.seed ^ 0x77a1) < ARRIVAL_CHANCE).length;
    if (hits && this.hurt(ship, this.hitShare(ship) * hits, "trade")) return;
    if (step === "buy") this.buy(ship, market, good, this.canBuy(ship, market, good, this.credits / 2));
    else {
      const what = cargoText(ship.cargo);
      let income = 0, profit = 0;
      for (const g of Object.keys(ship.cargo)) {
        const r = this.sell(ship, market, g, ship.cargo[g]);
        income += r.income;
        profit += r.profit;
      }
      ship.earned += profit;
      this.stats.hauled += Math.max(0, profit);
      this.say(`${ship.name} sold ${what} at ${market.name} for ${money(income)}, ${profit < 0 ? `a loss of ${money(-profit)}` : `${money(profit)} profit`}.`, { trade: true });
      if (this.finishOrder(ship, star)) return;
    }
    this.settle(ship, "market");
    ship.spotted = hits > 0;
    ship.start = this.time;
    ship.until = this.time + LOAD_TIME;
  }

  // An order has been done once: wear, and what happens when there's too much of it. Returns true
  // if the ship broke down or was lost.
  finishOrder(ship, star) {
    const line = ship.line === "else" ? ship.program.otherwise : ship.program.order;
    if (!line.loop) ship.done[ship.line] = true;
    ship.wear = Math.min(MAX_WEAR, ship.wear + (line.loop ? LOOP_WEAR : WEAR));
    if (ship.wear < MAX_WEAR) return false;
    ship.wear = RESTART_WEAR;
    if (this.husksAt(star).length && this.hurt(ship, this.hitShare(ship) * 3, "breakdown")) return true;
    this.settle(ship, "adrift");
    ship.start = this.time;
    ship.until = this.time + ADRIFT_TIME;
    this.say(`${ship.name} wore out and broke down at ${star.name}. It is adrift for ${ADRIFT_TIME / DAY} days while it patches itself up.`);
    return true;
  }

  // The share of its hull a ship loses to one husk here. Bigger hulls shrug off small husks.
  hitShare(ship) {
    return HIT * Math.max(0.4, Math.min(2, Math.sqrt(HIT_HULLS[dangerAt(ship.x, ship.y).tier - 1] / ship.maxHull)));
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
        const job = ship.line === "order" ? ship.program.order.act : ship.line === "else" ? ship.program.otherwise.act : "";
        if (ORDERS[job]?.survey) return this.startSurvey(ship);
        if (job === "haul" && ship.trade) return this.arriveTrade(ship);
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
      case "market": return this.next(ship);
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
    if (this.hurt(ship, this.hitShare(ship) * hits, "parked")) return;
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
      if (this.hurt(ship, this.hitShare(ship), "husks")) return;
      ship.spotted = true;
      const d = this.decide(ship, true);
      if (d) this.act(ship, d.line, d.act);
      return;
    }
    // Finished.
    this.known[keyOf(star)] = 2;
    ship.surveyed++;
    const pay = this.surveyPay(star);
    this.credits += pay;
    ship.earned += pay;
    this.say(`${ship.name} surveyed ${star.name}: ${this.describe(star)}. Its chart sold for ${money(pay)}.`, { survey: star.name });
    if (this.finishOrder(ship, star)) return;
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
    this.owed[ship.base] = (this.owed[ship.base] ?? 0) + 1;
    this.marks[ship.base] = Math.max(this.marks[ship.base] ?? 1, ship.mark);
    if (held(ship.cargo)) text += ` It was carrying ${cargoText(ship.cargo)}.`;
    if (!this.stations.some((s) => replaces(s, ship.base))) text += " No station is set to replace it.";
    this.say(text, { ...(fix && { fix }), lost: true, needsYou: true });
    this.ships = this.ships.filter((s) => s !== ship);
  }

  // --- Your stations (see stations.js) ---

  // All the stations around one star count as one.
  stationAt(p) {
    return this.stations.find((s) => s.x === p.x && s.y === p.y) ?? null;
  }

  stationName(p) {
    return `${this.placeName(p)} Station`;
  }

  // What making another station yours costs.
  charterPrice() {
    return CHARTER + CHARTER_STEP * Math.max(0, this.stations.length - 1);
  }

  charter(p) {
    if (this.stationAt(p) || this.credits < this.charterPrice()) return null;
    this.credits -= this.charterPrice();
    return this.claim(p);
  }

  // A station you own starts with the designs your home port has.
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

  // Free stations pick their next job. This only depends on things that change in an event or by
  // your hand, so it runs after those.
  think() {
    for (const s of this.stations) {
      if (s.job) continue;
      const plan = planFor(this, s);
      if (!plan) continue;
      this.startJob(s, plan);
      if (plan.line === "order") s.armed = false;
    }
  }

  startJob(station, plan) {
    const { days, ...job } = SERVICES[plan.act].start(this, station, plan);
    station.job = { act: plan.act, line: plan.line, ...job, start: this.time, until: this.time + days * DAY };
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
    ship.program = copy(design.program);
    this.ships.push(ship);
    const built = `${station.name} has built ${ship.name}`;
    if (!design.launch) return this.say(`${built}. It is docked there.`);
    this.say(`${built} and sends it out.`);
    this.next(ship);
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
    text: cause === "trade" ? `${line} sent it in past husks once too often.` : `${line} kept it surveying while husks shot at it.`,
    fix: has("hull_low") ? "Move its low hull rule to the top." : "Give it: IF its hull is under 40% THEN dock for repairs.",
  };
}
