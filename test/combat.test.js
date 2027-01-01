// Run with: node --test
import test from "node:test";
import assert from "node:assert/strict";
import { decide, validMind, roomFor, usedShards, startingMind } from "../src/rules.js";
import { Units, Fight, heroUnit, huskUnit, takeTurn, explainLoss, distance, forecast, forecastAsleep, INSTINCT, TIER_HULLS } from "../src/combat.js";
import { defaultLoadout } from "../src/ships.js";
import { huskMind, shardFrom, huskPosts } from "../src/husks.js";
import { StarSystem } from "../src/system.js";

const IF = (when, act, loop = 0) => ({ when, act, loop });
const mind = (rules, otherwise = null) => ({ rules, otherwise });
const APPROACH = { act: "approach", loop: 0 };

function fight(program, { hull = "scout", husk = "doubting", kills = 0, at = { x: 9, y: 0 }, walkable } = {}) {
  const units = new Units(walkable);
  const hero = heroUnit(defaultLoadout(hull), program, { x: 0, y: 0 });
  units.add(hero);
  units.add(huskUnit(hull, husk, kills, at));
  return new Fight(units, hero);
}
function play(f, max = 60) {
  while (!f.over && f.history.length < max) f.turn(f.next());
  return f;
}

test("the first matching rule wins, then ELSE, then nothing", () => {
  const me = { range: 6, heat: 8, maxHeat: 10, hull: 1, maxHull: 1 }, foe = { hull: 1, maxHull: 1 };
  const p = mind([IF("heat_high", "vent"), IF("in_range", "fire")], APPROACH);
  assert.equal(decide(p, me, foe, 3).rule, 0);
  assert.equal(decide(p, { ...me, heat: 0 }, foe, 3).rule, 1);
  assert.equal(decide(p, { ...me, heat: 0 }, foe, 9).rule, "else");
  assert.equal(decide(mind(p.rules), { ...me, heat: 0 }, foe, 9), null);
});

test("a saved mind can't use more shards than you own", () => {
  const m = validMind({ shards: { if: 1, else: 0, loop: 1 }, rules: [IF("in_range", "fire", 3), IF("heat_high", "vent")], otherwise: APPROACH });
  assert.equal(m.rules.length, 1);
  assert.equal(m.otherwise, null);
  assert.deepEqual(roomFor(m.shards, usedShards(m)), { if: 0, else: 0, loop: 0 });
  assert.deepEqual(validMind({ shards: {}, rules: [IF("constructor", "fire"), null] }).rules, []);
  assert.deepEqual(validMind("junk"), startingMind());
});

test("LOOP runs hotter each time and ends in an overheat, never an endless loop", () => {
  const units = new Units();
  const p = mind([IF("in_range", "fire", 4)]);
  const hero = heroUnit(defaultLoadout("scout"), p, { x: 0, y: 0 });
  const husk = huskUnit("cruiser", "doubting", 0, { x: 5, y: 0 });
  units.add(hero);
  units.add(husk);
  const r = takeTurn(units, hero, husk, decide(p, hero, husk, 5));
  assert.equal(r.times, 3); // 3 + 4 + 5 heat passes the limit of 10
  assert.ok(r.overheated);
  assert.ok(takeTurn(units, hero, husk, decide(p, hero, husk, 5)).shutdown);
  assert.equal(hero.overheated, false);
});

test("more shards make a mind that wins more easily", () => {
  assert.equal(play(fight(mind([IF("in_range", "fire")], APPROACH))).over, "won");
  // Against the husk that loops, waiting for it to overheat beats trading shots.
  const simple = play(fight(mind([IF("in_range", "fire")], APPROACH), { husk: "obsessed", kills: 6 }));
  const clever = play(fight(mind([IF("foe_overheated", "fire", 2), IF("in_range", "brace")], APPROACH), { husk: "obsessed", kills: 6 }));
  assert.equal(clever.over, "won");
  assert.ok(clever.hero.hull > simple.hero.hull);
});

test("the starting IF alone leaves gaps the player has to fly", () => {
  const f = fight(startingMind());
  assert.equal(f.next(), null); // out of range: nothing applies
  f.turn({ act: "move", dir: [1, 0], loop: 0 });
  assert.equal(f.next().rule, 0);
});

