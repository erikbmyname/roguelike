import { World, generateTile, systemInCell, CHUNK_SIZE, SYSTEM_CELL, TERRAIN } from "./world.js?v=5";
import { buildSprites, facingFor, SPRITE_SIZE } from "./sprites.js?v=5";
import { hashString } from "./rng.js?v=5";
import { BUILD } from "./build.js?v=5";

// Minimap covers MINIMAP_SPAN x MINIMAP_SPAN tiles around the player, one pixel per
// MINIMAP_STEP tiles. It samples the noise directly, so it never loads chunks.
const MINIMAP_SPAN = 512;
const MINIMAP_STEP = 4;

const canvas = document.getElementById("view");
const ctx = canvas.getContext("2d");
const minimap = document.getElementById("minimap");
const hud = document.getElementById("hud");
const log = document.getElementById("log");

const state = {
  seedText: "",
  world: null,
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
  state.world = new World(seed);
  state.sprites = buildSprites(seed);
  state.player = { ...state.world.spawn };
  state.turn = 0;
  const url = new URL(location.href);
  url.searchParams.set("seed", seedText);
  history.replaceState(null, "", url);
  minimapBase = null;
  state.system = state.world.systemNear(state.player.x, state.player.y);
  message(`A new galaxy takes shape (seed "${seedText}").`);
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

// Returns true if the player moved. `quiet` skips the "blocked" message.
function tryMove(dx, dy, quiet = false) {
  if (dx === 0 && dy === 0) return false;
  state.facing = facingFor(dx, dy);
  const nx = state.player.x + dx;
  const ny = state.player.y + dy;
  const t = state.world.terrainAt(nx, ny);
  if (!t.walkable) {
    if (!quiet) {
      message(t === TERRAIN.STAR ? "Your hull alarms blare. Flying into a star would be fatal." : `An ${t.name.toLowerCase()} blocks your way.`);
      render();
    }
    return false;
  }
  const before = state.world.terrainAt(state.player.x, state.player.y);
  state.player.x = nx;
  state.player.y = ny;
  state.turn++;
  announce(before, t);
  render();
  return true;
}

// Messages for flying into a new kind of space, or into or out of a star system.
function announce(before, t) {
  const system = state.world.systemNear(state.player.x, state.player.y);
  if (system !== state.system) {
    if (state.system) message(`You leave the ${state.system.name} system.`);
    if (system) {
      const star = ["yellow", "red", "blue", "white"][system.starVariant];
      const size = ["dwarf", "", "giant"][system.sizeCode];
      const n = system.planets.length;
      message(`You cross into the ${system.name} system: a ${star} ${size ? size + " " : ""}star with ${n} planet${n === 1 ? "" : "s"}.`);
    }
    state.system = system;
  }
  if (t === before) return;
  const where = system ? ` of ${system.name}` : "";
  if (t === TERRAIN.STATION) message(`You dock at a space station${where}. Docking comes later.`);
  else if (t.id >= TERRAIN.PLANET_ROCK.id && t.id <= TERRAIN.GAS_GIANT.id) message(`You enter orbit around a ${t.name.toLowerCase()}${where}. Landing comes later.`);
  else if (t !== TERRAIN.SPACE && t.name !== before.name) message(`You fly into ${t.name.toLowerCase()}.`);
}

// Diagonal steps slide along a wall when the diagonal itself is blocked.
function step(dx, dy) {
  if (dx !== 0 && dy !== 0) {
    if (tryMove(dx, dy, true) || tryMove(dx, 0, true) || tryMove(0, dy, true)) return;
  }
  tryMove(dx, dy);
}

function resize() {
  canvas.width = window.innerWidth;
  canvas.height = window.innerHeight;
  render();
}

function render() {
  if (!state.world) return;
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
  const { world, sprites } = state;
  for (let sy = 0; sy < rows; sy++) {
    for (let sx = 0; sx < cols; sx++) {
      const wx = camX + sx;
      const wy = camY + sy;
      const [id, variant, behind] = world.tileAt(wx, wy);
      if (behind) ctx.drawImage(sprites.terrain[behind[0]][behind[1]], offX + sx * tile, offY + sy * tile, tile, tile);
      // About a quarter of empty-space tiles swap to their twinkle frame each beat.
      const twinkles = id === TERRAIN.SPACE.id && ((wx * 7 + wy * 13 + state.twinkle) & 3) === 0;
      const sprite = twinkles ? sprites.twinkle[variant] : sprites.terrain[id][variant];
      ctx.drawImage(sprite, offX + sx * tile, offY + sy * tile, tile, tile);
    }
  }
  drawSystemBorders(camX, camY, cols, rows, tile, offX, offY);

  const px = offX + (state.player.x - camX) * tile;
  const py = offY + (state.player.y - camY) * tile;
  ctx.drawImage(sprites.ship[state.facing], px, py, tile, tile);

  // Keep the chunks on screen plus a one-chunk margin; forget everything else.
  const keepRadius = Math.ceil(Math.max(cols, rows) / 2 / CHUNK_SIZE) + 1;
  world.unloadFar(state.player.x, state.player.y, keepRadius);

  const here = world.terrainAt(state.player.x, state.player.y);
  hud.textContent =
    `Seed: ${state.seedText}   Pos: ${state.player.x},${state.player.y}   ${state.system ? state.system.name + " system · " : ""}${here.name}   Turn ${state.turn}\n` +
    `Chunks in memory: ${world.chunks.size}   Build ${BUILD}`;
  drawMinimapMarker();
}

// Each star system gets a faint glow and a dashed border ring in its star's colour.
// The ring is drawn exactly where `world.systemNear` starts counting you as inside.
const BORDER_COLORS = ["255, 224, 102", "255, 106, 61", "143, 196, 255", "220, 228, 240"];

function forEachSystem(x0, y0, w, h, fn) {
  for (let cy = Math.floor(y0 / SYSTEM_CELL); cy <= Math.floor((y0 + h) / SYSTEM_CELL); cy++) {
    for (let cx = Math.floor(x0 / SYSTEM_CELL); cx <= Math.floor((x0 + w) / SYSTEM_CELL); cx++) {
      const s = systemInCell(state.world.seed, cx, cy);
      if (s) fn(s);
    }
  }
}

function drawSystemBorders(camX, camY, cols, rows, tile, offX, offY) {
  const pad = 30; // biggest system radius, so rings just off screen still get drawn
  forEachSystem(camX - pad, camY - pad, cols + pad * 2, rows + pad * 2, (s) => {
    const x = offX + (s.x - camX) * tile;
    const y = offY + (s.y - camY) * tile;
    const r = s.radius * tile;
    const rgb = BORDER_COLORS[s.starVariant];
    const inside = s === state.system;
    ctx.save();
    const glow = ctx.createRadialGradient(x, y, 0, x, y, r);
    glow.addColorStop(0, `rgba(${rgb}, ${inside ? 0.14 : 0.1})`);
    glow.addColorStop(1, `rgba(${rgb}, 0.02)`);
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = `rgba(${rgb}, ${inside ? 0.75 : 0.45})`;
    ctx.lineWidth = state.zoom;
    ctx.setLineDash([tile * 0.6, tile * 0.6]);
    ctx.stroke();
    ctx.restore();
  });
}

// Minimap: a dim map of nebulas and asteroid fields, with a dot for every star system.
// Redrawn around the player whenever they fly a quarter of the way to its edge.
let minimapBase = null;
let minimapCenter = null;
let minimapSystems = [];

const MINIMAP_COLORS = {
  [TERRAIN.SPACE.id]: [6, 7, 14],
  [TERRAIN.NEBULA_RED.id]: [70, 20, 50],
  [TERRAIN.NEBULA_BLUE.id]: [20, 50, 90],
  [TERRAIN.DUST.id]: [26, 23, 20],
  [TERRAIN.ASTEROID.id]: [70, 62, 54],
};
const MINIMAP_STAR_COLORS = [[255, 224, 102], [255, 106, 61], [143, 196, 255], [240, 240, 255]];

function drawMinimap() {
  const { world, player } = state;
  const size = MINIMAP_SPAN / MINIMAP_STEP;
  minimapCenter = { x: player.x, y: player.y };
  minimap.width = minimap.height = size;
  const img = minimap.getContext("2d").createImageData(size, size);
  const x0 = player.x - MINIMAP_SPAN / 2;
  const y0 = player.y - MINIMAP_SPAN / 2;
  const put = (px, py, [r, g, b]) => {
    if (px < 0 || py < 0 || px >= size || py >= size) return;
    img.data.set([r, g, b, 255], (py * size + px) * 4);
  };
  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      const wx = x0 + px * MINIMAP_STEP;
      const wy = y0 + py * MINIMAP_STEP;
      const id = world.changes.get(wx + "," + wy) ?? generateTile(world.seed, wx, wy)[0];
      put(px, py, MINIMAP_COLORS[id] ?? MINIMAP_COLORS[TERRAIN.SPACE.id]);
    }
  }
  // Star systems as coloured dots, bigger for bigger stars, with their border rings.
  minimapSystems = [];
  forEachSystem(x0, y0, MINIMAP_SPAN, MINIMAP_SPAN, (s) => {
    const px = Math.floor((s.x - x0) / MINIMAP_STEP);
    const py = Math.floor((s.y - y0) / MINIMAP_STEP);
    const c = MINIMAP_STAR_COLORS[s.starVariant];
    const d = s.sizeCode === 2 ? 3 : 2;
    for (let j = 0; j < d; j++) for (let i = 0; i < d; i++) put(px + i - (d >> 1), py + j - (d >> 1), c);
    minimapSystems.push({ x: s.x - x0, y: s.y - y0, r: s.radius, rgb: BORDER_COLORS[s.starVariant] });
  });
  minimapBase = img;
}

