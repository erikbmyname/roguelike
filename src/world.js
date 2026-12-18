// The endless star map, generated on the fly in chunks.
//
// Every tile is a pure function of (seed, x, y), so a chunk can be thrown away when the
// ship flies off and rebuilt identically when it comes back. Only tiles the player
// *changes* (a mined asteroid, a destroyed station...) are remembered, in a small
// `changes` map that is never unloaded.
//
// Layers, from top to bottom:
//   1. Star systems: space is divided into SYSTEM_CELL x SYSTEM_CELL cells; some cells hold
//      a system (a 1x1, 2x2 or 4x4-tile star with planets and maybe a station), seeded from
//      the cell coordinates. A system's border radius grows with its star.
//   2. Asteroid belts: rings of rock and debris inside some star systems.
//   3. Nebulas: soft clouds of coloured gas.
//   4. Empty space with background stars.
import { fractalNoise } from "./noise.js?v=7";
import { makeRng, hash2 } from "./rng.js?v=7";

// Every tile type. `walkable` decides if the ship can fly through it. `object` tiles
// (stars, planets, stations, asteroids) are drawn on top of the space background behind them.
export const TERRAIN = {
  SPACE: { id: 0, name: "Deep space", walkable: true, variants: 16 },
  // Nebulas have 8 sprite variants: 4 density levels x 2 patterns, so clouds fade in at the edges.
  NEBULA_RED: { id: 1, name: "Crimson nebula", walkable: true, variants: 8 },
  NEBULA_BLUE: { id: 2, name: "Azure nebula", walkable: true, variants: 8 },
  DUST: { id: 3, name: "Asteroid debris", walkable: true, object: true },
  ASTEROID: { id: 4, name: "Asteroid", walkable: false, object: true },
  STAR: { id: 5, name: "Star", walkable: false, object: true },
  PLANET_ROCK: { id: 6, name: "Rocky planet", walkable: true, object: true },
  PLANET_ICE: { id: 7, name: "Ice planet", walkable: true, object: true },
  PLANET_LAVA: { id: 8, name: "Volcanic planet", walkable: true, object: true },
  GAS_GIANT: { id: 9, name: "Gas giant", walkable: true, object: true },
  STATION: { id: 10, name: "Space station", walkable: true, object: true },
};
export const TERRAIN_BY_ID = Object.values(TERRAIN);
export const PLANET_TYPES = [TERRAIN.PLANET_ROCK, TERRAIN.PLANET_ICE, TERRAIN.PLANET_LAVA, TERRAIN.GAS_GIANT];
export const STAR_COLORS = ["yellow", "red", "blue", "white"]; // star sprite variants 0..3

export const CHUNK_SIZE = 32;
export const SYSTEM_CELL = 96;

// --- Star systems ----------------------------------------------------------------

const SYLLABLES = ["al", "be", "cor", "dra", "eri", "fal", "gan", "hel", "ix", "jor", "ka", "lyr",
  "mor", "nox", "or", "pra", "qua", "rhe", "sol", "tau", "ul", "vex", "wy", "xan", "yor", "zeth"];

function systemName(rng) {
  const n = 2 + Math.floor(rng() * 2);
  let s = "";
  for (let i = 0; i < n; i++) s += SYLLABLES[Math.floor(rng() * SYLLABLES.length)];
  s = s[0].toUpperCase() + s.slice(1);
  if (rng() < 0.3) s += " " + ["Prime", "Major", "Minor", "II", "IV", "VII"][Math.floor(rng() * 6)];
  return s;
}

const systemCache = new Map();

