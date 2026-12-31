// Husks: the one enemy so far. Drones left over from the machine minds, asleep near planets
// until a ship comes close. This file places them in a solar system, decides which mind each
// one runs and which shard it leaves behind, and draws them.
import { makeRng } from "./rng.js?v=22";
import { TERRAIN } from "./tiles.js?v=22";

// Where a system's husks sleep: [{ id, x, y }]. Seeded, so it's the same every visit. The
// first is always a short flight in from where you arrive.
export function huskPosts(system) {
  const rng = makeRng(system.seed ^ 0x4855534b);
  const posts = [];
  // Checks tiles straight from the generator, so placing husks never loads map chunks.
  const open = (x, y) => !system.bodyAt(x, y) && [TERRAIN.SPACE, TERRAIN.NEBULA_RED, TERRAIN.NEBULA_BLUE, TERRAIN.DUST].some((t) => t.id === system.generateTile(x, y)[0]);
  const place = (cx, cy, r0, r1, a0 = 0, a1 = Math.PI * 2) => {
    for (let tries = 0; tries < 20; tries++) {
      const a = a0 + rng() * (a1 - a0), r = r0 + rng() * (r1 - r0);
      const x = Math.round(cx + Math.cos(a) * r), y = Math.round(cy + Math.sin(a) * r);
      if (!open(x, y) || posts.some((p) => Math.hypot(p.x - x, p.y - y) < 16)) continue;
      if (posts.length && Math.hypot(x - system.spawn.x, y - system.spawn.y) < 24) continue;
      posts.push({ id: posts.length, x, y });
      return;
    }
  };
  place(system.spawn.x, system.spawn.y, 18, 24, -0.4, 0.4);
  const worlds = system.bodies.filter((b) => b.kind !== TERRAIN.STAR && !b.parent);
  const count = 1 + system.star.sizeCode + Math.floor(rng() * 3);
  for (let i = 0; i < count && worlds.length; i++) {
    const w = worlds[Math.floor(rng() * worlds.length)];
    place(w.cx, w.cy, w.r + 6, w.r + 16);
  }
  return posts;
}

// Which mind a husk runs. `found` counts the shards you own plus those waiting in wrecks. The
// first husks carry what you're missing: ELSE, then LOOP. After that it's a mix.
export function huskMind(found, seed) {
  if (!found.else) return "doubting";
  if (!found.loop) return "obsessed";
  return makeRng(seed)() < 0.5 ? "doubting" : "obsessed";
}

// The shard a destroyed husk leaves: always one that its own mind was running on.
export function shardFrom(mind, found, seed) {
  // Your other ships want an ELSE too, so it keeps turning up now and then.
  if (mind === "doubting") return found.else && makeRng(seed ^ 0x51)() < 0.7 ? "if" : "else";
  if (!found.loop) return "loop";
  return makeRng(seed ^ 0x51)() < 0.6 ? "if" : "loop";
}

// --- Drawing (north side up; husks are symmetrical, so they don't turn) --------------------

export const SHARD_COLORS = { if: "#5ad1ff", else: "#c890ff", loop: "#ff9a3a" };

// Left halves, mirrored.
const HUSK = [
  "...a........", "...ab.......", "....ab...aaa", ".a...ab.abbb", ".ab...abbccc", "..ab.abbccdd",
  "...ababccddd", "....abbcdddr", "...aabccddrR", "..aabbccddrR", ".aabbbccdddr", "aab..abccddd",
  "ab....abccdd", "a......abccc", "......abbabb", ".....abb.aab", "....abb...ab", "....ab....ab",
  "...ab......a", "...a.......a",
];
const HUSK_COLORS = { a: "#3a2e44", b: "#5c4868", c: "#7c6488", d: "#2a1f30", r: "#c02030", R: "#ff6a50" };
const WRECK = [
  "............", "....a.......", "...ab....a..", ".........bb.", ".a....a.....", ".bb..abc..s.",
  "......bc.sSs", "...a...cbsSS", "..abb...csSS", "...b.....sSs", "a.....ab..s.", ".b...abc....",
  "......b...b.", "...a.....ab.", "....b.......",
];

function sprite(rows, colors) {
  const c = document.createElement("canvas");
  c.width = rows[0].length * 2;
  c.height = rows.length;
  const g = c.getContext("2d");
  rows.forEach((row, y) => [...row].forEach((ch, x) => {
    if (!colors[ch]) return;
    g.fillStyle = colors[ch];
    g.fillRect(x, y, 1, 1);
    g.fillRect(c.width - 1 - x, y, 1, 1);
  }));
  return c;
}

export function buildHuskSprites() {
  const wreck = {};
  for (const [k, color] of Object.entries(SHARD_COLORS)) wreck[k] = sprite(WRECK, { ...HUSK_COLORS, s: color, S: "#ffffff" });
  return {
    husk: sprite(HUSK, HUSK_COLORS),
    dark: sprite(HUSK, { ...HUSK_COLORS, r: "#4a2028", R: "#6a3030" }), // asleep, or shut down
    wreck,
  };
}
