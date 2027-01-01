// Run with: node --test
import test from "node:test";
import assert from "node:assert/strict";
import { Fleet, DAY, MAX_WEAR, JUMP_RECHARGE, usedByProgram, newProgram } from "../src/fleet.js";
import { StarSystem } from "../src/system.js";
import { huskPosts } from "../src/husks.js";
import { defaultLoadout } from "../src/ships.js";

const order = (loop, act = "survey") => ({ act, loop });
const IF = (when, act) => ({ when, act });
const RICH = { if: 9, else: 9, loop: 9 };

// A fleet whose first ship runs `program`, sent out.
function send(seed, program, opts) {
  const fleet = new Fleet(seed, opts);
  const [ship] = fleet.ships;
  ship.program = { ...newProgram(), ...program };
  fleet.sendOut(ship);
  return { fleet, ship };
}
const alive = (f, s) => f.ships.includes(s);
function run(f, s, days = 1000) {
  while (f.time < days * DAY && alive(f, s) && !f.isIdle(s)) f.advance(DAY);
}
const seeds = Array.from({ length: 40 }, (_, i) => (i + 1) * 991);

test("without shards a ship does its order once, then waits", () => {
  const { fleet, ship } = send(5, {});
  run(fleet, ship);
  assert.equal(ship.phase, "waiting");
  assert.equal(ship.surveyed, 1);
  assert.ok(fleet.takeReports().at(-1).needsYou);
  fleet.sendOut(ship);
  assert.equal(ship.phase, "travel");
});

test("naming a ship keeps its design, and a blank name restores the old one", () => {
  const fleet = new Fleet(5), [ship] = fleet.ships;
  fleet.rename(ship, "  Old Betsy ");
  assert.deepEqual([ship.name, ship.loadout.name, ship.base, fleet.count("Pathfinder")], ["Old Betsy", "Old Betsy", "Pathfinder", 1]);
  fleet.refit(ship, { ...ship.loadout });
  assert.equal(ship.base, "Pathfinder");
  const saved = new Fleet(5, { saved: JSON.parse(JSON.stringify(fleet)) });
  assert.equal(saved.ships[0].name, "Old Betsy");
  fleet.rename(ship, "x".repeat(40));
  assert.equal(ship.name.length, 24);
  fleet.rename(ship, "   ");
  assert.equal(ship.name, "Pathfinder");
});

test("a survey reports what is really there", () => {
  const { fleet, ship } = send(5, {});
  run(fleet, ship);
  const star = fleet.star(ship), sys = new StarSystem({ ...star, nebula: null });
  assert.equal(fleet.known[`${star.x},${star.y}`], 2);
  assert.equal(fleet.husksAt(star).length, huskPosts(sys).length);
  assert.equal(fleet.factsOf(star).belts, sys.belts.length);
  // Husks you destroyed no longer count.
  const less = new Fleet(5, { cleared: () => ({ [star.seed]: { 0: null } }) });
  assert.equal(less.husksAt(star).length, huskPosts(sys).length - 1);
});

test("each shard makes an explorer last longer", () => {
  const score = (rules) => {
    let lost = 0, surveyed = 0;
    for (const seed of seeds) {
      const { fleet, ship } = send(seed, { rules, order: order(true) });
      run(fleet, ship);
      if (!alive(fleet, ship)) lost++;
      surveyed += ship.surveyed;
    }
    return { lost, surveyed };
  };
  const blind = score([]);
  const one = score([IF("hull_low", "dock")]);
  const two = score([IF("hull_low", "dock"), IF("wear_high", "dock")]);
  assert.ok(blind.lost > seeds.length * 0.9, `blind lost ${blind.lost}`);
  assert.ok(one.surveyed > blind.surveyed * 2);
  assert.ok(two.lost < one.lost && two.surveyed > one.surveyed);
});

test("a report on a lost ship says what to change", () => {
  for (const seed of seeds) {
    const { fleet, ship } = send(seed, { order: order(true) });
    run(fleet, ship);
    if (alive(fleet, ship)) continue;
    const report = fleet.news.find((r) => r.lost);
    assert.match(report.fix, /IF its (hull|wear)/);
    assert.match(report.text, /No station is set to replace it/);
    return;
  }
  assert.fail("no ship was lost");
});

test("ELSE takes over once the order is done", () => {
  const { fleet, ship } = send(5, { otherwise: { act: "dock", loop: false } });
  run(fleet, ship);
  assert.equal(ship.phase, "docked");
  assert.equal(ship.surveyed, 1);
  assert.equal(ship.wear, 0);
});

test("breaking off never comes back to the same star", () => {
  const { fleet, ship } = send(7, { rules: [IF("crowded", "skip")], order: order(true) });
  run(fleet, ship, 600);
  assert.equal(new Set(ship.skipped).size, ship.skipped.length);
  for (const k of ship.skipped) assert.ok(!fleet.known[k]);
});

test("a recall beats the program, and the ship then stays docked", () => {
  const { fleet, ship } = send(5, { order: order(true) });
  fleet.advance(3 * DAY);
  fleet.recall(ship);
  run(fleet, ship);
  assert.equal(ship.phase, "docked");
  fleet.advance(50 * DAY);
  assert.equal(ship.phase, "docked");
});

test("one long wait gives the same result as many short ones", () => {
  const program = { rules: [IF("hull_low", "dock"), IF("wear_high", "dock")], order: order(true) };
  const a = send(11, program), b = send(11, program);
  a.fleet.advance(500 * DAY);
  for (let i = 0; i < 5000; i++) b.fleet.advance(1);
  assert.deepEqual(a.fleet.toJSON(), b.fleet.toJSON());
});

