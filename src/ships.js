// Starship customization: hulls, the modules that attach to them, and the code that turns a
// loadout (hull + one module per hardpoint) into the ship's sprites in 8 facings.
//
// - A hull has a size (12, 16, 24 or 32 px), a shape, base stats, and a
//   list of hardpoints. Each hardpoint has a kind (engine, weapon or utility), a maximum
//   module size (1 small, 2 medium, 3 large) and a pixel position on the hull, drawn
//   pointing north.
// - A module fits a hardpoint of its kind whose size is at least the module's. It has its
//   own little sprite, drawn at the hardpoint, and stats that add to the ship's.
//
// Everything is drawn north-facing first, then rotated: exact 90° turns for E, S and W, and
// a nearest-neighbour 45° turn for the diagonals.
import { SPRITE_SIZE } from "./sprites.js?v=30";

// ---------------------------------------------------------------------------------------
// Hulls. Shapes are a half-width per row from nose to tail (the hull is mirrored around its
// centre line); `cockpit` is the rows of the canopy. Hardpoint x is the offset from the
// centre line (negative = port), and is mirrored automatically when `pair` is set.

export const HULLS = {
  scout: {
    name: "Scout",
    size: 12,
    rows: [1, 1, 1, 2, 2, 2, 3, 4, 5, 5, 3, 2],
    cockpit: [2, 3],
    price: 400,
    stats: { mass: 10, armor: 10, cargo: 8 },
    hardpoints: [
      { id: "engine", kind: "engine", size: 1, x: 1, y: 11, pair: true, label: "Engines" },
      { id: "weapon", kind: "weapon", size: 1, x: 4, y: 7, pair: true, label: "Wing guns" },
    ],
  },
  corvette: {
    name: "Corvette",
    size: 16,
    rows: [1, 1, 1, 2, 2, 2, 2, 3, 3, 4, 5, 6, 7, 8, 5, 3],
    cockpit: [3, 4, 5],
    price: 1800,
    stats: { mass: 30, armor: 40, cargo: 20 },
    hardpoints: [
      { id: "nose", kind: "weapon", size: 2, x: 0, y: 0, label: "Nose gun" },
      { id: "wings", kind: "weapon", size: 1, x: 6, y: 12, pair: true, label: "Wing guns" },
      { id: "engines", kind: "engine", size: 2, x: 1, y: 15, pair: true, label: "Engines" },
      { id: "util", kind: "utility", size: 1, x: 0, y: 10, label: "Utility" },
    ],
  },
  frigate: {
    name: "Frigate",
    size: 24,
    rows: [1, 1, 1, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 5, 6, 7, 8, 9, 10, 11, 12, 12, 6, 4],
    cockpit: [4, 5, 6, 7],
    price: 6500,
    stats: { mass: 70, armor: 100, cargo: 50 },
    hardpoints: [
      { id: "nose", kind: "weapon", size: 2, x: 0, y: 0, label: "Nose gun" },
      { id: "fore", kind: "weapon", size: 2, x: 3, y: 11, pair: true, label: "Forward turrets" },
      { id: "wings", kind: "weapon", size: 3, x: 9, y: 19, pair: true, label: "Wing batteries" },
      { id: "main", kind: "engine", size: 3, x: 0, y: 23, label: "Main engine" },
      { id: "side", kind: "engine", size: 2, x: 4, y: 22, pair: true, label: "Side engines" },
      { id: "util", kind: "utility", size: 2, x: 0, y: 12, label: "Utility" },
    ],
  },
  cruiser: {
    name: "Cruiser",
    size: 32,
    rows: [1, 1, 1, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 6, 6, 7, 9, 11, 13, 15, 16, 16, 16, 10, 7, 7, 6, 5],
    cockpit: [5, 6, 7, 8],
    price: 22000,
    stats: { mass: 140, armor: 220, cargo: 90 },
    hardpoints: [
      { id: "nose", kind: "weapon", size: 3, x: 0, y: 0, label: "Spinal gun" },
      { id: "fore", kind: "weapon", size: 2, x: 3, y: 12, pair: true, label: "Forward turrets" },
      { id: "wings", kind: "weapon", size: 3, x: 11, y: 23, pair: true, label: "Wing batteries" },
      { id: "tips", kind: "weapon", size: 1, x: 15, y: 25, pair: true, label: "Wingtip guns" },
      { id: "main", kind: "engine", size: 3, x: 2, y: 31, pair: true, label: "Main engines" },
      { id: "side", kind: "engine", size: 2, x: 5, y: 30, pair: true, label: "Side engines" },
      { id: "util1", kind: "utility", size: 3, x: 0, y: 18, label: "Utility (dorsal)" },
      { id: "util2", kind: "utility", size: 2, x: 0, y: 27, label: "Utility (aft)" },
    ],
  },
};

