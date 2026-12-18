import { Galaxy, generateTile, starInCell, CHUNK_SIZE, STAR_CELL } from "./galaxy.js?v=11";
import { StarSystem } from "./system.js?v=11";
import { RegionMap, SECTOR, GALAXY_RADIUS, densityAt, describeRegion } from "./region.js?v=11";
import { paintBody } from "./bodies.js?v=11";
import { TERRAIN, STAR_COLORS, STAR_SIZES } from "./tiles.js?v=11";
import { buildSprites, facingFor, SPRITE_SIZE } from "./sprites.js?v=11";
import { hashString } from "./rng.js?v=11";
import { BUILD } from "./build.js?v=11";

// The game has nested screens: the galactic regional map, the star map of any sector, and
// the solar system of any star (later: planet surfaces and station decks inside those). Flying over something you can
// go into shows the Enter button; the Leave button backs out one level.

// Star-map minimap covers MINIMAP_SPAN x MINIMAP_SPAN tiles around the ship, one pixel per
// MINIMAP_STEP tiles. It samples the noise directly, so it never loads chunks.
const MINIMAP_SPAN = 512;
const MINIMAP_STEP = 4;

const canvas = document.getElementById("view");
const ctx = canvas.getContext("2d");
const minimap = document.getElementById("minimap");
const hud = document.getElementById("hud");
const log = document.getElementById("log");
const enterButton = document.getElementById("enter");
const leaveButton = document.getElementById("leave");

const state = {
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
  message(`You enter the ${star.name} system: a ${describeStar(star)} with ${n} planet${n === 1 ? "" : "s"}${extras.length ? ", " + extras.join(" and ") : ""}. Hold Shift to cruise.`);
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

// One step in a direction (or CRUISE_STEPS with Shift held). Diagonal steps slide along a
// wall when the diagonal itself is blocked.
const CRUISE_STEPS = 4;
function step(dx, dy) {
  const n = state.cruise ? CRUISE_STEPS : 1;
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

function render() {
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
  for (let sy = 0; sy < rows; sy++) {
    for (let sx = 0; sx < cols; sx++) {
      const wx = camX + sx;
      const wy = camY + sy;
      const [id, variant, behind] = map.tileAt(wx, wy);
      if (behind) ctx.drawImage(sprites.terrain[behind[0]][behind[1]], offX + sx * tile, offY + sy * tile, tile, tile);
      // Background stars occasionally dim for a beat, a few at a time.
      const twinkles = id === TERRAIN.SPACE.id && ((wx * 7 + wy * 13 + state.twinkle) & 7) === 0;
      const sprite = twinkles ? sprites.twinkle[variant] : sprites.terrain[id][variant];
      ctx.drawImage(sprite, offX + sx * tile, offY + sy * tile, tile, tile);
    }
  }
  if (state.system) {
    drawSystemBorder(camX, camY, tile, offX, offY);
    drawBodies(camX, camY, cols, rows, tile, offX, offY);
  }

  const px = offX + (state.player.x - camX) * tile;
  const py = offY + (state.player.y - camY) * tile;
  ctx.drawImage(sprites.ship[state.facing], px, py, tile, tile);

  // Keep the chunks on screen plus a one-chunk margin; forget everything else.
  const keepRadius = Math.ceil(Math.max(cols, rows) / 2 / CHUNK_SIZE) + 1;
  map.unloadFar(state.player.x, state.player.y, keepRadius);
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
  hud.textContent =
    `Seed: ${state.seedText}   ${where}   ${hereName}   Turn ${state.turn}${state.cruise ? "   CRUISE" : ""}\n` +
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

function drawBodies(camX, camY, cols, rows, tile, offX, offY) {
  for (const b of state.system.bodies) {
    const visible = b.cx + b.drawR >= camX && b.cx - b.drawR <= camX + cols && b.cy + b.drawR >= camY && b.cy - b.drawR <= camY + rows;
    const near = b.cx + b.drawR >= camX - SPRITE_KEEP_MARGIN && b.cx - b.drawR <= camX + cols + SPRITE_KEEP_MARGIN &&
      b.cy + b.drawR >= camY - SPRITE_KEEP_MARGIN && b.cy - b.drawR <= camY + rows + SPRITE_KEEP_MARGIN;
    if (!near) { bodySprites.delete(b.id); continue; }
    if (!visible) continue;
    let sprite = bodySprites.get(b.id);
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
    for (let i = 0; i < size * size; i++) img.data.set([4, 5, 10, 255], i * 4);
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
  if (!minimapBase || stale) drawMinimap();
  const mctx = minimap.getContext("2d");
  mctx.putImageData(minimapBase, 0, 0);
  const { x0, y0, step, ring } = minimapView;
  if (ring) drawSystemMinimap(mctx, x0, y0, step, ring);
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
  else if (e.key === "Enter" || e.key === "e") { e.preventDefault(); currentAction()?.run(); }
  else if (e.key === "Escape" || e.key === "Backspace") { e.preventDefault(); leave(); }
});

window.addEventListener("keyup", (e) => {
  state.cruise = e.shiftKey;
  held.delete(keyId(e));
  if (held.size === 0) stopMoving();
});

window.addEventListener("blur", () => { held.clear(); stopMoving(); state.cruise = false; });

// Touch / click: step toward where you tapped.
canvas.addEventListener("pointerdown", (e) => {
  const dx = e.clientX - canvas.width / 2;
  const dy = e.clientY - canvas.height / 2;
  const t = SPRITE_SIZE * state.zoom * 0.5;
  step(Math.abs(dx) > t ? Math.sign(dx) : 0, Math.abs(dy) > t ? Math.sign(dy) : 0);
});

document.getElementById("new-world").addEventListener("click", () => newWorld(Math.random().toString(36).slice(2, 8)));

window.addEventListener("resize", resize);
// Background stars twinkle: flip the animation frame a couple of times a second.
setInterval(() => { state.twinkle = (state.twinkle + 1) & 7; render(); }, 700);
newWorld(seedFromUrl());
resize();

// Exposed for debugging in the browser console.
window.game = { state, newWorld, tryMove, enterSystem, enterSector, leave, currentAction };