// The system in a cell, or null. Deterministic: same seed + cell always gives the same system.
export function systemInCell(seed, cx, cy) {
  const key = seed + ":" + cx + "," + cy;
  if (systemCache.has(key)) return systemCache.get(key);
  if (systemCache.size > 4000) systemCache.clear();

  let system = null;
  if (hash2(cx, cy, seed ^ 0x5157e) < 0.6) {
    const rng = makeRng(Math.floor(hash2(cx, cy, seed ^ 0xabc) * 4294967296));
    // Star size in tiles: 1 (8x8 px), 2 (16x16 px) or 4 (32x32 px). Bigger stars have
    // wider orbits and so a bigger system border.
    const sizeRoll = rng();
    const sizeCode = sizeRoll < 0.5 ? 0 : sizeRoll < 0.85 ? 1 : 2;
    const size = 1 << sizeCode;
    const maxRadius = [14, 21, 29][sizeCode];
    // Keep the whole system inside its cell so a tile only ever has to check one cell.
    const margin = 30;
    const x = cx * SYSTEM_CELL + margin + Math.floor(rng() * (SYSTEM_CELL - margin * 2));
    const y = cy * SYSTEM_CELL + margin + Math.floor(rng() * (SYSTEM_CELL - margin * 2));
    // Continuous centre point, in tiles. A 1-tile star sits in tile (x, y); a 2- or 4-tile
    // star's centre is the corner at (x, y) with tiles spread evenly around it.
    const centerX = size === 1 ? x + 0.5 : x;
    const centerY = size === 1 ? y + 0.5 : y;
    const color = Math.floor(rng() * STAR_COLORS.length);
    const objects = new Map(); // "x,y" -> [terrain id, variant]
    const x0 = Math.floor(centerX - size / 2);
    const y0 = Math.floor(centerY - size / 2);
    for (let j = 0; j < size; j++) {
      for (let i = 0; i < size; i++) {
        // Star variant packs colour (2 bits), size code (2 bits) and which piece of the
        // big sprite this tile shows (4 bits).
        objects.set(x0 + i + "," + (y0 + j), [TERRAIN.STAR.id, color | (sizeCode << 2) | ((j * size + i) << 4)]);
      }
    }

    const planets = [];
    const spread = 1 + sizeCode * 0.5;
    let orbit = size / 2 + 2.5;
    const count = 1 + Math.floor(rng() * (4 + sizeCode * 2));
    for (let i = 0; i < count && orbit <= maxRadius - 2; i++) {
      const angle = rng() * Math.PI * 2;
      const px = Math.floor(centerX + Math.cos(angle) * orbit);
      const py = Math.floor(centerY + Math.sin(angle) * orbit);
      const type = PLANET_TYPES[Math.floor(rng() * PLANET_TYPES.length)];
      if (!objects.has(px + "," + py)) {
        objects.set(px + "," + py, [type.id, Math.floor(rng() * 4)]);
        planets.push({ x: px, y: py, type, orbit });
      }
      orbit += (2 + rng() * 1.5) * spread;
    }
    if (planets.length && rng() < 0.5) {
      const p = planets[Math.floor(rng() * planets.length)];
      const sx = p.x + (rng() < 0.5 ? 1 : -1);
      if (!objects.has(sx + "," + p.y)) objects.set(sx + "," + p.y, [TERRAIN.STATION.id, Math.floor(rng() * 4)]);
    }
    const outer = planets.length ? Math.max(...planets.map((p) => p.orbit)) : orbit;
    let radius = Math.min(maxRadius, Math.max(outer + 2.5, [6, 9, 14][sizeCode]));
    const name = systemName(rng);

    // Asteroid belts: rings of rock in a wide gap between planet orbits, or just past the
    // outermost planet. Bigger systems are more likely to have one, and giants can have two.
    const belts = [];
    const edges = [size / 2 + 1, ...planets.map((p) => p.orbit).sort((a, b) => a - b), radius - 0.5];
    const gaps = [];
    for (let i = 0; i < edges.length - 1; i++) if (edges[i + 1] - edges[i] >= 3.5) gaps.push([edges[i], edges[i + 1]]);
    const beltCount = rng() < 0.35 + sizeCode * 0.25 ? (sizeCode === 2 && rng() < 0.4 ? 2 : 1) : 0;
    for (let b = 0; b < beltCount && gaps.length; b++) {
      const [lo, hi] = gaps.splice(Math.floor(rng() * gaps.length), 1)[0];
      belts.push({ r: (lo + hi) / 2, w: Math.min(1.5 + sizeCode * 0.5, (hi - lo) / 2 - 1) });
    }
    system = { x: centerX, y: centerY, size, sizeCode, radius, name, starVariant: color, planets, belts, objects };
  }
  systemCache.set(key, system);
  return system;
}

export function systemAt(seed, x, y) {
  return systemInCell(seed, Math.floor(x / SYSTEM_CELL), Math.floor(y / SYSTEM_CELL));
}

// --- Tile generation ----------------------------------------------------------------

// Returns [terrain id, sprite variant] for one tile, straight from the seed. No caching.
export function generateTile(seed, x, y) {
  const system = systemAt(seed, x, y);
  return (system && (system.objects.get(x + "," + y) || beltTile(seed, x, y, system))) || generateBackground(seed, x, y);
}

// Asteroids only exist in belts inside star systems: rocks among debris. Null if (x, y)
// isn't in a belt.
function beltTile(seed, x, y, system) {
  if (!system.belts.length) return null;
  const d = Math.hypot(x + 0.5 - system.x, y + 0.5 - system.y);
  for (const belt of system.belts) {
    const off = Math.abs(d - belt.r);
    if (off > belt.w) continue;
    const variant = Math.floor(hash2(x, y, seed + 7) * 4);
    const rock = fractalNoise(x, y, seed ^ 0x40c, { scale: 4, octaves: 2 });
    // Rocks are densest in the middle of the belt and thin out towards its edges.
    return [rock > 0.5 + (off / belt.w) * 0.2 ? TERRAIN.ASTEROID.id : TERRAIN.DUST.id, variant];
  }
  return null;
}

