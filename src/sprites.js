// Builds every 8x8 sprite at startup, in code. No image files are needed.
// Space sprites are generated procedurally (with a few variants each so the map
// doesn't look tiled); the ship is drawn from small pixel maps and rotated.
import { TERRAIN, TERRAIN_BY_ID } from "./world.js?v=4";
import { makeRng } from "./rng.js?v=4";

export const SPRITE_SIZE = 8;
export const VARIANTS = 4;

function hex(c) {
  const n = parseInt(c.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

// A tiny 8x8 pixel buffer with helpers.
class Pixels {
  constructor() {
    this.data = new Array(SPRITE_SIZE * SPRITE_SIZE).fill(null);
  }
  set(x, y, color) {
    if (x < 0 || y < 0 || x >= SPRITE_SIZE || y >= SPRITE_SIZE) return;
    this.data[y * SPRITE_SIZE + x] = color;
  }
  fill(color) {
    this.data.fill(color);
  }
  // Fill with a base colour, speckled with others.
  speckle(rng, base, specks) {
    for (let i = 0; i < this.data.length; i++) {
      let c = base;
      for (const [color, chance] of specks) if (rng() < chance) c = color;
      this.data[i] = c;
    }
  }
  toCanvas() {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = SPRITE_SIZE;
    const ctx = canvas.getContext("2d");
    const img = ctx.createImageData(SPRITE_SIZE, SPRITE_SIZE);
    this.data.forEach((c, i) => {
      if (!c) return;
      const [r, g, b] = hex(c);
      img.data.set([r, g, b, 255], i * 4);
    });
    ctx.putImageData(img, 0, 0);
    return canvas;
  }
}

// --- Space backgrounds ---------------------------------------------------------------

const STAR_PIXELS = ["#ffffff", "#cfd8ff", "#ffe9b0", "#9aa6c8"];

// Black with a few faint background stars. Returns [pixels, brightStar] so the
// twinkle frame can dim that one star.
function starfield(rng, base = "#05060c", count = 1 + Math.floor(rng() * 3)) {
  const p = new Pixels();
  p.fill(base);
  let bright = null;
  for (let i = 0; i < count; i++) {
    const x = Math.floor(rng() * 8);
    const y = Math.floor(rng() * 8);
    p.set(x, y, STAR_PIXELS[Math.floor(rng() * STAR_PIXELS.length)]);
    if (!bright) bright = { x, y };
  }
  return [p, bright];
}

// Soft gas. v = density level * 2 + pattern; denser clouds are brighter and hide the stars.
// `levels` holds a [base, highlight] colour pair for each of the 4 density levels.
function nebula(rng, v, levels) {
  const level = v >> 1;
  const [base, light] = levels[level];
  const [p] = starfield(rng, base, level < 2 ? 1 : 0);
  for (let i = 0; i < 64; i++) if (p.data[i] === base && rng() < 0.3) p.data[i] = light;
  return p;
}

// A filled disc of radius r centred on the tile, with a lit side and a shadow side.
function disc(p, r, light, mid, dark, rng, detail) {
  const c = 3.5;
  for (let y = 0; y < 8; y++) {
    for (let x = 0; x < 8; x++) {
      const dx = x - c, dy = y - c;
      const d = Math.hypot(dx, dy);
      if (d > r) continue;
      const shade = dx + dy; // light from the top-left
      let col = shade < -1.5 ? light : shade > 1.5 ? dark : mid;
      if (detail) col = detail(x, y, col, rng) ?? col;
      p.set(x, y, col);
    }
  }
}

// One painter per terrain type: (rng, variant) -> Pixels.
const terrainPainters = {
  [TERRAIN.SPACE.id]: (rng) => starfield(rng)[0],
  [TERRAIN.NEBULA_RED.id]: (rng, v) =>
    nebula(rng, v, [["#10060e", "#160810"], ["#1c0818", "#240b1e"], ["#2a0d24", "#33102b"], ["#3a1230", "#441638"]]),
  [TERRAIN.NEBULA_BLUE.id]: (rng, v) =>
    nebula(rng, v, [["#060c18", "#08101e"], ["#0a1628", "#0d1b30"], ["#0f203a", "#132644"], ["#152b4c", "#1a3256"]]),
  [TERRAIN.DUST.id](rng) {
    const [p] = starfield(rng, "#05060c", 1);
    const bits = 2 + Math.floor(rng() * 3);
    for (let i = 0; i < bits; i++) p.set(Math.floor(rng() * 8), Math.floor(rng() * 8), rng() < 0.5 ? "#6b5e52" : "#4a423b");
    return p;
  },
  [TERRAIN.ASTEROID.id](rng) {
    const [p] = starfield(rng, "#05060c", 1);
    // A lumpy rock: a disc with a randomly bumpy edge and a couple of craters.
    const c = 3.5, r0 = 2.6 + rng() * 0.8;
    const bumps = Array.from({ length: 8 }, () => rng() * 1.1 - 0.4);
    for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) {
      const dx = x - c, dy = y - c;
      const a = Math.floor(((Math.atan2(dy, dx) + Math.PI) / (Math.PI * 2)) * 8) % 8;
      if (Math.hypot(dx, dy) > r0 + bumps[a]) continue;
      p.set(x, y, dx + dy < -1 ? "#9a8a78" : dx + dy > 1.5 ? "#4a3f36" : "#74665a");
    }
    for (let i = 0; i < 2; i++) p.set(2 + Math.floor(rng() * 4), 2 + Math.floor(rng() * 4), "#3a322b");
    return p;
  },
  [TERRAIN.STAR.id](rng, v) {
    const palettes = [
      ["#fffbe0", "#ffe066", "#ff9d2e"], // yellow
      ["#ffd0b0", "#ff6a3d", "#b8281c"], // red
      ["#f0f6ff", "#8fc4ff", "#3d6bff"], // blue
      ["#ffffff", "#e8eef8", "#aab4c8"], // white
    ];
    const [core, mid, edge] = palettes[v];
    const p = new Pixels();
    for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) {
      const d = Math.hypot(x - 3.5, y - 3.5);
      if (d < 1.6) p.set(x, y, core);
      else if (d < 2.7) p.set(x, y, mid);
      else if (d < 3.6) p.set(x, y, edge);
      else if (d < 4.4 && rng() < 0.35) p.set(x, y, edge); // flares
    }
    return p;
  },
  [TERRAIN.PLANET_ROCK.id](rng, v) {
    const p = new Pixels(); // transparent: drawn over the background
    const tints = [["#c49a6c", "#9a7048", "#5a3e26"], ["#a8a8a0", "#7a7a72", "#44443e"], ["#c4785a", "#94503a", "#56281c"], ["#8aa070", "#617550", "#36422c"]][v];
    disc(p, 3, ...tints, rng, (x, y, col, r) => (r() < 0.12 ? tints[2] : null));
    return p;
  },
  [TERRAIN.PLANET_ICE.id](rng) {
    const p = new Pixels(); // transparent: drawn over the background
    disc(p, 3, "#f2fbff", "#b8e0f0", "#6aa0c0", rng, (x, y, col, r) => (r() < 0.1 ? "#ffffff" : null));
    return p;
  },
  [TERRAIN.PLANET_LAVA.id](rng) {
    const p = new Pixels(); // transparent: drawn over the background
    disc(p, 3, "#5a4040", "#3a2828", "#1e1414", rng, (x, y, col, r) => (r() < 0.22 ? (r() < 0.5 ? "#ff7a1a" : "#ffcc33") : null));
    return p;
  },
  [TERRAIN.GAS_GIANT.id](rng, v) {
    const p = new Pixels();
    const bands = [["#e8c890", "#c8925a", "#a86a3a"], ["#a8d0e8", "#6a9ac8", "#4a6aa0"], ["#d8b8e0", "#a880c0", "#70508a"], ["#c8e0a0", "#90b070", "#5a7a48"]][v];
    for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) {
      if (Math.hypot(x - 3.5, y - 3.5) > 3.7) continue;
      p.set(x, y, bands[(y + (rng() < 0.15 ? 1 : 0)) % 3]);
    }
    // A ring across the middle.
    if (v % 2 === 0) for (let x = 0; x < 8; x++) p.set(x, 4, x === 0 || x === 7 ? "#8a8a8a" : "#d8d0c0");
    return p;
  },
  [TERRAIN.STATION.id](rng) {
    const p = new Pixels(); // transparent: drawn over the background
    const map = ["...A....", "...H....", "PPPHHPPP", "...HH...", "..HLLH..", "...HH...", "PPPHHPPP", "....H..."];
    const colors = { A: "#ff4040", H: "#b8c0cc", L: "#ffd84a", P: "#3a6ad0" };
    map.forEach((row, y) => [...row].forEach((ch, x) => colors[ch] && p.set(x, y, colors[ch])));
    return p;
  },
};

