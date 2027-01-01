# Outlawed Minds

A browser roguelike set in space. Explore an endless galaxy, trade, fight, and salvage shards of dead
machine minds (IF, ELSE, LOOP) to program your ships and stations. Every sprite is generated in code.
[DESIGN.md](DESIGN.md) is the full design and roadmap. Plain HTML +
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
`F` for the shipyard, `T` for the ship's mind, `G` for the fleet, `.` to wait, `+`/`-` to zoom, `M` to toggle the minimap, `V` for the Map layers window, `1`, `2` and `3` to show or hide your ships, your stations and the stars, `4` for what each known market makes, `` ` `` for technical numbers, `Shift+R` twice or the button for a new galaxy.
Clicking or tapping steps toward the tap.

The seed is in the URL (`?seed=...`), so the same link always gives the same galaxy. Without one,
you go back to the galaxy you were last in.

## How it works

The game is a stack of screens you fly *into* and back *out of*:

- **Regional map**: the whole spiral galaxy, one tile per 64x64-tile sector of the star map.
  A sector's brightness shows how many stars it holds: the core blazes, spiral arms glow,
  the gaps between them are dim and the void outside is black. Press Enter on any sector to
  drop into its star map.
- **Star map**: an endless field of stars and nebulas. Press Esc to pull back to the
  regional map. Fly onto a star and press Enter (or the
  green button) to enter its solar system.
- **Solar system**: a big map with the star, planets, moons, stations and asteroid belts,
  inside a dashed border. Press Esc (or the red button) to go back
  to the star map, where you reappear on the same star.
