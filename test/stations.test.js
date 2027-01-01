// Run with: node --test
import test from "node:test";
import assert from "node:assert/strict";
import { Fleet, DAY, newProgram, usedByProgram } from "../src/fleet.js";
import { BERTHS, planFor } from "../src/stations.js";
import { defaultLoadout } from "../src/ships.js";

const RICH = { if: 9, else: 9, loop: 9 };
const below = (n, act = "build") => ({ when: "below", n, design: "Pathfinder", act });
const IF = { when: "hull_low", act: "dock" };
const json = (o) => JSON.parse(JSON.stringify(o));
const paths = (f) => f.ships.filter((s) => s.base === "Pathfinder");

// A new game whose home port runs `program`. `ship` is the program in its Pathfinder design.
function start({ seed = 5, program = {}, ship = {}, pool = RICH } = {}) {
  const fleet = new Fleet(seed, { pool }), [station] = fleet.stations;
  fleet.credits = 1e9;
  Object.assign(station.program, program);
  station.designs[0].program = { ...newProgram(), ...ship };
  return { fleet, station };
}
const kill = (fleet, ship) => fleet.lose(ship, `${ship.name} was lost.`);

test("home port knows your first ships and does nothing by itself", () => {
  const { fleet, station } = start();
  assert.deepEqual(station.designs.map((d) => d.name), ["Pathfinder", "Wanderer", "Packrat"]);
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
  assert.equal(claimed.designs.length, 3);
  fleet.advance(1000 * DAY);
  assert.equal(fleet.ships.length, 2 * BERTHS);
});

test("new ships run their design's rules at once, however many ships already use them", () => {
  const { fleet, station } = start({ ship: { order: { act: "survey", loop: true } }, pool: { if: 0, else: 0, loop: 1 } });
  fleet.ships[0].program.order.loop = true;
  station.program.order.loop = true;
  fleet.advance(40 * DAY);
  const built = paths(fleet).find((s) => s.mark === 2);
  assert.ok(built.program.order.loop);
  assert.ok(["travel", "survey"].includes(built.phase));
});

test("a save shares one pool: each program can use all of it, and none more", () => {
  const { fleet, station } = start({ program: { rules: [below(2)] }, ship: { rules: [IF, IF] } });
  for (const s of fleet.ships) s.program.rules = [IF, IF];
  station.program.rules.push(below(1), below(1));
  const back = new Fleet(5, { saved: json(fleet), pool: { if: 2, else: 0, loop: 0 } });
  for (const s of [...back.ships, back.stations[0], back.stations[0].designs[0]]) assert.equal(usedByProgram(s.program).if, 2);
});

test("a Build 23 save loses its tugs and wrecks, and ships waiting for shards set out", () => {
  const { fleet } = start();
  const old = json(fleet), [home] = old.stations;
  const tug = { act: "recover", design: "Pathfinder" };
  old.wrecks = [{ x: 0, y: 0, seed: 1, name: "Pathfinder", shards: { if: 1, else: 0, loop: 0 } }];
  home.program = { rules: [{ when: "wreck", n: 1, ...tug }, { when: "short", n: 1, design: "Pathfinder", act: "build" }, below(1)], order: { ...tug, loop: true }, otherwise: tug };
  home.armed = true;
  home.job = { act: "recover", line: 0, wreck: { x: 0, y: 0, name: "Pathfinder" }, start: 0, until: 50 };
  old.ships[0].wants = { ...newProgram(), order: { act: "survey", loop: true } };
  const back = new Fleet(5, { saved: old, pool: RICH }), [station] = back.stations;
  assert.deepEqual(station.program, { rules: [below(1)], order: { act: "build", design: "Pathfinder", loop: false }, otherwise: null });
  assert.equal(station.job, null);
  assert.equal(station.armed, false);
  assert.equal(back.ships[0].phase, "travel");
  assert.ok(back.ships[0].program.order.loop);
  assert.ok(!("wants" in back.ships[0]) && !("wrecks" in json(back)));
  back.advance(300 * DAY);
});

test("starting over empties every program, stored designs included", () => {
  const { fleet, station } = start({ program: { rules: [below(2)] }, ship: { rules: [IF] } });
  fleet.ships[0].program.rules = [IF];
  fleet.advance(DAY);
  assert.ok(station.job);
  fleet.strip();
  for (const p of [fleet.ships[0].program, station.program, station.designs[0].program, station.job.design.program]) assert.equal(p.rules.length, 0);
});

test("rules are checked from the top", () => {
  const other = { ...below(3), design: "Wanderer" };
  for (const rules of [[other, below(3)], [below(3), other]]) {
    const { fleet, station } = start({ program: { rules } });
    assert.equal(planFor(fleet, station).design, rules[0].design);
  }
});

test("one IF keeps a careless fleet alive", () => {
  for (const seed of [5, 7, 11, 13, 17]) {
    const pool = { if: 1, else: 0, loop: 1 };
    const { fleet } = start({
      seed, pool, ship: { order: { act: "survey", loop: true } },
      program: { rules: [below(1)] },
    });
    kill(fleet, fleet.ships[0]);
    for (let d = 0; d < 1500; d++) {
      fleet.advance(DAY);
      assert.ok(fleet.berthsUsed() <= fleet.berths());
    }
    assert.ok(fleet.marks.Pathfinder > 3, `seed ${seed} only built ${fleet.marks.Pathfinder}`);
  }
});

test("time in one go or in steps gives the same result, also through a save", () => {
  const make = () => start({ ship: { order: { act: "survey", loop: true } }, program: { rules: [below(2)], otherwise: { act: "build", design: "Wanderer" } } }).fleet;
  const a = make(), b = make();
  a.advance(800 * DAY);
  for (let i = 0; i < 8000; i++) b.advance(1);
  assert.deepEqual(json(a), json(b));
  const c = make();
  c.advance(333 * DAY);
  const back = new Fleet(5, { saved: json(c), pool: RICH });
  assert.deepEqual(json(back), json(c));
  back.advance(467 * DAY);
  assert.deepEqual(json(back), json(a));
});

test("a saved station can't use shards you don't own", () => {
  const { fleet } = start({ program: { rules: [below(2), below(1)] } });
  const poor = new Fleet(5, { saved: json(fleet), pool: { if: 1, else: 0, loop: 0 } });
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
  none.credits = 0;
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
  assert.equal(station.designs.length, 4);
  ship.program.rules.length = 0; // the design keeps its own copy
  assert.equal(station.designs[3].program.rules.length, 1);
  station.program.order.design = "Hammer";
  station.armed = true;
  fleet.advance(61 * DAY);
  const built = fleet.ships.at(-1);
  assert.equal(built.name, "Hammer II");
  assert.equal(built.loadout.hull, "frigate");
});
