import { Galaxy, generateTile, starInCell, nebulaAround, CHUNK_SIZE, STAR_CELL } from "./galaxy.js?v=31";
import { StarSystem } from "./system.js?v=31";
import { RegionMap, SECTOR, GALAXY_RADIUS, densityAt, describeRegion, dangerAt, TIER_NAMES } from "./region.js?v=31";
import { paintBody } from "./bodies.js?v=31";
import { TERRAIN, TERRAIN_BY_ID, STAR_COLORS, STAR_SIZES } from "./tiles.js?v=31";
import { buildSprites, facingFor, SPRITE_SIZE } from "./sprites.js?v=31";
import { hashString } from "./rng.js?v=31";
import { BUILD } from "./build.js?v=31";
import { composeShip, shipStats, defaultLoadout, HULLS, SHIP_DETAIL } from "./ships.js?v=31";
import { createShipyard } from "./shipyard.js?v=31";
import { SHARDS, ACTIONS, lineName } from "./rules.js?v=31";
import { Units, Fight, heroUnit, huskUnit, distance, WAKE_RANGE, COOLING, TIER_HULLS, BUSY_RANGE, forecast, forecastAsleep, INSTINCT } from "./combat.js?v=31";
import { huskPosts, huskMind, shardFrom, buildHuskSprites, SHARD_COLORS } from "./husks.js?v=31";
import { Fleet, TICKS, DAY } from "./fleet.js?v=31";
import { createFleetScreen, loadFleet, saveFleet } from "./fleet-ui.js?v=31";
import { GOODS, MARKETS, held as heldCargo, money } from "./goods.js?v=31";
import { nextGoal, checkGoals } from "./goals.js?v=31";
import { createDockScreen } from "./dock-ui.js?v=31";
import { LAYERS, loadLayers, saveLayers, createLayerWindow } from "./layers.js?v=31";
import { createMindEditor, createFightPanel, createLossReport, loadProgress, saveProgress } from "./mind-ui.js?v=31";

// The game has nested screens: the galactic regional map, the star map of any sector, and
// the solar system of any star (later: planet surfaces and station decks inside those). Flying over something you can
// go into shows the Enter button; the Leave button backs out one level.

// Star-map minimap covers MINIMAP_SPAN x MINIMAP_SPAN tiles around the ship, one pixel per
// MINIMAP_STEP tiles. It samples the noise directly, so it never loads chunks.
const MINIMAP_SPAN = 512;
const MINIMAP_STEP = 4;

const canvas = document.getElementById("view");
// alpha: false lets the browser skip blending the game canvas with the page behind it.
const ctx = canvas.getContext("2d", { alpha: false });
const minimap = document.getElementById("minimap");
const hud = document.getElementById("hud");
const log = document.getElementById("log");
const enterButton = document.getElementById("enter");
const leaveButton = document.getElementById("leave");

const shipyard = createShipyard(document.getElementById("shipyard"));
const mindEditor = createMindEditor(document.getElementById("mind"));
const lossReport = createLossReport(document.getElementById("report"));
const fightPanel = createFightPanel(document.getElementById("fight"), {
  think: () => followMind(),
  auto: () => chooseAuto(),
  act: (id) => fightTurn({ act: id, loop: 0 }),
  edit: () => openMind(),
});
const huskSprites = buildHuskSprites();
const fleetScreen = createFleetScreen(document.getElementById("fleet"), {
  jump: (ship) => { fleetScreen.close(); jumpTo(ship); },
  rename: (ship, name) => {
    state.fleet.rename(ship, name);
    if (ship.phase === "piloted") state.hero.name = ship.name;
    saveShips();
    render();
  },
  sendOut: (ship) => { state.fleet.sendOut(ship); fleetChanged(); },
  recall: (ship) => { state.fleet.recall(ship); fleetChanged(); },
  order: (station) => { station.armed = true; state.fleet.think(); fleetChanged(); },
  scan: (station, ship) => { state.fleet.scan(station, ship); fleetChanged(); },
  edited: () => fleetChanged(),
  wait: () => waitForNews(),
  closed: () => render(),
});
const layerWindow = createLayerWindow(document.getElementById("layers"), { toggle: (id) => toggleLayer(id), changed: () => render() });
const dockScreen = createDockScreen(document.getElementById("dock"), {
  trade: (good, n) => trade(good, n),
  charter: () => charter(),
  shipyard: () => { dockScreen.hide(); openShipyard(() => dock()); },
  stations: () => { dockScreen.hide(); openFleet("stations"); },
  closed: () => render(),
});
const panelOpen = () => dockScreen.isOpen || shipyard.isOpen || mindEditor.isOpen || lossReport.isOpen || fleetScreen.isOpen;

const state = {
  loadout: null, // hull + modules of the ship you're flying, see ships.js
  ship: null, // composed sprites for the loadout
  stats: null,
  seedText: "",
  galaxy: null, // the star map
  region: null, // the galactic regional map
  layer: "stars", // "region", "stars" or "system"
  regionPos: null, // where the ship was on the regional map
  map: null, // what's on screen: the RegionMap, the Galaxy, or a StarSystem
  system: null, // the open StarSystem, if any
  galaxyPos: null, // where the ship was on the star map before entering a system
  sprites: null,
  player: { x: 0, y: 0 },
  facing: 0, // ship sprite, 0 = north, clockwise in 45° steps
  twinkle: 0, // animation frame for background stars
  progress: loadProgress(), // shards, rules, husks destroyed; see mind-ui.js
  fleet: null, // all your ships, and the clock; see fleet.js
  hero: null, // the player's ship as a combat unit, see combat.js
  units: null, // the open system's ships
  wrecks: [], // the open system's wrecks: { id, x, y, shard }
  fight: null,
  auto: false, // the mind keeps flying by itself
  turn: 0,
  debug: false, // show technical numbers in the top bar
  zoom: 4, // screen pixels per sprite pixel
  showMinimap: true,
  layers: loadLayers(), // what the maps show on top, see layers.js
};

// The seed in the URL, or the galaxy you were last in, so your other ships are still there.
function seedFromUrl() {
  const params = new URLSearchParams(location.search);
  return params.get("seed") || loadFleet()?.seedText || randomSeed();
}
const randomSeed = () => Math.random().toString(36).slice(2, 8);

function newWorld(seedText) {
  state.seedText = seedText;
  const seed = hashString(seedText);
  state.galaxy = new Galaxy(seed);
  state.region = new RegionMap(seed);
  state.map = state.galaxy;
  state.layer = "stars";
  state.galaxyPos = null;
  state.system = null;
  closeSystemShips();
  // Shards carry over between galaxies, like the ship. What's been cleared doesn't.
  if (state.progress.seed !== seed) Object.assign(state.progress, { seed, cleared: {} });
  const { progress } = state;
  const saved = loadFleet();
  state.fleet = new Fleet(seed, { saved, flagship: defaultLoadout("scout"), cleared: () => progress.cleared, pool: progress.mind.shards });
  if (!state.fleet.pilot) {
    // The page was closed between losing a ship and waking up in the next one.
    const next = state.fleet.refuge(state.galaxy.spawn) ?? state.fleet.awaitBuild();
    if (!next) return newWorld(randomSeed());
    state.fleet.jump(next);
  }
  state.sprites = buildSprites(seed);
  const { x, y } = state.fleet.pilot;
  state.player = { x, y };
  takeHelm();
  state.turn = 0;
  // A run from before there were goals: what it has already done counts, but isn't paid for.
  if (state.fleet.time && !saved?.goals) checkGoals(state, false);
  const url = new URL(location.href);
  url.searchParams.set("seed", seedText);
  history.replaceState(null, "", url);
  minimapBase = null;
  saveShips();
  message(`${state.fleet.time ? "Back in the galaxy" : "A new galaxy takes shape"} (seed "${seedText}"). You are aboard ${state.loadout.name}. Fly onto a star and press Enter to visit it, or press Esc for the regional map.`);
  render();
}

// Adds a line to the log. Repeats of the last line become "... (x3)" instead of new lines.
let lastMessage = null;
let repeatCount = 1;
function message(text) {
  if (text === lastMessage && log.firstChild) {
    repeatCount++;
    log.firstChild.textContent = `${text} (x${repeatCount})`;
    return;
  }
  lastMessage = text;
  repeatCount = 1;
  const line = document.createElement("div");
  line.textContent = text;
  log.prepend(line);
  while (log.children.length > 6) log.lastChild.remove();
}

function describeStar(star) {
  const size = STAR_SIZES[star.sizeCode];
  return `${STAR_COLORS[star.color]} ${size ? size + " " : ""}star`;
}

// --- Entering and leaving -------------------------------------------------------------

// What Enter would do right now, or null: { label, run }.
function currentAction() {
  if (state.fight) return null;
  const wreck = wreckHere();
  if (wreck) return { label: "Salvage the wreck", run: () => salvage(wreck) };
  const t = state.map.terrainAt(state.player.x, state.player.y);
  const body = state.system?.bodyAt(state.player.x, state.player.y);
  if (body?.kind.enter === "land") return { label: `Land on ${body.name}`, run: () => message("Landing on planets comes later.") };
  if (body?.kind.enter === "dock") return { label: `Dock at ${body.name}`, run: dock };
  if (t.enter === "sector") {
    const { x, y } = state.player;
    return { label: `Enter sector ${x},${y}`, run: () => enterSector(x, y) };
  }
  if (t.enter === "system") {
    const star = state.galaxy.starAt(state.player.x, state.player.y);
    return { label: `Enter the ${star.name} system`, run: () => enterSystem(star) };
  }
  if (t.enter === "land") return { label: `Land on the ${t.name.toLowerCase()}`, run: () => message("Landing on planets comes later.") };
  return null;
}

// Docking patches up your ship and opens the station's market.
function dock() {
  stopMoving();
  held.clear();
  const { fleet, system, hero } = state;
  const worn = hero.hull < hero.maxHull || fleet.pilot.wear > 0;
  Object.assign(hero, { hull: hero.maxHull, shield: hero.maxShield, heat: 0 });
  fleet.pilot.wear = 0;
  saveShips();
  dockScreen.open(fleet, fleet.market(system.star), worn ? "The dock crew patches up your ship while you look around." : null);
  render();
}

// Buys n of a good at the station you're docked at, or sells if n is negative.
function trade(good, n) {
  const { fleet, system } = state, market = fleet.market(system.star), ship = fleet.pilot, { name } = GOODS[good];
  if (n > 0) message(`You buy ${n} ${name.toLowerCase()} for ${money(fleet.buy(ship, market, good, n))}.`);
  else {
    const { income, profit } = fleet.sell(ship, market, good, -n);
    message(`You sell ${-n} ${name.toLowerCase()} for ${money(income)}${profit < income ? `, ${profit < 0 ? `a loss of ${money(-profit)}` : `${money(profit)} profit`}` : ""}.`);
  }
  fleetChanged();
}

function charter() {
  const station = state.fleet.charter(state.system.star);
  if (!station) return;
  message(`${station.name} is yours now. It stores your home port's ship designs and can build from them.`);
  fleetChanged();
}

