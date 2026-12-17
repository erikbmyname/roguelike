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
| `src/world.js` | Terrain types and world generation (elevation + moisture maps, island falloff, spawn point) |
| `src/sprites.js` | Builds every 8x8 sprite in code at startup: procedural terrain with 4 variants each, pixel-map creatures |
| `src/main.js` | Game state, input, camera, rendering, minimap, message log |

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
