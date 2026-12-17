import { generateWorld, terrainAt } from "./world.js?v=2";
import { buildSprites, SPRITE_SIZE } from "./sprites.js?v=2";
import { hashString } from "./rng.js?v=2";
import { BUILD } from "./build.js?v=2";

const WORLD_W = 256;
const WORLD_H = 256;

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
  state.world = generateWorld(WORLD_W, WORLD_H, seed);
  state.sprites = buildSprites(seed);
  state.player = { ...state.world.spawn };
  state.turn = 0;
  const url = new URL(location.href);
  url.searchParams.set("seed", seedText);
  history.replaceState(null, "", url);
  drawMinimap();
  message(`A new world takes shape (seed "${seedText}").`);
  render();
}

function message(text) {
  const line = document.createElement("div");
  line.textContent = text;
  log.prepend(line);
  while (log.children.length > 6) log.lastChild.remove();
}

// Returns true if the player moved. `quiet` skips the "blocked" message.
function tryMove(dx, dy, quiet = false) {
  if (dx === 0 && dy === 0) return false;
  const nx = state.player.x + dx;
  const ny = state.player.y + dy;
  const t = terrainAt(state.world, nx, ny);
  if (!t || !t.walkable) {
    if (!quiet) message(t ? `${t.name} blocks your way.` : "The edge of the world. You can go no further.");
    return false;
  }
  const before = terrainAt(state.world, state.player.x, state.player.y);
  state.player.x = nx;
  state.player.y = ny;
  state.turn++;
  if (t !== before) message(`You enter ${t.name.toLowerCase()}.`);
  render();
  return true;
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
      if (wx < 0 || wy < 0 || wx >= world.width || wy >= world.height) continue;
      const i = wy * world.width + wx;
      const sprite = sprites.terrain[world.tiles[i]][world.variant[i]];
      ctx.drawImage(sprite, offX + sx * tile, offY + sy * tile, tile, tile);
    }
  }
  const px = offX + (state.player.x - camX) * tile;
  const py = offY + (state.player.y - camY) * tile;
  ctx.drawImage(sprites.player, px, py, tile, tile);

  const here = terrainAt(world, state.player.x, state.player.y);
  hud.textContent = `Seed: ${state.seedText}   Pos: ${state.player.x},${state.player.y}   ${here.name}   Turn ${state.turn}   Build ${BUILD}`;
  drawMinimapMarker();
}

// Minimap: one pixel per tile, coloured by the average colour of the terrain sprite.
let minimapBase = null;
function drawMinimap() {
  const { world, sprites } = state;
  const avg = sprites.terrain.map((variants) => {
    const c = variants[0].getContext("2d").getImageData(0, 0, SPRITE_SIZE, SPRITE_SIZE).data;
    let r = 0, g = 0, b = 0;
    for (let i = 0; i < c.length; i += 4) { r += c[i]; g += c[i + 1]; b += c[i + 2]; }
    const n = c.length / 4;
    return [r / n, g / n, b / n];
  });
  minimap.width = world.width;
  minimap.height = world.height;
  const mctx = minimap.getContext("2d");
  const img = mctx.createImageData(world.width, world.height);
  for (let i = 0; i < world.tiles.length; i++) {
    const [r, g, b] = avg[world.tiles[i]];
    img.data.set([r, g, b, 255], i * 4);
  }
  minimapBase = img;
}

function drawMinimapMarker() {
  if (!minimapBase) return;
  minimap.hidden = !state.showMinimap;
  const mctx = minimap.getContext("2d");
  mctx.putImageData(minimapBase, 0, 0);
  mctx.fillStyle = "#ff3030";
  mctx.fillRect(state.player.x - 2, state.player.y - 2, 5, 5);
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
newWorld(seedFromUrl());
resize();

// Exposed for debugging in the browser console.
window.game = { state, newWorld, tryMove };
