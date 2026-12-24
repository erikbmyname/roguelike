// Paints the big sprites for bodies inside a solar system: stars, planets, moons and
// stations. Each body gets one canvas, 8 pixels per tile like everything else, painted
// pixel by pixel from its seed. Planets are lit from the direction of their star, with
// shading posterised into a few steps so they keep the chunky pixel-art look.
//
// These canvases can be large (a giant star is 144x144), so main.js only asks for the
// ones near the screen and forgets them again when the ship flies away.
import { fractalNoise } from "./noise.js?v=17";
import { makeRng } from "./rng.js?v=17";
import { TERRAIN } from "./tiles.js?v=17";

const PX = 8; // pixels per tile

const hex = (c) => [parseInt(c.slice(1, 3), 16), parseInt(c.slice(3, 5), 16), parseInt(c.slice(5, 7), 16)];
const pal = (...cs) => cs.map(hex);

const STAR_COLORS = [
  pal("#fffbe8", "#ffe680", "#ffb43a", "#e07a1e", "#a84c10"), // yellow
  pal("#ffd8c0", "#ff8a5a", "#e0482a", "#a8261a", "#6a140e"), // red
  pal("#f4f8ff", "#b8d8ff", "#7aaaff", "#4a72e8", "#2a44a8"), // blue
  pal("#ffffff", "#f0f4fa", "#d0d8e6", "#a8b2c4", "#7a8498"), // white
];

const ROCK_PALETTES = [
  pal("#5a3e26", "#8a6440", "#b88c5c", "#d8b080"), // desert
  pal("#3e3e3a", "#64645e", "#8e8e86", "#b4b4aa"), // grey
  pal("#56281c", "#8a4430", "#b8644a", "#d88a6a"), // rust
  pal("#2a4a6a", "#3a7a4a", "#6a9a50", "#c8b884"), // ocean world: sea, lowland, hills, peaks
];
const ICE = pal("#4a6a8a", "#7aa8c8", "#b8e0f0", "#f2fbff");
const LAVA_CRUST = pal("#1e1414", "#3a2828", "#5a4040");
const LAVA_GLOW = pal("#ff5a10", "#ffa020", "#ffe060");
const GAS_PALETTES = [
  pal("#a86a3a", "#c8925a", "#e8c890", "#f4e4c0"),
  pal("#3a5a8a", "#5a82b8", "#8ab4dc", "#c8e0f4"),
  pal("#5a3a72", "#8a64a8", "#b894d0", "#e0ccec"),
  pal("#4a6a3a", "#6a925a", "#a0c088", "#d8e8c0"),
];
const MOON = pal("#3a3a3e", "#5e5e64", "#8a8a90", "#b0b0b6");
const RING = pal("#6a6458", "#a09684", "#d0c6b0");

class Canvas {
  constructor(size) {
    this.size = size;
    this.canvas = document.createElement("canvas");
    this.canvas.width = this.canvas.height = size;
    this.ctx = this.canvas.getContext("2d");
    this.img = this.ctx.createImageData(size, size);
  }
  set(x, y, [r, g, b]) {
    if (x < 0 || y < 0 || x >= this.size || y >= this.size) return;
    this.img.data.set([r, g, b, 255], (y * this.size + x) * 4);
  }
  done() {
    this.ctx.putImageData(this.img, 0, 0);
    return this.canvas;
  }
}

// Shade step 0..n-1 for a point on a sphere, lit from (lx, ly) (unit vector in the plane).
function shadeStep(nx, ny, lx, ly, n) {
  const nz = Math.sqrt(Math.max(0, 1 - nx * nx - ny * ny));
  // Light mostly from the star's side, a little from the viewer so the dark side isn't black.
  const lambert = Math.max(0, nx * lx * 0.85 + ny * ly * 0.85 + nz * 0.5);
  return Math.min(n - 1, Math.floor(Math.pow(lambert, 0.8) * n));
}