// --- The player's ship --------------------------------------------------------------

// Two hand-drawn facings (north and north-east); the other six are rotations of these.
const SHIP_N = [
  "...WW...",
  "..WCCW..",
  "..WCCW..",
  ".WWWWWW.",
  "WWRWWRWW",
  "W.WWWW.W",
  "..F..F..",
  "........",
];
const SHIP_NE = [
  "........",
  "...WWWW.",
  "WWWWCCW.",
  "..RWWCW.",
  ".FWWWWW.",
  "...WRWW.",
  "...F.W..",
  ".....W..",
];
const SHIP_COLORS = { W: "#c8cdd6", C: "#5ad1ff", R: "#d04040", F: "#ffb040" };

function rotate90(map) {
  // Clockwise: new[y][x] = old[7 - x][y]
  return map.map((_, y) => map.map((row) => row[y]).reverse().join(""));
}

function fromMap(map, colors) {
  const p = new Pixels();
  map.forEach((row, y) => [...row].forEach((ch, x) => colors[ch] && p.set(x, y, colors[ch])));
  return p;
}

// Facing index: 0 N, 1 NE, 2 E, 3 SE, 4 S, 5 SW, 6 W, 7 NW.
export function facingFor(dx, dy) {
  return [[7, 0, 1], [6, 0, 2], [5, 4, 3]][dy + 1][dx + 1];
}

