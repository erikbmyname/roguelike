import { Galaxy, generateTile, starInCell, CHUNK_SIZE, STAR_CELL } from "./galaxy.js?v=8";
import { StarSystem } from "./system.js?v=8";
import { TERRAIN, STAR_COLORS, STAR_SIZES } from "./tiles.js?v=8";
import { buildSprites, facingFor, SPRITE_SIZE } from "./sprites.js?v=8";
import { hashString } from "./rng.js?v=8";
import { BUILD } from "./build.js?v=8";

// The game has nested screens: the star map, and inside it the solar system of any star
// (later: planet surfaces and station decks inside those). Flying over something you can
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
  galaxy: null,
  map: null, // what's on screen: the Galaxy, or a StarSystem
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
  state.map = state.galaxy;
  state.system = null;
  state.sprites = buildSprites(seed);
  state.player = { ...state.galaxy.spawn };
  state.turn = 0;
  const url = new URL(location.href);
  url.searchParams.set("seed", seedText);
  history.replaceState(null, "", url);
  minimapBase = null;
  message(`A new galaxy takes shape (seed "${seedText}"). Fly onto a star and press Enter to visit it.`);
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
  state.map = state.system;
  state.player = { ...state.system.spawn };
  state.facing = 2; // face the star
  minimapBase = null;
  const n = state.system.planets.length;
  message(`You enter the ${star.name} system: a ${describeStar(star)} with ${n} planet${n === 1 ? "" : "s"}.`);
  render();
}

function leave() {
  if (!state.system) return;
  stopMoving();
  message(`You leave the ${state.system.name} system for the star map.`);
  state.player = { ...state.galaxyPos };
  state.map = state.galaxy;
  state.system = null;
  minimapBase = null;
  render();
}

function updateButtons() {
  const action = currentAction();
  enterButton.hidden = !action;
  if (action) enterButton.textContent = `${action.label} (Enter)`;
  leaveButton.hidden = !state.system;
  if (state.system) leaveButton.textContent = `Leave ${state.system.name} (Esc)`;
}

enterButton.addEventListener("click", () => currentAction()?.run());
leaveButton.addEventListener("click", leave);

// --- Movement -----------------------------------------------------------------------

// Returns true if the player moved. `quiet` skips the "blocked" message.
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
      render();
    }
    return false;
  }
  const before = state.map.terrainAt(state.player.x, state.player.y);
  state.player.x = nx;
  state.player.y = ny;
  state.turn++;
  announce(before, t);
  render();
  return true;
}

// Messages for flying over something new.
function announce(before, t) {
  if (t === before) return;
  if (t === TERRAIN.STAR_ICON) {
    const star = state.galaxy.starAt(state.player.x, state.player.y);
    message(`You reach ${star.name}, a ${describeStar(star)}. Press Enter to enter its system.`);
  } else if (t.enter === "land") message(`You're in orbit around a ${t.name.toLowerCase()}.`);
  else if (t.enter === "dock") message("You're alongside a space station.");
  else if (t !== TERRAIN.SPACE && t.name !== before.name) message(`You fly into ${t.name.toLowerCase()}.`);
}

// Diagonal steps slide along a wall when the diagonal itself is blocked.
function step(dx, dy) {
  if (dx !== 0 && dy !== 0) {
    if (tryMove(dx, dy, true) || tryMove(dx, 0, true) || tryMove(0, dy, true)) return;
  }
  tryMove(dx, dy);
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
  if (state.system) drawSystemBorder(camX, camY, tile, offX, offY);

  const px = offX + (state.player.x - camX) * tile;
  const py = offY + (state.player.y - camY) * tile;
  ctx.drawImage(sprites.ship[state.facing], px, py, tile, tile);

  let where;
  if (state.system) {
    where = `${state.system.name} system   Pos: ${state.player.x},${state.player.y}`;
  } else {
    // Keep the chunks on screen plus a one-chunk margin; forget everything else.
    const keepRadius = Math.ceil(Math.max(cols, rows) / 2 / CHUNK_SIZE) + 1;
    state.galaxy.unloadFar(state.player.x, state.player.y, keepRadius);
    where = `Star map   Pos: ${state.player.x},${state.player.y}`;
  }
  const here = map.terrainAt(state.player.x, state.player.y);
  const hereName = here === TERRAIN.STAR_ICON ? state.galaxy.starAt(state.player.x, state.player.y).name : here.name;
  hud.textContent =
    `Seed: ${state.seedText}   ${where}   ${hereName}   Turn ${state.turn}\n` +
    `Chunks in memory: ${state.galaxy.chunks.size}   Build ${BUILD}`;
  updateButtons();
  drawMinimapMarker();
}

// Inside a system: a faint glow from the star and a dashed ring at the system's edge.
function drawSystemBorder(camX, camY, tile, offX, offY) {
  const s = state.system;
  const x = offX + (s.cx - camX) * tile;
  const y = offY + (s.cy - camY) * tile;
  const r = s.radius * tile;
  const rgb = BORDER_COLORS[s.star.color];
  ctx.save();
  const glow = ctx.createRadialGradient(x, y, 0, x, y, r);
  glow.addColorStop(0, `rgba(${rgb}, 0.14)`);
  glow.addColorStop(1, `rgba(${rgb}, 0.02)`);
  ctx.fillStyle = glow;
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = `rgba(${rgb}, 0.6)`;
  ctx.lineWidth = state.zoom;
  ctx.setLineDash([tile * 0.6, tile * 0.6]);
  ctx.stroke();
  ctx.restore();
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
    const s = state.system;
    const span = Math.ceil(s.radius * 2 + 6);
    const step = span / size;
    minimapView = { x0: s.cx - span / 2, y0: s.cy - span / 2, step, ring: { x: s.cx, y: s.cy, r: s.radius } };
    for (let py = 0; py < size; py++) {
      for (let px = 0; px < size; px++) {
        const [id] = s.tileAt(Math.floor(minimapView.x0 + px * step), Math.floor(minimapView.y0 + py * step));
        if (MINIMAP_COLORS[id]) put(px, py, MINIMAP_COLORS[id]);
      }
    }
    // Planets and stations as dots big enough to see.
    const at = (x, y) => [Math.floor((x + 0.5 - minimapView.x0) / step), Math.floor((y + 0.5 - minimapView.y0) / step)];
    for (const [k, [id]] of s.objects) {
      if (id === TERRAIN.STAR.id) continue;
      const [x, y] = k.split(",").map(Number);
      dot(...at(x, y), 3, MINIMAP_COLORS[id]);
    }
    dot(Math.floor((s.cx - minimapView.x0) / step), Math.floor((s.cy - minimapView.y0) / step), 2 + s.star.sizeCode * 2, MINIMAP_STAR_COLORS[s.star.color]);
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
  if (ring) {
    mctx.strokeStyle = `rgba(${BORDER_COLORS[state.system.star.color]}, 0.6)`;
    mctx.lineWidth = 1;
    mctx.beginPath();
    mctx.arc((ring.x - x0) / step, (ring.y - y0) / step, ring.r / step, 0, Math.PI * 2);
    mctx.stroke();
  }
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
  held.delete(keyId(e));
  if (held.size === 0) stopMoving();
});

window.addEventListener("blur", () => { held.clear(); stopMoving(); });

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
window.game = { state, newWorld, tryMove, enterSystem, leave, currentAction };
