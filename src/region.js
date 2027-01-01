// The galactic regional map: the whole galaxy, one tile per sector of the star map.
//
// A sector is SECTOR x SECTOR star-map tiles, so region tile (rx, ry) covers star-map tiles
// rx*SECTOR .. rx*SECTOR+SECTOR-1 (and the same for y). The galaxy's shape is a density field:
// a bright core, spiral arms, dusty gaps between them, and empty void outside. The same
// field decides how many stars the star map places in each area (see galaxy.js), so a bright
// region tile really is a crowded patch of the star map.
import { fractalNoise } from "./noise.js?v=30";
import { hash2, makeRng } from "./rng.js?v=30";
import { TERRAIN, TERRAIN_BY_ID } from "./tiles.js?v=30";
import { ChunkedMap } from "./chunks.js?v=30";

export const SECTOR = 64; // star-map tiles per region tile, each way
export const GALAXY_RADIUS = 110; // in region tiles
export const REGION_LEVELS = 16; // brightness steps for region sprites

const shapeCache = new Map();

// Per-seed galaxy shape: number of arms, how tightly they wind, and its rotation.
function shape(seed) {
  let s = shapeCache.get(seed);
  if (!s) {
    const rng = makeRng(seed ^ 0x6a1a);
    s = { arms: 2 + Math.floor(rng() * 3), wind: 2.4 + rng() * 1.6, spin: rng() * Math.PI * 2 };
    shapeCache.set(seed, s);
  }
  return s;
}

// Star density at a point, from 0 (void) to 1 (the core). rx, ry are region coordinates
// and may be fractional (the star map asks at its own, finer positions).
export function densityAt(seed, rx, ry) {
  const { arms, wind, spin } = shape(seed);
  const r = Math.hypot(rx, ry) / GALAXY_RADIUS;
  if (r > 1.3) return 0.005;
  const theta = Math.atan2(ry, rx) + spin;
  const bulge = Math.exp(-((r / 0.14) ** 2));
  const disk = Math.exp(-r / 0.4);
  // Logarithmic spiral arms.
  const phase = theta * arms - Math.log(r + 0.04) * wind * arms;
  const arm = Math.pow(Math.cos(phase) * 0.5 + 0.5, 2.5);
  const clump = fractalNoise(rx, ry, seed ^ 0x2b, { scale: 7, octaves: 3 });
  const edge = r < 0.85 ? 1 : Math.max(0, 1 - (r - 0.85) / 0.35);
  const d = bulge + disk * (0.12 + 0.95 * arm) * (0.45 + 1.1 * clump) * edge;
  return Math.max(0.005, Math.min(1, d));
}

// Danger and pay rise toward the core, in four tiers. x, y are star-map tiles. Returns
// { tier: 1-4, depth: 0-1 from the tier's outer edge to its inner one }.
const TIER_EDGES = [1, 0.42, 0.3, 0.17, 0];
export const TIER_NAMES = ["Outer arms", "Mid arms", "Inner arms", "The core"];
export function dangerAt(x, y) {
  const r = Math.hypot(x, y) / SECTOR / GALAXY_RADIUS;
  const tier = r > TIER_EDGES[1] ? 1 : r > TIER_EDGES[2] ? 2 : r > TIER_EDGES[3] ? 3 : 4;
  const [outer, inner] = [TIER_EDGES[tier - 1], TIER_EDGES[tier]];
  return { tier, depth: Math.max(0, Math.min(1, (outer - r) / (outer - inner))) };
}

// A short description of where a region sits in the galaxy.
export function describeRegion(seed, rx, ry) {
  const r = Math.hypot(rx + 0.5, ry + 0.5) / GALAXY_RADIUS;
  const d = densityAt(seed, rx + 0.5, ry + 0.5);
  if (r < 0.12) return "Galactic core";
  if (r > 1.05) return d < 0.03 ? "Intergalactic void" : "Galactic rim";
  if (d > 0.45) return "Spiral arm";
  if (d > 0.18) return "Arm fringe";
  return "Gap between arms";
}

export class RegionMap extends ChunkedMap {
  constructor(seed) {
    super((x, y) => RegionMap.tile(seed, x, y), () => [TERRAIN.REGION.id, 0]);
    this.seed = seed;
  }

  // Variant = brightness level * 2 + one of two star patterns.
  static tile(seed, x, y) {
    const d = densityAt(seed, x + 0.5, y + 0.5);
    const level = Math.min(REGION_LEVELS - 1, Math.floor(Math.pow(d, 0.6) * REGION_LEVELS));
    return [TERRAIN.REGION.id, level * 2 + (hash2(x, y, seed + 5) < 0.5 ? 0 : 1)];
  }

  terrainAt(x, y) {
    return TERRAIN_BY_ID[this.tileAt(x, y)[0]];
  }

  density(x, y) {
    return densityAt(this.seed, x + 0.5, y + 0.5);
  }

  // A sector in a spiral arm, about halfway out: a nice place to start.
  static startSector(seed) {
    const rng = makeRng(seed ^ 0x5747);
    for (let tries = 0; tries < 2000; tries++) {
      const a = rng() * Math.PI * 2;
      const r = GALAXY_RADIUS * (0.45 + rng() * 0.2);
      const x = Math.round(Math.cos(a) * r), y = Math.round(Math.sin(a) * r);
      const d = densityAt(seed, x + 0.5, y + 0.5);
      if (d > 0.3 && d < 0.7) return { x, y };
    }
    return { x: Math.round(GALAXY_RADIUS / 2), y: 0 };
  }
}