function enterSystem(star) {
  stopMoving();
  state.galaxyPos = { ...state.player };
  const chart = state.fleet.visit(star);
  star.nebula = nebulaAround(state.galaxy.seed, star.x, star.y);
  openSystem(new StarSystem(star));
  const bodies = state.system.bodies;
  const n = bodies.filter((b) => b.kind.enter === "land" && b.kind !== TERRAIN.MOON).length;
  const moons = bodies.filter((b) => b.kind === TERRAIN.MOON).length;
  const stations = bodies.filter((b) => b.kind === TERRAIN.STATION).length;
  const extras = [moons && `${moons} moon${moons === 1 ? "" : "s"}`, stations && `${stations} station${stations === 1 ? "" : "s"} (${MARKETS[state.fleet.factsOf(star).market].name.toLowerCase()})`].filter(Boolean);
  message(`You enter the ${star.name} system: a ${describeStar(star)} with ${n} planet${n === 1 ? "" : "s"}${extras.length ? ", " + extras.join(" and ") : ""}. ${star.nebula ? `It lies ${star.nebula.coverage > 0.6 ? "deep inside" : "at the edge of"} the ${TERRAIN_BY_ID[star.nebula.id].name.toLowerCase()}. ` : ""}${chart ? `You're the first to chart it, which earns ${money(chart)}. ` : ""}Hold Shift to cruise. Red dots on the minimap are husks.`);
  const tough = [...state.units.all].filter((u) => !oddsAgainst(u).won).length;
  if (tough) message(`Careful: ${tough === state.units.all.size ? "the husks here" : `${tough} of the husks here`} would beat you as you are. Stay out of the red squares around them.`);
  reachGoals();
  render();
}

function openSystem(system) {
  state.system = system;
  state.layer = "system";
  state.map = system;
  state.player = { ...system.spawn };
  state.facing = 2; // face the star
  state.overBody = null;
  bodySprites.clear();
  minimapBase = null;
  placeShips();
}

// Esc: back out one level. System -> star map -> regional map.
function leave() {
  if (state.fight) return message("You can't leave with a husk on you. Destroy it, or get more than 13 tiles away.");
  stopMoving();
  if (state.layer === "system") {
    message(`You leave the ${state.system.name} system for the star map.`);
    openStars(state.galaxyPos);
  } else if (state.layer === "stars") {
    // Go up to the sector containing the ship, and remember where it was on the star map.
    state.galaxyPos = { ...state.player };
    const rx = Math.floor(state.player.x / SECTOR), ry = Math.floor(state.player.y / SECTOR);
    state.player = { x: rx, y: ry };
    state.map = state.region;
    state.layer = "region";
    message(`You pull back to the regional map: sector ${rx},${ry}, ${describeRegion(state.galaxy.seed, rx, ry).toLowerCase()}. Brighter sectors hold more stars.`);
  } else return;
  minimapBase = null;
  render();
}

function openStars(at) {
  state.player = { x: at.x, y: at.y };
  state.map = state.galaxy;
  state.system = null;
  state.layer = "stars";
  closeSystemShips();
  bodySprites.clear();
  minimapBase = null;
}

// Where you come out on the star map when you drop into a sector.
function sectorEntry(rx, ry) {
  const back = state.galaxyPos;
  // Coming back into the sector you left from puts you where you were.
  if (back && Math.floor(back.x / SECTOR) === rx && Math.floor(back.y / SECTOR) === ry) return back;
  return state.galaxy.arrivalPoint(rx * SECTOR + SECTOR / 2, ry * SECTOR + SECTOR / 2);
}

// Enter on the regional map: drop into that sector of the star map.
function enterSector(rx, ry) {
  stopMoving();
  openStars(sectorEntry(rx, ry));
  const pct = Math.round(densityAt(state.galaxy.seed, rx + 0.5, ry + 0.5) * 100);
  message(`You enter sector ${rx},${ry} (${describeRegion(state.galaxy.seed, rx, ry).toLowerCase()}, star density ${pct}%).`);
  render();
}

function updateButtons() {
  const action = currentAction();
  enterButton.hidden = !action;
  if (action) enterButton.textContent = `${action.label} (Enter)`;
  leaveButton.hidden = state.layer === "region" || !!state.fight;
  leaveButton.textContent = state.system ? `Leave ${state.system.name} (Esc)` : "Regional map (Esc)";
}

enterButton.addEventListener("click", () => currentAction()?.run());
leaveButton.addEventListener("click", leave);

// --- Movement -----------------------------------------------------------------------

// Returns true if the player moved. `quiet` skips the "blocked" message. Doesn't redraw.
function tryMove(dx, dy, quiet = false) {
  if (dx === 0 && dy === 0) return false;
  state.facing = facingFor(dx, dy);
  const nx = state.player.x + dx;
  const ny = state.player.y + dy;
  const t = state.map.terrainAt(nx, ny);
  if (state.units?.at(nx, ny)) return false;
  if (!t.walkable) {
    if (!quiet) {
      if (t === TERRAIN.STAR) message("Your hull alarms blare. Flying into a star would be fatal.");
      else if (t === TERRAIN.SYSTEM_EDGE) message(`This is the edge of the ${state.system.name} system. Press Esc to return to the star map.`);
      else if (t === TERRAIN.ASTEROID) mine(nx, ny);
      else message(`An ${t.name.toLowerCase()} blocks your way.`);
    }
    return false;
  }
  const before = state.map.terrainAt(state.player.x, state.player.y);
  state.player.x = nx;
  state.player.y = ny;
  state.turn++;
  passTime(TICKS[state.layer]);
  mend();
  announce(before, t);
  lookForHusks();
  return true;
}

const ROCK_TICKS = 5, ROCK_YIELD = 2;

// Flying into an asteroid chips it apart for ore, or for ice in the sparse outer belts.
function mine(x, y) {
  const { fleet, system } = state, ship = fleet.pilot, n = Math.min(ROCK_YIELD, fleet.room(ship));
  if (!n) return message("An asteroid blocks your way, and your hold is too full to mine it.");
  const good = system.belts.find((b) => Math.abs(Math.hypot(x + 0.5, y + 0.5) - b.r) <= b.w)?.sparse ? "ice" : "ore";
  ship.cargo[good] = (ship.cargo[good] ?? 0) + n;
  system.setTerrain(x, y, TERRAIN.DUST);
  passTime(ROCK_TICKS);
  message(`You break up the asteroid for ${n} ${good}. Hold ${heldCargo(ship.cargo)} of ${fleet.hold(ship)}.`);
}

// Messages for flying over something new.
function announce(before, t) {
  if (state.system) {
    const body = state.system.bodyAt(state.player.x, state.player.y);
    if (body !== state.overBody) {
      state.overBody = body;
      if (body?.kind.enter === "land") message(`You're in orbit around ${body.name}, a ${body.kind.name.toLowerCase()}${body.ring ? " with rings" : ""}.`);
      else if (body?.kind.enter === "dock") message(`You're alongside ${body.name}.`);
    }
    const here = wreckHere();
    if (here) return message("A husk's wreck drifts here. Press Enter to salvage it.");
    if (body) return;
  }
  if (t === before) return;
  if (t === TERRAIN.STAR_ICON) {
    const star = state.galaxy.starAt(state.player.x, state.player.y);
    const surveyed = state.fleet.known[`${star.x},${star.y}`] === 2 ? ` Surveyed: ${state.fleet.describe(star)}.` : "";
    message(`You reach ${star.name}, a ${describeStar(star)}.${surveyed} Press Enter to enter its system.`);
  } else if (t !== TERRAIN.SPACE && !t.enter && t.name !== before.name) message(`You fly into ${t.name.toLowerCase()}.`);
}

// One step in a direction, or several with Shift held (how many depends on the ship's
// thrust per tonne, see ships.js). Diagonal steps slide along a wall when the diagonal
// itself is blocked.
function step(dx, dy) {
  if (panelOpen()) return;
  if (state.fight) return fightTurn({ act: "move", dir: [dx, dy], loop: 0 });
  const n = state.cruise ? state.stats.cruise : 1;
  for (let i = 0; i < n; i++) {
    const quiet = i > 0;
    let moved;
    if (dx !== 0 && dy !== 0) moved = tryMove(dx, dy, true) || tryMove(dx, 0, true) || tryMove(0, dy, true) || tryMove(dx, dy, quiet);
    else moved = tryMove(dx, dy, quiet);
    // Stop cruising when something interesting is underfoot.
    if (!moved || state.fight || wreckHere() || state.map.terrainAt(state.player.x, state.player.y).enter) break;
  }
  render();
}

// --- Husks, wrecks and fights ---------------------------------------------------------

// Everything that depends on which ship you're flying: its sprites, stats and combat unit.
function takeHelm() {
  const { loadout, hull } = state.fleet.pilot;
  state.loadout = loadout;
  state.ship = spritesOf(loadout);
  state.stats = shipStats(loadout);
  state.hero = heroUnit(loadout, state.progress.mind, state.player);
  state.hero.hull = hull;
}

// Writes where your ship is, and its hull, back to the fleet.
function stowShip() {
  const { fleet, layer, player, hero } = state, ship = fleet.pilot;
  if (!ship) return;
  const { x, y } = layer === "system" ? state.galaxyPos : layer === "stars" ? player : sectorEntry(player.x, player.y);
  Object.assign(ship, { x, y, at: layer === "system" ? { ...player } : null, hull: Math.ceil(hero.hull) });
}

function saveShips() {
  stowShip();
  saveFleet(state.fleet, state.seedText);
}

// Takes the controls of another ship. The one you leave carries on by itself.
function jumpTo(ship) {
  const { fleet } = state;
  if (state.fight) return message("You can't jump out in the middle of a fight.");
  if (!fleet.canJump(ship)) return;
  stowShip();
  wakeAboard(ship, { dock: nearStation() });
}

// Close enough to a station for the ship to dock itself. Generous, because arriving at a
// docked ship can put you a little way off to keep clear of husks.
const DOCK_RANGE = 15;
const nearStation = () => !!state.system?.bodies.some((b) => b.kind === TERRAIN.STATION && Math.hypot(b.cx - state.player.x, b.cy - state.player.y) <= DOCK_RANGE);

function wakeAboard(ship, options) {
  stopMoving();
  held.clear();
  const { fleet } = state, at = fleet.position(ship, true);
  // Work out where it is inside a system before you take over, because that ends its survey.
  const star = ship.phase === "travel" ? null : fleet.starAt(at);
  if (star) star.nebula = nebulaAround(fleet.seed, star.x, star.y);
  const system = star && new StarSystem(star);
  const inside = system && explorerInSystem(ship, system);
  fleet.jump(ship, options);
  takeHelm();
  if (system) {
    state.galaxyPos = at;
    openSystem(system);
    state.player = freeTile(inside);
  } else openStars(at);
  fleetChanged();
  message(`You are aboard ${ship.name}, ${system ? `in the ${star.name} system` : "out on the star map"}. Hull ${ship.hull} of ${ship.maxHull}.`);
  render();
}

// The nearest tile in the open system that a ship can sit on without waking a husk, so you
// never arrive in the middle of a fight.
function freeTile(p) {
  const { system, units } = state, x0 = Math.round(p.x), y0 = Math.round(p.y);
  const quiet = (x, y) => {
    let ok = true;
    units.near(x, y, WAKE_RANGE, (u) => { if (distance(u, { x, y }) <= WAKE_RANGE) ok = false; });
    return ok;
  };
  for (let r = 0; r < 100; r++) {
    for (let y = y0 - r; y <= y0 + r; y++) {
      for (let x = x0 - r; x <= x0 + r; x += Math.abs(y - y0) === r ? 1 : 2 * r) if (units.free(x, y) && quiet(x, y)) return { x, y };
    }
  }
  return { ...system.spawn };
}

// Out of a fight the ship slowly recovers as it flies.
function mend() {
  const h = state.hero;
  h.hull = Math.min(h.maxHull, h.hull + h.maxHull * 0.04);
  h.shield = Math.min(h.maxShield, h.shield + h.maxShield * 0.1);
  h.heat = Math.max(0, h.heat - COOLING);
  h.overheated = false;
}

const clearedHere = () => (state.progress.cleared[state.system.seed] ??= {});

// Shards owned, plus those waiting in wrecks anywhere in this galaxy.
function shardsFound() {
  const found = { ...state.progress.mind.shards };
  for (const system of Object.values(state.progress.cleared)) for (const w of Object.values(system)) if (w) found[w[2]]++;
  return found;
}

function placeShips() {
  closeSystemShips();
  const { system } = state;
  state.units = new Units((x, y) => system.terrainAt(x, y).walkable);
  const cleared = clearedHere();
  for (const p of huskPosts(system)) {
    if (p.id in cleared) {
      const w = cleared[p.id];
      if (w) state.wrecks.push({ id: p.id, x: w[0], y: w[1], shard: w[2] });
    } else state.units.add({ ...newHusk(p.id, p), id: p.id });
  }
}

const huskSeed = (id) => (state.system.seed + id * 7919) >>> 0;
const husksDestroyed = () => Object.values(state.progress.cleared).reduce((n, system) => n + Object.keys(system).length, 0);
const dangerHere = () => dangerAt(state.system.star.x, state.system.star.y);
// They're at their weakest until you've destroyed a few in this galaxy.
function newHusk(id, pos) {
  const { tier, depth } = dangerHere();
  return huskUnit(TIER_HULLS[tier - 1], huskMind(shardsFound(), huskSeed(id)), Math.min(depth * 3, husksDestroyed() / 4), { x: pos.x, y: pos.y });
}

function closeSystemShips() {
  setAuto(false);
  state.fight = null;
  state.units = null;
  state.wrecks = [];
  state.shots = [];
  lossReport.close();
  document.body.classList.remove("fighting");
}

const wreckHere = () => state.wrecks.find((w) => w.x === state.player.x && w.y === state.player.y);

// After each step in a system: has a husk noticed us?
function lookForHusks() {
  if (!state.units || state.fight) return;
  const { hero, units, player } = state;
  let noticed = [];
  units.near(player.x, player.y, WAKE_RANGE, (u) => { if (distance(u, player) <= WAKE_RANGE) noticed.push(u); });
  if (!noticed.length) return;
  // The same ones that Fight wakes: the nearest, and any that are very close.
  noticed = noticed.sort((a, b) => distance(a, player) - distance(b, player)).filter((u, i) => i === 0 || distance(u, player) <= BUSY_RANGE);
  stopMoving();
  held.clear();
  // A sleeping husk settles on its mind now, for the shards you have.
  for (const u of noticed) {
    const { seen, mind } = u;
    Object.assign(u, newHusk(u.id, u));
    if (u.mind === mind) u.seen = seen; // on another try you still know what you learned
  }
  Object.assign(hero, { x: player.x, y: player.y, facing: state.facing, program: state.progress.mind });
  hero.hull = Math.ceil(hero.hull);
  hero.shield = Math.floor(hero.shield);
  units.add(hero);
  state.fight = new Fight(units, hero);
  state.warned = false;
  state.fightAt = performance.now();
  const auto = !state.progress.handFly && oddsNow().won;
  state.fightStatus = auto ? "Your rules take over. Press P to stop them, or move to fly by hand." : "Press Space to follow your mind for a turn, P to let it fight, or act by hand.";
  if (auto) setAuto(true);
  document.body.classList.add("fighting");
  message(`${noticed.length > 1 ? `${noticed.length} husks wake: drones` : "A husk wakes: a drone"} still running on a dead machine's shards.`);
}

// Space: let the mind take the turn. If no rule applies the ship closes in.
function followMind() {
  const { fight } = state;
  if (fight && !panelOpen()) fightTurn(fight.next() ?? INSTINCT);
}

// Turning auto on or off in a fight also decides how the next ones start.
function chooseAuto() {
  state.progress.handFly = state.auto;
  saveProgress(state.progress);
  setAuto(!state.auto);
}

// A key or tap meant for flying, just as a husk wakes, shouldn't cost you a turn.
const justWoke = () => state.fight && performance.now() - state.fightAt < 600;

let autoTimer = null;
function setAuto(on) {
  clearInterval(autoTimer);
  state.auto = on && !!state.fight;
  if (state.auto) {
    autoTimer = setInterval(followMind, 450);
  }
  render();
}

function describeTurn(e) {
  const mine = e.unit === state.hero;
  const name = mine ? "You" : "The husk";
  const { decision: d, result: r } = e;
  if (r.shutdown) return mine ? "Your ship is shut down and cooling." : "The husk is shut down and cooling.";
  if (!d) return `${name} drift${mine ? "" : "s"}.`;
  const by = !mine || d.rule === undefined ? "" : d.rule === null ? "No rule applies: " : `${lineName(d.rule)}: `;
  const verb = { fire: "fire", approach: "close in", retreat: "pull back", vent: "vent heat", brace: "brace", move: "move" }[d.act];
  const did = mine ? verb : { fire: "fires", approach: "closes in", retreat: "pulls back", vent: "vents heat", brace: "braces" }[d.act];
  const text = `${by}${name.toLowerCase()} ${did}${r.times > 1 ? ` x${r.times}` : ""}${r.dealt ? ` for ${r.dealt}` : ""}${r.ok ? "" : ` (${r.why})`}${r.overheated ? " and overheat" + (mine ? "" : "s") : ""}.`;
  return text[0].toUpperCase() + text.slice(1);
}

// How the open fight would end if you followed the mind from here.
const sleepersNear = (p) => {
  const out = [];
  state.units.near(p.x, p.y, WAKE_RANGE * 2, (u) => { if (u !== state.hero && !state.fight?.foes.includes(u)) out.push(u); });
  return out;
};
const oddsNow = () => state.fight && !state.fight.over ? forecast(state.hero, state.fight.foes, state.units.walkable, sleepersNear(state.hero)) : null;

// How a fight with a sleeping husk would go if you flew straight at it: { won, hull }. Kept on the
// husk until something changes.
function oddsAgainst(u) {
  const { hero, progress, player } = state, { rules, otherwise } = progress.mind;
  const key = `${player.x},${player.y}|${state.units.all.size}|${Math.ceil(hero.hull)}|${Math.floor(hero.shield)}|${hero.heat}|${hero.maxHull}|${u.maxHull}|${u.mind}|${JSON.stringify([rules, otherwise, hero.weapons])}`;
  if (u.odds?.key !== key) u.odds = { key, ...forecastAsleep({ ...hero, ...player, hull: Math.ceil(hero.hull), shield: Math.floor(hero.shield), program: progress.mind }, u, state.units.walkable, sleepersNear(u)) };
  return u.odds;
}

function fightTurn(decision) {
  const { fight, hero } = state;
  if (!fight || panelOpen()) return;
  // Taking over by hand stops auto.
  if (decision && decision.rule === undefined && state.auto) setAuto(false);
  const byHand = decision && decision.rule === undefined, winning = byHand && oddsNow().won;
  const foesBefore = [...fight.foes];
  const events = fight.turn(hero.overheated ? null : decision);
  state.turn++;
  passTime(TICKS.system);
  state.player = { x: hero.x, y: hero.y };
  state.facing = hero.facing;
  state.fightStatus = events.map(describeTurn).join(" ");
  const now = performance.now();
  state.shots = events.filter((e) => e.decision?.act === "fire" && !e.result.shutdown && e.result.times)
    .map((e) => ({ from: { x: e.unit.x, y: e.unit.y }, to: { x: e.foe.x, y: e.foe.y }, dealt: e.result.dealt, mine: e.unit === hero, at: now }));
  for (const u of foesBefore) if (u.hull <= 0) wreckHusk(u);
  if (winning && !fight.over && !oddsNow().won) state.fightStatus += " That turned a winning fight into a losing one.";
  // Auto hands back the controls once while there's still time to get away.
  if (state.auto && !fight.over && !state.warned && hero.hull < hero.maxHull * 0.6 && !oddsNow().won) {
    state.warned = true;
    setAuto(false);
    state.fightStatus += " Auto stopped, because you're losing.";
  }
  if (fight.over === "lost") loseShip();
  else if (fight.over) endFight();
  render();
}

// Sleeping husks change with what you've found and destroyed, so the forecasts keep up.
function settleHusks() {
  for (const u of state.units.all) if (u !== state.hero && !state.fight?.foes.includes(u)) Object.assign(u, newHusk(u.id, u));
}

function wreckHusk(u) {
  const { progress } = state;
  const shard = shardFrom(u.mind, shardsFound(), huskSeed(u.id));
  clearedHere()[u.id] = [u.x, u.y, shard];
  state.wrecks.push({ id: u.id, x: u.x, y: u.y, shard });
  progress.kills++;
  settleHusks();
  state.fleet.stats.tier = Math.max(state.fleet.stats.tier ?? 0, dangerHere().tier);
  saveProgress(progress);
  message("The husk breaks apart. A shard still glows in its wreck. Fly onto it to salvage it.");
}

function endFight() {
  const { fight, hero, units } = state;
  if (fight.over === "escaped") message("You outrun the husk. It drifts back to sleep.");
  if (fight.over !== "lost" && hero.hull < hero.maxHull * 0.7) message("Your ship is damaged. It mends as you fly or wait (.), or dock to fix it at once.");
  units.remove(hero);
  // Husks that lost track of you recover while they sleep.
  for (const u of units.all) if (u.hull < u.maxHull || u.heat || u.overheated) Object.assign(u, newHusk(u.id, u));
  state.fight = null;
  setAuto(false);
  document.body.classList.remove("fighting");
}

// Your ship is destroyed for good. You wake up in the nearest one you have left, or the run ends.
function loseShip() {
  const { fight, fleet, progress } = state;
  stowShip();
  endFight();
  const { name, x, y } = fleet.pilot;
  fleet.losePilot();
  const next = fleet.refuge({ x, y }) ?? fleet.awaitBuild();
  const count = (n, one, many) => `${n} ${n === 1 ? one : many}`;
  const surveyed = Object.values(fleet.known).filter((k) => k === 2).length;
  const husks = husksDestroyed();
  fleetChanged();
  lossReport.open(fight.history, {
    name, next: next?.name,
    summary: `It lasted ${count(Math.floor(fleet.time / DAY), "day", "days")}, with ${count(surveyed, "star", "stars")} surveyed and ${count(husks, "husk", "husks")} destroyed. You keep your shards and rules for the next galaxy.`,
  }, {
    edit: () => openMind(),
    done: () => {
      lossReport.close();
      if (next) wakeAboard(next);
      else newWorld(randomSeed());
    },
  });
}

const RELICS = [2, 4, 8, 16]; // in a wreck, by danger tier

function salvage(wreck) {
  stopMoving();
  held.clear();
  state.wrecks = state.wrecks.filter((w) => w !== wreck);
  clearedHere()[wreck.id] = null;
  const { mind } = state.progress;
  mind.shards[wreck.shard]++;
  saveProgress(state.progress);
  const s = SHARDS[wreck.shard], { fleet } = state, ship = fleet.pilot;
  const found = RELICS[dangerHere().tier - 1], took = Math.min(found, fleet.room(ship));
  if (took) ship.cargo.relics = (ship.cargo.relics ?? 0) + took;
  const relics = `${took ? `${took} relics to sell` : "no room for relics"}${took && took < found ? ` (${found - took} more didn't fit)` : ""}`;
  message(`You salvage ${s.a}: ${s.word}, and ${relics}. All your ships and stations can use the shard.`);
  fleetChanged();
  openMind(`You salvaged ${s.a}. ${s.word}: ${s.gives[0].toLowerCase()}${s.gives.slice(1)}`);
  render();
}

function openMind(note = null) {
  if (shipyard.isOpen || mindEditor.isOpen) return;
  setAuto(false);
  stopMoving();
  held.clear();
  mindEditor.open(state.progress.mind, (mind) => {
    // "Start over" also forgets how tough husks had become.
    if (mind.shards.if + mind.shards.else + mind.shards.loop < shardTotal()) {
      state.progress.kills = 0;
      state.fleet.strip();
      fleetChanged();
    }
    state.progress.mind = mind;
    state.hero.program = mind;
    reachGoals();
    saveProgress(state.progress);
    render();
  }, { message: note, closed: render });
}
const shardTotal = () => Object.values(state.progress.mind.shards).reduce((a, b) => a + b, 0);
document.getElementById("open-mind").addEventListener("click", (e) => { e.currentTarget.blur(); openMind(); });

// --- The fleet and the clock --------------------------------------------------------------

const EXPLORER_COLOR = "#5affd0";
const shipSprites = new WeakMap(); // loadout -> its sprites
function spritesOf(loadout) {
  if (!shipSprites.has(loadout)) shipSprites.set(loadout, composeShip(loadout));
  return shipSprites.get(loadout);
}

function fleetChanged() {
  saveShips();
  tellNews();
  reachGoals();
  fleetScreen.refresh();
  dockScreen.refresh();
  render();
}

// Pays for the goals you've just met.
function reachGoals() {
  for (const g of checkGoals(state)) message(`Goal met: ${g.text.split(". ")[0]}. You earn ${money(g.reward)}.`);
}

function passTime(ticks) {
  state.fleet.advance(ticks);
  if (state.fleet.reports.length) fleetChanged();
}

// News from other ships goes in the log. A long wait can bring a lot of it, so keep the last few.
function tellNews() {
  const reports = state.fleet.takeReports();
  if (reports.length > 3) message(`${reports.length - 3} more reports are in the fleet screen (G).`);
  for (const r of reports.slice(-3)) message(r.text);
}

function waitHere() {
  if (state.fight) return message("No time to wait with a husk on you.");
  state.turn++;
  mend();
  passTime(state.system ? TICKS.system : DAY);
  render();
}

// Lets time pass until another ship reports something, or your jump recharges.
const NEWS_WAIT = 60 * DAY;
function waitForNews() {
  const { fleet } = state;
  if (state.fight) return;
  const before = fleet.time;
  fleet.think();
  // Everyday sales don't count as news, unless that's all there is for a while.
  const quiet = () => !fleet.reports.some((r) => !r.trade) && !(fleet.reports.length && fleet.time - before > NEWS_WAIT);
  while (quiet() && fleet.nextEvent() !== null) fleet.advance(Math.max(0, fleet.nextEvent() - fleet.time));
  // The same recovery as waiting a day at a time. 25 days is enough to mend everything.
  for (let d = Math.min(50, Math.floor((fleet.time - before) / DAY)); d > 0; d--) mend();
  fleetChanged();
}

function openFleet(tab = "ships") {
  if (state.fight) return message("Not in the middle of a fight.");
  if (panelOpen()) return;
  stopMoving();
  held.clear();
  stowShip();
  fleetScreen.open(state.fleet, () => state.progress.mind.shards, tab);
}
document.getElementById("open-fleet").addEventListener("click", (e) => { e.currentTarget.blur(); openFleet(); });

// Where one of your other ships is inside a system, or null if it's elsewhere: { x, y, facing }.
// A surveying ship makes its rounds of the planets.
function explorerInSystem(ship, system = state.system) {
  const { fleet } = state, { star } = system;
  if (ship.x !== star.x || ship.y !== star.y || ["travel", "piloted"].includes(ship.phase)) return null;
  if (ship.at) return { ...ship.at, facing: 2 };
  const { spawn } = system;
  if (ship.phase !== "survey") {
    const dock = (fleet.canRefit(ship) || ship.phase === "market") && system.bodies.find((b) => b.kind === TERRAIN.STATION);
    return dock ? { x: dock.cx - 0.5, y: dock.cy - dock.r - 1, facing: 0 } : { x: spawn.x + 2, y: spawn.y - 3, facing: 2 };
  }
  const stops = [spawn, ...system.bodies.filter((b) => b.kind.enter === "land" && !b.parent).map((b) => ({ x: b.cx, y: b.cy - b.r - 2 })), spawn];
  const t = ((fleet.time - ship.start) / (ship.end - ship.start)) * (stops.length - 1);
  const i = Math.min(stops.length - 2, Math.floor(t)), a = stops[i], b = stops[i + 1];
  return { x: a.x + (b.x - a.x) * (t - i), y: a.y + (b.y - a.y) * (t - i), facing: headingOf(b.x - a.x, b.y - a.y) };
}
const headingOf = (dx, dy) => (Math.round(Math.atan2(dx, -dy) / (Math.PI / 4)) + 8) % 8;

// On the star map: a ring round each star you know (with a square for a station and a red dot
// for husks, once surveyed).
function drawKnownStars(camX, camY, cols, rows, tile, offX, offY) {
  const { fleet } = state;
  const cx = (x) => offX + (x - camX + 0.5) * tile, cy = (y) => offY + (y - camY + 0.5) * tile;
  const px = Math.max(1, state.zoom / 2);
  ctx.lineWidth = px;
  for (let gy = Math.floor(camY / STAR_CELL); gy <= Math.floor((camY + rows) / STAR_CELL); gy++) {
    for (let gx = Math.floor(camX / STAR_CELL); gx <= Math.floor((camX + cols) / STAR_CELL); gx++) {
      const s = starInCell(fleet.seed, gx, gy);
      const known = s && fleet.known[`${s.x},${s.y}`];
      if (!known) continue;
      ctx.strokeStyle = known === 2 ? "rgba(90, 255, 208, 0.55)" : "rgba(160, 170, 200, 0.4)";
      ctx.beginPath();
      ctx.arc(cx(s.x), cy(s.y), tile * 0.85, 0, Math.PI * 2);
      ctx.stroke();
      if (known !== 2) continue;
      const d = Math.max(3, tile * 0.28);
      if (fleet.factsOf(s).stations) {
        ctx.fillStyle = "#d8dde6";
        ctx.fillRect(cx(s.x) + tile * 0.75, cy(s.y) - tile * 0.85, d, d);
      }
      if (fleet.husksAt(s).length) {
        ctx.fillStyle = "#ff4040";
        ctx.fillRect(cx(s.x) + tile * 0.75, cy(s.y) + tile * 0.55, d, d);
      }
    }
  }
}

// The "Markets" layer: what each station you know makes, over its star. The squares have the
// colours of the goods. The names only fit when zoomed in.
function drawMarketsLayer(camX, camY, cols, rows, tile, offX, offY) {
  ctx.save();
  ctx.font = "12px ui-monospace, Menlo, Consolas, monospace";
  ctx.textBaseline = "middle";
  ctx.textAlign = "left";
  const up = state.layers.ships ? 32 : 12; // clear of the ships' names
  for (const m of state.fleet.findPorts()) {
    if (m.x < camX || m.y < camY || m.x > camX + cols || m.y > camY + rows) continue;
    const { makes, name } = MARKETS[m.kind];
    const text = state.zoom > 2 ? `${name}: ${makes.join(", ")}` : "";
    const w = makes.length * 12 + (text ? ctx.measureText(text).width + 4 : 0);
    let x = offX + (m.x - camX + 0.5) * tile - w / 2;
    const y = offY + (m.y - camY - 0.5) * tile - up;
    ctx.fillStyle = "rgba(10, 10, 16, 0.75)";
    ctx.fillRect(x - 4, y - 9, w + 8, 18);
    for (const g of makes) {
      ctx.fillStyle = GOODS[g].color;
      ctx.fillRect(x, y - 4, 8, 8);
      x += 12;
    }
    ctx.fillStyle = "#e8e2d0";
    ctx.fillText(text, x + 2, y);
  }
  ctx.restore();
}

// --- Map layers -----------------------------------------------------------------------

function toggleLayer(id) {
  state.layers[id] = !state.layers[id];
  saveLayers(state.layers);
  if (id === "stars" && !state.system) minimapBase = null; // stars are baked into it
  render();
}

// A star-map spot in the tiles of the map that's open.
const onOpenMap = (p) => (state.layer === "region" ? { x: (p.x + 0.5) / SECTOR - 0.5, y: (p.y + 0.5) / SECTOR - 0.5 } : { x: p.x, y: p.y });

// Your other ships, on the map that's open: { ship, x, y, to } in its tiles. On the regional
// map x and y are fractions of a sector. `to` is where a ship under way is heading.
function shipsOnMap() {
  const { fleet } = state;
  const here = onOpenMap;
  return fleet.ships.filter((s) => s.phase !== "piloted")
    .map((ship) => ({ ship, ...here(fleet.position(ship)), to: ship.phase === "travel" ? here(ship.to) : null }));
}

const MAP_COVERS = ["hud", "minimap", "layers", "open-layers", "log", "actions", "help"].map((id) => document.getElementById(id));
// Does a box around (x, y) touch any of these panels?
const covered = (covers, x, y, halfW, halfH) =>
  covers.some((c) => c.width && x + halfW > c.left && x - halfW < c.right && y + halfH > c.top && y - halfH < c.bottom);

// How far away a ship out of view still gets an arrow: sectors on the regional map, tiles on the
// star map. Ships further off only show on the minimap.
const SHIP_ARROW_RANGE = { region: 30, stars: 60 };

// The "Your ships" layer: each ship with its name and course, and an arrow at the edge of the
// screen for ships not too far beyond it. Ships in the same spot share one marker.
function drawShipsLayer(camX, camY, tile, offX, offY) {
  const region = state.layer === "region";
  const cx = (x) => offX + (x - camX + 0.5) * tile, cy = (y) => offY + (y - camY + 0.5) * tile;
  ctx.save();
  ctx.lineWidth = Math.max(1, state.zoom / 2);
  ctx.font = "12px ui-monospace, Menlo, Consolas, monospace";
  // The panels lying over the map. A ship behind one counts as off screen.
  const covers = MAP_COVERS.filter((e) => !e.hidden).map((e) => e.getBoundingClientRect());
  const spots = new Map();
  for (const s of shipsOnMap()) {
    const x = Math.round(s.x), y = Math.round(s.y), k = `${x},${y}`;
    if (!spots.has(k)) spots.set(k, { x, y, ships: [] });
    spots.get(k).ships.push(s);
    if (!s.to) continue;
    ctx.strokeStyle = "rgba(90, 255, 208, 0.35)";
    ctx.setLineDash([tile * 0.3, tile * 0.3]);
    ctx.beginPath();
    ctx.moveTo(cx(s.x), cy(s.y));
    ctx.lineTo(cx(s.to.x), cy(s.to.y));
    ctx.stroke();
    ctx.setLineDash([]);
  }
  for (const { x, y, ships } of spots.values()) {
    const sx = cx(x), sy = cy(y);
    if (sx < 0 || sy < 0 || sx > canvas.width || sy > canvas.height || covered(covers, sx, sy, 4, 4)) {
      if (stepsTo(x, y) <= SHIP_ARROW_RANGE[state.layer]) drawEdgeArrow(sx, sy, x, y, ships.map((s) => s.ship.name), covers);
      continue;
    }
    if (region) {
      // Outline the sector. The ships themselves go in the label, clear of the one you fly.
      ctx.strokeStyle = EXPLORER_COLOR;
      ctx.strokeRect(sx - tile / 2, sy - tile / 2, tile, tile);
      ships.forEach((s, i) => shipLabel(s.ship, sx, sy - tile / 2 - 14 - i * 20, true));
      continue;
    }
    ships.forEach((s, i) => {
      const sprites = spritesOf(s.ship.loadout), w = (sprites.size * state.zoom) / SHIP_DETAIL;
      // Parked ships sit beside their star.
      const px = cx(s.x) - (s.to ? 0 : 1.4 * tile), py = cy(s.y);
      ctx.drawImage(sprites.facings[s.to ? headingOf(s.to.x - s.x, s.to.y - s.y) : 2], px - w / 2, py - w / 2, w, w);
      shipLabel(s.ship, px, py - w / 2 - 12 - i * 16);
    });
  }
  ctx.restore();
}

// A ship's name centred on a point, with a little picture of it if `icon`.
function shipLabel(ship, x, y, icon = false) {
  const size = 16, w = ctx.measureText(ship.name).width + (icon ? size + 4 : 0);
  const left = x - w / 2;
  ctx.fillStyle = "rgba(10, 10, 16, 0.75)";
  ctx.fillRect(left - 4, y - 9, w + 8, 18);
  if (icon) ctx.drawImage(spritesOf(ship.loadout).facings[2], left, y - size / 2, size, size);
  ctx.fillStyle = EXPLORER_COLOR;
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  ctx.fillText(ship.name, left + (icon ? size + 4 : 0), y);
}

let arrows = []; // the space taken by this frame's arrows, so they don't cover each other

// Moves it takes you to reach a spot on the open map.
const stepsTo = (x, y) => Math.max(Math.abs(x - state.player.x), Math.abs(y - state.player.y));

// Points from the middle of the screen at a spot (sx, sy) out of sight, with the names of the
// ships or stations there and how many steps away it is. Sits as far out as it can without being covered.
function drawEdgeArrow(sx, sy, x, y, names, covers, color = EXPLORER_COLOR) {
  const mx = canvas.width / 2, my = canvas.height / 2, dx = sx - mx, dy = sy - my;
  const n = stepsTo(x, y);
  const unit = state.layer === "region" ? "sector" : "tile";
  const text = `${names.join(", ")}, ${n} ${unit}${n === 1 ? "" : "s"}`;
  const w = ctx.measureText(text).width, side = dy < 0 ? 24 : -24;
  let t = Math.min(1, Math.max(40, mx - w / 2 - 12) / Math.abs(dx || 1e-9), (my - 40) / Math.abs(dy || 1e-9));
  const avoid = [...covers, ...arrows];
  while (t * Math.hypot(dx, dy) > 60 && covered(avoid, mx + dx * t, my + dy * t + side / 2, w / 2 + 6, 26)) t *= 0.95;
  const ax = mx + dx * t, ay = my + dy * t;
  arrows.push({ width: w, left: ax - w / 2 - 6, right: ax + w / 2 + 6, top: ay + side / 2 - 24, bottom: ay + side / 2 + 24 });
  ctx.save();
  ctx.translate(ax, ay);
  ctx.rotate(Math.atan2(dy, dx));
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(12, 0);
  ctx.lineTo(-6, -8);
  ctx.lineTo(-6, 8);
  ctx.fill();
  ctx.restore();
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  const ty = ay + side;
  ctx.fillStyle = "rgba(10, 10, 16, 0.75)";
  ctx.fillRect(ax - w / 2 - 4, ty - 9, w + 8, 18);
  ctx.fillStyle = color;
  ctx.fillText(text, ax, ty);
}

// The "Your stations" layer: a square around each one's star or sector, with its name below.
const STATION_COLOR = "#ffd84a";
function drawStationsLayer(camX, camY, tile, offX, offY) {
  ctx.save();
  ctx.font = "12px ui-monospace, Menlo, Consolas, monospace";
  const covers = MAP_COVERS.filter((e) => !e.hidden).map((e) => e.getBoundingClientRect());
  const spots = new Map();
  for (const s of state.fleet.stations) {
    const p = onOpenMap(s), x = Math.round(p.x), y = Math.round(p.y), k = `${x},${y}`;
    if (!spots.has(k)) spots.set(k, { x, y, names: [] });
    spots.get(k).names.push(s.name);
  }
  for (const { x, y, names } of spots.values()) {
    const sx = offX + (x - camX + 0.5) * tile, sy = offY + (y - camY + 0.5) * tile;
    if (sx < 0 || sy < 0 || sx > canvas.width || sy > canvas.height || covered(covers, sx, sy, 4, 4)) {
      drawEdgeArrow(sx, sy, x, y, names, covers, STATION_COLOR);
      continue;
    }
    const r = tile * (state.layer === "region" ? 0.4 : 1.3);
    ctx.strokeStyle = STATION_COLOR;
    ctx.lineWidth = Math.max(1, state.zoom / 2);
    ctx.strokeRect(sx - r, sy - r, r * 2, r * 2);
    names.forEach((name, i) => {
      const w = ctx.measureText(name).width, ty = sy + r + 14 + i * 18;
      ctx.fillStyle = "rgba(10, 10, 16, 0.75)";
      ctx.fillRect(sx - w / 2 - 4, ty - 9, w + 8, 18);
      ctx.fillStyle = STATION_COLOR;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(name, sx, ty);
    });
  }
  ctx.restore();
}

const SHOT_MS = 380;

// The square a sleeping husk will notice you in, and how the fight would go.
function drawReach(u, x, y, tile) {
  const odds = oddsAgainst(u), share = odds.hull / state.hero.maxHull;
  const [color, text] = !odds.won ? ["#ff5a4a", "your rules lose"] : share < 0.4 ? ["#ffb040", "close fight"] : ["#7fe08a", "your rules win"];
  const r = (WAKE_RANGE + 0.5) * tile;
  ctx.save();
  ctx.strokeStyle = color;
  ctx.globalAlpha = 0.45;
  ctx.lineWidth = Math.max(1, state.zoom / 3);
  ctx.setLineDash([tile * 0.3, tile * 0.5]);
  ctx.strokeRect(x - r, y - r, r * 2, r * 2);
  ctx.globalAlpha = 1;
  if (state.zoom > 2) {
    ctx.font = "12px ui-monospace, Menlo, Consolas, monospace";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    const w = ctx.measureText(text).width;
    ctx.fillStyle = "rgba(10, 10, 16, 0.75)";
    ctx.fillRect(x - w / 2 - 4, y + tile * 0.7, w + 8, 18);
    ctx.fillStyle = color;
    ctx.fillText(text, x, y + tile * 0.7 + 9);
  }
  ctx.restore();
}

// Husks, wrecks and shots, drawn over the map. Only what's on screen is looked up.
function drawShips(camX, camY, cols, rows, tile, offX, offY) {
  const cx = (x) => offX + (x - camX + 0.5) * tile, cy = (y) => offY + (y - camY + 0.5) * tile;
  const put = (img, x, y) => {
    const w = (img.width * state.zoom) / SHIP_DETAIL, h = (img.height * state.zoom) / SHIP_DETAIL;
    ctx.drawImage(img, cx(x) - w / 2, cy(y) - h / 2, w, h);
  };
  for (const w of state.wrecks) if (w.x >= camX && w.x < camX + cols && w.y >= camY && w.y < camY + rows) put(huskSprites.wreck[w.shard], w.x, w.y);
  const { fight } = state;
  for (const s of state.fleet.ships) {
    const at = explorerInSystem(s);
    if (at) put(spritesOf(s.loadout).facings[at.facing], at.x, at.y);
  }
  state.units.near(camX + cols / 2, camY + rows / 2, Math.max(cols, rows) / 2 + WAKE_RANGE, (u) => {
    if (u === state.hero) return;
    const awake = fight?.foes.includes(u);
    put(awake && !u.overheated ? huskSprites.husk : huskSprites.dark, u.x, u.y);
    if (!awake) drawReach(u, cx(u.x), cy(u.y), tile);
    if (awake) {
      const w = tile * 0.9;
      ctx.fillStyle = "#05060c";
      ctx.fillRect(cx(u.x) - w / 2, cy(u.y) - tile * 0.62, w, Math.max(2, state.zoom));
      ctx.fillStyle = "#ff5a4a";
      ctx.fillRect(cx(u.x) - w / 2, cy(u.y) - tile * 0.62, (w * u.hull) / u.maxHull, Math.max(2, state.zoom));
    }
  });
  const now = performance.now();
  state.shots = state.shots.filter((s) => now - s.at < SHOT_MS);
  for (const s of state.shots) {
    ctx.globalAlpha = 1 - (now - s.at) / SHOT_MS;
    ctx.strokeStyle = s.mine ? "#8fe0ff" : "#ff5a4a";
    ctx.lineWidth = Math.max(1, state.zoom / 2);
    ctx.beginPath();
    ctx.moveTo(cx(s.from.x), cy(s.from.y));
    ctx.lineTo(cx(s.to.x), cy(s.to.y));
    ctx.stroke();
    if (s.dealt) {
      ctx.fillStyle = "#ffffff";
      ctx.font = `bold ${Math.max(12, tile * 0.5)}px ui-monospace, Menlo, Consolas, monospace`;
      ctx.textAlign = "center";
      ctx.fillText(`-${s.dealt}`, cx(s.to.x), cy(s.to.y) - tile * 0.75);
    }
    ctx.globalAlpha = 1;
  }
  if (state.shots.length) render(); // keep fading
}

// --- Drawing ------------------------------------------------------------------------

function resize() {
  canvas.width = window.innerWidth;
  canvas.height = window.innerHeight;
  render();
}

const BORDER_COLORS = ["255, 224, 102", "255, 106, 61", "143, 196, 255", "220, 228, 240"];

// Rendering is batched: render() asks for a redraw, and the browser runs draw() once before
// its next paint however many times render() was called in between.
let renderQueued = false;
function render() {
  if (renderQueued) return;
  renderQueued = true;
  requestAnimationFrame(flushRender);
}
function flushRender() {
  if (!renderQueued) return;
  renderQueued = false;
  draw();
}

// Each loaded chunk is painted once into its own small canvas (8 px per tile), and frames
// are drawn from those: a few dozen drawImage calls per frame instead of one or two per
// tile. The canvas lives on the chunk object, so it goes away with the chunk; canvases for
// chunks that scrolled off screen are dropped sooner (see pruneChunkCanvases).
const CHUNK_PX = CHUNK_SIZE * SPRITE_SIZE;

// Pixels of an 8x8 sprite canvas as 32-bit RGBA words, read once and cached.
const spritePixels = new WeakMap();
function pixelsOf(sprite) {
  let px = spritePixels.get(sprite);
  if (!px) {
    px = new Uint32Array(sprite.getContext("2d").getImageData(0, 0, SPRITE_SIZE, SPRITE_SIZE).data.buffer);
    spritePixels.set(sprite, px);
  }
  return px;
}

// Copies an 8x8 sprite into a chunk's pixel buffer, skipping transparent pixels.
function blit(out, sprite, x0, y0) {
  const px = pixelsOf(sprite);
  for (let y = 0; y < SPRITE_SIZE; y++) {
    const row = (y0 + y) * CHUNK_PX + x0;
    for (let x = 0; x < SPRITE_SIZE; x++) {
      const p = px[y * SPRITE_SIZE + x];
      if (p >>> 24) out[row + x] = p;
    }
  }
}

function chunkCanvas(map, cx, cy) {
  const chunk = map.getChunk(cx, cy);
  if (chunk.canvas) return chunk;
  // Build the chunk's pixels in a plain array and upload them in one go: much faster than
  // a thousand small drawImage calls.
  const c = document.createElement("canvas");
  c.width = c.height = CHUNK_PX;
  const g = c.getContext("2d");
  const img = g.createImageData(CHUNK_PX, CHUNK_PX);
  const out = new Uint32Array(img.data.buffer);
  const { sprites } = state;
  const twinkles = [];
  for (let i = 0; i < chunk.tiles.length; i++) {
    const x = (i % CHUNK_SIZE) * SPRITE_SIZE, y = Math.floor(i / CHUNK_SIZE) * SPRITE_SIZE;
    const behind = chunk.behind.get(i);
    if (behind) blit(out, sprites.terrain[behind[0]][behind[1]], x, y);
    const id = chunk.tiles[i], v = chunk.variant[i];
    blit(out, sprites.terrain[id][v], x, y);
    // Remember which tiles have a background star, so twinkling only touches those.
    if (id === TERRAIN.SPACE.id && v >= 12) twinkles.push(i);
  }
  g.putImageData(img, 0, 0);
  chunk.canvas = c;
  chunk.twinkles = twinkles;
  return chunk;
}

function pruneChunkCanvases(map, c0x, c0y, c1x, c1y) {
  for (const [k, chunk] of map.chunks) {
    if (!chunk.canvas) continue;
    const comma = k.indexOf(",");
    const cx = +k.slice(0, comma), cy = +k.slice(comma + 1);
    if (cx < c0x - 1 || cx > c1x + 1 || cy < c0y - 1 || cy > c1y + 1) chunk.canvas = chunk.twinkles = null;
  }
}

// How many tiles to slide the view so the fight panel doesn't cover the fight: the panel is
// on the right, or along the bottom on a phone (see style.css).
function viewShift() {
  if (!state.fight) return { x: 0, y: 0 };
  const tile = SPRITE_SIZE * state.zoom;
  return canvas.width > 640 ? { x: Math.round(190 / tile), y: 0 } : { x: 0, y: Math.round((canvas.height * 0.25) / tile) };
}

let lastUnload = null;
let lastDrawnMap = null;

function draw() {
  if (!state.map) return;
  ctx.imageSmoothingEnabled = false;
  const tile = SPRITE_SIZE * state.zoom;
  const cols = Math.ceil(canvas.width / tile) + 1;
  const rows = Math.ceil(canvas.height / tile) + 1;
  // Camera keeps the player centred (off to one side of the panel during a fight).
  const shift = viewShift();
  const camX = state.player.x - Math.floor(cols / 2) + shift.x;
  const camY = state.player.y - Math.floor(rows / 2) + shift.y;
  const offX = Math.floor((canvas.width - cols * tile) / 2);
  const offY = Math.floor((canvas.height - rows * tile) / 2);

  ctx.fillStyle = "#0b0b10";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  const { map, sprites } = state;
  const c0x = Math.floor(camX / CHUNK_SIZE), c1x = Math.floor((camX + cols - 1) / CHUNK_SIZE);
  const c0y = Math.floor(camY / CHUNK_SIZE), c1y = Math.floor((camY + rows - 1) / CHUNK_SIZE);
  const chunkPx = CHUNK_SIZE * tile;
  for (let cy = c0y; cy <= c1y; cy++) {
    for (let cx = c0x; cx <= c1x; cx++) {
      const chunk = chunkCanvas(map, cx, cy);
      const x = offX + (cx * CHUNK_SIZE - camX) * tile;
      const y = offY + (cy * CHUNK_SIZE - camY) * tile;
      ctx.drawImage(chunk.canvas, x, y, chunkPx, chunkPx);
      // Background stars occasionally dim for a beat, a few at a time. Not worth drawing
      // when zoomed far out, where a star is a single screen pixel.
      if (state.zoom > 2) for (const i of chunk.twinkles) {
        const lx = i % CHUNK_SIZE, ly = Math.floor(i / CHUNK_SIZE);
        const wx = cx * CHUNK_SIZE + lx, wy = cy * CHUNK_SIZE + ly;
        if (((wx * 7 + wy * 13 + state.twinkle) & 7) !== 0) continue;
        ctx.drawImage(sprites.twinkle[chunk.variant[i]], x + lx * tile, y + ly * tile, tile, tile);
      }
    }
  }
  pruneChunkCanvases(map, c0x, c0y, c1x, c1y);
  // Switching screens: drop the painted chunks of the screen we just left.
  if (lastDrawnMap && lastDrawnMap !== map) for (const chunk of lastDrawnMap.chunks.values()) chunk.canvas = chunk.twinkles = null;
  lastDrawnMap = map;
  // Before the markers, which keep clear of the window.
  layerWindow.update(state.layers, !state.system);
  layersButton.hidden = !!state.system || layerWindow.isOpen;
  if (state.layer === "stars") drawKnownStars(camX, camY, cols, rows, tile, offX, offY);
  // With the stars switched off they only fade, so you can still see what you're flying to.
  if (!state.system && !state.layers.stars) {
    ctx.fillStyle = "rgba(5, 6, 12, 0.7)";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
  }
  arrows = [];
  if (!state.system && state.layers.stations) drawStationsLayer(camX, camY, tile, offX, offY);
  if (state.layer === "stars" && state.layers.markets) drawMarketsLayer(camX, camY, cols, rows, tile, offX, offY);
  if (!state.system && state.layers.ships) drawShipsLayer(camX, camY, tile, offX, offY);
  if (state.system) {
    drawSystemBorder(camX, camY, tile, offX, offY);
    drawBodies(camX, camY, cols, rows, tile, offX, offY);
    drawShips(camX, camY, cols, rows, tile, offX, offY);
  }

  const px = offX + (state.player.x - camX) * tile;
  const py = offY + (state.player.y - camY) * tile;
  // Ships are drawn at SHIP_DETAIL times the world's pixel density (the largest hull is one
  // tile long), centred on the ship's tile. Below zoom 4 the sprite is shrunk, so smooth it.
  const shipPx = (state.ship.size * state.zoom) / SHIP_DETAIL;
  ctx.imageSmoothingEnabled = state.zoom < SHIP_DETAIL;
  if (state.fleet.pilot) ctx.drawImage(state.ship.facings[state.facing], px + tile / 2 - shipPx / 2, py + tile / 2 - shipPx / 2, shipPx, shipPx);
  ctx.imageSmoothingEnabled = false;

  // Keep the chunks on screen plus a one-chunk margin; forget everything else. Only worth
  // checking when the ship enters a new chunk or the zoom changes.
  const keepRadius = Math.ceil(Math.max(cols, rows) / 2 / CHUNK_SIZE) + 1;
  const unloadKey = `${Math.floor(state.player.x / CHUNK_SIZE)},${Math.floor(state.player.y / CHUNK_SIZE)},${keepRadius},${state.layer}`;
  if (unloadKey !== lastUnload) {
    lastUnload = unloadKey;
    map.unloadFar(state.player.x, state.player.y, keepRadius);
  }
  updateHud(map);
  updateButtons();
  updateFightPanel();
  drawMinimapMarker();
}

// The top bar: what you have, where you are, what to do next, and what your ships are up to.
function updateHud(map) {
  const { fleet, hero, player, system, loadout, galaxy } = state;
  const rx = state.layer === "region" ? player.x : Math.floor(player.x / SECTOR), ry = state.layer === "region" ? player.y : Math.floor(player.y / SECTOR);
  const body = system?.bodyAt(player.x, player.y), here = map.terrainAt(player.x, player.y);
  const hereName = body ? body.name : here === TERRAIN.STAR_ICON ? galaxy.starAt(player.x, player.y).name : here === TERRAIN.REGION ? "" : here.name;
  const spot = system ? system.star : state.layer === "region" ? { x: (rx + 0.5) * SECTOR, y: (ry + 0.5) * SECTOR } : player;
  const { tier } = dangerAt(spot.x, spot.y), ship = fleet.pilot;
  const where = system ? `${system.name} system` : `${state.layer === "region" ? "Regional map, sector" : "Star map, sector"} ${rx},${ry}`;
  const others = fleet.ships.filter((s) => s !== ship), goal = nextGoal(fleet);
  const lines = [
    [`Day ${Math.floor(fleet.time / DAY)}`, money(fleet.credits), ship && `Hold ${heldCargo(ship.cargo)}/${fleet.hold(ship)}`, `Hull ${Math.ceil(hero.hull)}/${hero.maxHull}`,
      `${loadout.name} (${HULLS[loadout.hull].name})`, state.cruise && `CRUISE x${state.stats.cruise}`],
    [where, hereName, `${TIER_NAMES[tier - 1]}, danger ${tier} of 4`, `Build ${BUILD}`],
    goal && [`Next: ${goal.text} (${money(goal.reward)})`],
    others.length && [...others.slice(0, 3).map((s) => `${s.name}: ${fleetScreen.status(fleet, s)}`), others.length > 3 && `and ${others.length - 3} more (G)`],
  ];
  if (state.debug) {
    // Rough image memory: painted chunks plus big body sprites (4 bytes per pixel).
    let px = 0, painted = 0;
    for (const c of map.chunks.values()) if (c.canvas) { painted++; px += CHUNK_PX * CHUNK_PX; }
    for (const sp of bodySprites.values()) px += sp.canvas.width * sp.canvas.height;
    lines.push([`Seed ${state.seedText}`, `Pos ${player.x},${player.y}`, `Star density ${Math.round(densityAt(galaxy.seed, rx + 0.5, ry + 0.5) * 100)}%`],
      [`Chunks ${map.chunks.size}, ${painted} painted`, `Body sprites ${bodySprites.size}`, `Images ${((px * 4) / 1048576).toFixed(1)} MB`, `Stars cached ${fleet.facts.size}`]);
  }
  const text = lines.filter(Boolean).map((l) => l.filter(Boolean).join("   ")).join("\n");
  if (text !== hudText) hud.textContent = hudText = text;
}
let hudText = "";

// The panel is rebuilt only when something in the fight changed, not on every frame.
let fightPanelKey = null;
function updateFightPanel() {
  const { fight, auto, hero } = state;
  const shown = fight && !lossReport.isOpen ? fight : null;
  const k = shown ? [state.turn, fight.foes.length, fight.history.length, auto, state.fightStatus, hero.hull, JSON.stringify(hero.program)].join("|") : null;
  if (k === fightPanelKey) return;
  fightPanelKey = k;
  fightPanel.update(shown, auto, state.fightStatus, shown ? oddsNow() : null);
}

// Inside a system: faint orbit lines, a glow from the star, and a dashed ring at the edge.
function drawSystemBorder(camX, camY, tile, offX, offY) {
  const s = state.system;
  const sx = (x) => offX + (x - camX) * tile;
  const sy = (y) => offY + (y - camY) * tile;
  const rgb = BORDER_COLORS[s.star.color];
  ctx.save();
  ctx.lineWidth = Math.max(1, state.zoom / 2);
  for (const o of s.orbits) {
    ctx.strokeStyle = o.moon ? "rgba(160, 170, 200, 0.12)" : "rgba(160, 170, 200, 0.18)";
    ctx.beginPath();
    ctx.arc(sx(o.cx), sy(o.cy), o.r * tile, 0, Math.PI * 2);
    ctx.stroke();
  }
  // The star's light, fading out over the inner system.
  const starR = s.bodies[0].r * tile;
  const glow = ctx.createRadialGradient(sx(0), sy(0), starR * 0.8, sx(0), sy(0), starR * 4);
  glow.addColorStop(0, `rgba(${rgb}, 0.3)`);
  glow.addColorStop(1, `rgba(${rgb}, 0)`);
  ctx.fillStyle = glow;
  ctx.fillRect(sx(0) - starR * 4, sy(0) - starR * 4, starR * 8, starR * 8);
  ctx.strokeStyle = `rgba(${rgb}, 0.6)`;
  ctx.lineWidth = state.zoom;
  ctx.setLineDash([tile * 0.6, tile * 0.6]);
  ctx.beginPath();
  ctx.arc(sx(0), sy(0), s.radius * tile, 0, Math.PI * 2);
  ctx.stroke();
  ctx.restore();
}

// Body sprites are painted on demand and cached; ones far off screen are dropped again so
// memory only holds what's around the ship.
const bodySprites = new Map(); // body id -> { canvas, half }
const SPRITE_KEEP_MARGIN = 40; // tiles past the screen edge before a sprite is dropped

const idleQueue = new Set();
const requestIdle = window.requestIdleCallback || ((fn) => setTimeout(() => fn({ timeRemaining: () => 8 }), 30));
function paintWhenIdle(body) {
  if (idleQueue.has(body)) return;
  idleQueue.add(body);
  const system = state.system;
  requestIdle(() => {
    idleQueue.delete(body);
    // Skip if we've left the system or it got painted for a visible frame meanwhile.
    if (state.system !== system || bodySprites.has(body.id)) return;
    bodySprites.set(body.id, paintBody(body, system));
  });
}

function drawBodies(camX, camY, cols, rows, tile, offX, offY) {
  for (const b of state.system.bodies) {
    const visible = b.cx + b.drawR >= camX && b.cx - b.drawR <= camX + cols && b.cy + b.drawR >= camY && b.cy - b.drawR <= camY + rows;
    const near = b.cx + b.drawR >= camX - SPRITE_KEEP_MARGIN && b.cx - b.drawR <= camX + cols + SPRITE_KEEP_MARGIN &&
      b.cy + b.drawR >= camY - SPRITE_KEEP_MARGIN && b.cy - b.drawR <= camY + rows + SPRITE_KEEP_MARGIN;
    if (!near) { bodySprites.delete(b.id); continue; }
    let sprite = bodySprites.get(b.id);
    if (!visible) {
      // Coming up soon: paint it while the browser is idle, so it's ready when it scrolls in.
      if (!sprite) paintWhenIdle(b);
      continue;
    }
    if (!sprite) {
      sprite = paintBody(b, state.system);
      bodySprites.set(b.id, sprite);
    }
    const x = offX + (b.cx - sprite.half - camX) * tile;
    const y = offY + (b.cy - sprite.half - camY) * tile;
    ctx.drawImage(sprite.canvas, Math.round(x), Math.round(y), sprite.canvas.width * state.zoom, sprite.canvas.height * state.zoom);
  }
}

// --- Minimap ------------------------------------------------------------------------
// On the star map: nebulas plus a dot per star, redrawn around the ship whenever it flies
// a quarter of the way to the edge. In a system: the whole system, drawn once.
let minimapBase = null;
let minimapView = null; // { x0, y0, step, ring? } mapping tiles to minimap pixels

const MINIMAP_COLORS = {
  [TERRAIN.SPACE.id]: [6, 7, 14],
  [TERRAIN.SYSTEM_EDGE.id]: [2, 2, 5],
  [TERRAIN.NEBULA_RED.id]: [70, 20, 50],
  [TERRAIN.NEBULA_BLUE.id]: [20, 50, 90],
  [TERRAIN.DUST.id]: [40, 36, 32],
  [TERRAIN.ASTEROID.id]: [110, 98, 86],
  [TERRAIN.PLANET_ROCK.id]: [196, 154, 108],
  [TERRAIN.PLANET_ICE.id]: [184, 224, 240],
  [TERRAIN.PLANET_LAVA.id]: [255, 122, 26],
  [TERRAIN.GAS_GIANT.id]: [200, 146, 90],
  [TERRAIN.STATION.id]: [184, 192, 204],
  [TERRAIN.MOON.id]: [140, 140, 150],
};
const MINIMAP_STAR_COLORS = [[255, 224, 102], [255, 106, 61], [143, 196, 255], [240, 240, 255]];

function drawMinimap() {
  const size = 128;
  minimap.width = minimap.height = size;
  const img = minimap.getContext("2d").createImageData(size, size);
  const put = (px, py, [r, g, b]) => {
    if (px < 0 || py < 0 || px >= size || py >= size) return;
    img.data.set([r, g, b, 255], (py * size + px) * 4);
  };
  const dot = (px, py, d, c) => {
    for (let j = 0; j < d; j++) for (let i = 0; i < d; i++) put(px + i - (d >> 1), py + j - (d >> 1), c);
  };

  if (state.system) {
    // The whole system, drawn as a little diagram: orbits, belts, bodies.
    const s = state.system;
    const span = s.radius * 2 + 8;
    const step = span / size;
    minimapView = { x0: -span / 2, y0: -span / 2, step, ring: { x: 0, y: 0, r: s.radius } };
    for (let py = 0; py < size; py++) {
      for (let px = 0; px < size; px++) {
        // Show the system's nebula gas, if it has any.
        const [id] = s.star.nebula ? s.spaceTile(Math.floor(-span / 2 + px * step), Math.floor(-span / 2 + py * step)) : [0];
        put(px, py, id === TERRAIN.NEBULA_RED.id ? [40, 12, 30] : id === TERRAIN.NEBULA_BLUE.id ? [12, 30, 56] : [4, 5, 10]);
      }
    }
    minimapBase = img;
    return;
  } else if (state.layer === "region") {
    // The whole galaxy, one pixel per region tile area.
    const span = GALAXY_RADIUS * 2.6;
    const step = span / size;
    minimapView = { x0: -span / 2, y0: -span / 2, step };
    for (let py = 0; py < size; py++) {
      for (let px = 0; px < size; px++) {
        const d = Math.pow(densityAt(state.galaxy.seed, -span / 2 + (px + 0.5) * step, -span / 2 + (py + 0.5) * step), 0.6);
        put(px, py, [10 + 230 * d, 12 + 210 * d, 24 + 180 * d]);
      }
    }
  } else {
    const { galaxy, player } = state;
    const step = MINIMAP_STEP;
    minimapView = { x0: player.x - MINIMAP_SPAN / 2, y0: player.y - MINIMAP_SPAN / 2, step, center: { ...player } };
    for (let py = 0; py < size; py++) {
      for (let px = 0; px < size; px++) {
        const id = generateTile(galaxy.seed, minimapView.x0 + px * step, minimapView.y0 + py * step)[0];
        put(px, py, MINIMAP_COLORS[id] ?? MINIMAP_COLORS[TERRAIN.SPACE.id]);
      }
    }
    minimapBase = img;
    if (!state.layers.stars) return;
    const { x0, y0 } = minimapView;
    for (let cy = Math.floor(y0 / STAR_CELL); cy <= Math.floor((y0 + MINIMAP_SPAN) / STAR_CELL); cy++) {
      for (let cx = Math.floor(x0 / STAR_CELL); cx <= Math.floor((x0 + MINIMAP_SPAN) / STAR_CELL); cx++) {
        const s = starInCell(galaxy.seed, cx, cy);
        if (s) dot(Math.floor((s.x - x0) / step), Math.floor((s.y - y0) / step), s.sizeCode === 2 ? 2 : 1, MINIMAP_STAR_COLORS[s.color]);
      }
    }
  }
  minimapBase = img;
}

function drawSystemMinimap(mctx, x0, y0, step, ring) {
  const s = state.system;
  const mx = (x) => (x - x0) / step;
  const my = (y) => (y - y0) / step;
  mctx.lineWidth = 1;
  for (const o of s.orbits) {
    if (o.moon) continue;
    mctx.strokeStyle = "rgba(160, 170, 200, 0.25)";
    mctx.beginPath();
    mctx.arc(mx(o.cx), my(o.cy), o.r / step, 0, Math.PI * 2);
    mctx.stroke();
  }
  for (const b of s.belts) {
    mctx.strokeStyle = b.sparse ? "rgba(140, 150, 170, 0.25)" : "rgba(150, 130, 110, 0.4)";
    mctx.lineWidth = Math.max(1, (b.w * 2) / step);
    mctx.beginPath();
    mctx.arc(mx(0), my(0), b.r / step, 0, Math.PI * 2);
    mctx.stroke();
  }
  mctx.strokeStyle = `rgba(${BORDER_COLORS[s.star.color]}, 0.6)`;
  mctx.lineWidth = 1;
  mctx.beginPath();
  mctx.arc(mx(ring.x), my(ring.y), ring.r / step, 0, Math.PI * 2);
  mctx.stroke();
  for (const b of s.bodies) {
    const c = b.kind === TERRAIN.STAR ? MINIMAP_STAR_COLORS[s.star.color] : MINIMAP_COLORS[b.kind.id];
    const d = Math.max(b.kind === TERRAIN.MOON ? 1 : 2, (b.r * 2) / step);
    mctx.fillStyle = `rgb(${c[0]}, ${c[1]}, ${c[2]})`;
    mctx.fillRect(Math.round(mx(b.cx) - d / 2), Math.round(my(b.cy) - d / 2), Math.ceil(d), Math.ceil(d));
  }
}

function drawMinimapMarker() {
  minimap.hidden = !state.showMinimap;
  if (!state.showMinimap) return;
  const { player } = state;
  const far = MINIMAP_SPAN / 4;
  const stale = !state.system && minimapView?.center &&
    (Math.abs(player.x - minimapView.center.x) > far || Math.abs(player.y - minimapView.center.y) > far);
  if (!minimapBase || stale) {
    drawMinimap();
    // Bake the background (and the system diagram) into a canvas once; frames then only
    // copy it and draw the ship's marker.
    const base = document.createElement("canvas");
    base.width = minimapBase.width;
    base.height = minimapBase.height;
    const bctx = base.getContext("2d");
    bctx.putImageData(minimapBase, 0, 0);
    if (!state.system && !state.layers.stars) {
      // Leave a faint galaxy or nebulas to find your way by.
      bctx.fillStyle = "rgba(0, 0, 0, 0.7)";
      bctx.fillRect(0, 0, base.width, base.height);
    }
    if (minimapView.ring) drawSystemMinimap(bctx, minimapView.x0, minimapView.y0, minimapView.step, minimapView.ring);
    minimapBase = base;
  }
  const mctx = minimap.getContext("2d");
  mctx.drawImage(minimapBase, 0, 0);
  const { x0, y0, step } = minimapView;
  if (state.units) {
    // Better sensors pick up husks and wrecks from further away.
    // A survey shows them all.
    const { x: sx, y: sy } = state.system.star;
    const reach = state.fleet.known[`${sx},${sy}`] === 2 ? Infinity : 60 + state.stats.sensors * 4;
    const mark = (x, y, color) => {
      if (Math.hypot(x - player.x, y - player.y) > reach) return;
      mctx.fillStyle = color;
      mctx.fillRect(Math.floor((x + 0.5 - x0) / step) - 1, Math.floor((y + 0.5 - y0) / step) - 1, 2, 2);
    };
    for (const u of state.units.all) if (u !== state.hero) mark(u.x, u.y, "#ff4040");
    for (const w of state.wrecks) mark(w.x, w.y, SHARD_COLORS[w.shard]);
    for (const s of state.fleet.ships) {
      const at = explorerInSystem(s);
      if (!at) continue;
      mctx.fillStyle = EXPLORER_COLOR; // always shown: it's your ship
      mctx.fillRect(Math.floor((at.x - x0) / step) - 1, Math.floor((at.y - y0) / step) - 1, 3, 3);
    }
  } else {
    // Different sizes, so a ship docked at a station shows inside its square, and the white
    // marker for the ship you fly shows inside both.
    const box = (p, half) => [Math.floor((p.x + 0.5 - x0) / step) - half, Math.floor((p.y + 0.5 - y0) / step) - half, half * 2 + 1, half * 2 + 1];
    if (state.layers.stations) for (const p of state.fleet.stations.map(onOpenMap)) {
      mctx.fillStyle = "#000";
      mctx.fillRect(...box(p, 6));
      mctx.fillStyle = STATION_COLOR;
      mctx.fillRect(...box(p, 5));
      mctx.fillStyle = "#000";
      mctx.fillRect(...box(p, 3));
    }
    if (state.layers.ships) for (const p of shipsOnMap()) {
      mctx.fillStyle = "#000";
      mctx.fillRect(...box(p, 4));
      mctx.fillStyle = EXPLORER_COLOR;
      mctx.fillRect(...box(p, 3));
    }
  }
  const mx = Math.floor((player.x + 0.5 - x0) / step);
  const my = Math.floor((player.y + 0.5 - y0) / step);
  // White with a dark edge, so it stands apart from your other ships.
  mctx.fillStyle = "#000";
  mctx.fillRect(mx - 2, my - 2, 5, 5);
  mctx.fillStyle = "#fff";
  mctx.fillRect(mx - 1, my - 1, 3, 3);
}

// --- Input --------------------------------------------------------------------------

const KEYS = {
  ArrowUp: [0, -1], ArrowDown: [0, 1], ArrowLeft: [-1, 0], ArrowRight: [1, 0],
  w: [0, -1], s: [0, 1], a: [-1, 0], d: [1, 0],
  k: [0, -1], j: [0, 1], h: [-1, 0], l: [1, 0], y: [-1, -1], u: [1, -1], b: [-1, 1], n: [1, 1],
  Numpad8: [0, -1], Numpad2: [0, 1], Numpad4: [-1, 0], Numpad6: [1, 0],
  Numpad7: [-1, -1], Numpad9: [1, -1], Numpad1: [-1, 1], Numpad3: [1, 1],
};

// Held-key movement. We track which direction keys are down ourselves (ignoring the
// OS key repeat) and combine them, so holding Right then also Up walks diagonally
// without a pause.
const MOVE_DELAY = 200; // ms before a held key starts repeating
const MOVE_REPEAT = 110; // ms between steps while held
const held = new Map(); // key id -> [dx, dy]
let moveTimer = null;

function heldDirection() {
  let dx = 0, dy = 0;
  for (const [x, y] of held.values()) { dx += x; dy += y; }
  return [Math.sign(dx), Math.sign(dy)];
}

function moveTick() {
  const [dx, dy] = heldDirection();
  if (dx === 0 && dy === 0) return stopMoving();
  step(dx, dy);
  if (!state.fight) moveTimer = setTimeout(moveTick, MOVE_REPEAT);
}

function stopMoving() {
  clearTimeout(moveTimer);
  moveTimer = null;
}

function keyId(e) {
  return e.code.startsWith("Numpad") ? e.code : e.key.length === 1 ? e.key.toLowerCase() : e.key;
}

window.addEventListener("keydown", (e) => {
  if (shipyard.isOpen) return;
  if (mindEditor.isOpen) {
    if (e.key === "Escape") { e.preventDefault(); mindEditor.close(); }
    return;
  }
  if (lossReport.isOpen) return lossReport.key(e);
  if (fleetScreen.isOpen) {
    if (e.key === "Escape" || e.key === "g") { e.preventDefault(); fleetScreen.close(); }
    return;
  }
  if (dockScreen.isOpen) {
    if (e.key === "Escape" || e.key === "Enter") { e.preventDefault(); if (e.key === "Escape" || e.target === document.body) dockScreen.close(); }
    else if (e.key === "f") { dockScreen.hide(); openShipyard(() => dock()); }
    return;
  }
  state.cruise = e.shiftKey;
  const id = keyId(e);
  const dir = KEYS[id];
  if (dir && !(e.ctrlKey || e.metaKey || e.altKey)) {
    e.preventDefault();
    // In a fight every key press is one turn, so holding a key can't throw turns away.
    if (state.fight) { if (!e.repeat && !justWoke()) step(...dir); return; }
    if (e.repeat || held.has(id)) return;
    held.set(id, dir);
    if (moveTimer === null) {
      // First key: step now, then start repeating after a short delay.
      step(...heldDirection());
      if (!state.fight) moveTimer = setTimeout(moveTick, MOVE_DELAY);
    }
    // Extra keys while already moving just change the direction of the next step.
    return;
  }
  if (state.fight) {
    const act = Object.keys(ACTIONS)[Number(e.key) - 1];
    if (e.key === " ") { e.preventDefault(); if (!e.repeat) followMind(); return; }
    if (e.key === "p") return chooseAuto();
    if (act) { if (!e.repeat) fightTurn({ act, loop: 0 }); return; }
  }
  const layer = !state.system && LAYERS[Number(e.key) - 1];
  if (layer) { if (!e.repeat) toggleLayer(layer.id); }
  else if (e.key === "+" || e.key === "=") { state.zoom = Math.min(10, state.zoom + 1); render(); }
  else if (e.key === "-") { state.zoom = Math.max(1, state.zoom - 1); render(); }
  else if (e.key === "m") { state.showMinimap = !state.showMinimap; render(); }
  else if (e.key === "`") { state.debug = !state.debug; render(); }
  else if (e.key === "R") abandonRun();
  else if (e.key === "f") openShipyard();
  else if (e.key === "t") openMind();
  else if (e.key === "v") { if (!state.system) layerWindow.toggle(); }
  else if (e.key === "g") openFleet();
  else if (e.key === "." || e.code === "Numpad5") waitHere();
  else if (e.key === "Enter" || e.key === "e") { e.preventDefault(); currentAction()?.run(); }
  else if (e.key === "Escape" || e.key === "Backspace") { e.preventDefault(); leave(); }
});

window.addEventListener("keyup", (e) => {
  state.cruise = e.shiftKey;
  held.delete(keyId(e));
  if (held.size === 0) stopMoving();
});

window.addEventListener("blur", () => { held.clear(); stopMoving(); state.cruise = false; });

// Touch / click: step toward where you tapped. The direction is picked by angle in eight
// equal 45° slices, so a click goes diagonal only when it's within 22.5° of a diagonal;
// anything closer to straight across or up/down moves straight. Clicks on the ship itself
// do nothing.
canvas.addEventListener("pointerdown", (e) => {
  if (justWoke()) return;
  const r = canvas.getBoundingClientRect();
  const t = ((SPRITE_SIZE * state.zoom) / 2) * (r.width / canvas.width);
  const shift = viewShift();
  const dx = e.clientX - (r.left + r.width / 2) + shift.x * 2 * t;
  const dy = e.clientY - (r.top + r.height / 2) + shift.y * 2 * t;
  if (Math.hypot(dx, dy) < t) return;
  // In a fight, tapping your target fires at it.
  const foe = state.fight?.target;
  if (foe && Math.hypot(dx / (2 * t) - (foe.x - state.player.x), dy / (2 * t) - (foe.y - state.player.y)) < 1.6) return fightTurn({ act: "fire", loop: 0 });
  const slice = Math.round(Math.atan2(dy, dx) / (Math.PI / 4)); // -4..4, 0 = east
  const a = (slice * Math.PI) / 4;
  step(Math.round(Math.cos(a)), Math.round(Math.sin(a)));
});

// A new galaxy costs you every ship, so it takes two presses.
const newWorldButton = document.getElementById("new-world");
let abandonTimer = null;
function abandonRun() {
  clearTimeout(abandonTimer);
  const sure = newWorldButton.classList.toggle("sure");
  newWorldButton.textContent = sure ? "Lose this galaxy's ships and money?" : "New galaxy";
  if (!sure) return newWorld(randomSeed());
  abandonTimer = setTimeout(() => { newWorldButton.classList.remove("sure"); newWorldButton.textContent = "New galaxy"; }, 4000);
}
newWorldButton.addEventListener("click", () => { newWorldButton.blur(); abandonRun(); });

function applyLoadout(loadout) {
  const { pilot } = state.fleet;
  stowShip();
  state.fleet.refit(pilot, loadout);
  takeHelm();
  saveShips();
  render();
}

// `then` runs when it closes, to go back to the station screen.
function openShipyard(then = null) {
  if (state.fight) return message("No refitting in the middle of a fight.");
  stopMoving();
  held.clear();
  const { fleet } = state;
  stowShip();
  shipyard.open(state.loadout, { docked: nearStation(), credits: fleet.credits, held: heldCargo(fleet.pilot.cargo) }, (l, price) => {
    if (price === 0 && JSON.stringify(l) === JSON.stringify(state.loadout)) return;
    fleet.credits -= price;
    applyLoadout(l);
    reachGoals();
    message(`${l.name} rolls out of the shipyard: a ${HULLS[l.hull].name.toLowerCase()} with ${state.stats.damage} firepower and cruise speed ${state.stats.cruise}.`);
  }, () => { then?.(); render(); });
}
document.getElementById("open-shipyard").addEventListener("click", (e) => { e.currentTarget.blur(); if (!panelOpen()) openShipyard(); });
const layersButton = document.getElementById("open-layers");
layersButton.addEventListener("click", () => { layersButton.blur(); layerWindow.toggle(); });

window.addEventListener("resize", resize);
// Background stars twinkle: flip the animation frame a couple of times a second.
// Skipped while the tab is hidden, so a background tab costs nothing.
setInterval(() => {
  if (document.hidden) return;
  state.twinkle = (state.twinkle + 1) & 7;
  render();
}, 700);
// The clock moves on with every step; it's written down when you leave and when there's news.
window.addEventListener("pagehide", saveShips);
document.addEventListener("visibilitychange", () => { if (document.hidden) saveShips(); });
newWorld(seedFromUrl());
resize();

// Exposed for debugging in the browser console.
window.__flush = flushRender; // lets tests draw synchronously
window.game = { dock, trade, mine, jumpTo, openFleet, waitForNews, state, openShipyard, applyLoadout, newWorld, tryMove, step, enterSystem, enterSector, leave, currentAction, followMind, fightTurn, setAuto, openMind };