// Paints a sphere. surface(px, py, nx, ny) -> { color, glow } where `color` is an index into
// `colors` before lighting; `glow` colours ignore lighting (lava, city lights...).
function sphere(c, cx, cy, R, colors, light, surface) {
  for (let y = Math.floor(cy - R); y <= Math.ceil(cy + R); y++) {
    for (let x = Math.floor(cx - R); x <= Math.ceil(cx + R); x++) {
      const nx = (x + 0.5 - cx) / R;
      const ny = (y + 0.5 - cy) / R;
      if (nx * nx + ny * ny > 1) continue;
      const s = surface(x, y, nx, ny);
      if (s.glow) { c.set(x, y, s.glow); continue; }
      // Darken by stepping down the palette.
      const step = shadeStep(nx, ny, light[0], light[1], 4);
      const idx = Math.max(0, s.color - (3 - step));
      c.set(x, y, step === 0 ? scale(colors[idx], 0.45) : colors[idx]);
    }
  }
}

const scale = ([r, g, b], f) => [r * f, g * f, b * f];

// Returns { canvas, half } where `half` is half the canvas size in tiles, so the sprite is
// drawn centred on the body.
export function paintBody(body, system) {
  const rng = makeRng(body.seed);
  const size = Math.ceil(body.drawR * 2 * PX) + 2;
  const c = new Canvas(size);
  const mid = size / 2;
  const R = body.r * PX;
  // Direction from the body towards the star (at 0, 0).
  const d = Math.hypot(body.cx, body.cy) || 1;
  const light = [-body.cx / d, -body.cy / d];
  const seed = body.seed;
  const noise = (x, y, scaleTiles, oct = 4, salt = 0) => fractalNoise(x, y, seed + salt, { scale: scaleTiles, octaves: oct });

  switch (body.kind) {
    case TERRAIN.STAR: {
      const colors = STAR_COLORS[body.color];
      for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
        const dd = Math.hypot(x + 0.5 - mid, y + 0.5 - mid) / R;
        if (dd > 1) {
          // Ragged flares just past the edge.
          if (dd < 1.12 && noise(x, y, 3, 2, 5) > 0.55 + (dd - 1) * 3) c.set(x, y, colors[3]);
          continue;
        }
        // Limb darkening plus boiling granulation.
        // Fine granulation cells on top of a few big slow-moving patches.
        const gran = noise(x, y, Math.max(2, Math.min(R / 6, 7)), 3) - 0.5;
        const patch = noise(x, y, Math.max(4, R / 2.5), 2, 9) - 0.5;
        const v = dd * dd * 0.9 + gran * 0.45 + patch * 0.3;
        const idx = Math.max(0, Math.min(4, Math.floor(v * 4.2)));
        c.set(x, y, colors[idx]);
      }
      // Sunspots.
      for (let i = 0; i < 2 + Math.floor(R / 40); i++) {
        const a = rng() * Math.PI * 2, rr = rng() * R * 0.6, sr = 1 + rng() * R * 0.06;
        const sx = mid + Math.cos(a) * rr, sy = mid + Math.sin(a) * rr;
        for (let y = Math.floor(sy - sr); y <= sy + sr; y++) for (let x = Math.floor(sx - sr); x <= sx + sr; x++) {
          if (Math.hypot(x - sx, y - sy) <= sr) c.set(x, y, colors[4]);
        }
      }
      break;
    }
    case TERRAIN.PLANET_ROCK: {
      const colors = ROCK_PALETTES[Math.floor(rng() * ROCK_PALETTES.length)];
      const craters = Array.from({ length: Math.floor(R / 3) }, () => ({ a: rng() * 6.28, r: rng() * 0.8, s: 0.06 + rng() * 0.12 }));
      sphere(c, mid, mid, R, colors, light, (x, y, nx, ny) => {
        let h = noise(x, y, Math.max(3, R / 2), 5);
        for (const k of craters) {
          const dd = Math.hypot(nx - Math.cos(k.a) * k.r, ny - Math.sin(k.a) * k.r) / k.s;
          if (dd < 1) h = dd > 0.75 ? h + 0.12 : h - 0.15;
        }
        return { color: Math.max(0, Math.min(3, Math.floor((h - 0.3) * 8))) };
      });
      break;
    }
    case TERRAIN.PLANET_ICE: {
      sphere(c, mid, mid, R, ICE, light, (x, y, nx, ny) => {
        const n = noise(x, y, Math.max(3, R / 2), 4);
        if (Math.abs(n - 0.5) < 0.02) return { color: 1 }; // cracks
        // Brighter polar caps.
        return { color: Math.abs(ny) > 0.7 ? 3 : n > 0.55 ? 3 : 2 };
      });
      break;
    }
    case TERRAIN.PLANET_LAVA: {
      sphere(c, mid, mid, R, LAVA_CRUST, light, (x, y) => {
        const n = noise(x, y, Math.max(3, R / 2), 4);
        const vein = Math.abs(n - 0.5);
        if (vein < 0.025) return { glow: LAVA_GLOW[vein < 0.01 ? 2 : 1] };
        if (vein < 0.04) return { glow: LAVA_GLOW[0] };
        return { color: n > 0.6 ? 2 : 1 };
      });
      break;
    }
    case TERRAIN.GAS_GIANT: {
      const colors = GAS_PALETTES[Math.floor(rng() * GAS_PALETTES.length)];
      const freq = 5 + rng() * 6;
      const tilt = (rng() - 0.5) * 0.4;
      const ring = body.ring;
      // Rings are an ellipse around the planet; the back half is drawn first, then the
      // planet, then the front half over it.
      const ringPass = (front) => {
        for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
          const dx = x + 0.5 - mid, dy = (y + 0.5 - mid) / 0.32;
          const rr = Math.hypot(dx, dy) / R;
          if (rr < 1.35 || rr > 2.15) continue;
          if (front !== dy > 0) continue;
          if (!front && Math.hypot(x + 0.5 - mid, y + 0.5 - mid) < R) continue;
          const band = Math.floor((rr - 1.35) * 9);
          if (band === 3) continue; // a gap in the rings
          c.set(x, y, RING[band % 3]);
        }
      };
      if (ring) ringPass(false);
      const storm = { a: rng() * 6.28, r: rng() * 0.5, s: 0.12 + rng() * 0.1 };
      sphere(c, mid, mid, R, colors, light, (x, y, nx, ny) => {
        const turb = noise(x, y, Math.max(2, R / 3), 3) - 0.5;
        const b = Math.sin((ny + nx * tilt) * freq + turb * 3);
        let idx = Math.floor((b + 1) * 2);
        const sd = Math.hypot((nx - Math.cos(storm.a) * storm.r) / 1.6, ny - Math.sin(storm.a) * storm.r * 0.5) / storm.s;
        if (sd < 1) idx = sd < 0.5 ? 0 : 1;
        return { color: Math.max(0, Math.min(3, idx)) };
      });
      if (ring) ringPass(true);
      break;
    }
    case TERRAIN.MOON: {
      sphere(c, mid, mid, R, MOON, light, (x, y) => ({ color: noise(x, y, 2, 3) > 0.55 ? 3 : 2 }));
      break;
    }
    case TERRAIN.STATION: {
      // A ring station: a wheel with spokes, a lit hub and blinking-light windows.
      const hull = hex("#b8c0cc"), dark = hex("#5a6270"), lamp = hex("#ffd84a"), window = hex("#7ad0ff");
      for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
        const dx = x + 0.5 - mid, dy = y + 0.5 - mid;
        const rr = Math.hypot(dx, dy) / R;
        const a = Math.atan2(dy, dx);
        if (rr > 0.72 && rr <= 1) c.set(x, y, rr > 0.9 ? dark : Math.sin(a * 8) > 0.85 ? window : hull);
        else if (rr < 0.3) c.set(x, y, rr < 0.14 ? lamp : hull);
        else if (rr < 0.72 && Math.abs(Math.sin(a * 2)) < 0.2) c.set(x, y, dark); // spokes
      }
      break;
    }
  }
  return { canvas: c.done(), half: size / 2 / PX };
}
