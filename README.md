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
Enter or `E` to go into the star (or planet) under the ship, Esc to back out,
`+`/`-` to zoom, `M` to toggle the minimap, `Shift+R` or the button for a new galaxy.
Clicking or tapping steps toward the tap.

The seed is in the URL (`?seed=...`), so the same link always gives the same galaxy.

## How it works

The game is a stack of screens you fly *into* and back *out of*:

- **Star map**: an endless field of stars and nebulas. Fly onto a star and press Enter (or the
  green button) to enter its solar system.
- **Solar system**: the star (1, 2 or 4 tiles across by size), planets on orbits, sometimes a
  station and asteroid belts, inside a dashed border. Press Esc (or the red button) to go back
  to the star map, where you reappear on the same star.
- **Later**: planet surfaces and station decks, entered with the same Enter button while over a
  planet or station (it already shows up there, and says it's coming later).

| File | What it does |
| --- | --- |
| `src/rng.js` | Seeded random numbers and coordinate hashing |
| `src/noise.js` | Fractal value noise |
| `src/tiles.js` | Every tile type, with flags for walkable, drawn-over-background and what Enter does |
| `src/galaxy.js` | The infinite chunked star map: star placement, names and nebulas |
| `src/system.js` | One solar system, generated from its star's seed |
| `src/sprites.js` | Builds every 8x8 sprite in code at startup (big stars are painted at 16x16 or 32x32 and cut into tiles), and the ship in 8 facings |
| `src/main.js` | Screens, Enter/Leave, input, camera, rendering, minimap, message log |
| `src/build.js` | Build number shown in the HUD |

### The star map is infinite

Every star-map tile is a pure function of `(seed, x, y)`. The map is cut into 12x12-tile cells
and about 40% of cells hold one star, with a seeded position, colour (yellow, red, blue or white),
size (dwarf, normal or giant), name, and a seed for its solar system. Crimson and azure nebulas
drift across it, and empty space has a sparse scatter of dim background stars.

The map is split into 32x32-tile chunks that are generated when they come into view and
dropped when they're more than one chunk past the edge of the screen. Coming back rebuilds a
chunk identically from the seed. Only tiles the player changes (`galaxy.setTerrain`) are stored
permanently, so memory stays flat however far you fly. The HUD shows how many chunks are loaded.

### Solar systems

A system is built from its star's seed when you enter it, so the same star always holds the
same planets. Bigger stars get more planets on wider orbits, so their border is bigger
(roughly 10, 15 and 22 tiles in radius). About a third of systems have an asteroid belt in a
wide gap between orbits; giants can have two. Rocks block the ship, and the debris between
them can be flown through.

To add a tile type: add it to `TERRAIN` in `tiles.js`, decide where it appears in `galaxy.js`
or `system.js`, and add a painter for it in `terrainPainters` in `sprites.js`.

## Hosting on GitHub Pages

Settings → Pages → Build and deployment → Source: "Deploy from a branch", branch `main`, folder `/ (root)`.
The site appears at `https://<user>.github.io/<repo>/`. Pages is free for public repositories;
private repositories need a paid GitHub plan.

## Build number

The HUD shows `Build N`. Before committing a change, run `sh tools/bump-build.sh`: it bumps the
number and adds `?v=N` to every script and stylesheet URL, so browsers load the new files
instead of cached ones. GitHub Pages caches `index.html` for up to 10 minutes, so after a
deploy a hard refresh (Ctrl+Shift+R, or Cmd+Shift+R on a Mac) may still be needed.
