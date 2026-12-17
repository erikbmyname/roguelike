# Roguelike (working title)

A browser roguelike in the spirit of Dwarf Fortress adventure mode, starting small:
a generated world and a dwarf you walk around. Plain HTML + JavaScript modules,
no build step, so it runs straight from GitHub Pages.

## Play

Open `index.html` through any static web server, for example:

```sh
python3 -m http.server 8000
# then visit http://localhost:8000/?seed=dwarf
```

(Opening the file directly with `file://` won't work, because browsers block ES modules there.)

Controls: arrows / WASD / numpad / `hjklyubn` to move (numpad and `yubn` move diagonally),
`+`/`-` to zoom, `M` to toggle the minimap, `Shift+R` or the button for a new world.
Clicking or tapping steps toward the tap.

The seed is in the URL (`?seed=...`), so the same link always gives the same world.

## How it works

| File | What it does |
| --- | --- |
| `src/rng.js` | Seeded random numbers and coordinate hashing |
| `src/noise.js` | Fractal value noise |
| `src/world.js` | Terrain types and the infinite chunked world (see below) |
| `src/sprites.js` | Builds every 8x8 sprite in code at startup: procedural terrain with 4 variants each, pixel-map creatures |
| `src/main.js` | Game state, input, camera, rendering, minimap, message log |
| `src/build.js` | Build number shown in the HUD |

## The world is infinite

Terrain is a pure function of `(seed, x, y)`: continent-scale noise decides land and ocean,
detail noise adds coasts, hills and peaks, and moisture noise picks deserts, forests and marshes.
The world is split into 32x32-tile chunks that are generated when they come into view and
dropped when they're more than one chunk past the edge of the screen. Coming back rebuilds a
chunk identically from the seed. Only tiles the player changes (`world.setTerrain`) are stored
permanently, in `world.changes`, so memory stays flat however far you walk. The HUD shows how
many chunks are loaded.

To add a terrain type: add it to `TERRAIN` in `world.js`, decide where it appears in
`pickTerrain`, and add a painter for it in `terrainPainters` in `sprites.js`.

## Hosting on GitHub Pages

Settings → Pages → Build and deployment → Source: "Deploy from a branch", branch `main`, folder `/ (root)`.
The site appears at `https://<user>.github.io/<repo>/`. Pages is free for public repositories;
private repositories need a paid GitHub plan.

## Build number

The HUD shows `Build N`. Before committing a change, run `sh tools/bump-build.sh`: it bumps the
number and adds `?v=N` to every script and stylesheet URL, so browsers load the new files
instead of cached ones. GitHub Pages caches `index.html` for up to 10 minutes, so after a
deploy a hard refresh (Ctrl+Shift+R, or Cmd+Shift+R on a Mac) may still be needed.