// ---------------------------------------------------------------------------------------
// Modules. `size` 1-3; stats are per module (a paired hardpoint takes two).

export const MODULES = {
  // Engines: thrust moves the ship; each type has its own flame colour.
  ion_s: { kind: "engine", type: "ion", size: 1, name: "Ion drive (S)", stats: { mass: 2, thrust: 10 } },
  ion_m: { kind: "engine", type: "ion", size: 2, name: "Ion drive (M)", stats: { mass: 5, thrust: 26 } },
  ion_l: { kind: "engine", type: "ion", size: 3, name: "Ion drive (L)", stats: { mass: 10, thrust: 55 } },
  fusion_s: { kind: "engine", type: "fusion", size: 1, name: "Fusion torch (S)", stats: { mass: 3, thrust: 14 } },
  fusion_m: { kind: "engine", type: "fusion", size: 2, name: "Fusion torch (M)", stats: { mass: 7, thrust: 34 } },
  fusion_l: { kind: "engine", type: "fusion", size: 3, name: "Fusion torch (L)", stats: { mass: 14, thrust: 72 } },
  plasma_m: { kind: "engine", type: "plasma", size: 2, name: "Plasma thruster (M)", stats: { mass: 9, thrust: 44 } },
  plasma_l: { kind: "engine", type: "plasma", size: 3, name: "Plasma thruster (L)", stats: { mass: 18, thrust: 95 } },
  // Weapons.
  laser_s: { kind: "weapon", type: "laser", size: 1, name: "Pulse laser (S)", stats: { mass: 1, damage: 4 } },
  laser_m: { kind: "weapon", type: "laser", size: 2, name: "Beam laser (M)", stats: { mass: 3, damage: 9 } },
  laser_l: { kind: "weapon", type: "laser", size: 3, name: "Lance laser (L)", stats: { mass: 6, damage: 16 } },
  rail_m: { kind: "weapon", type: "rail", size: 2, name: "Railgun (M)", stats: { mass: 4, damage: 12 } },
  rail_l: { kind: "weapon", type: "rail", size: 3, name: "Mass driver (L)", stats: { mass: 8, damage: 22 } },
  missile_s: { kind: "weapon", type: "missile", size: 1, name: "Rocket pod (S)", stats: { mass: 2, damage: 6 } },
  missile_m: { kind: "weapon", type: "missile", size: 2, name: "Missile rack (M)", stats: { mass: 4, damage: 14 } },
  turret_m: { kind: "weapon", type: "turret", size: 2, name: "Flak turret (M)", stats: { mass: 4, damage: 10 } },
  turret_l: { kind: "weapon", type: "turret", size: 3, name: "Heavy turret (L)", stats: { mass: 8, damage: 19 } },
  // Utility.
  shield_s: { kind: "utility", type: "shield", size: 1, name: "Shield emitter (S)", stats: { mass: 2, shield: 12 } },
  shield_m: { kind: "utility", type: "shield", size: 2, name: "Shield array (M)", stats: { mass: 5, shield: 30 } },
  shield_l: { kind: "utility", type: "shield", size: 3, name: "Aegis projector (L)", stats: { mass: 10, shield: 60 } },
  sensor_s: { kind: "utility", type: "sensor", size: 1, name: "Sensor mast (S)", stats: { mass: 1, sensors: 10 } },
  sensor_m: { kind: "utility", type: "sensor", size: 2, name: "Sensor dish (M)", stats: { mass: 3, sensors: 25 } },
  cargo_s: { kind: "utility", type: "cargo", size: 1, name: "Cargo rack (S)", stats: { mass: 2, cargo: 14 } },
  cargo_m: { kind: "utility", type: "cargo", size: 2, name: "Cargo pod (M)", stats: { mass: 4, cargo: 40 } },
  cargo_l: { kind: "utility", type: "cargo", size: 3, name: "Cargo bay (L)", stats: { mass: 8, cargo: 100 } },
};

