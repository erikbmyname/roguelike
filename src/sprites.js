// Builds every 8x8 sprite at startup, in code. No image files are needed.
// Space sprites are generated procedurally (with a few variants each so the map
// doesn't look tiled); the ship is drawn from small pixel maps and rotated.
import { TERRAIN, TERRAIN_BY_ID } from "./tiles.js?v=17";
import { makeRng } from "./rng.js?v=17";

export const SPRITE_SIZE = 8;
export const VARIANTS = 4;

function hex(c) {
  const n = parseInt(c.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

// A small pixel buffer with helpers. 8x8 unless a size is given (big stars use 16 or 32).
class Pixels {
  constructor(size = SPRITE_SIZE) {
    this.size = size;
    this.data = new Array(size * size).fill(null);
  }
  set(x, y, color) {
    if (x < 0 || y < 0 || x >= this.size || y >= this.size) return;
    this.data[y * this.size + x] = color;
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
    canvas.width = canvas.height = this.size;
    const ctx = canvas.getContext("2d");
    const img = ctx.createImageData(this.size, this.size);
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

const DIM_STARS = ["#272b3d", "#2f3348", "#33302a"];
const BRIGHT_STARS = ["#cfd8ff", "#ffe9b0", "#ffffff"];

// Black with at most one background star. Returns [pixels, star] so the twinkle frame
// can dim that star. `star` is null, "dim" or "bright".
function starfield(rng, base = "#05060c", star = null) {
  const p = new Pixels();
  p.fill(base);
  if (!star) return [p, null];
  const x = Math.floor(rng() * 8);
  const y = Math.floor(rng() * 8);
  const colors = star === "bright" ? BRIGHT_STARS : DIM_STARS;
  p.set(x, y, colors[Math.floor(rng() * colors.length)]);
  return [p, { x, y }];
}

// Empty space has 16 variants: most are black, a few have one dim star, one has a bright
// star. That keeps the background calm, about one star per four tiles.
export const SPACE_VARIANTS = 16;
function spaceStar(v) {
  return v === 15 ? "bright" : v >= 12 ? "dim" : null;
}

// Soft gas. v = density level * 2 + pattern; denser clouds are brighter and hide the stars.
// `levels` holds a [base, highlight] colour pair for each of the 4 density levels.
function nebula(rng, v, levels) {
  const level = v >> 1;
  const [base, light] = levels[level];
  const [p] = starfield(rng, base, level === 0 && v % 2 === 0 ? "dim" : null);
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
  [TERRAIN.SPACE.id]: (rng, v) => starfield(rng, "#05060c", spaceStar(v))[0],
  // A sector on the regional map: a haze that brightens with star density, scattered with
  // stars. Sparse regions are faint blue, crowded ones warm white like a galactic core.
  [TERRAIN.REGION.id](rng, v) {
    const level = v >> 1; // 0..15
    const t = level / 15;
    const mix = (a, b, f) => a.map((x, i) => Math.round(x + (b[i] - x) * f));
    const toHex = (c) => "#" + c.map((x) => x.toString(16).padStart(2, "0")).join("");
    const haze = t < 0.5 ? mix([3, 4, 10], [28, 34, 70], t * 2) : mix([28, 34, 70], [120, 104, 92], (t - 0.5) * 2);
    const p = new Pixels();
    p.fill(toHex(haze));
    const dots = Math.round(t * t * 14 + (level > 0 ? 1 : 0));
    const bright = toHex(mix([150, 170, 230], [255, 244, 220], t));
    const dim = toHex(mix(haze, [200, 200, 230], 0.45));
    for (let i = 0; i < dots; i++) p.set(Math.floor(rng() * 8), Math.floor(rng() * 8), rng() < 0.35 ? bright : dim);
    return p;
  },
  // Outside a solar system's border: darker and almost starless.
  [TERRAIN.SYSTEM_EDGE.id]: (rng, v) => starfield(rng, "#020205", v === 15 ? "dim" : null)[0],
  // A star on the star map, sized by its class: dwarf, normal or giant.
  [TERRAIN.STAR_ICON.id](rng, v) {
    const [core, mid, edge] = STAR_PALETTES[v & 3];
    const R = [2.0, 2.8, 3.7][v >> 2];
    const p = new Pixels();
    for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) {
      const d = Math.hypot(x - 3.5, y - 3.5) / R;
      if (d < 0.5) p.set(x, y, core);
      else if (d < 0.8) p.set(x, y, mid);
      else if (d < 1.05) p.set(x, y, edge);
    }
    // A little four-point glint so even dwarfs stand out.
    if (R < 3.5) for (const [x, y] of [[3, 0], [4, 0], [3, 7], [4, 7], [0, 3], [0, 4], [7, 3], [7, 4]]) p.set(x, y, edge);
    return p;
  },
  [TERRAIN.NEBULA_RED.id]: (rng, v) =>
    nebula(rng, v, [["#10060e", "#160810"], ["#1c0818", "#240b1e"], ["#2a0d24", "#33102b"], ["#3a1230", "#441638"]]),
  [TERRAIN.NEBULA_BLUE.id]: (rng, v) =>
    nebula(rng, v, [["#060c18", "#08101e"], ["#0a1628", "#0d1b30"], ["#0f203a", "#132644"], ["#152b4c", "#1a3256"]]),
  [TERRAIN.DUST.id](rng) {
    const p = new Pixels(); // transparent: drawn over the background
    const bits = 2 + Math.floor(rng() * 3);
    for (let i = 0; i < bits; i++) p.set(Math.floor(rng() * 8), Math.floor(rng() * 8), rng() < 0.5 ? "#6b5e52" : "#4a423b");
    return p;
  },
  [TERRAIN.ASTEROID.id](rng) {
    const p = new Pixels();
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

// --- Stars --------------------------------------------------------------------------

const STAR_PALETTES = [
  ["#fffbe0", "#ffe066", "#ff9d2e", "#c8641a"], // yellow
  ["#ffd0b0", "#ff6a3d", "#b8281c", "#7a1410"], // red
  ["#f0f6ff", "#8fc4ff", "#3d6bff", "#2440b0"], // blue
  ["#ffffff", "#e8eef8", "#aab4c8", "#7a8498"], // white
];

// A star `size` pixels across (8, 16 or 32): a glowing disc with a mottled surface,
// a few sunspots on the bigger ones, and flares around the rim.
function paintStar(rng, color, size) {
  const [core, mid, edge, spot] = STAR_PALETTES[color];
  const p = new Pixels(size);
  const c = size / 2 - 0.5;
  const R = size === 8 ? 3.6 : size * 0.4;
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const d = Math.hypot(x - c, y - c) / R;
    const n = rng();
    if (d < 0.45) p.set(x, y, n < 0.15 ? mid : core);
    else if (d < 0.75) p.set(x, y, n < 0.2 ? (n < 0.1 ? core : edge) : mid);
    else if (d < 1) p.set(x, y, n < 0.2 ? mid : edge);
    else if (d < 1.25 && n < 0.3 - (d - 1)) p.set(x, y, edge); // flares
  }
  for (let i = 0; i < (size / 8 - 1) * 2; i++) {
    const a = rng() * Math.PI * 2, r = rng() * R * 0.6;
    const sx = Math.round(c + Math.cos(a) * r), sy = Math.round(c + Math.sin(a) * r);
    p.set(sx, sy, spot);
    if (size === 32) { p.set(sx + 1, sy, spot); p.set(sx, sy + 1, spot); }
  }
  return p;
}

// Star sprites indexed by the star tile's variant: colour | sizeCode << 2 | piece << 4.
// Big stars are painted whole and then cut into 8x8 pieces, one per tile.
function buildStars(seed) {
  const sprites = [];
  for (let sizeCode = 0; sizeCode < 3; sizeCode++) {
    const n = 1 << sizeCode;
    for (let color = 0; color < 4; color++) {
      const whole = paintStar(makeRng(seed + 31 * (sizeCode * 4 + color)), color, n * SPRITE_SIZE).toCanvas();
      for (let piece = 0; piece < n * n; piece++) {
        const tile = document.createElement("canvas");
        tile.width = tile.height = SPRITE_SIZE;
        const px = (piece % n) * SPRITE_SIZE, py = Math.floor(piece / n) * SPRITE_SIZE;
        tile.getContext("2d").drawImage(whole, px, py, SPRITE_SIZE, SPRITE_SIZE, 0, 0, SPRITE_SIZE, SPRITE_SIZE);
        sprites[color | (sizeCode << 2) | (piece << 4)] = tile;
      }
    }
  }
  return sprites;
}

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
    if (t === TERRAIN.STAR) return buildStars(seed);
    if (!terrainPainters[t.id]) return []; // big bodies only (e.g. moons), painted in bodies.js
    const rng = makeRng(seed + t.id * 7919);
    return Array.from({ length: t.variants ?? VARIANTS }, (_, v) => terrainPainters[t.id](rng, v).toCanvas());
  });
  // Twinkle frame for empty space: the same starfield with its star dimmed. Same rng
  // sequence as the SPACE painter above, so frame v matches variant v.
  const twinkle = [];
  const rng = makeRng(seed + TERRAIN.SPACE.id * 7919);
  for (let v = 0; v < SPACE_VARIANTS; v++) {
    const [p, star] = starfield(rng, "#05060c", spaceStar(v));
    if (star) p.set(star.x, star.y, "#141724");
    twinkle[v] = p.toCanvas();
  }
  return { terrain, twinkle, ship: buildShip() };
}
