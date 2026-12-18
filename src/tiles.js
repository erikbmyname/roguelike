// Every tile type, shared by the star map and solar-system screens. Inside a system the
// star, planets, moons and stations are big bodies (see system.js) that report these types
// for the tiles they cover; they aren't stored in the tile chunks.
//   walkable: the ship can fly through it.
//   object:   drawn on top of the space background behind it (stars, planets, rocks...).
//   variants: how many sprite variants it has (default 4).
//   enter:    what the Enter button does while the ship is over it.
export const TERRAIN = {
  SPACE: { id: 0, name: "Deep space", walkable: true, variants: 16 },
  // Nebulas have 8 sprite variants: 4 density levels x 2 patterns, so clouds fade in at the edges.
  NEBULA_RED: { id: 1, name: "Crimson nebula", walkable: true, variants: 8 },
  NEBULA_BLUE: { id: 2, name: "Azure nebula", walkable: true, variants: 8 },
  DUST: { id: 3, name: "Asteroid debris", walkable: true, object: true },
  ASTEROID: { id: 4, name: "Asteroid", walkable: false, object: true },
  // The star inside a solar system: 1, 2 or 4 tiles across (see sprites.js for its variants).
  STAR: { id: 5, name: "Star", walkable: false, object: true },
  PLANET_ROCK: { id: 6, name: "Rocky planet", walkable: true, object: true, enter: "land" },
  PLANET_ICE: { id: 7, name: "Ice planet", walkable: true, object: true, enter: "land" },
  PLANET_LAVA: { id: 8, name: "Volcanic planet", walkable: true, object: true, enter: "land" },
  GAS_GIANT: { id: 9, name: "Gas giant", walkable: true, object: true, enter: "land" },
  STATION: { id: 10, name: "Space station", walkable: true, object: true, enter: "dock" },
  // A star as seen on the star map: one tile; variant = colour | sizeCode << 2.
  STAR_ICON: { id: 11, name: "Star", walkable: true, object: true, variants: 12, enter: "system" },
  // Past the edge of a solar system.
  SYSTEM_EDGE: { id: 12, name: "Edge of the system", walkable: false, variants: 16 },
  MOON: { id: 13, name: "Moon", walkable: true, object: true, enter: "land" },
  // One tile of the galactic regional map = one sector of the star map. Variant is
  // brightness level (0-15, from star density) * 2 + one of two patterns.
  REGION: { id: 14, name: "Sector", walkable: true, variants: 32, enter: "sector" },
};
export const TERRAIN_BY_ID = Object.values(TERRAIN);
export const PLANET_TYPES = [TERRAIN.PLANET_ROCK, TERRAIN.PLANET_ICE, TERRAIN.PLANET_LAVA, TERRAIN.GAS_GIANT];
export const STAR_COLORS = ["yellow", "red", "blue", "white"];
export const STAR_SIZES = ["dwarf", "", "giant"]; // sizeCode 0, 1, 2 => 1, 2, 4 tiles in the system view
