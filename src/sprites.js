// Builds every 8x8 sprite at startup, in code. No image files are needed.
// Terrain sprites are generated procedurally (with a few variants each so the map
// doesn't look tiled); creature sprites are drawn from small pixel maps.
import { TERRAIN, TERRAIN_BY_ID } from "./world.js?v=2";
import { makeRng } from "./rng.js?v=2";

export const SPRITE_SIZE = 8;
export const VARIANTS = 4;

function hex(c) {
  const n = parseInt(c.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

// A tiny 8x8 pixel buffer with helpers.
class Pixels {
  constructor() {
    this.data = new Array(SPRITE_SIZE * SPRITE_SIZE).fill(null);
  }
  set(x, y, color) {
    if (x < 0 || y < 0 || x >= SPRITE_SIZE || y >= SPRITE_SIZE) return;
    this.data[y * SPRITE_SIZE + x] = color;
  }
  fill(color) {
    this.data.fill(color);
  }
  // Fill with a base colour, speckled with others.
  speckle(rng, base, specks) {
    for (let i = 0; i < this.data.length; i++) {
      let c = base;
      for (const [color, chance] of specks) if (rng() < chance) c = color;
      this.data[i] = c;
    }
  }
  toCanvas() {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = SPRITE_SIZE;
    const ctx = canvas.getContext("2d");
    const img = ctx.createImageData(SPRITE_SIZE, SPRITE_SIZE);
    this.data.forEach((c, i) => {
      if (!c) return;
      const [r, g, b] = hex(c);
      img.data.set([r, g, b, 255], i * 4);
    });
    ctx.putImageData(img, 0, 0);
    return canvas;
  }
}

// One generator per terrain type. Each receives a seeded rng and returns Pixels.
const terrainPainters = {
  [TERRAIN.DEEP_WATER.id](rng) {
    const p = new Pixels();
    p.speckle(rng, "#1b3a6b", [["#20447a", 0.25]]);
    const y = Math.floor(rng() * 8);
    const x = Math.floor(rng() * 5);
    for (let i = 0; i < 3; i++) p.set(x + i, y, "#2f5d9a");
    return p;
  },
  [TERRAIN.WATER.id](rng) {
    const p = new Pixels();
    p.speckle(rng, "#2f6fb0", [["#3579bd", 0.3]]);
    for (let w = 0; w < 2; w++) {
      const y = Math.floor(rng() * 8);
      const x = Math.floor(rng() * 5);
      p.set(x, y, "#7fb4e3");
      p.set(x + 1, y - 1, "#7fb4e3");
      p.set(x + 2, y, "#7fb4e3");
    }
    return p;
  },
  [TERRAIN.SAND.id](rng) {
    const p = new Pixels();
    p.speckle(rng, "#d9c48a", [["#cdb579", 0.25], ["#e8d7a3", 0.1]]);
    return p;
  },
  [TERRAIN.GRASS.id](rng) {
    const p = new Pixels();
    p.speckle(rng, "#4f8a3a", [["#457d32", 0.3]]);
    const blades = 2 + Math.floor(rng() * 3);
    for (let i = 0; i < blades; i++) {
      const x = Math.floor(rng() * 8);
      const y = 1 + Math.floor(rng() * 7);
      p.set(x, y, "#6faa4c");
      p.set(x, y - 1, "#8cc461");
    }
    if (rng() < 0.25) p.set(Math.floor(rng() * 8), Math.floor(rng() * 8), rng() < 0.5 ? "#e8e06a" : "#e9a0c8");
    return p;
  },
  [TERRAIN.FOREST.id](rng) {
    const p = new Pixels();
    p.speckle(rng, "#3b6e2c", [["#335f26", 0.3]]);
    // A round-ish tree canopy with a trunk.
    const ox = Math.floor(rng() * 2) - 1;
    const canopy = ["..XXXX..", ".XXXXXX.", "XXXXXXXX", "XXXXXXXX", ".XXXXXX.", "...TT...", "...TT...", "........"];
    canopy.forEach((row, y) =>
      [...row].forEach((ch, x) => {
        if (ch === "X") p.set(x + ox, y, rng() < 0.3 ? "#2a5a1f" : rng() < 0.15 ? "#4f9440" : "#1f4a18");
        if (ch === "T") p.set(x + ox, y, "#5b3a1e");
      })
    );
    return p;
  },
  [TERRAIN.SWAMP.id](rng) {
    const p = new Pixels();
    p.speckle(rng, "#4d5e38", [["#3e6b5c", 0.3], ["#5a6a3c", 0.15]]);
    for (let i = 0; i < 2; i++) {
      const x = Math.floor(rng() * 7);
      const y = 2 + Math.floor(rng() * 6);
      p.set(x, y, "#86a046");
      p.set(x, y - 1, "#86a046");
      p.set(x, y - 2, "#6b4a2a");
    }
    return p;
  },
  [TERRAIN.HILLS.id](rng) {
    const p = new Pixels();
    p.speckle(rng, "#7a8a48", [["#6d7c3f", 0.3]]);
    const ox = Math.floor(rng() * 3) - 1;
    const hill = ["........", "........", "...HH...", "..HhhH..", ".HhhhhH.", "HhhhhhhH", "........", "........"];
    hill.forEach((row, y) =>
      [...row].forEach((ch, x) => {
        if (ch === "H") p.set(x + ox, y, "#5b6a33");
        if (ch === "h") p.set(x + ox, y, "#8f9e58");
      })
    );
    return p;
  },
  [TERRAIN.MOUNTAIN.id](rng) {
    const p = new Pixels();
    p.speckle(rng, "#6b6660", [["#5e5954", 0.3]]);
    const peak = ["...L....", "..LLd...", "..LLdd..", ".LLLddd.", ".LLLdddd", "LLLLdddd", "LLLLLddd", "........"];
    const flip = rng() < 0.5;
    peak.forEach((row, y) =>
      [...row].forEach((ch, x) => {
        const px = flip ? 7 - x : x;
        if (ch === "L") p.set(px, y, "#9a948c");
        if (ch === "d") p.set(px, y, "#4a4642");
      })
    );
    return p;
  },
  [TERRAIN.SNOW.id](rng) {
    const p = new Pixels();
    p.speckle(rng, "#6b6660", [["#5e5954", 0.3]]);
    const peak = ["...W....", "..WWw...", "..WWww..", ".LLWddd.", ".LLLdddd", "LLLLdddd", "LLLLLddd", "........"];
    const flip = rng() < 0.5;
    peak.forEach((row, y) =>
      [...row].forEach((ch, x) => {
        const px = flip ? 7 - x : x;
        if (ch === "W") p.set(px, y, "#f4f6f8");
        if (ch === "w") p.set(px, y, "#c9d3dc");
        if (ch === "L") p.set(px, y, "#9a948c");
        if (ch === "d") p.set(px, y, "#4a4642");
      })
    );
    return p;
  },
  [TERRAIN.DESERT.id](rng) {
    const p = new Pixels();
    p.speckle(rng, "#d4a95e", [["#c89b52", 0.25], ["#e0b96d", 0.1]]);
    if (rng() < 0.35) {
      // A little cactus.
      const x = 2 + Math.floor(rng() * 4);
      for (let y = 2; y < 7; y++) p.set(x, y, "#4f8a3a");
      p.set(x - 1, 4, "#4f8a3a");
      p.set(x - 1, 3, "#4f8a3a");
      p.set(x + 1, 5, "#4f8a3a");
      p.set(x + 1, 4, "#4f8a3a");
    } else {
      const y = 2 + Math.floor(rng() * 5);
      for (let x = 0; x < 8; x++) if ((x + y) % 3 === 0) p.set(x, y, "#b88a45");
    }
    return p;
  },
};

// Creature sprites as pixel maps. Each character maps to a colour; "." is transparent.
const DWARF = {
  map: [
    "..hhhh..",
    ".hhhhhh.",
    "..fefe..",
    "..bffb..",
    ".bbbbbb.",
    ".cbbbbc.",
    "..cccc..",
    "..p..p..",
  ],
  colors: { h: "#8a8f99", f: "#e7b48a", e: "#1a1a1a", b: "#c8642c", c: "#3a5bb0", p: "#4a2f1a" },
};

function fromMap({ map, colors }) {
  const p = new Pixels();
  map.forEach((row, y) => [...row].forEach((ch, x) => colors[ch] && p.set(x, y, colors[ch])));
  return p;
}

// Returns { terrain: [[variant canvases] per terrain id], player: canvas }.
export function buildSprites(seed) {
  const terrain = TERRAIN_BY_ID.map((t) => {
    const rng = makeRng(seed + t.id * 7919);
    return Array.from({ length: VARIANTS }, () => terrainPainters[t.id](rng).toCanvas());
  });
  return { terrain, player: fromMap(DWARF).toCanvas() };
}
