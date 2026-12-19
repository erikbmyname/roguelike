// A solar system: the screen you get by flying onto a star on the star map and pressing
// Enter. It's generated from the star's seed, so the same star always holds the same
// planets. Coordinates are local to the system, with the star's centre at (0, 0).
//
// Systems are big (roughly 150 to 400 tiles in radius), so they're split in two parts:
//
// - Bodies: the star, planets, moons and stations. There are only a few dozen, so their
//   layout (position, size, type, name) is computed once on entry and kept. Each covers a
//   disc of tiles; `bodyAt` finds the one under a tile through a coarse grid. Their big
//   sprites are painted only when they come near the screen and dropped when far (see
//   bodies.js and main.js).
// - Tiles: empty space, asteroid belts and the edge of the system, streamed in chunks
//   exactly like the star map (chunks.js), so only the area around the ship is in memory.
import { fractalNoise } from "./noise.js?v=13";
import { makeRng, hash2 } from "./rng.js?v=13";
import { TERRAIN, TERRAIN_BY_ID } from "./tiles.js?v=13";
import { ChunkedMap, CHUNK_SIZE } from "./chunks.js?v=13";

const NUMERALS = ["I", "II", "III", "IV", "V", "VI", "VII", "VIII", "IX", "X", "XI", "XII"];

export class StarSystem extends ChunkedMap {
  constructor(star) {
    super(
      (x, y) => this.generateTile(x, y),
      (x, y) => this.spaceTile(x, y),
    );
    this.star = star;
    this.name = star.name;
    this.seed = star.seed;
    this.bodies = [];
    this.orbits = []; // { cx, cy, r, moon } for drawing faint orbit lines
    this.belts = []; // { r, w, sparse }
    this.layout(makeRng(star.seed));
    this.indexBodies();
    this.spawn = this.findSpawn();
  }

  layout(rng) {
    const sizeCode = this.star.sizeCode;
    const starR = [10, 16, 26][sizeCode]; // star radius in tiles
    const maxR = [170, 270, 420][sizeCode];
    this.addBody({ kind: TERRAIN.STAR, name: this.name, cx: 0, cy: 0, r: starR, color: this.star.color });

    // Bigger stars hold more planets, spaced further apart.
    const count = 3 + sizeCode + Math.floor(rng() * (3 + sizeCode * 2));
    let orbit = starR * 2 + 8 + rng() * 10 * (1 + sizeCode);
    let last = orbit;
    for (let i = 0; i < count && orbit < maxR * 0.85; i++) {
      // Hot rocky worlds close in, gas giants and ice further out.
      const frac = orbit / maxR;
      const roll = rng();
      const kind =
        frac < 0.2 ? (roll < 0.4 ? TERRAIN.PLANET_LAVA : TERRAIN.PLANET_ROCK)
        : frac < 0.5 ? (roll < 0.5 ? TERRAIN.PLANET_ROCK : roll < 0.8 ? TERRAIN.GAS_GIANT : TERRAIN.PLANET_ICE)
        : roll < 0.55 ? TERRAIN.GAS_GIANT : TERRAIN.PLANET_ICE;
      const r =
        kind === TERRAIN.GAS_GIANT ? 3.5 + rng() * 3.5
        : kind === TERRAIN.PLANET_LAVA ? 1.2 + rng() * 1.3
        : 1.5 + rng() * (kind === TERRAIN.PLANET_ICE ? 2 : 1.5);
      const angle = rng() * Math.PI * 2;
      const planet = this.addBody({
        kind, r,
        name: `${this.name} ${NUMERALS[i]}`,
        cx: Math.cos(angle) * orbit,
        cy: Math.sin(angle) * orbit,
        ring: (kind === TERRAIN.GAS_GIANT && rng() < 0.5) || (kind === TERRAIN.PLANET_ICE && rng() < 0.15),
      });
      this.orbits.push({ cx: 0, cy: 0, r: orbit });

      // Moons: gas giants collect several, rocky and icy worlds sometimes have one or two.
      const moons = kind === TERRAIN.GAS_GIANT ? 1 + Math.floor(rng() * 4)
        : kind === TERRAIN.PLANET_LAVA ? 0 : rng() < 0.45 ? 1 + Math.floor(rng() * 2) : 0;
      let mo = r * (planet.ring ? 2.4 : 1.6) + 2.5;
      for (let m = 0; m < moons; m++) {
        const ma = rng() * Math.PI * 2;
        this.addBody({
          kind: TERRAIN.MOON,
          name: `${planet.name}${"abcd"[m]}`,
          cx: planet.cx + Math.cos(ma) * mo,
          cy: planet.cy + Math.sin(ma) * mo,
          r: 0.6 + rng() * 0.7,
          parent: planet,
        });
        this.orbits.push({ cx: planet.cx, cy: planet.cy, r: mo, moon: true });
        mo += 2 + rng() * 2.5;
      }

      // Stations orbit some planets.
      if (rng() < 0.3) {
        const sa = rng() * Math.PI * 2;
        const sd = r * (planet.ring ? 2.3 : 1) + 2.5;
        this.addBody({
          kind: TERRAIN.STATION,
          name: `${planet.name} Station`,
          cx: planet.cx + Math.cos(sa) * sd,
          cy: planet.cy + Math.sin(sa) * sd,
          r: 1.3,
          parent: planet,
        });
      }

      last = orbit;
      const next = orbit * (1.3 + rng() * 0.3) + r + 6 + sizeCode * 6;
      // Asteroid belts sit in some of the wide gaps between orbits.
      const reach = r + mo; // how far this planet's moons spread
      const gap = next - orbit - reach * 2;
      if (gap > 30 && rng() < 0.35) {
        this.belts.push({ r: orbit + reach + gap / 2, w: Math.min(gap * 0.2, 5 + sizeCode * 3) });
      }
      orbit = next;
    }
    // Some systems have a sparse outer belt of icy debris past the last planet.
    let edge = last + 25;
    if (rng() < 0.45) {
      const w = 6 + rng() * 8;
      this.belts.push({ r: last + 20 + w, w, sparse: true });
      edge = last + 20 + w * 2 + 10;
    }
    this.radius = Math.min(maxR * 1.1, Math.max(edge, [90, 150, 240][sizeCode]));
  }