test("a fleet survives saving, but not with shards you don't own", () => {
  const { fleet } = send(11, { rules: [IF("hull_low", "dock"), IF("wear_high", "dock")], order: order(true) });
  fleet.advance(120 * DAY);
  const saved = JSON.parse(JSON.stringify(fleet));
  const back = new Fleet(11, { saved, pool: RICH });
  assert.deepEqual(JSON.parse(JSON.stringify(back)), saved);
  back.advance(300 * DAY);
  fleet.advance(300 * DAY);
  assert.deepEqual(back.toJSON(), fleet.toJSON());
  const poor = new Fleet(11, { saved, pool: { if: 1, else: 0, loop: 0 } });
  assert.deepEqual(usedByProgram(poor.ships[0].program), { if: 1, else: 0, loop: 0 });
  assert.equal(new Fleet(12, { saved }).time, 0); // another galaxy starts over
});

test("wear never passes its limit and home always has a dock", () => {
  for (const seed of seeds) {
    const { fleet, ship } = send(seed, { order: order(true) });
    assert.ok(fleet.factsOf(fleet.star(fleet.home)).stations, `seed ${seed}`);
    fleet.advance(200 * DAY);
    assert.ok(ship.wear < MAX_WEAR);
  }
});

test("a new fleet is the ship you fly and one explorer", () => {
  const fleet = new Fleet(5);
  assert.deepEqual(fleet.ships.map((s) => [s.name, s.phase]), [["Pathfinder", "docked"], ["Wanderer", "piloted"]]);
  assert.equal(fleet.pilot.hull, 30);
});

test("a jump swaps ships, then needs to recharge", () => {
  const fleet = new Fleet(5), [explorer, own] = fleet.ships;
  assert.ok(fleet.jump(explorer));
  assert.equal(fleet.pilot, explorer);
  assert.equal(own.phase, "waiting");
  assert.ok(!fleet.canJump(own) && !fleet.jump(own));
  fleet.advance(JUMP_RECHARGE);
  assert.ok(fleet.jump(own));
  assert.equal(fleet.pilot, own);
});

test("you take over a flying ship where it is, and it carries on when you leave", () => {
  const { fleet, ship } = send(5, { order: order(true) });
  const own = fleet.pilot;
  fleet.advance(Math.floor(ship.until / 2));
  const at = fleet.position(ship, true);
  fleet.jump(ship);
  assert.deepEqual({ x: ship.x, y: ship.y }, at);
  fleet.advance(JUMP_RECHARGE);
  assert.deepEqual({ x: ship.x, y: ship.y }, at);
  fleet.jump(own);
  assert.equal(ship.phase, "travel");
});

// Leaves your own ship among husks.
function abandon(seed, program = {}, opts = {}) {
  const fleet = new Fleet(seed), own = fleet.pilot;
  const star = fleet.starsNear(own, 60).find((s) => fleet.husksAt(s).length > 2);
  Object.assign(own, { x: star.x, y: star.y, at: { x: 1, y: 2 }, program: { ...newProgram(), ...program } });
  fleet.jump(fleet.ships[0], opts);
  return { fleet, own };
}

test("a ship left without shards sits there until husks destroy it", () => {
  const { fleet, own } = abandon(5);
  assert.equal(own.phase, "waiting");
  fleet.advance(1000 * DAY);
  assert.ok(!fleet.ships.includes(own));
  assert.match(fleet.news.find((r) => r.lost).text, /nothing made it leave/);
});

test("a ship left alongside a station docks and stays safe", () => {
  const { fleet, own } = abandon(5, {}, { dock: true });
  fleet.advance(1000 * DAY);
  assert.equal(own.phase, "docked");
  assert.equal(own.hull, own.maxHull);
});

test("a parked ship's rules can pull it out", () => {
  const { fleet, own } = abandon(5, { rules: [IF("spotted", "dock")], order: order(false) });
  own.done.order = true; // its job is done, so only the rule can move it
  fleet.settle(own, "waiting");
  for (let i = 0; i < 1000 && own.phase === "waiting"; i++) fleet.advance(DAY);
  assert.ok(own.hull < own.maxHull);
  assert.notEqual(own.phase, "waiting");
});

test("losing the ship you fly leaves you the others, and losing them all ends the run", () => {
  const { fleet, own } = abandon(5);
  const [explorer] = fleet.ships;
  Object.assign(explorer, { x: own.x, y: own.y, at: { x: 3, y: 4 } });
  explorer.program.order.loop = true;
  fleet.losePilot();
  assert.equal(fleet.pilot, null);
  assert.equal(fleet.over, false);
  assert.equal(fleet.refuge(own), own);
  assert.ok(fleet.jump(own)); // no recharge after a loss
  fleet.credits = 0;
  fleet.losePilot();
  assert.ok(fleet.over);
  assert.equal(fleet.refuge(own), null);
});

test("a save from before your own ship was in the fleet still loads", () => {
  const old = JSON.parse(JSON.stringify(send(11, {}).fleet));
  old.ships = old.ships.slice(0, 1).map(({ loadout, base, mark, flagship, at, ...s }) => ({ ...s, name: "Pathfinder II" }));
  delete old.jumpAt;
  delete old.stations;
  const fleet = new Fleet(11, { saved: { ...old, built: 2 }, flagship: { ...defaultLoadout("cruiser"), name: "Big" } });
  assert.deepEqual(fleet.ships.map((s) => [s.name, s.mark, s.maxHull]), [["Pathfinder II", 2, 60], ["Big", 1, 240]]);
  assert.equal(fleet.pilot.name, "Big");
});
