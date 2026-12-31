// Run with: node --test
import test from "node:test";
import assert from "node:assert/strict";
import { Fleet, DAY, newProgram, usedByProgram } from "../src/fleet.js";
import { BERTHS, planFor } from "../src/stations.js";
import { defaultLoadout } from "../src/ships.js";

const RICH = { if: 9, else: 9, loop: 9 };
const below = (n, act = "build") => ({ when: "below", n, design: "Pathfinder", act });
const json = (o) => JSON.parse(JSON.stringify(o));
const paths = (f) => f.ships.filter((s) => s.base === "Pathfinder");

// A new game whose home port runs `program`. `ship` is the program in its Pathfinder design.
function start({ seed = 5, program = {}, ship = {}, pool = RICH } = {}) {
  const fleet = new Fleet(seed, { spare: pool }), [station] = fleet.stations;
  Object.assign(station.program, program);
  station.designs[0].program = { ...newProgram(), ...ship };
  return { fleet, station };
}
const kill = (fleet, ship) => fleet.lose(ship, `${ship.name} was lost.`);

test("home port knows your first ships and does nothing by itself", () => {
  const { fleet, station } = start();
  assert.deepEqual(station.designs.map((d) => d.name), ["Pathfinder", "Wanderer"]);
  fleet.advance(200 * DAY);
  assert.equal(fleet.ships.length, 2);
  kill(fleet, fleet.ships[0]);
  assert.match(fleet.news[0].text, /No station is set to replace it/);
  fleet.advance(200 * DAY);
  assert.equal(fleet.ships.length, 1);
});

test("an order without shards builds one ship and sends it out", () => {
  const { fleet, station } = start();
  station.armed = true;
  fleet.advance(29 * DAY);
  assert.equal(paths(fleet).length, 1);
  assert.equal(fleet.count("Pathfinder"), 2);
  fleet.advance(2 * DAY);
  assert.deepEqual(paths(fleet).map((s) => s.name), ["Pathfinder", "Pathfinder II"]);
  assert.equal(paths(fleet)[1].phase, "travel");
  fleet.advance(300 * DAY);
  assert.equal(fleet.marks.Pathfinder, 2);
});

test("IF fewer than N keeps the fleet at N", () => {
  const { fleet } = start({ program: { rules: [below(3)] } });
  fleet.stations[0].designs[0].launch = false; // nothing gets lost by itself
  fleet.advance(100 * DAY);
  assert.equal(paths(fleet).length, 3);
  kill(fleet, paths(fleet)[1]);
  assert.doesNotMatch(fleet.news[0].text, /No station/);
  fleet.advance(31 * DAY);
  assert.equal(paths(fleet).length, 3);
  assert.equal(paths(fleet).at(-1).name, "Pathfinder IV");
});

test("IF lost replaces each loss once", () => {
  const { fleet } = start({ program: { rules: [{ ...below(1), when: "lost" }] } });
  fleet.advance(100 * DAY);
  assert.equal(paths(fleet).length, 1);
  kill(fleet, paths(fleet)[0]);
  fleet.advance(200 * DAY);
  assert.ok(fleet.marks.Pathfinder >= 2);
  assert.ok(paths(fleet).length <= 1);
});

test("LOOP fills the berths and stops, and a second station adds more", () => {
  const { fleet } = start({ program: { order: { act: "build", design: "Pathfinder", loop: true } } });
  // Keep them home so none are lost.
  fleet.stations[0].designs[0].launch = false;
  fleet.advance(1000 * DAY);
  assert.equal(fleet.ships.length, BERTHS);
  const other = fleet.starsNear(fleet.home, 100).find((s) => (s.x !== fleet.home.x || s.y !== fleet.home.y) && fleet.factsOf(s).stations);
  const claimed = fleet.claim(other);
  assert.equal(fleet.claim(other), claimed);
  assert.equal(claimed.designs.length, 2);
  fleet.advance(1000 * DAY);
  assert.equal(fleet.ships.length, 2 * BERTHS);
});

test("a new ship takes its design's shards, or waits for them in dock", () => {
  const pool = { if: 1, else: 0, loop: 0 };
  const { fleet, station } = start({ ship: { order: { act: "survey", loop: true } }, pool });
  station.armed = true;
  fleet.advance(40 * DAY);
  const built = paths(fleet)[1];
  assert.equal(built.phase, "docked");
  assert.deepEqual(fleet.missing(built.wants), { loop: 1 });
  assert.equal(fleet.lent().loop, 0);
  pool.loop = 1; // you salvage one
  fleet.advance(DAY);
  assert.equal(built.wants, null);
  assert.equal(built.phase, "travel");
  assert.equal(fleet.lent().loop, 1);
});