test("a loss names the rule that overheated the ship", () => {
  const f = fight(mind([IF("in_range", "fire", 4)], APPROACH), { kills: 6 });
  Object.assign(f.target, { hull: 500, maxHull: 500, weapons: [{ range: 5, damage: 4 }] });
  play(f);
  assert.equal(f.over, "lost");
  const { findings } = explainLoss(f.history);
  assert.equal(findings[0].rule, 0);
  assert.match(findings[0].text, /overheated/);
});

test("a loss names the rule that fired out of range", () => {
  const f = fight(mind([IF("shield_low", "fire")]), { kills: 6, at: { x: 8, y: 0 } });
  Object.assign(f.target, { range: 9, weapons: [{ range: 9, damage: 5 }] }); // it outranges you
  play(f);
  assert.equal(f.over, "lost");
  const wasted = explainLoss(f.history).findings.find((x) => /out of range/.test(x.text));
  assert.equal(wasted.rule, 0);
});

test("a low hull rule that never gets its turn is reported", () => {
  const f = fight(mind([IF("in_range", "fire"), IF("hull_low", "retreat")], APPROACH), { kills: 6 });
  Object.assign(f.target, { hull: 500, maxHull: 500 });
  play(f);
  assert.equal(f.over, "lost");
  const low = explainLoss(f.history).findings.find((x) => /under 40%/.test(x.text));
  assert.equal(low.rule, 0);
  assert.match(low.fix, /Move your low hull rule/);
});

test("the same fight always plays out the same way", () => {
  const once = () => play(fight(mind([IF("in_range", "fire", 4)], APPROACH), { kills: 6 })).history;
  assert.deepEqual(once(), once());
});

test("running far enough away ends the fight", () => {
  const f = play(fight(mind([IF("heat_high", "vent"), IF("in_range", "retreat")], { act: "retreat", loop: 0 }), { at: { x: 5, y: 0 } }));
  assert.equal(f.over, "escaped");
  assert.ok(distance(f.hero, [...f.units.all].find((u) => u !== f.hero)) > 13);
});

test("ships never enter blocked tiles or share one", () => {
  const f = fight(mind([IF("in_range", "approach")], APPROACH), { walkable: (x) => x !== 4 });
  play(f, 10);
  assert.ok(f.hero.x < 4);
  const [a, b] = [...f.units.all];
  assert.ok(a.x !== b.x || a.y !== b.y);
});

test("husks give ELSE first, then LOOP, and only drop shards their mind uses", () => {
  assert.equal(huskMind({ if: 1, else: 0, loop: 0 }, 5), "doubting");
  assert.equal(shardFrom("doubting", { if: 1, else: 0, loop: 0 }, 5), "else");
  assert.equal(huskMind({ if: 1, else: 1, loop: 0 }, 5), "obsessed");
  for (let s = 0; s < 50; s++) assert.equal(shardFrom("doubting", { if: 1, else: 1, loop: 0 }, s), "if"); // a second ELSE has no use
  assert.equal(shardFrom("obsessed", { if: 1, else: 1, loop: 0 }, 5), "loop");
});

test("every system has a husk a short flight from where you arrive", () => {
  for (let seed = 1; seed <= 60; seed++) {
    const system = new StarSystem({ name: "Test", seed: seed * 7777, sizeCode: seed % 3, color: 0, nebula: null });
    const posts = huskPosts(system);
    assert.ok(posts.length >= 1);
    const d = Math.hypot(posts[0].x - system.spawn.x, posts[0].y - system.spawn.y);
    assert.ok(d >= 16 && d <= 26, `seed ${seed}: ${d}`);
    for (const p of posts) assert.ok(system.terrainAt(p.x, p.y).walkable);
  }
});

// Keeps the difficulty honest: with the rules you have early on, a ship of the right class wins
// comfortably against one husk of its tier and survives two.
test("a ship of each tier's class beats its husks with simple rules", () => {
  const simple = mind([IF("in_range", "fire")], APPROACH);
  for (const hull of TIER_HULLS) for (const husk of ["doubting", "obsessed"]) for (const tough of [0, 3]) {
    const one = play(fight(simple, { hull, husk, kills: tough }));
    assert.equal(one.over, "won");
    assert.ok(one.hero.hull >= one.hero.maxHull * 0.6, `${hull} against ${husk}: ${one.hero.hull} of ${one.hero.maxHull}`);
    if (tough) continue;
    const units = new Units(), hero = heroUnit(defaultLoadout(hull), simple, { x: 0, y: 0 });
    units.add(hero);
    for (const y of [0, 3]) units.add(huskUnit(hull, husk, 0, { x: 5, y }));
    const two = new Fight(units, hero);
    assert.equal(two.foes.length, 2);
    assert.equal(play(two).over, "won", `${hull} against two`);
  }
});