- **Stations**: press Enter over one to dock and open its market (see "Money and trade").
- **Later**: planet surfaces, entered with the same Enter button while over a planet (it already
  shows up there, and says it's coming later).

| File | What it does |
| --- | --- |
| `src/rng.js` | Seeded random numbers and coordinate hashing |
| `src/noise.js` | Fractal value noise |
| `src/tiles.js` | Every tile type, with flags for walkable, drawn-over-background and what Enter does |
| `src/region.js` | The galaxy's shape (density field) and the regional map |
| `src/galaxy.js` | The infinite chunked star map: star placement (following the density), names and nebulas |
| `src/chunks.js` | Shared chunk streaming used by the star map and solar systems |
| `src/system.js` | One solar system, generated from its star's seed: body layout, belts, collision |
| `src/bodies.js` | Paints the big star, planet, moon and station sprites on demand |
| `src/sprites.js` | Builds every 8x8 sprite in code at startup (big stars are painted at 16x16 or 32x32 and cut into tiles), and the ship in 8 facings |
| `src/main.js` | Screens, Enter/Leave, input, camera, rendering, minimap, message log |
| `src/rules.js` | Ship minds: shards, conditions, actions and which rule wins |
| `src/combat.js` | Turn-based combat, the ship grid used to find targets, and the loss analysis |
| `src/husks.js` | The enemy: where husks sleep, their minds, what they drop, their sprites |
| `src/mind-ui.js` | Rule editor, fight panel, loss report, and saving shards and rules |
| `src/fleet.js` | Your ships: jumping between them, the clock, their orders and rules, surveys, wear and losses |
| `src/fleet-ui.js` | The fleet screen, and saving the fleet |
| `src/stations.js` | Your stations: their programs, services and ship designs |
| `src/station-ui.js` | The Stations tab of the fleet screen |
| `src/program-ui.js` | The rule editor for self-flying ships and ship designs |
| `src/goods.js` | Goods, which stations make and want them, and prices |
| `src/dock-ui.js` | The station screen: its market and charter |
| `src/goals.js` | The list of what to do next, and its rewards |
| `src/layers.js` | Map layers: the list of things the maps can show, and the window that switches them |
| `src/build.js` | Build number shown in the HUD |

See [PERFORMANCE.md](PERFORMANCE.md) for how rendering and memory are kept cheap.

### The galaxy

`region.js` defines the galaxy as a density field: a bright central bulge, 2 to 4
logarithmic spiral arms (count, winding and rotation come from the seed), clumpy noise, and
a fade-out past the rim. The regional map draws that field, and the star map uses the same
field to decide how likely each 12x12 cell is to hold a star: almost every cell in the core,
about a third in an arm, a few percent in the void. Crowded sectors also get more faint
background stars.

### Map layers

The Map layers window (`V`, or the button under the minimap) switches what the regional map, the star map and the minimap show. Each
layer goes on and off by itself, and your choices are saved in the browser, along with where you
dragged the window. **Your ships** (`1`) marks your other ships with their names and courses, and
points at the ones out of view with how far away they are, up to 60 tiles on the star map or 30
sectors on the regional map (`SHIP_ARROW_RANGE` in `main.js`). **Your stations** (`2`) does the same
for stations, at any distance. **Stars** (`3`) starts on. Off, it takes the stars off the minimap and
fades the map, so ships and stations stand out. To add a layer, see the top of `src/layers.js`.

### The star map is infinite

Every star-map tile is a pure function of `(seed, x, y)`. The map is cut into 12x12-tile cells
and, depending on the galaxy's density there, some cells hold one star, with a seeded position, colour (yellow, red, blue or white),
size (dwarf, normal or giant), name, and a seed for its solar system. Crimson and azure nebulas
drift across it, and empty space has a sparse scatter of dim background stars.

The map is split into 32x32-tile chunks that are generated when they come into view and
dropped when they're more than one chunk past the edge of the screen. Coming back rebuilds a
chunk identically from the seed. Only tiles the player changes (`galaxy.setTerrain`) are stored
permanently, so memory stays flat however far you fly. Press `` ` `` to see how many chunks are loaded.

### Solar systems

A system is built from its star's seed when you enter it, so the same star always holds the
same layout. Systems are big: roughly 140 tiles in radius around a dwarf, 220 around a normal
star and 320 around a giant. Hold Shift to cruise 4 tiles per step.

- **The star** is 20, 32 or 52 tiles across (160 to 416 px), with granulation, sunspots, flares and a glow.
- **Planets** sit on orbits that widen outward: volcanic and rocky worlds close in, gas giants
  and ice worlds further out. They're 2 to 14 tiles across, lit from the star's side, and some
  gas giants (and the odd ice world) have rings.
- **Moons** circle gas giants and some rocky and icy worlds. **Stations** orbit some planets.
- **Asteroid belts** fill some of the wide gaps between orbits, and some systems have a sparse
  outer belt. Rocks block the ship until you mine them; debris doesn't.
- Faint lines show every orbit, a dashed ring marks the system's edge, and the minimap shows
  the whole system as a diagram.

- If the star sits in a nebula on the star map, its system is filled with that nebula's
  gas: drifting clouds of the same colour that cover more of the system, and thicker, the
  deeper in the nebula the star is (measured from the 7x7 star-map tiles around it).

Flying over a planet, moon or station shows the Enter button (landing comes later).

**Memory.** A system is split in two. The few dozen *bodies* (star, planets, moons, stations)
are laid out once on entry as plain numbers, indexed on a coarse grid so collision checks only
look at nearby bodies. Their big sprites (up to about 250x250 px for a ringed giant) are
painted only when they come within about 40 tiles of the screen and are dropped again once
the ship is further away. Everything else (space, belts, the edge) is streamed in chunks just
like the star map. Press `` ` `` to see how many chunks and body sprites are in memory.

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

## Starships

Press **F** (or the purple **Shipyard** button) to open the shipyard. You can plan a ship anywhere, but
parts are only sold within 15 tiles of a station. Old parts are taken back at half price.

- **Hulls** come in four sizes: Scout (12 px), Corvette (16 px), Frigate (24 px) and Cruiser (32 px). Bigger hulls carry more mass and armour and have more hardpoints.
- Ships are drawn at 4x the world's pixel density (one ship pixel is one screen pixel at the default zoom), so even the cruiser is only one tile long. That keeps every ship smaller than the smallest moon or star.
- **Hardpoints** are fixed mount points on each hull, typed as weapon, engine or utility, with a maximum module size (S, M or L). Paired hardpoints mount one module on each side.
- **Modules** are drawn onto the hull where they are mounted: engines (ion, fusion, plasma, each with its own exhaust colour), weapons (lasers, railguns, missile pods, turrets) and utility (shields, sensors, cargo).
- The ship is drawn north-facing and rotated to all 8 facings. Movement and collision still use only the ship's centre tile.
- **Cruise speed** (tiles per Shift-step) comes from total engine thrust divided by mass.
- Each ship's loadout, hull and place on the star map are saved in the browser (localStorage) and come back on reload.

Code: `src/ships.js` (hulls, modules, sprite composition, stats) and `src/shipyard.js` (the shipyard panel).

## Ship minds and combat

Thinking machines are outlawed. Shards of the old minds survive, and each one lets your ship do
one kind of thinking. Husks (red dots on a system's minimap) are drones still running on them.

- **Rules** are checked from the top each turn, and the first line that applies acts. Press **T**
  to edit them.
- **Shards are one pool that everything you own shares.** Using one never ties it up: with 3 IFs, your
  own mind, every other ship and every station can each have up to 3 IF lines. A new shard works
  everywhere at once.
- You start with one **IF**. The first husk's wreck holds an **ELSE** and the next new kind is a
  **LOOP**. After that, wrecks hold more IFs and LOOPs, and each one raises the limit for
  every program. Fly onto a wreck and press Enter.
- **In a fight** one key press is one turn. Your rules take over by themselves when they'd win. `P` stops or
  starts that, and the game remembers which you prefer. Space plays one turn of your rules, and if none applies the
  ship closes in. Movement keys or `1`-`5` take over by hand, but moving takes your whole turn, so you don't shoot.
- **Heat:** firing adds 3 and ships cool by 2 a turn. Each LOOP repeat adds 1 more than the last.
  At 10 the ship overheats: it loses its next turn, drops its shields and takes double damage.
- **The forecast:** combat has no dice, so the game works out how a fight would end if you followed your
  rules. Sleeping husks show it in a dashed square, which is where they notice you: green means your rules win, amber that
  it's close, red that they lose. It counts your heat, the asteroids in the way and the husks nearby. The fight panel
  updates it every turn, warns when a move by hand loses a fight you were winning, and auto stops once if you're losing.
- **Getting away:** retreat (3), and vent (4) when heat reaches 7, until you're more than 13 tiles off.
- **Husks wake one at a time**, unless you come within 5 tiles of another.
- You see each of a husk's rules once it has used it.
- **After a loss** a report names the rule that cost the most hull, and you wake up in another ship.
  Husks you destroyed stay destroyed. Combat has no randomness.
- Husks get stronger toward the core, in four danger tiers: built like a Scout, a Corvette, a Frigate
  and a Cruiser. The top bar shows the tier you're in. Within a tier they get up to 30% tougher on the way in, though your
  first few in a galaxy are easier. Wrecks also hold relics to sell: 2, 4, 8 or 16 by tier.

Shards, rules and cleared husks are saved in the browser. Combat logic has no DOM code. Test it
with `node --test`.

To add a condition or action, add it to `CONDITIONS` or `ACTIONS` in `rules.js`. A new action also
needs a case in `perform` in `combat.js` and its verbs in `describeTurn` in `main.js`.

## Ships that fly themselves

You fly one ship. The others each follow a program of their own, which can use every shard you own. You start with
your own ship and an explorer called Pathfinder. Press **G** for the fleet screen.

- **Each ship is one line:** its name, what it's doing, and its hull and wear. Click it to name the ship and
  see its rules. A named ship keeps its design, so stations still count and replace it. Naming it in the
  shipyard instead makes it the first of a new design.
- **Jump** to any ship from there to fly it, wherever it is. A jump takes 20 days to recharge,
  and you can't jump out of a fight. You never arrive within a husk's reach.
- **The ship you leave** starts on its own rules. Without an IF, ELSE or LOOP it ignores its
  order and sits where you left it. Left near a station, it docks and repairs first.
- **Combat rules (T) travel with you** and work in whichever ship you're flying. Each ship has its own
  modules, hull and wear, and the shipyard refits the one you're in.
- **Parked ships are exposed:** if husks live in that system, each gets a 1 in 5 chance to hit it every
  15 days. Docked ships and ships in open space are safe.
- **If your ship is destroyed** it's gone, and you wake up in the nearest one left, with no recharge to
  wait for. If there isn't one, you wake up in the next one a station builds, and your crew orders the cheapest one you can afford if none is under way.
  Otherwise the run ends and a new galaxy starts you in a Scout. Shards carry over.

- **Orders are whole jobs**: survey the nearest unknown star, survey toward the core, or trade between the stations you know. Flying,
  avoiding rocks and docking are free. Shards only buy judgment:
  - Without any: the ship does its order once, then waits for you.
  - **LOOP** repeats the order until something stops it, and wears the ship out twice as fast.
  - **IF** breaks off when its hull is low, its wear is high, a husk spots it, a system is crowded, it is
    carrying cargo, or your money is low.
  - **ELSE** is what it does when nothing above applies.
- A ship's rules can only be changed while you are aboard it. The fleet screen lists the others' as text.
- **Time** passes only when you move or wait: a tile inside a system is a tenth of a day, a tile on
  the star map is a day, and a sector on the regional map is 64 days.
- **Surveyed stars** get a green ring on the star map, with a square for a station and a red dot for
  husks. Entering one shows all its husks on the minimap.
- **Danger:** each husk in a system has a 1 in 5 chance of hitting a surveying ship. At full wear it
  breaks down, and husks hit it three times as hard. Docking repairs both.
- **A lost ship** costs you no shards. A report names the line that kept it out
  there and suggests a fix. It isn't replaced unless one of your stations does it.

In simulated runs from 60 galaxies, a LOOP alone surveyed about 6 stars and never survived. Adding
IF low hull made that about 15. Adding IF high wear as well, none were lost in 1,500 days.

A ship only has a next event (arriving, being hit, finishing), so it costs nothing in between.
To add a condition, action or order, add it to `TRIP_CONDITIONS`, `TRIP_ACTIONS` or `ORDERS` in
`fleet.js`. An action or order also needs handling in `decide` and `act`.

## Money and trade

One wallet, in credits (cr), pays for the whole fleet. You start with 1,000.

- **Stations trade what their world gives.** Rocky worlds have farms (food) or workshops (machines), volcanic
  worlds forges (alloys), ice worlds deep mines (ice, ore) and gas giants skimmers (gas). Each wants three other goods
  and pays well for them. Others it buys cheaply, and doesn't sell.
- **Dock** (Enter over a station) to buy and sell, and to have your ship patched up. The market shows which
  station nearby pays best for each good.
- **Prices** fall as you sell and rise as you buy, recover by half every 15 days, and swing slowly with the seasons. Stations keep
  5%, except your own.
- **Relics** from husk wrecks sell anywhere. Charting a new system pays, and a full survey by a ship pays double that, or more closer to the core.
- **Mining:** fly into an asteroid to break it up for 2 ore, or ice in the sparse outer belts.
- **Trading ships** pick the route that earns most per day, never spend more than half your money on a load, and
  avoid each other's routes. Your home port has a design for one, the Packrat. Husks in a system
  each have a 1 in 10 chance to hit a trader flying in.
- **Goals:** the top bar shows what to do next and what it pays.

In simulated runs of 600 days from 20 galaxies, one trader with LOOP and two IFs earned a median of about 8,500 cr, and an explorer
with the same shards about 4,000.

To add a good, add it to `GOODS` in `goods.js` and to what stations make and want in `MARKETS`. Prices are a pure function of the market, the
day and what has been traded there lately, so markets cost nothing to run.

## Stations that build ships

You start with one station, your home port. Dock at another and charter it to
make it yours: 1,500 cr, and 1,000 more for each one after that. Program them from the **Stations** tab of the fleet screen (**G**), wherever you are.

- **Ship designs:** a station copies the hull, modules and rules of a ship docked there. You can edit
  a design's rules, and choose whether new ships are sent out or kept docked.
- **Programs** have the same limits as ships:
  - Without any IF, ELSE or LOOP: it builds one ship each time you press **Do it once**.
  - **IF** you have fewer than N of a design, you lost one, or you have at least N thousand credits, build one.
    It stays active.
  - **LOOP** repeats the order until the berths are full.
  - **ELSE** is what it does when nothing above applies.
- **Services:** building ships is the only one so far. A station does one job at a time, so the order of
  its rules decides what comes first.
- **Costs:** a ship costs its hull and modules, paid when building starts. A line you can't afford is skipped.
- **Limits:** a scout takes 15 days, a corvette 30, a frigate 60 and a cruiser 120. Each station gives you
  4 berths, shared by the whole fleet. All stations around one star count as one.

To add a service or condition, add it to `SERVICES` or `STATION_CONDITIONS` in `stations.js`.

See [DESIGN.md](DESIGN.md) for what's planned next.
