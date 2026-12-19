// Streams a tile map in CHUNK_SIZE x CHUNK_SIZE chunks: a chunk is generated the first time
// something looks at one of its tiles, and dropped again by `unloadFar` once the ship is far
// away. Because tiles come from a pure function of their coordinates, a dropped chunk is
// rebuilt identically when the ship returns. Only tiles the player changes are kept in
// `changes`, which is never dropped.
//
// Used by both the star map and solar systems.
import { TERRAIN_BY_ID } from "./tiles.js?v=15";

export const CHUNK_SIZE = 32;

export class ChunkedMap {
  // generate(x, y) -> [id, variant]; background(x, y) -> [id, variant] behind object tiles.
  constructor(generate, background) {
    this.generate = generate;
    this.background = background;
    this.chunks = new Map(); // "cx,cy" -> { tiles, variant, behind }
    this.changes = new Map(); // "x,y" -> terrain id
  }

  getChunk(cx, cy) {
    const k = cx + "," + cy;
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
        const [id, v] = this.generate(wx, wy);
        const i = y * n + x;
        tiles[i] = this.changes.get(wx + "," + wy) ?? id;
        variant[i] = v;
        if (TERRAIN_BY_ID[tiles[i]].object) behind.set(i, this.background(wx, wy));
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

  // Change a tile permanently. Survives its chunk being unloaded and rebuilt.
  setTerrain(x, y, terrain) {
    this.changes.set(x + "," + y, terrain.id);
    this.chunks.delete(Math.floor(x / CHUNK_SIZE) + "," + Math.floor(y / CHUNK_SIZE));
  }

  // Drop every chunk farther than `radius` chunks from tile (x, y).
  unloadFar(x, y, radius) {
    const pcx = Math.floor(x / CHUNK_SIZE);
    const pcy = Math.floor(y / CHUNK_SIZE);
    for (const k of this.chunks.keys()) {
      const comma = k.indexOf(",");
      const cx = +k.slice(0, comma);
      const cy = +k.slice(comma + 1);
      if (Math.abs(cx - pcx) > radius || Math.abs(cy - pcy) > radius) this.chunks.delete(k);
    }
  }
}
