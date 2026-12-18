# Space Roguelike (working title)

A browser roguelike set in space, starting small: an endless generated star map and a
ship you fly around it. Every sprite is 8x8 pixels and generated in code. Plain HTML +
JavaScript modules, no build step, so it runs straight from GitHub Pages.

## Play

Open `index.html` through any static web server, for example:

```sh
python3 -m http.server 8000
# then visit http://localhost:8000/?seed=dwarf
```

(Opening the file directly with `file://` won't work, because browsers block ES modules there.)

Controls: arrows / WASD / numpad / `hjklyubn` to move (numpad and `yubn` move diagonally),
`+`/`-` to zoom, `M` to toggle the minimap, `Shift+R` or the button for a new galaxy.
Clicking or tapping steps toward the tap.

The seed is in the URL (`?seed=...`), so the same link always gives the same galaxy.

## How it works

| File | What it does |
| --- | --- |
| `src/rng.js` | Seeded random numbers and coordinate hashing |
| `src/noise.js` | Fractal value noise |
| `src/world.js` | Tile types, star systems and the infinite chunked star map (see below) |
| `src/sprites.js` | Builds every 8x8 sprite in code at startup: procedural space tiles with variants, and the ship in 8 facings (2 drawn, 6 rotated) |
| `src/main.js` | Game state, input, camera, rendering, minimap, message log |
| `src/build.js` | Build number shown in the HUD |

## The star map is infinite

Every tile is a pure function of `(seed, x, y)`, in layers:

1. **Star systems.** Space is cut into 96x96-tile cells. About 60% of cells hold a system,
   seeded from the cell's coordinates: a star (yellow, red, blue or white) that is a dwarf
   (1 tile, 8x8 px), normal (2x2 tiles, 16x16 px) or giant (4x4 tiles, 32x32 px), planets
   (rocky, ice, volcanic, gas giant) on orbits around it, sometimes a station, and a name.
   Bigger stars get more planets on wider orbits, so their border is bigger: roughly 10, 15
   and 22 tiles in radius on average. Each system is drawn with a faint glow and a dashed
   border ring in its star's colour, and the ring brightens while you're inside.
2. **Asteroid belts.** About a third of systems (more of the big ones) have a ring of rock
   in a wide gap between planet orbits; giants can have two. Rocks block the ship, and the
   debris between them can be flown through. There are no asteroids in interstellar space.
3. **Nebulas.** Crimson and azure clouds whose density fades in at the edges.
4. **Empty space**, mostly black with a sparse scatter of dim stars (about one per four
   tiles) and the odd bright one that twinkles.

The map is split into 32x32-tile chunks that are generated when they come into view and
dropped when they're more than one chunk past the edge of the screen. Coming back rebuilds a
chunk identically from the seed. Only tiles the player changes (`world.setTerrain`) are stored
permanently, in `world.changes`, so memory stays flat however far you fly. The HUD shows how
many chunks are loaded.

Planets and stations can be flown onto, which shows a message; landing and docking come later.

To add a tile type: add it to `TERRAIN` in `world.js`, decide where it appears in
`generateTile` / `generateBackground` or `systemInCell`, and add a painter for it in
`terrainPainters` in `sprites.js`.

## Hosting on GitHub Pages

Settings → Pages → Build and deployment → Source: "Deploy from a branch", branch `main`, folder `/ (root)`.
The site appears at `https://<user>.github.io/<repo>/`. Pages is free for public repositories;
private repositories need a paid GitHub plan.

## Build number

The HUD shows `Build N`. Before committing a change, run `sh tools/bump-build.sh`: it bumps the
number and adds `?v=N` to every script and stylesheet URL, so browsers load the new files
instead of cached ones. GitHub Pages caches `index.html` for up to 10 minutes, so after a
deploy a hard refresh (Ctrl+Shift+R, or Cmd+Shift+R on a Mac) may still be needed.
