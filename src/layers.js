// Map layers: what the regional map, the star map and the minimap show. Each one is switched on
// and off by itself, in the Map layers window or with its number key.
//
// To add one, add it to LAYERS, then draw it where state.layers.<id> is on: see
// drawShipsLayer (the maps) and drawMinimapMarker (the minimap) in main.js.
import { el } from "./mind-ui.js?v=30";

// `on`: whether it starts on. `color` is its mark in the window, the same as on the maps.
export const LAYERS = [
  { id: "ships", label: "Your ships", color: "#5affd0", on: false },
  { id: "stations", label: "Your stations", color: "#ffd84a", on: false },
  { id: "stars", label: "Stars", color: "#f0f0ff", on: true },
  { id: "markets", label: "Markets (stars)", color: "#e0b060", on: false },
];

const STORAGE_KEY = "space-roguelike:layers";
const WINDOW_KEY = "space-roguelike:layers-window";

function load(key) {
  try {
    return JSON.parse(localStorage.getItem(key)) ?? {};
  } catch {
    return {}; // Unreadable or blocked storage: use the defaults.
  }
}

function save(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Private browsing or storage full: it still works, it just won't be remembered.
  }
}

// Which layers are on: { ships: false, ... }
export function loadLayers() {
  const saved = load(STORAGE_KEY);
  return Object.fromEntries(LAYERS.map(({ id, on }) => [id, typeof saved[id] === "boolean" ? saved[id] : on]));
}

export const saveLayers = (layers) => save(STORAGE_KEY, layers);

// The Map layers window. It floats over the map, moves by its title bar, and remembers where
// you put it and whether it's open. on: { toggle(id), changed() }
export function createLayerWindow(root, on) {
  const saved = load(WINDOW_KEY);
  let open = saved.open !== false;
  let at = Number.isFinite(saved.at?.x) && Number.isFinite(saved.at?.y) ? saved.at : null; // null: its usual place, see style.css
  const remember = () => save(WINDOW_KEY, { open, at });

  const button = (props, ...children) => el("button", { ...props, onclick: (e) => { e.currentTarget.blur(); props.onclick(); } }, ...children);
  const buttons = LAYERS.map(({ id, label, color }, i) => {
    const swatch = el("span.swatch");
    swatch.style.background = color;
    return button({ title: `Show or hide (press ${i + 1})`, onclick: () => on.toggle(id) }, swatch, el("span", {}, label), el("span.state"), el("kbd", {}, String(i + 1)));
  });
  const title = el("div.layers-title", {}, el("span", {}, "Map layers"), button({ title: "Close (V)", ariaLabel: "Close", onclick: toggle }, "✕"));
  root.replaceChildren(title, ...buttons);

  // Puts the window where it was dragged to, but never off the screen.
  function place() {
    if (!at || root.hidden) return;
    const x = Math.max(0, Math.min(window.innerWidth - root.offsetWidth, at.x));
    const y = Math.max(0, Math.min(window.innerHeight - root.offsetHeight, at.y));
    Object.assign(root.style, { left: `${x}px`, top: `${y}px`, right: "auto" });
  }
  let grab = null;
  title.addEventListener("pointerdown", (e) => {
    if (e.target.closest("button")) return;
    const r = root.getBoundingClientRect();
    grab = { x: e.clientX - r.left, y: e.clientY - r.top };
    title.setPointerCapture(e.pointerId);
  });
  title.addEventListener("pointermove", (e) => {
    if (!grab) return;
    at = { x: e.clientX - grab.x, y: e.clientY - grab.y };
    place();
    on.changed();
  });
  title.addEventListener("lostpointercapture", () => { grab = null; remember(); });
  window.addEventListener("resize", place);

  function toggle() {
    open = !open;
    remember();
    on.changed();
  }

  return {
    toggle,
    get isOpen() { return open; },
    update(layers, onMap) {
      const appears = root.hidden;
      root.hidden = !(open && onMap);
      if (appears) place();
      LAYERS.forEach(({ id }, i) => {
        buttons[i].setAttribute("aria-pressed", String(layers[id]));
        buttons[i].children[2].textContent = layers[id] ? "on" : "off";
      });
    },
  };
}