  addBody(b) {
    b.id = this.bodies.length;
    b.seed = Math.floor(hash2(b.id, 17, this.seed) * 4294967296);
    // Sprites are drawn bigger than the body when it has rings, and stars get a corona.
    b.drawR = b.ring ? b.r * 2.2 : b.kind === TERRAIN.STAR ? b.r * 1.15 : b.r;
    this.bodies.push(b);
    return b;
  }

  // Coarse grid so `bodyAt` only checks the few bodies near a tile.
  indexBodies() {
    this.grid = new Map();
    for (const b of this.bodies) {
      for (let gy = Math.floor((b.cy - b.r) / CHUNK_SIZE); gy <= Math.floor((b.cy + b.r) / CHUNK_SIZE); gy++) {
        for (let gx = Math.floor((b.cx - b.r) / CHUNK_SIZE); gx <= Math.floor((b.cx + b.r) / CHUNK_SIZE); gx++) {
          const k = gx + "," + gy;
          if (!this.grid.has(k)) this.grid.set(k, []);
          this.grid.get(k).push(b);
        }
      }
    }
  }

  // The body covering tile (x, y), or null. Smaller bodies win (a moon in front of a planet).
  bodyAt(x, y) {
    const list = this.grid.get(Math.floor(x / CHUNK_SIZE) + "," + Math.floor(y / CHUNK_SIZE));
    if (!list) return null;
    let best = null;
    for (const b of list) {
      if (Math.hypot(x + 0.5 - b.cx, y + 0.5 - b.cy) <= b.r && (!best || b.r < best.r)) best = b;
    }
    return best;
  }

  spaceTile(x, y) {
    const v = Math.floor(hash2(x, y, this.seed + 11) * 16);
    if (Math.hypot(x + 0.5, y + 0.5) > this.radius) return [TERRAIN.SYSTEM_EDGE.id, v];
    // A system sitting in a nebula on the star map is filled with that nebula's gas: drifting
    // clouds that cover more of the system, and thicker, the deeper in the nebula it is.
    const neb = this.star.nebula;
    if (neb) {
      const gas = fractalNoise(x, y, this.seed ^ 0x6a5, { scale: 60, octaves: 5 });
      const threshold = 0.62 - neb.coverage * 0.34;
      if (gas > threshold) {
        const level = Math.min(3, Math.floor((gas - threshold) / 0.05 + neb.level * 0.6));
        return [neb.id, level * 2 + (v & 1)];
      }
    }
    return [TERRAIN.SPACE.id, v];
  }

  generateTile(x, y) {
    const d = Math.hypot(x + 0.5, y + 0.5);
    for (const belt of this.belts) {
      const off = Math.abs(d - belt.r);
      if (off > belt.w) continue;
      const rock = fractalNoise(x, y, this.seed ^ 0x40c, { scale: 4, octaves: 2 });
      const v = Math.floor(hash2(x, y, this.seed + 7) * 4);
      // Rocks are densest in the middle of the belt and thin out towards its edges.
      const edge = off / belt.w;
      const threshold = (belt.sparse ? 0.66 : 0.58) + edge * 0.15;
      if (rock > threshold) return [TERRAIN.ASTEROID.id, v];
      if (hash2(x, y, this.seed + 3) < (belt.sparse ? 0.25 : 0.6) * (1 - edge)) return [TERRAIN.DUST.id, v];
      return this.spaceTile(x, y);
    }
    return this.spaceTile(x, y);
  }

  terrainAt(x, y) {
    const b = this.bodyAt(x, y);
    return b ? b.kind : TERRAIN_BY_ID[this.tileAt(x, y)[0]];
  }

  // Arrive at the western edge, level with the star.
  findSpawn() {
    const spawn = { x: Math.floor(-this.radius + 2), y: 0 };
    while (!this.terrainAt(spawn.x, spawn.y).walkable) spawn.x++;
    return spawn;
  }
}
