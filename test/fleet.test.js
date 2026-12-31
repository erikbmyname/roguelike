// Run with: node --test
import test from "node:test";
import assert from "node:assert/strict";
import { Fleet, DAY, MAX_WEAR, usedByProgram, newProgram } from "../src/fleet.js";
import { StarSystem } from "../src/system.js";
import { huskPosts } from "../src/husks.js";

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
const alive = (f, s) => f.ships[0] === s && s.phase !== "lost";
function run(f, s, days = 1000) {
  while (f.time < days * DAY && alive(f, s) && s.until !== null) f.advance(DAY);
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

test("a lost ship leaves its shards in a wreck, and a report says what to change", () => {
  for (const seed of seeds) {
    const { fleet, ship } = send(seed, { order: order(true) });
    run(fleet, ship);
    if (alive(fleet, ship)) continue;
    assert.deepEqual(fleet.lent(), { if: 0, else: 0, loop: 1 });
    const report = fleet.news.find((r) => r.lost);
    assert.match(report.fix, /IF its (hull|wear)/);
    fleet.advance(40 * DAY);
    assert.equal(fleet.ships[0].name, "Pathfinder II");
    assert.equal(fleet.ships[0].phase, "docked");
    fleet.salvage(fleet.wrecks[0]);
    assert.equal(fleet.lent().loop, 0);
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
  const back = new Fleet(11, { saved, spare: RICH });
  assert.deepEqual(JSON.parse(JSON.stringify(back)), saved);
  back.advance(300 * DAY);
  fleet.advance(300 * DAY);
  assert.deepEqual(back.toJSON(), fleet.toJSON());
  const poor = new Fleet(11, { saved, spare: { if: 1, else: 0, loop: 0 } });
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
