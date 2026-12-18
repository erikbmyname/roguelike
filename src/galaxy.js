// The star map: an endless field of stars and nebulas, generated on the fly in chunks.
//
// Every tile is a pure function of (seed, x, y), so a chunk can be thrown away when the
// ship flies off and rebuilt identically when it comes back. Only tiles the player
// *changes* are remembered, in a small `changes` map that is never unloaded.
//
// Each star here is one tile. Flying onto it and pressing Enter opens its solar system
// (see system.js), which is generated from the star's own seed.
import { fractalNoise } from "./noise.js?v=8";
import { hash2 } from "./rng.js?v=8";
import { TERRAIN, TERRAIN_BY_ID } from "./tiles.js?v=8";

export const CHUNK_SIZE = 32;
export const STAR_CELL = 12; // the map is cut into cells this big; some hold one star

const SYLLABLES = ["al", "be", "cor", "dra", "eri", "fal", "gan", "hel", "ix", "jor", "ka", "lyr",
  "mor", "nox", "or", "pra", "qua", "rhe", "sol", "tau", "ul", "vex", "wy", "xan", "yor", "zeth"];

function starName(seed, cx, cy) {
  const r = (i) => hash2(cx * 31 + i, cy, seed ^ 0x4e4d);
  const n = 2 + Math.floor(r(0) * 2);
  let s = "";
  for (let i = 0; i < n; i++) s += SYLLABLES[Math.floor(r(i + 1) * SYLLABLES.length)];
  s = s[0].toUpperCase() + s.slice(1);
  if (r(9) < 0.3) s += " " + ["Prime", "Major", "Minor", "II", "IV", "VII"][Math.floor(r(10) * 6)];
  return s;
}

const starCache = new Map();

// The star in a cell, or null. Deterministic: same seed + cell always gives the same star.
export function starInCell(seed, cx, cy) {
  const key = seed + ":" + cx + "," + cy;
  if (starCache.has(key)) return starCache.get(key);
  if (starCache.size > 5000) starCache.clear();
  let star = null;
  if (hash2(cx, cy, seed ^ 0x5157e) < 0.4) {
    const r = (i) => hash2(cx + i * 1009, cy, seed ^ 0xabc);
    const sizeRoll = r(3);
    star = {
      x: cx * STAR_CELL + 1 + Math.floor(r(1) * (STAR_CELL - 2)),
      y: cy * STAR_CELL + 1 + Math.floor(r(2) * (STAR_CELL - 2)),
      sizeCode: sizeRoll < 0.5 ? 0 : sizeRoll < 0.85 ? 1 : 2,
      color: Math.floor(r(4) * 4),
      name: starName(seed, cx, cy),
      seed: Math.floor(r(5) * 4294967296), // seeds this star's solar system
    };
  }
  starCache.set(key, star);
  return star;
}

export function starCellAt(seed, x, y) {
  return starInCell(seed, Math.floor(x / STAR_CELL), Math.floor(y / STAR_CELL));
}

// Nebula or empty space.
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

// Returns [terrain id, sprite variant] for one star-map tile, straight from the seed.
export function generateTile(seed, x, y) {
  const star = starCellAt(seed, x, y);
  if (star && star.x === x && star.y === y) return [TERRAIN.STAR_ICON.id, star.color | (star.sizeCode << 2)];
  return generateBackground(seed, x, y);
}

export class Galaxy {
  constructor(seed) {
    this.seed = seed;
    this.chunks = new Map(); // "cx,cy" -> { tiles, variant, behind }
    this.changes = new Map(); // "x,y" -> terrain id, for tiles the player changed
    this.spawn = this.findSpawn();
  }

  static key(a, b) {
    return a + "," + b;
  }

  getChunk(cx, cy) {
    const k = Galaxy.key(cx, cy);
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
        tiles[i] = this.changes.get(Galaxy.key(wx, wy)) ?? id;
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

  // The star exactly at (x, y), or null.
  starAt(x, y) {
    const s = starCellAt(this.seed, x, y);
    return s && s.x === x && s.y === y ? s : null;
  }

  // Change a tile permanently. Survives its chunk being unloaded and rebuilt.
  setTerrain(x, y, terrain) {
    this.changes.set(Galaxy.key(x, y), terrain.id);
    this.chunks.delete(Galaxy.key(Math.floor(x / CHUNK_SIZE), Math.floor(y / CHUNK_SIZE)));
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

  // Start in empty space next to the star nearest the origin.
  findSpawn() {
    for (let r = 0; r < 50; r++) {
      for (let cy = -r; cy <= r; cy++) {
        for (let cx = -r; cx <= r; cx++) {
          if (Math.max(Math.abs(cx), Math.abs(cy)) !== r) continue;
          const s = starInCell(this.seed, cx, cy);
          if (s && generateTile(this.seed, s.x - 2, s.y)[0] === TERRAIN.SPACE.id) return { x: s.x - 2, y: s.y };
        }
      }
    }
    return { x: 0, y: 0 };
  }
}