// What things cost. A module's price grows with its size. Selling one back returns half.
const TYPE_PRICE = { ion: 60, fusion: 110, plasma: 170, laser: 70, rail: 140, missile: 110, turret: 90, shield: 130, sensor: 70, cargo: 60 };
const SIZE_PRICE = [0, 1, 3, 8];
export const modulePrice = (id) => TYPE_PRICE[MODULES[id].type] * SIZE_PRICE[MODULES[id].size];
const RESALE = 0.5;

// Every part of a ship and how many it has: { "hull scout": 1, ion_s: 2, ... }
function partsOf(loadout) {
  const parts = { [`hull ${loadout.hull}`]: 1 };
  for (const hp of HULLS[loadout.hull].hardpoints) {
    const id = loadout.modules[hp.id];
    if (id) parts[id] = (parts[id] ?? 0) + (hp.pair ? 2 : 1);
  }
  return parts;
}
const partPrice = (part) => (part.startsWith("hull ") ? HULLS[part.slice(5)].price : modulePrice(part));

export const shipPrice = (loadout) => Object.entries(partsOf(loadout)).reduce((sum, [p, n]) => sum + n * partPrice(p), 0);

// What changing one loadout into another costs. Negative means you get money back.
export function refitPrice(from, to) {
  const a = partsOf(from), b = partsOf(to);
  let sum = 0;
  for (const p of new Set([...Object.keys(a), ...Object.keys(b)])) {
    const n = (b[p] ?? 0) - (a[p] ?? 0);
    sum += n * partPrice(p) * (n < 0 ? RESALE : 1);
  }
  return Math.round(sum);
}

export function modulesFor(hardpoint) {
  return Object.entries(MODULES).filter(([, m]) => m.kind === hardpoint.kind && m.size <= hardpoint.size);
}

// The best module of each kind that fits, as a starting loadout for a hull.
export function defaultLoadout(hullId) {
  const hull = HULLS[hullId];
  const modules = {};
  for (const hp of hull.hardpoints) {
    const fits = modulesFor(hp);
    const pick = fits.filter(([, m]) => m.size === hp.size && (hp.kind !== "engine" || m.type === "ion"))[0] ?? fits[fits.length - 1];
    modules[hp.id] = pick ? pick[0] : null;
  }
  return { name: "Wanderer", hull: hullId, modules };
}

// Fix up a loadout loaded from storage: unknown hulls, removed modules, wrong sizes.
export function validLoadout(l) {
  if (!l || !HULLS[l.hull]) return defaultLoadout("scout");
  const out = { name: String(l.name || "Wanderer").slice(0, 24), hull: l.hull, modules: {} };
  for (const hp of HULLS[l.hull].hardpoints) {
    const id = l.modules?.[hp.id];
    const m = MODULES[id];
    out.modules[hp.id] = m && m.kind === hp.kind && m.size <= hp.size ? id : null;
  }
  return out;
}

// Ship stats: hull base plus every fitted module (paired hardpoints count twice).
export function shipStats(loadout) {
  const hull = HULLS[loadout.hull];
  const s = { mass: hull.stats.mass, armor: hull.stats.armor, thrust: 0, damage: 0, shield: 0, sensors: 0, cargo: hull.stats.cargo };
  for (const hp of hull.hardpoints) {
    const m = MODULES[loadout.modules[hp.id]];
    if (!m) continue;
    for (const [k, v] of Object.entries(m.stats)) s[k] += v * (hp.pair ? 2 : 1);
  }
  // Cruise speed (tiles per step with Shift) from thrust per tonne. A ship with no
  // engines can still crawl one tile at a time on manoeuvring thrusters.
  s.cruise = Math.max(1, Math.min(8, Math.round((s.thrust / s.mass) * 3)));
  return s;
}

// How far each weapon type can hit, in tiles.
export const WEAPON_RANGE = { turret: 5, laser: 6, missile: 8, rail: 9 };

// Fitted weapons as [{ range, damage }], for combat (see combat.js).
export function weaponsOf(loadout) {
  const out = [];
  for (const hp of HULLS[loadout.hull].hardpoints) {
    const m = MODULES[loadout.modules[hp.id]];
    if (m?.kind === "weapon") out.push({ range: WEAPON_RANGE[m.type], damage: m.stats.damage * (hp.pair ? 2 : 1) });
  }
  return out;
}

