// The shipyard: a panel over the game where you pick a hull and a module for every hardpoint,
// with a live preview in all 8 facings and the ship's stats. The loadout is saved in the
// browser (localStorage), so your ship is still there next visit.
import { HULLS, MODULES, modulesFor, defaultLoadout, validLoadout, shipStats, composeShip } from "./ships.js?v=15";

const STORAGE_KEY = "space-roguelike:ship";

export function loadLoadout() {
  try {
    return validLoadout(JSON.parse(localStorage.getItem(STORAGE_KEY)));
  } catch {
    return defaultLoadout("scout");
  }
}

function saveLoadout(loadout) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(loadout));
  } catch {
    // Private browsing or storage full: the ship still works, it just won't be remembered.
  }
}

const STAT_LABELS = [
  ["mass", "Mass", "t"],
  ["thrust", "Thrust", "kN"],
  ["cruise", "Cruise speed", "tiles/step"],
  ["armor", "Armour", ""],
  ["shield", "Shields", ""],
  ["damage", "Firepower", ""],
  ["sensors", "Sensors", ""],
  ["cargo", "Cargo", "t"],
];

// open(current, onSave): shows the panel. onSave(loadout) is called when the player applies it.
export function createShipyard(root) {
  let working = null;
  let onSave = null;

  root.innerHTML = `
    <div class="yard-panel" role="dialog" aria-label="Shipyard">
      <h2>Shipyard</h2>
      <div class="yard-body">
        <div class="yard-preview">
          <canvas class="yard-big" width="1" height="1"></canvas>
          <div class="yard-facings"></div>
        </div>
        <div class="yard-controls">
          <label>Name <input class="yard-name" maxlength="24"></label>
          <label>Hull <select class="yard-hull"></select></label>
          <div class="yard-hardpoints"></div>
          <table class="yard-stats"></table>
        </div>
      </div>
      <div class="yard-buttons">
        <button class="yard-cancel">Cancel (Esc)</button>
        <button class="yard-apply">Launch with this ship</button>
      </div>
    </div>`;
  const $ = (sel) => root.querySelector(sel);
  const hullSelect = $(".yard-hull");
  for (const [id, h] of Object.entries(HULLS)) {
    const o = document.createElement("option");
    o.value = id;
    o.textContent = `${h.name} (${h.size / 8}x${h.size / 8} tiles, ${h.hardpoints.length} hardpoints)`;
    hullSelect.append(o);
  }

  function refresh() {
    const hull = HULLS[working.hull];
    hullSelect.value = working.hull;
    $(".yard-name").value = working.name;

    // One dropdown per hardpoint, listing the modules that fit.
    const list = $(".yard-hardpoints");
    list.innerHTML = "";
    for (const hp of hull.hardpoints) {
      const label = document.createElement("label");
      const size = ["", "S", "M", "L"][hp.size];
      label.textContent = `${hp.label} (${hp.kind}, up to ${size}${hp.pair ? ", pair" : ""}) `;
      const sel = document.createElement("select");
      const none = document.createElement("option");
      none.value = "";
      none.textContent = "(empty)";
      sel.append(none);
      for (const [id, m] of modulesFor(hp)) {
        const o = document.createElement("option");
        o.value = id;
        o.textContent = m.name;
        sel.append(o);
      }
      sel.value = working.modules[hp.id] ?? "";
      sel.addEventListener("change", () => {
        working.modules[hp.id] = sel.value || null;
        refresh();
      });
      label.append(sel);
      list.append(label);
    }

    // Preview: the ship big, plus all 8 facings at game size x3.
    const ship = composeShip(working);
    const big = $(".yard-big");
    const scale = Math.max(2, Math.floor(220 / ship.size));
    big.width = big.height = ship.size * scale;
    const bctx = big.getContext("2d");
    bctx.imageSmoothingEnabled = false;
    bctx.drawImage(ship.facings[0], 0, 0, big.width, big.height);
    const strip = $(".yard-facings");
    strip.innerHTML = "";
    for (const f of ship.facings) {
      const c = document.createElement("canvas");
      c.width = c.height = ship.size * 2;
      const cctx = c.getContext("2d");
      cctx.imageSmoothingEnabled = false;
      cctx.drawImage(f, 0, 0, c.width, c.height);
      strip.append(c);
    }

    const stats = shipStats(working);
    $(".yard-stats").innerHTML = STAT_LABELS.map(([k, name, unit]) => `<tr><th>${name}</th><td>${stats[k]} ${unit}</td></tr>`).join("");
  }

  hullSelect.addEventListener("change", () => {
    // Keep the name; refit the new hull with its default modules.
    working = { ...defaultLoadout(hullSelect.value), name: working.name };
    refresh();
  });
  $(".yard-name").addEventListener("input", (e) => (working.name = e.target.value.slice(0, 24)));
  const close = () => (root.hidden = true);
  $(".yard-cancel").addEventListener("click", close);
  $(".yard-apply").addEventListener("click", () => {
    const final = validLoadout(working);
    saveLoadout(final);
    close();
    onSave?.(final);
  });
  // Keys typed in the panel shouldn't fly the ship.
  root.addEventListener("keydown", (e) => {
    e.stopPropagation();
    if (e.key === "Escape") close();
  });

  return {
    open(current, save) {
      working = JSON.parse(JSON.stringify(current));
      onSave = save;
      root.hidden = false;
      refresh();
      hullSelect.focus();
    },
    get isOpen() {
      return !root.hidden;
    },
  };
}

export { MODULES };
