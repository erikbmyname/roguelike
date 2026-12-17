// World generation: an elevation map plus a moisture map decide the terrain of each tile.
import { fractalNoise } from "./noise.js?v=2";
import { makeRng, hash2 } from "./rng.js?v=2";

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

function pickTerrain(elevation, moisture) {
  if (elevation < 0.3) return TERRAIN.DEEP_WATER;
  if (elevation < 0.36) return TERRAIN.WATER;
  if (elevation < 0.38) return TERRAIN.SAND;
  if (elevation > 0.8) return TERRAIN.SNOW;
  if (elevation > 0.72) return TERRAIN.MOUNTAIN;
  if (elevation > 0.65) return TERRAIN.HILLS;
  if (moisture < 0.3) return TERRAIN.DESERT;
  if (moisture > 0.7 && elevation < 0.5) return TERRAIN.SWAMP;
  if (moisture > 0.55) return TERRAIN.FOREST;
  return TERRAIN.GRASS;
}

export function generateWorld(width, height, seed) {
  const tiles = new Uint8Array(width * height);
  const variant = new Uint8Array(width * height);
  const elevationSeed = seed;
  const moistureSeed = seed ^ 0x9e3779b9;

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let e = fractalNoise(x, y, elevationSeed, { scale: 48, octaves: 6 });
      // Push the edges of the map down so the world reads as an island continent.
      const nx = (x / width) * 2 - 1;
      const ny = (y / height) * 2 - 1;
      const edge = Math.max(Math.abs(nx), Math.abs(ny));
      e = e * 1.15 - Math.pow(edge, 3) * 0.45;
      let m = fractalNoise(x, y, moistureSeed, { scale: 64, octaves: 4 });
      // Value noise clusters around 0.5, so stretch it to get real deserts and marshes.
      m = Math.min(1, Math.max(0, (m - 0.5) * 2.2 + 0.5));
      const i = y * width + x;
      tiles[i] = pickTerrain(e, m).id;
      variant[i] = Math.floor(hash2(x, y, seed + 7) * 4);
    }
  }

  const world = { width, height, seed, tiles, variant };
  world.spawn = findSpawn(world);
  return world;
}

export function terrainAt(world, x, y) {
  if (x < 0 || y < 0 || x >= world.width || y >= world.height) return null;
  return TERRAIN_BY_ID[world.tiles[y * world.width + x]];
}

// Pick a walkable grass tile near the middle of the map for the player to start on.
function findSpawn(world) {
  const rng = makeRng(world.seed + 99);
  const cx = world.width >> 1;
  const cy = world.height >> 1;
  for (let radius = 0; radius < Math.max(world.width, world.height); radius += 2) {
    for (let tries = 0; tries < 40; tries++) {
      const x = Math.round(cx + (rng() * 2 - 1) * radius);
      const y = Math.round(cy + (rng() * 2 - 1) * radius);
      const t = terrainAt(world, x, y);
      if (t === TERRAIN.GRASS) return { x, y };
    }
  }
  for (let i = 0; i < world.tiles.length; i++) {
    if (TERRAIN_BY_ID[world.tiles[i]].walkable) return { x: i % world.width, y: Math.floor(i / world.width) };
  }
  return { x: cx, y: cy };
}