function drawMinimapMarker() {
  minimap.hidden = !state.showMinimap;
  if (!state.showMinimap) return;
  const { player } = state;
  const far = MINIMAP_SPAN / 4;
  if (!minimapBase || Math.abs(player.x - minimapCenter.x) > far || Math.abs(player.y - minimapCenter.y) > far) {
    drawMinimap();
  }
  const mctx = minimap.getContext("2d");
  mctx.putImageData(minimapBase, 0, 0);
  for (const sys of minimapSystems) {
    mctx.strokeStyle = `rgba(${sys.rgb}, 0.5)`;
    mctx.lineWidth = 1;
    mctx.beginPath();
    mctx.arc(sys.x / MINIMAP_STEP, sys.y / MINIMAP_STEP, sys.r / MINIMAP_STEP, 0, Math.PI * 2);
    mctx.stroke();
  }
  const size = MINIMAP_SPAN / MINIMAP_STEP;
  const mx = Math.floor((player.x - minimapCenter.x) / MINIMAP_STEP + size / 2);
  const my = Math.floor((player.y - minimapCenter.y) / MINIMAP_STEP + size / 2);
  mctx.fillStyle = "#40ff80";
  mctx.fillRect(mx - 1, my - 1, 3, 3);
}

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
setInterval(() => { state.twinkle = (state.twinkle + 1) & 3; render(); }, 600);
newWorld(seedFromUrl());
resize();

// Exposed for debugging in the browser console.
window.game = { state, newWorld, tryMove };