// ---------------------------------------------------------------------------------------
// Drawing.

const HULL_COLORS = { light: "#d8dde6", mid: "#a8b0bc", dark: "#6a7280", line: "#58606c", cockpit: "#5ad1ff", glass: "#bff0ff", stripe: "#d04040" };
const FLAMES = { ion: ["#9ad8ff", "#3a8aff"], fusion: ["#ffe080", "#ff8a20"], plasma: ["#f0b0ff", "#a040ff"] };

class Grid {
  constructor(w, h) {
    this.w = w;
    this.h = h;
    this.data = new Array(w * h).fill(null);
  }
  set(x, y, c) {
    if (x < 0 || y < 0 || x >= this.w || y >= this.h || !c) return;
    this.data[y * this.w + x] = c;
  }
  get(x, y) {
    return x < 0 || y < 0 || x >= this.w || y >= this.h ? null : this.data[y * this.w + x];
  }
}

function drawHull(g, hull, ox, oy) {
  const S = hull.size;
  const cx = S / 2; // centre line sits between columns cx-1 and cx
  hull.rows.forEach((hw, y) => {
    for (let i = 0; i < hw; i++) {
      // Shade: lit edge on the port side, shadow on starboard, panel lines every 4 rows.
      const left = cx - 1 - i, right = cx + i;
      const edge = i === hw - 1;
      const panel = S > 8 && y % 4 === 3 && !edge;
      g.set(ox + left, oy + y, edge ? HULL_COLORS.light : panel ? HULL_COLORS.line : HULL_COLORS.mid);
      g.set(ox + right, oy + y, edge ? HULL_COLORS.dark : panel ? HULL_COLORS.line : HULL_COLORS.mid);
    }
  });
  // Racing stripe down the spine on bigger hulls.
  if (S >= 16) for (let y = hull.cockpit[hull.cockpit.length - 1] + 2; y < S - 3; y++) if (hull.rows[y] > 1) {
    g.set(ox + cx - 1, oy + y, HULL_COLORS.stripe);
    g.set(ox + cx, oy + y, HULL_COLORS.stripe);
  }
  for (const y of hull.cockpit) {
    const hw = Math.max(1, Math.min(hull.rows[y] - 1, S >= 24 ? 2 : 1));
    for (let i = 0; i < hw; i++) {
      g.set(ox + cx - 1 - i, oy + y, i === 0 && y === hull.cockpit[0] ? HULL_COLORS.glass : HULL_COLORS.cockpit);
      g.set(ox + cx + i, oy + y, HULL_COLORS.cockpit);
    }
  }
}

// Module sprites, drawn centred on (x, y) pointing north. Engines hang off the back with
// their flame; guns point forward.
function drawModule(g, m, x, y) {
  const n = m.size; // 1..3
  const put = (dx, dy, c) => g.set(x + dx, y + dy, c);
  switch (m.kind) {
    case "engine": {
      // A nozzle (n px wide) with a flame trailing n+1 px behind it.
      const [hot, cool] = FLAMES[m.type];
      for (let dx = -Math.floor((n - 1) / 2); dx <= Math.ceil((n - 1) / 2); dx++) {
        put(dx, -1, "#5a6270");
        put(dx, 0, "#3a4048");
        for (let f = 1; f <= n + 1; f++) put(dx, f, f <= Math.ceil((n + 1) / 2) ? hot : cool);
      }
      break;
    }
    case "weapon": {
      const barrel = m.type === "rail" ? 3 + n * 2 : m.type === "laser" ? 2 + n : m.type === "missile" ? 0 : 1 + n;
      const tip = m.type === "laser" ? "#ff4040" : m.type === "rail" ? "#9ad8ff" : "#e8e8e8";
      if (m.type === "missile") {
        // A box of rocket tubes.
        for (let dy = -n; dy <= 0; dy++) for (let dx = -n + 1; dx <= n - 1 || dx === 0; dx++) put(dx, dy, (dx + dy) % 2 ? "#5a6270" : "#ff7a40");
        put(0, -n - 1, "#5a6270");
      } else {
        if (m.type === "turret") for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) if (n > 1 || Math.abs(dx) + Math.abs(dy) < 2) put(dx, dy + 1, "#7a8290");
        for (let b = 0; b < barrel; b++) put(0, -b, b === barrel - 1 ? tip : "#4a5260");
        if (n >= 3) for (let b = 0; b < barrel - 2; b++) put(m.type === "turret" ? 1 : -1, -b, "#4a5260");
      }
      break;
    }
    case "utility": {
      if (m.type === "shield") {
        const r = Math.max(1, n - 1);
        for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) if (dx * dx + dy * dy <= r * r + 0.5) put(dx, dy, dx * dx + dy * dy < r * r * 0.4 ? "#bff0ff" : "#3a8aff");
      } else if (m.type === "sensor") {
        for (let dx = -n; dx <= n; dx++) put(dx, -Math.abs(dx) + n - 1, "#e8e8e8");
        put(0, n, "#5a6270");
        put(0, n - 1, "#ffd84a");
      } else {
        for (let dy = -n; dy <= n; dy++) for (let dx = -n + 1; dx <= n - 1 || dx === 0; dx++) put(dx, dy, dy % 2 ? "#a07a40" : "#c8a060");
      }
      break;
    }
  }
}

