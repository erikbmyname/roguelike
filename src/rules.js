// The ship's mind: rules built from salvaged shards of the outlawed machine minds.
//
// A mind is a program plus the shards you own:
//   { shards: { if, else, loop }, rules: [{ when, act, loop }], otherwise: { act, loop } | null }
// Rules are checked top to bottom and the first one whose condition holds decides the turn.
// `otherwise` is the ELSE line, used when no rule matches.
//
// Shards are one pool that everything you own shares, and using one never ties it up. The pool
// is a limit on each program by itself: with 3 IF shards, your own mind, every other ship and
// every station can have up to 3 IFs each. Every line with `loop` > 0 counts as one LOOP.
//
// Pure logic, no DOM: enemies use the same rules, and tests run it in Node.

export const SHARDS = {
  if: { word: "IF", name: "Judgment shard", a: "a Judgment shard", gives: "Lets your ship react to something." },
  else: { word: "ELSE", name: "Doubt shard", a: "a Doubt shard", gives: "A fallback for when no IF applies." },
  loop: { word: "LOOP", name: "Obsession shard", a: "an Obsession shard", gives: "Repeats an action in one turn. Every repeat runs hotter." },
};

export const LOW = 0.4; // "low" hull
export const CLOSE = 3; // "close", in tiles

const frac = (a, b) => (b > 0 ? a / b : 0);

// test(me, foe, distance)
export const CONDITIONS = {
  in_range: { label: "enemy is in range", test: (me, foe, d) => d <= me.range },
  out_of_range: { label: "enemy is out of range", test: (me, foe, d) => d > me.range },
  enemy_close: { label: `enemy is within ${CLOSE} tiles`, test: (me, foe, d) => d <= CLOSE },
  heat_high: { label: "my heat is 60% or more", test: (me) => frac(me.heat, me.maxHeat) >= 0.6 },
  heat_low: { label: "my heat is under 40%", test: (me) => frac(me.heat, me.maxHeat) < 0.4 },
  hull_low: { label: "my hull is under 40%", test: (me) => frac(me.hull, me.maxHull) < LOW },
  shield_low: { label: "my shields are under 30%", test: (me) => frac(me.shield, me.maxShield) < 0.3 },
  foe_hull_low: { label: "enemy hull is under 40%", test: (me, foe) => frac(foe.hull, foe.maxHull) < LOW },
  foe_overheated: { label: "enemy has overheated", test: (me, foe) => foe.overheated },
};

export const ACTIONS = {
  fire: { label: "fire", hint: "+3 heat" },
  approach: { label: "approach", hint: "move closer" },
  retreat: { label: "retreat", hint: "faster, +3 heat" },
  vent: { label: "vent heat", hint: "-6 heat" },
  brace: { label: "brace", hint: "take a quarter of the damage" },
};

export const LOOP_COUNTS = [2, 3, 4];

export function startingMind() {
  return { shards: { if: 1, else: 0, loop: 0 }, rules: [{ when: "in_range", act: "fire", loop: 0 }], otherwise: null };
}

export function usedShards(mind) {
  const lines = [...mind.rules, mind.otherwise].filter(Boolean);
  return { if: mind.rules.length, else: mind.otherwise ? 1 : 0, loop: lines.filter((l) => l.loop).length };
}

// How many more of each a program that already uses `used` can take.
export const limitOf = (pool, k) => (k === "else" ? Math.min(1, pool[k]) : pool[k]); // a program has one ELSE line
export const roomFor = (pool, used) => Object.fromEntries(Object.keys(SHARDS).map((k) => [k, limitOf(pool, k) - used[k]]));

// Fix up a mind loaded from storage so it never uses unknown parts or shards you don't own.
export function validMind(m) {
  if (!m || typeof m !== "object" || !m.shards || !Array.isArray(m.rules)) return startingMind();
  const out = { shards: {}, rules: [], otherwise: null };
  const start = startingMind().shards;
  for (const k of Object.keys(SHARDS)) out.shards[k] = Math.max(start[k], Math.min(99, Math.floor(Number(m.shards[k])) || 0));
  let loops = out.shards.loop;
  const line = (l) => {
    const loop = LOOP_COUNTS.includes(l.loop) && loops > 0 ? l.loop : 0;
    if (loop) loops--;
    return { act: l.act, loop };
  };
  for (const r of m.rules) {
    if (out.rules.length >= out.shards.if) break;
    if (r && Object.hasOwn(CONDITIONS, r.when) && Object.hasOwn(ACTIONS, r.act)) out.rules.push({ when: r.when, ...line(r) });
  }
  if (m.otherwise && out.rules.length && out.shards.else > 0 && Object.hasOwn(ACTIONS, m.otherwise.act)) out.otherwise = line(m.otherwise);
  return out;
}

// What the program does now: { rule: index | "else", act, loop }, or null if nothing matches.
export function decide(program, me, foe, distance) {
  for (let i = 0; i < program.rules.length; i++) {
    const r = program.rules[i];
    if (CONDITIONS[r.when].test(me, foe, distance)) return { rule: i, act: r.act, loop: r.loop };
  }
  return program.otherwise ? { rule: "else", act: program.otherwise.act, loop: program.otherwise.loop } : null;
}

const actText = (l) => `${l.loop ? `LOOP x${l.loop} ` : ""}${ACTIONS[l.act].label}`;

export function lineText(program, rule) {
  if (rule === "else") return `ELSE ${actText(program.otherwise)}`;
  const r = program.rules[rule];
  return `IF ${CONDITIONS[r.when].label} THEN ${actText(r)}`;
}

export const lineName = (rule) => (rule === "else" ? "ELSE" : `Rule ${rule + 1}`);
