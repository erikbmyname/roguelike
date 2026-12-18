// A solar system: the screen you get by flying onto a star on the star map and pressing
// Enter. It's generated from the star's seed, so the same star always holds the same
// planets. Coordinates are local to the system, with the star at the middle (0, 0).
//
// Contents: the star (1, 2 or 4 tiles across by size), planets on orbits around it,
// sometimes a station next to a planet, and sometimes asteroid belts in wide gaps between
// orbits. Bigger stars get more planets on wider orbits, so their systems are bigger.
// Flying past the system's edge isn't possible: use Leave to go back to the star map.
import { fractalNoise } from "./noise.js?v=8";
import { makeRng, hash2 } from "./rng.js?v=8";
import { TERRAIN, TERRAIN_BY_ID, PLANET_TYPES } from "./tiles.js?v=8";

export class StarSystem {
  constructor(star) {
    this.star = star;
    this.name = star.name;
    const rng = makeRng(star.seed);
    const sizeCode = star.sizeCode;
    const size = 1 << sizeCode;
    this.size = size;
    const maxRadius = [14, 21, 29][sizeCode];

    // Continuous centre point, in tiles. A 1-tile star fills tile (0, 0); a 2- or 4-tile
    // star's centre is the corner at (0, 0) with tiles spread evenly around it.
    this.cx = size === 1 ? 0.5 : 0;
    this.cy = size === 1 ? 0.5 : 0;
    this.objects = new Map(); // "x,y" -> [terrain id, variant]
    const s0 = Math.floor(this.cx - size / 2);
    for (let j = 0; j < size; j++) {
      for (let i = 0; i < size; i++) {
        // Star variant packs colour (2 bits), size code (2 bits) and which piece of the
        // big sprite this tile shows (4 bits).
        this.objects.set(s0 + i + "," + (s0 + j), [TERRAIN.STAR.id, star.color | (sizeCode << 2) | ((j * size + i) << 4)]);
      }
    }

    this.planets = [];
    const spread = 1 + sizeCode * 0.5;
    let orbit = size / 2 + 2.5;
    const count = 1 + Math.floor(rng() * (4 + sizeCode * 2));
    for (let i = 0; i < count && orbit <= maxRadius - 2; i++) {
      const angle = rng() * Math.PI * 2;
      const px = Math.floor(this.cx + Math.cos(angle) * orbit);
      const py = Math.floor(this.cy + Math.sin(angle) * orbit);
      const type = PLANET_TYPES[Math.floor(rng() * PLANET_TYPES.length)];
      if (!this.objects.has(px + "," + py)) {
        this.objects.set(px + "," + py, [type.id, Math.floor(rng() * 4)]);
        this.planets.push({ x: px, y: py, type, orbit });
      }
      orbit += (2 + rng() * 1.5) * spread;
    }
    if (this.planets.length && rng() < 0.5) {
      const p = this.planets[Math.floor(rng() * this.planets.length)];
      const sx = p.x + (rng() < 0.5 ? 1 : -1);
      if (!this.objects.has(sx + "," + p.y)) this.objects.set(sx + "," + p.y, [TERRAIN.STATION.id, Math.floor(rng() * 4)]);
    }
    const outer = this.planets.length ? Math.max(...this.planets.map((p) => p.orbit)) : orbit;
    this.radius = Math.min(maxRadius, Math.max(outer + 2.5, [6, 9, 14][sizeCode]));

    // Asteroid belts: rings of rock in a wide gap between planet orbits, or just past the
    // outermost planet. Bigger systems are more likely to have one, and giants can have two.
    this.belts = [];
    const edges = [size / 2 + 1, ...this.planets.map((p) => p.orbit).sort((a, b) => a - b), this.radius - 0.5];
    const gaps = [];
    for (let i = 0; i < edges.length - 1; i++) if (edges[i + 1] - edges[i] >= 3.5) gaps.push([edges[i], edges[i + 1]]);
    const beltCount = rng() < 0.35 + sizeCode * 0.25 ? (sizeCode === 2 && rng() < 0.4 ? 2 : 1) : 0;
    for (let b = 0; b < beltCount && gaps.length; b++) {
      const [lo, hi] = gaps.splice(Math.floor(rng() * gaps.length), 1)[0];
      this.belts.push({ r: (lo + hi) / 2, w: Math.min(1.5 + sizeCode * 0.5, (hi - lo) / 2 - 1) });
    }

    this.cache = new Map(); // the system is small, so tiles are cached forever while it's open
    // Arrive at the western edge, level with the star.
    this.spawn = { x: Math.floor(this.cx - this.radius + 1), y: Math.floor(this.cy) };
    while (!this.terrainAt(this.spawn.x, this.spawn.y).walkable) this.spawn.x++;
  }

  distance(x, y) {
    return Math.hypot(x + 0.5 - this.cx, y + 0.5 - this.cy);
  }

  background(x, y) {
    const v = Math.floor(hash2(x, y, this.star.seed + 11) * 16);
    return [this.distance(x, y) > this.radius ? TERRAIN.SYSTEM_EDGE.id : TERRAIN.SPACE.id, v];
  }

  generate(x, y) {
    const obj = this.objects.get(x + "," + y);
    if (obj) return [obj[0], obj[1], this.background(x, y)];
    const d = this.distance(x, y);
    for (const belt of this.belts) {
      const off = Math.abs(d - belt.r);
      if (off > belt.w) continue;
      const rock = fractalNoise(x, y, this.star.seed ^ 0x40c, { scale: 4, octaves: 2 });
      const v = Math.floor(hash2(x, y, this.star.seed + 7) * 4);
      // Rocks are densest in the middle of the belt and thin out towards its edges.
      const id = rock > 0.5 + (off / belt.w) * 0.2 ? TERRAIN.ASTEROID.id : TERRAIN.DUST.id;
      return [id, v, this.background(x, y)];
    }
    return this.background(x, y);
  }

  // Returns [terrainId, variant, behind], like Galaxy.tileAt.
  tileAt(x, y) {
    const k = x + "," + y;
    let t = this.cache.get(k);
    if (!t) {
      t = this.generate(x, y);
      this.cache.set(k, t);
    }
    return t;
  }

  terrainAt(x, y) {
    return TERRAIN_BY_ID[this.tileAt(x, y)[0]];
  }
}
