// Run with: node --test
import test from "node:test";
import assert from "node:assert/strict";
import { Fleet, DAY, START_CREDITS, CHARTER, newProgram } from "../src/fleet.js";
import { GOODS, MARKETS, priceAt, pressureNow, costOf, incomeOf, affordable, held, sells, FEE } from "../src/goods.js";
import { refitPrice, shipPrice, defaultLoadout } from "../src/ships.js";
import { dangerAt, SECTOR, GALAXY_RADIUS } from "../src/region.js";
import { GOALS, checkGoals, nextGoal } from "../src/goals.js";

const json = (o) => JSON.parse(JSON.stringify(o));
const SAFE = [{ when: "hull_low", act: "dock" }, { when: "wear_high", act: "dock" }];
const know = (fleet, range) => { for (const s of fleet.starsNear(fleet.home, range)) fleet.known[`${s.x},${s.y}`] ??= 1; };
function trader(fleet, program = {}) {
  const d = fleet.stations[0].designs.find((d) => d.name === "Packrat");
  const ship = fleet.launchShip({ base: d.name, loadout: d.loadout });
  ship.program = { ...newProgram(), order: { act: "haul", loop: false }, ...program };
  fleet.ships.push(ship);
  return ship;
}
const LOOP = { order: { act: "haul", loop: true } };

test("every good is made somewhere, wanted somewhere, and worth carrying between the two", () => {
  for (const good of Object.keys(GOODS).filter((g) => g !== "relics")) {
    const maker = Object.keys(MARKETS).find((k) => MARKETS[k].makes.includes(good)), buyer = Object.keys(MARKETS).find((k) => MARKETS[k].wants.includes(good));
    assert.ok(maker && buyer, good);
    let gain = 0;
    for (let seed = 1; seed <= 50; seed++) gain += priceAt({ kind: buyer, seed }, good, seed * 9) * (1 - FEE) - priceAt({ kind: maker, seed: seed * 77 }, good, seed * 9) * (1 + FEE);
    assert.ok(gain > 0, good);
  }
});

test("splitting a trade up never pays, and nor does selling back", () => {
  for (const [price, good] of [[9.7, "ice"], [52, "machines"], [118, "relics"]]) {
    for (const n of [2, 7, 40]) {
      let split = 0, p = price;
      for (let i = 0; i < n; i++) { split += costOf(p, good, 1, 0); p *= Math.exp(GOODS[good].base / 8000); }
      assert.ok(costOf(price, good, n, 0) <= split);
      assert.ok(incomeOf(p, good, n, 0) <= costOf(price, good, n, 0));
    }
    const n = affordable(price, good, 777);
    assert.ok(costOf(price, good, n) <= 777 && costOf(price, good, n + 1) > 777);
  }
});

test("selling pushes the price down, and it comes back", () => {
  const fleet = new Fleet(5), ship = fleet.pilot, m = fleet.market(fleet.home);
  ship.cargo = { relics: 8 };
  const before = fleet.price(m, "relics");
  const { income, profit } = fleet.sell(ship, m, "relics", 8);
  assert.equal(fleet.credits, START_CREDITS + income);
  assert.equal(profit, income); // salvage cost nothing
  assert.deepEqual(ship.cargo, {});
  const after = fleet.price(m, "relics");
  assert.ok(after < before * 0.95);
  fleet.advance(150 * DAY);
  const { v } = fleet.trades[`${m.x},${m.y}`].relics;
  assert.ok(v < 0);
  assert.ok(Math.abs(pressureNow({ v, day: 0 }, 150)) < 0.001);
});

test("you can only buy what a station makes, what fits and what you can pay for", () => {
  const fleet = new Fleet(5), ship = fleet.pilot, m = fleet.market(fleet.home);
  const good = MARKETS[m.kind].makes[0], other = Object.keys(GOODS).find((g) => !sells(m.kind, g));
  assert.equal(fleet.buy(ship, m, other, 5), 0);
  fleet.buy(ship, m, good, 1000);
  assert.equal(held(ship.cargo), fleet.hold(ship));
  assert.ok(fleet.credits >= 0);
  const poor = new Fleet(5, {});
  poor.credits = 3;
  assert.equal(poor.buy(poor.pilot, m, good, 1), 0);
});

test("a trading ship makes one trade and waits, or with a LOOP keeps earning", () => {
  for (const seed of [5, 991, 1982, 2973]) {
    const one = new Fleet(seed);
    know(one, 60);
    const ship = trader(one);
    one.sendOut(ship);
    one.advance(250 * DAY);
    assert.ok(one.credits > START_CREDITS, `seed ${seed}: ${one.credits}`);
    assert.deepEqual(ship.cargo, {});
    assert.equal(ship.phase, "docked"); // safe there
    const many = new Fleet(seed);
    know(many, 60);
    many.sendOut(trader(many, { ...LOOP, rules: SAFE }));
    many.advance(600 * DAY);
    assert.ok(many.credits > one.credits, `seed ${seed}`);
  }
});

