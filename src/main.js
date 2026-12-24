import { Galaxy, generateTile, starInCell, nebulaAround, CHUNK_SIZE, STAR_CELL } from "./galaxy.js?v=17";
import { StarSystem } from "./system.js?v=17";
import { RegionMap, SECTOR, GALAXY_RADIUS, densityAt, describeRegion } from "./region.js?v=17";
import { paintBody } from "./bodies.js?v=17";
import { TERRAIN, TERRAIN_BY_ID, STAR_COLORS, STAR_SIZES } from "./tiles.js?v=17";
import { buildSprites, facingFor, SPRITE_SIZE } from "./sprites.js?v=17";
import { hashString } from "./rng.js?v=17";
import { BUILD } from "./build.js?v=17";
import { composeShip, shipStats, HULLS, SHIP_DETAIL } from "./ships.js?v=17";
import { createShipyard, loadLoadout } from "./shipyard.js?v=17";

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

const state = {
  loadout: loadLoadout(), // hull + modules, see ships.js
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
  turn: 0,
  zoom: 4, // screen pixels per sprite pixel
  showMinimap: true,
};

function seedFromUrl() {
  const params = new URLSearchParams(location.search);
  return params.get("seed") || Math.random().toString(36).slice(2, 8);
}

function newWorld(seedText) {
  state.seedText = seedText;
  const seed = hashString(seedText);
  state.galaxy = new Galaxy(seed);
  state.region = new RegionMap(seed);
  state.map = state.galaxy;
  state.layer = "stars";
  state.system = null;
  state.sprites = buildSprites(seed);
  state.player = { ...state.galaxy.spawn };
  state.turn = 0;
  const url = new URL(location.href);
  url.searchParams.set("seed", seedText);
  history.replaceState(null, "", url);
  minimapBase = null;
  message(`A new galaxy takes shape (seed "${seedText}"). Fly onto a star and press Enter to visit it, or press Esc for the regional map.`);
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
  const t = state.map.terrainAt(state.player.x, state.player.y);
  const body = state.system?.bodyAt(state.player.x, state.player.y);
  if (body?.kind.enter === "land") return { label: `Land on ${body.name}`, run: () => message("Landing on planets comes later.") };
  if (body?.kind.enter === "dock") return { label: `Dock at ${body.name}`, run: () => message("Docking at stations comes later.") };
  if (t.enter === "sector") {
    const { x, y } = state.player;
    return { label: `Enter sector ${x},${y}`, run: () => enterSector(x, y) };
  }
  if (t.enter === "system") {
    const star = state.galaxy.starAt(state.player.x, state.player.y);
    return { label: `Enter the ${star.name} system`, run: () => enterSystem(star) };
  }
  if (t.enter === "land") return { label: `Land on the ${t.name.toLowerCase()}`, run: () => message("Landing on planets comes later.") };
  if (t.enter === "dock") return { label: "Dock at the station", run: () => message("Docking at stations comes later.") };
  return null;
}

function enterSystem(star) {
  stopMoving();
  state.galaxyPos = { ...state.player };
  star.nebula = nebulaAround(state.galaxy.seed, star.x, star.y);
  state.system = new StarSystem(star);
  state.layer = "system";
  state.map = state.system;
  state.player = { ...state.system.spawn };
  state.facing = 2; // face the star
  state.overBody = null;
  bodySprites.clear();
  minimapBase = null;
  const bodies = state.system.bodies;
  const n = bodies.filter((b) => b.kind.enter === "land" && b.kind !== TERRAIN.MOON).length;
  const moons = bodies.filter((b) => b.kind === TERRAIN.MOON).length;
  const stations = bodies.filter((b) => b.kind === TERRAIN.STATION).length;
  const extras = [moons && `${moons} moon${moons === 1 ? "" : "s"}`, stations && `${stations} station${stations === 1 ? "" : "s"}`].filter(Boolean);
  message(`You enter the ${star.name} system: a ${describeStar(star)} with ${n} planet${n === 1 ? "" : "s"}${extras.length ? ", " + extras.join(" and ") : ""}. ${star.nebula ? `It lies ${star.nebula.coverage > 0.6 ? "deep inside" : "at the edge of"} the ${TERRAIN_BY_ID[star.nebula.id].name.toLowerCase()}. ` : ""}Hold Shift to cruise.`);
  render();
}

