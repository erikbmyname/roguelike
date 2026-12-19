// The star map: an endless field of stars and nebulas, streamed in chunks (see chunks.js).
// Every tile is a pure function of (seed, x, y).
//
// Each star here is one tile. Flying onto it and pressing Enter opens its solar system
// (see system.js), which is generated from the star's own seed.
import { fractalNoise } from "./noise.js?v=15";
import { hash2 } from "./rng.js?v=15";
import { TERRAIN, TERRAIN_BY_ID } from "./tiles.js?v=15";
import { ChunkedMap, CHUNK_SIZE } from "./chunks.js?v=15";
import { densityAt, SECTOR, RegionMap } from "./region.js?v=15";

export { CHUNK_SIZE };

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
  // How likely this cell is to hold a star follows the galaxy's density at that spot (see
  // region.js): nearly every cell in the core, a few in the gaps between arms, almost none
  // in the void outside.
  const density = densityAt(seed, ((cx + 0.5) * STAR_CELL) / SECTOR, ((cy + 0.5) * STAR_CELL) / SECTOR);
  if (hash2(cx, cy, seed ^ 0x5157e) < 0.02 + density * 0.9) {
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
  // Empty space has 16 variants (mostly starless), see sprites.js. Crowded regions get
  // more faint background stars, so density shows even between the real stars.
  let v = Math.floor(hash2(x, y, seed + 11) * 16);
  if (v < 12 && hash2(x, y, seed + 13) < densityAt(seed, x / SECTOR, y / SECTOR) * 0.3) v = 12 + (v % 3);
  return [TERRAIN.SPACE.id, v];
}

// How much nebula surrounds a star-map tile: looks at the 7x7 tiles around it and returns
// null if there's none, otherwise { id, coverage (0-1), level (0-3 average density) } for
// the dominant nebula colour. Solar systems use this to fill their own background.
export function nebulaAround(seed, x, y) {
  const counts = new Map();
  let total = 0, levels = 0;
  for (let dy = -3; dy <= 3; dy++) {
    for (let dx = -3; dx <= 3; dx++) {
      const [id, v] = generateBackground(seed, x + dx, y + dy);
      if (id !== TERRAIN.NEBULA_RED.id && id !== TERRAIN.NEBULA_BLUE.id) continue;
      counts.set(id, (counts.get(id) || 0) + 1);
      total++;
      levels += v >> 1;
    }
  }
  if (!total) return null;
  const id = [...counts].sort((a, b) => b[1] - a[1])[0][0];
  return { id, coverage: total / 49, level: levels / total };
}

// Returns [terrain id, sprite variant] for one star-map tile, straight from the seed.
export function generateTile(seed, x, y) {
  const star = starCellAt(seed, x, y);
  if (star && star.x === x && star.y === y) return [TERRAIN.STAR_ICON.id, star.color | (star.sizeCode << 2)];
  return generateBackground(seed, x, y);
}

export class Galaxy extends ChunkedMap {
  constructor(seed) {
    super((x, y) => generateTile(seed, x, y), (x, y) => generateBackground(seed, x, y));
    this.seed = seed;
    this.spawn = this.findSpawn();
  }

  terrainAt(x, y) {
    return TERRAIN_BY_ID[this.tileAt(x, y)[0]];
  }

  // The star exactly at (x, y), or null.
  starAt(x, y) {
    const s = starCellAt(this.seed, x, y);
    return s && s.x === x && s.y === y ? s : null;
  }

  // Start next to a star in a spiral-arm sector about halfway out from the core.
  findSpawn() {
    const sector = RegionMap.startSector(this.seed);
    return this.arrivalPoint(sector.x * SECTOR + SECTOR / 2, sector.y * SECTOR + SECTOR / 2);
  }

  // Where the ship appears when entering the star map near (x, y): empty space just west of
  // the nearest star, or (x, y) itself in an empty region.
  arrivalPoint(x, y) {
    const ccx = Math.floor(x / STAR_CELL), ccy = Math.floor(y / STAR_CELL);
    for (let r = 0; r < 4; r++) {
      for (let cy = ccy - r; cy <= ccy + r; cy++) {
        for (let cx = ccx - r; cx <= ccx + r; cx++) {
          if (Math.max(Math.abs(cx - ccx), Math.abs(cy - ccy)) !== r) continue;
          const s = starInCell(this.seed, cx, cy);
          if (s && !TERRAIN_BY_ID[generateTile(this.seed, s.x - 2, s.y)[0]].object) return { x: s.x - 2, y: s.y };
        }
      }
    }
    return { x: Math.floor(x), y: Math.floor(y) };
  }
}