// The north-facing ship as a Grid with PAD px of room on every side for flames and barrels.
const PAD = 5;
function northGrid(loadout) {
  const hull = HULLS[loadout.hull];
  const S = hull.size + PAD * 2;
  const g = new Grid(S, S);
  const cx = PAD + hull.size / 2;
  // Engines go under the hull (their nozzles tuck into it); everything else on top.
  const mounts = [];
  for (const hp of hull.hardpoints) {
    const m = MODULES[loadout.modules[hp.id]];
    if (!m) continue;
    // The centre line runs between two pixel columns, so a paired hardpoint at offset x sits
    // at columns cx-1-x and cx+x, and a centred one is drawn on both middle columns.
    const xs = hp.pair ? [cx - 1 - hp.x, cx + hp.x] : [cx - 1, cx];
    for (const x of xs) mounts.push({ m, x, y: PAD + hp.y });
  }
  for (const k of mounts) if (k.m.kind === "engine") drawModule(g, k.m, k.x, k.y);
  drawHull(g, hull, PAD, PAD);
  for (const k of mounts) if (k.m.kind !== "engine") drawModule(g, k.m, k.x, k.y);
  return g;
}

function rotateGrid(g, angle, outSize) {
  const out = new Grid(outSize, outSize);
  const c = g.w / 2, oc = outSize / 2;
  const cos = Math.cos(angle), sin = Math.sin(angle);
  for (let y = 0; y < outSize; y++) {
    for (let x = 0; x < outSize; x++) {
      // Inverse-map each output pixel back into the source.
      const dx = x + 0.5 - oc, dy = y + 0.5 - oc;
      const sx = Math.floor(c + dx * cos + dy * sin);
      const sy = Math.floor(c - dx * sin + dy * cos);
      out.set(x, y, g.get(sx, sy));
    }
  }
  return out;
}

function toCanvas(g) {
  const canvas = document.createElement("canvas");
  canvas.width = g.w;
  canvas.height = g.h;
  const ctx = canvas.getContext("2d");
  const img = ctx.createImageData(g.w, g.h);
  g.data.forEach((c, i) => {
    if (!c) return;
    img.data.set([parseInt(c.slice(1, 3), 16), parseInt(c.slice(3, 5), 16), parseInt(c.slice(5, 7), 16), 255], i * 4);
  });
  ctx.putImageData(img, 0, 0);
  return canvas;
}

// Ships are drawn finer than the world: SHIP_DETAIL ship pixels per world sprite pixel, so
// one ship pixel is one screen pixel at the default zoom (4). A 32 px cruiser hull is then
// exactly one 8 px tile long, never bigger than the smallest moon or star icon.
export const SHIP_DETAIL = 4;

// Builds the ship's 8 facing sprites (0 = north, clockwise). All are the same square size,
// centred on the ship's tile; `half` is half that size in tiles, for drawing.
export function composeShip(loadout) {
  const north = northGrid(loadout);
  const size = Math.ceil(north.w * 1.42) + ((Math.ceil(north.w * 1.42) - north.w) % 2);
  const facings = [];
  for (let f = 0; f < 8; f++) facings.push(toCanvas(rotateGrid(north, (f * Math.PI) / 4, size)));
  return { facings, size, half: size / 2 / SPRITE_SIZE / SHIP_DETAIL, tiles: HULLS[loadout.hull].size / SPRITE_SIZE / SHIP_DETAIL };
}