test("a tug brings back the shards from a wreck", () => {
  const { fleet, station } = start({ program: { rules: [{ when: "wreck", n: 1, design: "Pathfinder", act: "recover" }] } });
  const [ship] = fleet.ships;
  ship.program.order.loop = true;
  kill(fleet, ship);
  assert.equal(fleet.lent().loop, 1);
  fleet.advance(1);
  assert.equal(station.job.act, "recover");
  fleet.advance(10 * DAY);
  assert.equal(fleet.wrecks.length, 0);
  assert.equal(fleet.lent().loop, 0);
});

test("rules are checked from the top", () => {
  const recover = { when: "wreck", n: 1, design: "Pathfinder", act: "recover" };
  for (const rules of [[recover, below(3)], [below(3), recover]]) {
    const { fleet, station } = start({ program: { rules } });
    fleet.ships[0].program.order.loop = true;
    kill(fleet, fleet.ships[0]);
    assert.equal(planFor(fleet, station).act, rules[0].act);
  }
});

test("IF and a tug keep a careless fleet alive with a fixed number of shards", () => {
  for (const seed of [5, 7, 11, 13, 17]) {
    const pool = { if: 2, else: 0, loop: 1 };
    const { fleet } = start({
      seed, pool, ship: { order: { act: "survey", loop: true } },
      program: { rules: [{ when: "wreck", n: 1, design: "Pathfinder", act: "recover" }, below(1)] },
    });
    kill(fleet, fleet.ships[0]);
    for (let d = 0; d < 1500; d++) {
      fleet.advance(DAY);
      const lent = fleet.lent();
      for (const k in pool) assert.ok(lent[k] <= pool[k], `${k} overdrawn`);
      assert.ok(fleet.berthsUsed() <= fleet.berths());
    }
    assert.ok(fleet.marks.Pathfinder > 3, `seed ${seed} only built ${fleet.marks.Pathfinder}`);
  }
});

test("time in one go or in steps gives the same result, also through a save", () => {
  const make = () => start({ ship: { order: { act: "survey", loop: true } }, program: { rules: [below(2)], otherwise: { act: "recover", design: "Pathfinder" } } }).fleet;
  const a = make(), b = make();
  a.advance(800 * DAY);
  for (let i = 0; i < 8000; i++) b.advance(1);
  assert.deepEqual(json(a), json(b));
  const c = make();
  c.advance(333 * DAY);
  const back = new Fleet(5, { saved: json(c), spare: RICH });
  assert.deepEqual(json(back), json(c));
  back.advance(467 * DAY);
  assert.deepEqual(json(back), json(a));
});

test("a saved station can't use shards you don't own", () => {
  const { fleet } = start({ program: { rules: [below(2), below(1)] } });
  const poor = new Fleet(5, { saved: json(fleet), spare: { if: 1, else: 0, loop: 0 } });
  assert.deepEqual(usedByProgram(poor.stations[0].program), { if: 1, else: 0, loop: 0 });
});

test("a Build 21 save gets a home port, which finishes the ship it owed", () => {
  const { fleet } = start();
  const old = json(fleet);
  for (const k of ["stations", "owed", "marks"]) delete old[k];
  for (const s of old.ships) delete s.wants;
  Object.assign(old.ships[0], { phase: "lost", hull: 0, start: 0, until: 30 * DAY });
  const back = new Fleet(5, { saved: old });
  assert.deepEqual(back.ships.map((s) => s.name), ["Wanderer"]);
  back.advance(31 * DAY);
  assert.deepEqual(back.ships.map((s) => [s.name, s.phase]), [["Wanderer", "piloted"], ["Pathfinder II", "docked"]]);
});

test("losing your last ship isn't the end while a station is building one", () => {
  const { fleet } = start({ program: { rules: [below(1)] } });
  kill(fleet, fleet.ships[0]);
  fleet.losePilot();
  const next = fleet.awaitBuild();
  assert.equal(next.name, "Pathfinder II");
  assert.ok(fleet.jump(next));
  assert.equal(fleet.pilot, next);
  const none = start().fleet;
  kill(none, none.ships[0]);
  none.losePilot();
  assert.ok(none.over);
  assert.equal(none.awaitBuild(), null);
});

test("a docked ship can be stored as a design", () => {
  const { fleet, station } = start();
  const [ship] = fleet.ships;
  assert.ok(fleet.canScan(station, ship));
  assert.ok(!fleet.canScan(station, fleet.pilot));
  fleet.refit(ship, { ...defaultLoadout("frigate"), name: "Hammer" });
  ship.program.rules.push({ when: "hull_low", act: "dock" });
  fleet.scan(station, ship);
  assert.equal(station.designs.length, 3);
  ship.program.rules.length = 0; // the design keeps its own copy
  assert.equal(station.designs[2].program.rules.length, 1);
  station.program.order.design = "Hammer";
  station.armed = true;
  fleet.advance(61 * DAY);
  const built = fleet.ships.at(-1);
  assert.equal(built.name, "Hammer II");
  assert.equal(built.loadout.hull, "frigate");
});