test("a scout can always get away", () => {
  for (const x of [9, 5, 2]) {
    const f = fight(startingMind(), { kills: 3, at: { x, y: 0 } });
    while (!f.over && f.history.length < 40) f.turn({ act: f.hero.heat >= 7 ? "vent" : "retreat", loop: 0 });
    assert.equal(f.over, "escaped");
  }
});

test("the forecast is what really happens, and changes nothing", () => {
  for (const program of [mind([IF("in_range", "fire")], APPROACH), mind([IF("in_range", "fire", 4)], APPROACH)]) for (const hull of ["scout", "cruiser"]) {
    const f = fight(program);
    Object.assign(f.target, huskUnit(hull, "obsessed", 2, { x: 9, y: 0 }), { asleep: false });
    const before = JSON.stringify([f.hero, f.target]), odds = forecast(f.hero, f.foes, f.units.walkable);
    assert.equal(JSON.stringify([f.hero, f.target]), before);
    play(f, 80);
    assert.equal(odds.won, f.over === "won");
    assert.equal(odds.hull, Math.ceil(f.hero.hull));
  }
  const hero = heroUnit(defaultLoadout("scout"), startingMind(), { x: 40, y: 7 });
  assert.ok(forecastAsleep(hero, huskUnit("scout", "doubting", 0, { x: 90, y: 90 })).won);
  assert.equal(forecastAsleep(hero, huskUnit("cruiser", "doubting", 0, { x: 90, y: 90 })).won, false);
});

test("husks wake one at a time unless you get very close", () => {
  const units = new Units(), hero = heroUnit(defaultLoadout("scout"), startingMind(), { x: 0, y: 0 });
  units.add(hero);
  for (const x of [-9, 8]) units.add(huskUnit("scout", "doubting", 0, { x, y: 0 }));
  const f = new Fight(units, hero);
  assert.deepEqual(f.foes.map((u) => u.x), [8]);
});

test("a sleeping husk's forecast is the fight you get, with the walls and neighbours that are there", () => {
  const program = mind([IF("in_range", "fire")]);
  const walkable = (x, y) => !(x === 4 && y > -3 && y < 3);
  for (const [hx, hy] of [[14, 0], [10, 10], [13, 5]]) for (const neighbour of [null, { x: hx + 3, y: hy + 2 }]) {
    const units = new Units(walkable), hero = heroUnit(defaultLoadout("scout"), program, { x: 0, y: 0 });
    const husk = huskUnit("scout", "obsessed", 1, { x: hx, y: hy }), sleepers = [husk];
    if (neighbour) sleepers.push(huskUnit("scout", "doubting", 1, neighbour));
    for (const u of [hero, ...sleepers]) units.add(u);
    const before = JSON.stringify([hero, sleepers]), odds = forecastAsleep(hero, husk, walkable, sleepers);
    assert.equal(JSON.stringify([hero, sleepers]), before);
    // Fly straight at it, until it's as close as the forecast assumed.
    const k = Math.min(1, 9 / distance(hero, husk));
    units.move(hero, hx + Math.round(-hx * k), hy + Math.round(-hy * k));
    husk.asleep = false;
    const f = new Fight(units, hero, [husk]);
    for (let i = 0; i < 80 && !f.over; i++) f.turn(hero.overheated ? null : f.next() ?? INSTINCT);
    assert.deepEqual({ won: f.over === "won" ? true : f.over === "lost" ? false : null, hull: Math.ceil(hero.hull) }, odds);
  }
});

test("the loss report says when moving by hand cost you the fight", () => {
  const f = fight(mind([IF("in_range", "fire")]), { at: { x: 4, y: 0 } });
  for (let i = 0; i < 80 && !f.over; i++) f.turn({ act: "move", loop: 0, dir: [0, i % 2 ? 1 : -1] });
  assert.equal(f.over, "lost");
  assert.match(JSON.stringify(explainLoss(f.history)), /moved by hand/);
});