// Esc: back out one level. System -> star map -> regional map.
function leave() {
  stopMoving();
  if (state.layer === "system") {
    message(`You leave the ${state.system.name} system for the star map.`);
    state.player = { ...state.galaxyPos };
    state.map = state.galaxy;
    state.system = null;
    state.layer = "stars";
    bodySprites.clear();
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

// Enter on the regional map: drop into that sector of the star map.
function enterSector(rx, ry) {
  stopMoving();
  const back = state.galaxyPos;
  // Coming back into the sector you left from puts you where you were.
  if (back && Math.floor(back.x / SECTOR) === rx && Math.floor(back.y / SECTOR) === ry) state.player = { ...back };
  else state.player = state.galaxy.arrivalPoint(rx * SECTOR + SECTOR / 2, ry * SECTOR + SECTOR / 2);
  state.map = state.galaxy;
  state.layer = "stars";
  minimapBase = null;
  const pct = Math.round(densityAt(state.galaxy.seed, rx + 0.5, ry + 0.5) * 100);
  message(`You enter sector ${rx},${ry} (${describeRegion(state.galaxy.seed, rx, ry).toLowerCase()}, star density ${pct}%).`);
  render();
}

function updateButtons() {
  const action = currentAction();
  enterButton.hidden = !action;
  if (action) enterButton.textContent = `${action.label} (Enter)`;
  leaveButton.hidden = state.layer === "region";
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
  if (!t.walkable) {
    if (!quiet) {
      if (t === TERRAIN.STAR) message("Your hull alarms blare. Flying into a star would be fatal.");
      else if (t === TERRAIN.SYSTEM_EDGE) message(`This is the edge of the ${state.system.name} system. Press Esc to return to the star map.`);
      else message(`An ${t.name.toLowerCase()} blocks your way.`);
    }
    return false;
  }
  const before = state.map.terrainAt(state.player.x, state.player.y);
  state.player.x = nx;
  state.player.y = ny;
  state.turn++;
  announce(before, t);
  return true;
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
    if (body) return;
  }
  if (t === before) return;
  if (t === TERRAIN.STAR_ICON) {
    const star = state.galaxy.starAt(state.player.x, state.player.y);
    message(`You reach ${star.name}, a ${describeStar(star)}. Press Enter to enter its system.`);
  } else if (t !== TERRAIN.SPACE && !t.enter && t.name !== before.name) message(`You fly into ${t.name.toLowerCase()}.`);
}

// One step in a direction, or several with Shift held (how many depends on the ship's
// thrust per tonne, see ships.js). Diagonal steps slide along a wall when the diagonal
// itself is blocked.
function step(dx, dy) {
  if (shipyard.isOpen) return;
  const n = state.cruise ? state.stats.cruise : 1;
  for (let i = 0; i < n; i++) {
    const quiet = i > 0;
    let moved;
    if (dx !== 0 && dy !== 0) moved = tryMove(dx, dy, true) || tryMove(dx, 0, true) || tryMove(0, dy, true) || tryMove(dx, dy, quiet);
    else moved = tryMove(dx, dy, quiet);
    // Stop cruising when something interesting is underfoot.
    if (!moved || state.map.terrainAt(state.player.x, state.player.y).enter) break;
  }
  render();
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

let lastUnload = null;
let lastDrawnMap = null;

function draw() {
  if (!state.map) return;
  ctx.imageSmoothingEnabled = false;
  const tile = SPRITE_SIZE * state.zoom;
  const cols = Math.ceil(canvas.width / tile) + 1;
  const rows = Math.ceil(canvas.height / tile) + 1;
  // Camera keeps the player centred.
  const camX = state.player.x - Math.floor(cols / 2);
  const camY = state.player.y - Math.floor(rows / 2);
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
  if (state.system) {
    drawSystemBorder(camX, camY, tile, offX, offY);
    drawBodies(camX, camY, cols, rows, tile, offX, offY);
  }

  const px = offX + (state.player.x - camX) * tile;
  const py = offY + (state.player.y - camY) * tile;
  // Ships are drawn at SHIP_DETAIL times the world's pixel density (the largest hull is one
  // tile long), centred on the ship's tile. Below zoom 4 the sprite is shrunk, so smooth it.
  const shipPx = (state.ship.size * state.zoom) / SHIP_DETAIL;
  ctx.imageSmoothingEnabled = state.zoom < SHIP_DETAIL;
  ctx.drawImage(state.ship.facings[state.facing], px + tile / 2 - shipPx / 2, py + tile / 2 - shipPx / 2, shipPx, shipPx);
  ctx.imageSmoothingEnabled = false;

  // Keep the chunks on screen plus a one-chunk margin; forget everything else. Only worth
  // checking when the ship enters a new chunk or the zoom changes.
  const keepRadius = Math.ceil(Math.max(cols, rows) / 2 / CHUNK_SIZE) + 1;
  const unloadKey = `${Math.floor(state.player.x / CHUNK_SIZE)},${Math.floor(state.player.y / CHUNK_SIZE)},${keepRadius},${state.layer}`;
  if (unloadKey !== lastUnload) {
    lastUnload = unloadKey;
    map.unloadFar(state.player.x, state.player.y, keepRadius);
  }
  let where, memory;
  if (state.system) {
    where = `${state.system.name} system   Pos: ${state.player.x},${state.player.y}`;
    memory = `Chunks in memory: ${map.chunks.size} system + ${state.galaxy.chunks.size} star map   Body sprites: ${bodySprites.size}`;
  } else if (state.layer === "region") {
    const { x, y } = state.player;
    where = `Regional map   Sector: ${x},${y}   ${describeRegion(state.galaxy.seed, x, y)}   Star density ${Math.round(state.region.density(x, y) * 100)}%`;
    memory = `Chunks in memory: ${map.chunks.size} region + ${state.galaxy.chunks.size} star map`;
  } else {
    const rx = Math.floor(state.player.x / SECTOR), ry = Math.floor(state.player.y / SECTOR);
    where = `Star map   Pos: ${state.player.x},${state.player.y}   Sector ${rx},${ry}`;
    memory = `Chunks in memory: ${map.chunks.size}`;
  }
  const body = state.system?.bodyAt(state.player.x, state.player.y);
  const here = map.terrainAt(state.player.x, state.player.y);
  const hereName = body ? body.name : here === TERRAIN.STAR_ICON ? state.galaxy.starAt(state.player.x, state.player.y).name
    : here === TERRAIN.REGION ? "" : here.name;
  // Rough image memory: painted chunks plus big body sprites (4 bytes per pixel).
  let imagePx = 0, painted = 0;
  for (const c of map.chunks.values()) if (c.canvas) { painted++; imagePx += CHUNK_PX * CHUNK_PX; }
  for (const sp of bodySprites.values()) imagePx += sp.canvas.width * sp.canvas.height;
  memory += `   Painted chunks: ${painted}   Images ≈ ${((imagePx * 4) / 1048576).toFixed(1)} MB`;
  hud.textContent =
    `Seed: ${state.seedText}   ${where}   ${hereName}   Turn ${state.turn}   ${state.loadout.name} (${HULLS[state.loadout.hull].name})${state.cruise ? `   CRUISE x${state.stats.cruise}` : ""}\n` +
    `${memory}   Build ${BUILD}`;
  updateButtons();
  drawMinimapMarker();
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
    if (minimapView.ring) drawSystemMinimap(bctx, minimapView.x0, minimapView.y0, minimapView.step, minimapView.ring);
    minimapBase = base;
  }
  const mctx = minimap.getContext("2d");
  mctx.drawImage(minimapBase, 0, 0);
  const { x0, y0, step } = minimapView;
  const mx = Math.floor((player.x + 0.5 - x0) / step);
  const my = Math.floor((player.y + 0.5 - y0) / step);
  mctx.fillStyle = "#40ff80";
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
  moveTimer = setTimeout(moveTick, MOVE_REPEAT);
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
  state.cruise = e.shiftKey;
  const id = keyId(e);
  const dir = KEYS[id];
  if (dir && !(e.ctrlKey || e.metaKey || e.altKey)) {
    e.preventDefault();
    if (e.repeat || held.has(id)) return;
    held.set(id, dir);
    if (moveTimer === null) {
      // First key: step now, then start repeating after a short delay.
      step(...heldDirection());
      moveTimer = setTimeout(moveTick, MOVE_DELAY);
    }
    // Extra keys while already moving just change the direction of the next step.
    return;
  }
  if (e.key === "+" || e.key === "=") { state.zoom = Math.min(10, state.zoom + 1); render(); }
  else if (e.key === "-") { state.zoom = Math.max(1, state.zoom - 1); render(); }
  else if (e.key === "m") { state.showMinimap = !state.showMinimap; render(); }
  else if (e.key === "R") newWorld(Math.random().toString(36).slice(2, 8));
  else if (e.key === "f") openShipyard();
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
  const r = canvas.getBoundingClientRect();
  const dx = e.clientX - (r.left + r.width / 2);
  const dy = e.clientY - (r.top + r.height / 2);
  const t = ((SPRITE_SIZE * state.zoom) / 2) * (r.width / canvas.width);
  if (Math.hypot(dx, dy) < t) return;
  const slice = Math.round(Math.atan2(dy, dx) / (Math.PI / 4)); // -4..4, 0 = east
  const a = (slice * Math.PI) / 4;
  step(Math.round(Math.cos(a)), Math.round(Math.sin(a)));
});