// The space behind any object: nebula or empty space.
export function generateBackground(seed, x, y) {
  const variant = Math.floor(hash2(x, y, seed + 7) * 4);
  const gas = fractalNoise(x, y, seed ^ 0x6a5, { scale: 90, octaves: 5 });
  if (gas > 0.6) {
    const hue = fractalNoise(x, y, seed ^ 0x707, { scale: 300, octaves: 2 });
    const density = Math.min(3, Math.floor((gas - 0.6) / 0.035));
    return [(hue < 0.5 ? TERRAIN.NEBULA_RED : TERRAIN.NEBULA_BLUE).id, density * 2 + (variant & 1)];
  }
  // Empty space has 16 variants (mostly starless), see sprites.js.
  return [TERRAIN.SPACE.id, Math.floor(hash2(x, y, seed + 11) * 16)];
}

// --- Chunked world ----------------------------------------------------------------

export class World {
  constructor(seed) {
    this.seed = seed;
    this.chunks = new Map(); // "cx,cy" -> { tiles, variant }
    this.changes = new Map(); // "x,y" -> terrain id, for tiles the player changed
    this.spawn = this.findSpawn();
  }

  static key(a, b) {
    return a + "," + b;
  }

  getChunk(cx, cy) {
    const k = World.key(cx, cy);
    let chunk = this.chunks.get(k);
    if (!chunk) {
      chunk = this.buildChunk(cx, cy);
      this.chunks.set(k, chunk);
    }
    return chunk;
  }

  buildChunk(cx, cy) {
    const n = CHUNK_SIZE;
    const tiles = new Uint8Array(n * n);
    const variant = new Uint8Array(n * n);
    const behind = new Map(); // tile index -> [id, variant] of the space behind an object
    for (let y = 0; y < n; y++) {
      for (let x = 0; x < n; x++) {
        const wx = cx * n + x;
        const wy = cy * n + y;
        const [id, v] = generateTile(this.seed, wx, wy);
        const i = y * n + x;
        tiles[i] = this.changes.get(World.key(wx, wy)) ?? id;
        variant[i] = v;
        if (TERRAIN_BY_ID[tiles[i]].object) behind.set(i, generateBackground(this.seed, wx, wy));
      }
    }
    return { tiles, variant, behind };
  }

  // Returns [terrainId, variant, behind] for a tile, loading its chunk if needed.
  // `behind` is [id, variant] of the background under an object tile, otherwise undefined.
  tileAt(x, y) {
    const n = CHUNK_SIZE;
    const cx = Math.floor(x / n);
    const cy = Math.floor(y / n);
    const c = this.getChunk(cx, cy);
    const i = (y - cy * n) * n + (x - cx * n);
    return [c.tiles[i], c.variant[i], c.behind.get(i)];
  }

  terrainAt(x, y) {
    return TERRAIN_BY_ID[this.tileAt(x, y)[0]];
  }

  // The star system whose space (x, y) is in, or null.
  systemNear(x, y) {
    const s = systemAt(this.seed, x, y);
    return s && Math.hypot(x + 0.5 - s.x, y + 0.5 - s.y) <= s.radius ? s : null;
  }

  // Change a tile permanently. Survives its chunk being unloaded and rebuilt.
  setTerrain(x, y, terrain) {
    this.changes.set(World.key(x, y), terrain.id);
    const cx = Math.floor(x / CHUNK_SIZE);
    const cy = Math.floor(y / CHUNK_SIZE);
    // Simplest correct thing: forget the chunk so it's rebuilt with the change applied.
    this.chunks.delete(World.key(cx, cy));
  }

  // Drop every chunk farther than `radius` chunks from (x, y).
  unloadFar(x, y, radius) {
    const pcx = Math.floor(x / CHUNK_SIZE);
    const pcy = Math.floor(y / CHUNK_SIZE);
    for (const k of this.chunks.keys()) {
      const [cx, cy] = k.split(",").map(Number);
      if (Math.abs(cx - pcx) > radius || Math.abs(cy - pcy) > radius) this.chunks.delete(k);
    }
  }

  // Start in open space just outside the star system nearest the origin.
  findSpawn() {
    for (let r = 0; r < 50; r++) {
      for (let cy = -r; cy <= r; cy++) {
        for (let cx = -r; cx <= r; cx++) {
          if (Math.max(Math.abs(cx), Math.abs(cy)) !== r) continue;
          const s = systemInCell(this.seed, cx, cy);
          if (!s) continue;
          const sy = Math.floor(s.y);
          for (let d = Math.ceil(s.radius) + 2; d < s.radius + 14; d++) {
            const sx = Math.floor(s.x) - d;
            const t = TERRAIN_BY_ID[generateTile(this.seed, sx, sy)[0]];
            if (t.walkable && !t.object) return { x: sx, y: sy };
          }
        }
      }
    }
    return { x: 0, y: 0 };
  }
}