test("a trader that knows one station says so, and money never goes below zero", () => {
  const fleet = new Fleet(5), ship = trader(fleet, LOOP);
  fleet.sendOut(ship);
  assert.match(fleet.news[0].text, /second station/);
  know(fleet, 80);
  for (let i = 1; i < 8; i++) fleet.sendOut(trader(fleet, LOOP));
  for (let d = 0; d < 400; d++) { fleet.advance(DAY); assert.ok(fleet.credits >= 0); }
});

test("trading in one go or in steps gives the same result, also through a save", () => {
  const make = () => { const f = new Fleet(991); know(f, 60); for (let i = 0; i < 3; i++) f.sendOut(trader(f, { ...LOOP, rules: SAFE })); return f; };
  const a = make(), b = make(), c = make();
  a.advance(300 * DAY);
  for (let i = 0; i < 3000; i++) b.advance(1);
  assert.deepEqual(json(a), json(b));
  c.advance(123 * DAY);
  const back = new Fleet(991, { saved: json(c), pool: { if: 9, else: 9, loop: 9 } });
  back.advance(177 * DAY);
  assert.deepEqual(json(back), json(a));
});

test("ships and stations cost money", () => {
  const scout = defaultLoadout("scout"), corvette = defaultLoadout("corvette");
  assert.equal(refitPrice(scout, scout), 0);
  assert.ok(refitPrice(scout, corvette) > 0 && refitPrice(scout, corvette) < shipPrice(corvette));
  assert.ok(refitPrice(corvette, scout) < 0);
  assert.ok(refitPrice(scout, corvette) + refitPrice(corvette, scout) > 0);
  const fleet = new Fleet(5), [home] = fleet.stations;
  home.armed = true; // a Pathfinder, which costs more than you start with
  fleet.advance(DAY);
  assert.equal(home.job, null);
  fleet.credits = 5000;
  fleet.advance(DAY);
  assert.ok(home.job && fleet.credits < 5000);
  const other = fleet.starsNear(fleet.home, 100).find((s) => !fleet.stationAt(s) && fleet.factsOf(s).stations);
  fleet.credits = CHARTER - 1;
  assert.equal(fleet.charter(other), null);
  fleet.credits = CHARTER;
  assert.ok(fleet.charter(other));
  assert.equal(fleet.credits, 0);
});

test("with no ship left, money in the bank buys you one more", () => {
  const fleet = new Fleet(5);
  fleet.ships = fleet.ships.filter((s) => s.phase === "piloted");
  fleet.losePilot();
  assert.equal(fleet.over, false);
  assert.ok(fleet.awaitBuild());
  assert.ok(fleet.credits < START_CREDITS);
});

test("danger rises toward the core", () => {
  const at = (r) => dangerAt(r * SECTOR * GALAXY_RADIUS, 0);
  assert.deepEqual([0.55, 0.35, 0.2, 0.05].map((r) => at(r).tier), [1, 2, 3, 4]);
  assert.ok(at(0.43).depth > at(0.6).depth);
  for (let seed = 1; seed < 40; seed++) { const { home } = new Fleet(seed); assert.equal(dangerAt(home.x, home.y).tier, 1); }
});

test("a save from before money gets the start money and the trading ship design", () => {
  const old = json(new Fleet(5));
  for (const k of ["credits", "trades", "stats", "goals"]) delete old[k];
  for (const s of old.ships) for (const k of ["cargo", "paid", "earned", "trade", "stalled"]) delete s[k];
  old.stations[0].designs = old.stations[0].designs.filter((d) => d.name !== "Packrat");
  const fleet = new Fleet(5, { saved: old });
  assert.equal(fleet.credits, START_CREDITS);
  assert.deepEqual(fleet.stations[0].designs.map((d) => d.name), ["Pathfinder", "Wanderer", "Packrat"]);
  assert.deepEqual(fleet.pilot.cargo, {});
  fleet.advance(100 * DAY);
});

test("goals pay once", () => {
  const fleet = new Fleet(5), game = { fleet, progress: { mind: { otherwise: null }, cleared: {} } };
  assert.deepEqual(checkGoals(game), []);
  assert.equal(nextGoal(fleet), GOALS[0]);
  fleet.visit(fleet.starsNear(fleet.pilot, 60).find((s) => !fleet.known[`${s.x},${s.y}`]));
  const before = fleet.credits;
  assert.deepEqual(checkGoals(game).map((g) => g.id), ["enter"]);
  assert.equal(fleet.credits, before + GOALS[0].reward);
  assert.deepEqual(checkGoals(game), []);
});