function buildShip() {
  const facings = [];
  let n = SHIP_N, ne = SHIP_NE;
  for (let r = 0; r < 4; r++) {
    facings[r * 2] = fromMap(n, SHIP_COLORS).toCanvas();
    facings[r * 2 + 1] = fromMap(ne, SHIP_COLORS).toCanvas();
    n = rotate90(n);
    ne = rotate90(ne);
  }
  return facings;
}

// Returns { terrain: [[variant canvases] per terrain id], twinkle: [canvases for SPACE], ship: [8 facings] }.
export function buildSprites(seed) {
  const terrain = TERRAIN_BY_ID.map((t) => {
    const rng = makeRng(seed + t.id * 7919);
    return Array.from({ length: t.variants ?? VARIANTS }, (_, v) => terrainPainters[t.id](rng, v).toCanvas());
  });
  // Twinkle frames for empty space: the same starfield with its first star dimmed.
  // Same rng sequence as the SPACE painter above, so frame v matches variant v.
  const twinkle = [];
  const rng = makeRng(seed + TERRAIN.SPACE.id * 7919);
  for (let v = 0; v < VARIANTS; v++) {
    const [p, bright] = starfield(rng);
    if (bright) p.set(bright.x, bright.y, "#2a2e44");
    twinkle[v] = p.toCanvas();
  }
  return { terrain, twinkle, ship: buildShip() };
}