document.getElementById("new-world").addEventListener("click", () => newWorld(Math.random().toString(36).slice(2, 8)));

function applyLoadout(loadout) {
  state.loadout = loadout;
  state.ship = composeShip(loadout);
  state.stats = shipStats(loadout);
  render();
}

function openShipyard() {
  stopMoving();
  held.clear();
  shipyard.open(state.loadout, (l) => {
    applyLoadout(l);
    message(`${l.name} rolls out of the shipyard: a ${HULLS[l.hull].name.toLowerCase()} with ${state.stats.damage} firepower and cruise speed ${state.stats.cruise}.`);
  });
}
document.getElementById("open-shipyard").addEventListener("click", openShipyard);
applyLoadout(state.loadout);

window.addEventListener("resize", resize);
// Background stars twinkle: flip the animation frame a couple of times a second.
// Skipped while the tab is hidden, so a background tab costs nothing.
setInterval(() => {
  if (document.hidden) return;
  state.twinkle = (state.twinkle + 1) & 7;
  render();
}, 700);
newWorld(seedFromUrl());
resize();

// Exposed for debugging in the browser console.
window.__flush = flushRender; // lets tests draw synchronously
window.game = { state, openShipyard, applyLoadout, newWorld, tryMove, enterSystem, enterSector, leave, currentAction };
