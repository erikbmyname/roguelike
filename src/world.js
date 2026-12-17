// Infinite world, generated on the fly in chunks.
//
// Terrain is a pure function of (seed, x, y): elevation and moisture noise decide each
// tile. Because of that, a chunk can be thrown away when the player walks off and rebuilt
// identically when they come back. Only tiles the player *changes* (digging, building...)
// need to be remembered, and those live in a small `changes` map that is never unloaded.
import { fractalNoise } from "./noise.js?v=3";
import { makeRng, hash2 } from "./rng.js?v=3";

// Every terrain type the world can have. `walkable` decides if the player can stand there.
export const TERRAIN = {
  DEEP_WATER: { id: 0, name: "Deep water", walkable: false },
  WATER: { id: 1, name: "Shallow water", walkable: false },
  SAND: { id: 2, name: "Sand", walkable: true },
  GRASS: { id: 3, name: "Grassland", walkable: true },
  FOREST: { id: 4, name: "Forest", walkable: true },
  SWAMP: { id: 5, name: "Marsh", walkable: true },
  HILLS: { id: 6, name: "Hills", walkable: true },
  MOUNTAIN: { id: 7, name: "Mountain", walkable: false },
  SNOW: { id: 8, name: "Snowy peak", walkable: false },
  DESERT: { id: 9, name: "Desert", walkable: true },
};
export const TERRAIN_BY_ID = Object.values(TERRAIN);

export const CHUNK_SIZE = 32;

function pickTerrain(elevation, moisture) {
  if (elevation < 0.3) return TERRAIN.DEEP_WATER;
  if (elevation < 0.36) return TERRAIN.WATER;
  if (elevation < 0.38) return TERRAIN.SAND;
  if (elevation > 0.83) return TERRAIN.SNOW;
  if (elevation > 0.72) return TERRAIN.MOUNTAIN;
  if (elevation > 0.65) return TERRAIN.HILLS;
  if (moisture < 0.3) return TERRAIN.DESERT;
  if (moisture > 0.7 && elevation < 0.5) return TERRAIN.SWAMP;
  if (moisture > 0.55) return TERRAIN.FOREST;
  return TERRAIN.GRASS;
}

// The terrain id at one tile, straight from the noise. Doesn't touch any cache.
export function generateTile(seed, x, y) {
  // A slow "continent" layer decides land vs. ocean over hundreds of tiles; the detail
  // layer adds coastlines, hills and peaks on top.
  const continent = fractalNoise(x, y, seed ^ 0x51ed27, { scale: 400, octaves: 3 });
  const detail = fractalNoise(x, y, seed, { scale: 48, octaves: 6 });
  const e = (continent - 0.5) * 1.4 + (detail - 0.5) * 1.0 + 0.45;
  let m = fractalNoise(x, y, seed ^ 0x9e3779b9, { scale: 64, octaves: 4 });
  // Value noise clusters around 0.5, so stretch it to get real deserts and marshes.
  m = Math.min(1, Math.max(0, (m - 0.5) * 2.2 + 0.5));
  return pickTerrain(e, m).id;
}

export class World {
  constructor(seed) {
    this.seed = seed;
    this.chunks = new Map(); // "cx,cy" -> { tiles, variant, lastUsed }
    this.changes = new Map(); // "x,y" -> terrain id, for tiles the player changed
    this.tick = 0;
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
    chunk.lastUsed = this.tick;
    return chunk;
  }

  buildChunk(cx, cy) {
    const n = CHUNK_SIZE;
    const tiles = new Uint8Array(n * n);
    const variant = new Uint8Array(n * n);
    const x0 = cx * n;
    const y0 = cy * n;
    for (let y = 0; y < n; y++) {
      for (let x = 0; x < n; x++) {
        const wx = x0 + x;
        const wy = y0 + y;
        const changed = this.changes.get(World.key(wx, wy));
        tiles[y * n + x] = changed ?? generateTile(this.seed, wx, wy);
        variant[y * n + x] = Math.floor(hash2(wx, wy, this.seed + 7) * 4);
      }
    }
    return { tiles, variant, lastUsed: this.tick };
  }

  // Returns [terrainId, variant] for a tile, loading its chunk if needed.
  tileAt(x, y) {
    const n = CHUNK_SIZE;
    const cx = Math.floor(x / n);
    const cy = Math.floor(y / n);
    const c = this.getChunk(cx, cy);
    const i = (y - cy * n) * n + (x - cx * n);
    return [c.tiles[i], c.variant[i]];
  }

  terrainAt(x, y) {
    return TERRAIN_BY_ID[this.tileAt(x, y)[0]];
  }

  // Change a tile permanently. Survives its chunk being unloaded and rebuilt.
  setTerrain(x, y, terrain) {
    this.changes.set(World.key(x, y), terrain.id);
    const n = CHUNK_SIZE;
    const cx = Math.floor(x / n);
    const cy = Math.floor(y / n);
    const c = this.chunks.get(World.key(cx, cy));
    if (c) c.tiles[(y - cy * n) * n + (x - cx * n)] = terrain.id;
  }

  // Drop every chunk farther than `radius` chunks from (x, y). Call once per turn.
  unloadFar(x, y, radius) {
    this.tick++;
    const pcx = Math.floor(x / CHUNK_SIZE);
    const pcy = Math.floor(y / CHUNK_SIZE);
    for (const [k, c] of this.chunks) {
      const [cx, cy] = k.split(",").map(Number);
      if (Math.abs(cx - pcx) > radius || Math.abs(cy - pcy) > radius) this.chunks.delete(k);
    }
  }

  // Walk outward from the origin until we hit grassland.
  findSpawn() {
    const rng = makeRng(this.seed + 99);
    for (let radius = 0; radius < 5000; radius += 8) {
      for (let tries = 0; tries < 30; tries++) {
        const x = Math.round((rng() * 2 - 1) * radius);
        const y = Math.round((rng() * 2 - 1) * radius);
        if (generateTile(this.seed, x, y) === TERRAIN.GRASS.id) return { x, y };
      }
    }
    return { x: 0, y: 0 };
  }
}
