// Map layers: extra things you can show on the regional map and the star map, each switched on
// and off from the panel under the minimap or with its number key. All start off.
//
// To add one, add it to LAYERS, then draw it where state.layers.<id> is on: see
// drawShipsLayer (the maps) and drawMinimapMarker (the minimap) in main.js.
import { el } from "./mind-ui.js?v=24";

export const LAYERS = [
  { id: "ships", label: "Your ships" },
  { id: "stations", label: "Your stations" },
];

const STORAGE_KEY = "space-roguelike:layers";

// Which layers are on: { ships: false, ... }
export function loadLayers() {
  let saved = null;
  try {
    saved = JSON.parse(localStorage.getItem(STORAGE_KEY));
  } catch {
    // Unreadable or blocked storage: everything starts off.
  }
  return Object.fromEntries(LAYERS.map(({ id }) => [id, saved?.[id] === true]));
}

export function saveLayers(layers) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(layers));
  } catch {
    // Private browsing or storage full: it still works, it just won't be remembered.
  }
}

export function createLayerPanel(root, toggle) {
  const buttons = LAYERS.map(({ id, label }, i) =>
    el("button", { title: `Show or hide on the map (press ${i + 1})`, onclick: (e) => { e.currentTarget.blur(); toggle(id); } }, `${label} (${i + 1})`));
  root.replaceChildren(el("div", {}, "Show on map"), ...buttons);
  return {
    update(layers, visible) {
      root.hidden = !visible;
      LAYERS.forEach(({ id }, i) => buttons[i].setAttribute("aria-pressed", String(layers[id])));
    },
  };
}
