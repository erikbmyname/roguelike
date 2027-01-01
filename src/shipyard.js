// The shipyard: a panel over the game where you pick a hull and a module for every hardpoint,
// with a live preview in all 8 facings and the ship's stats. Parts are bought at a
// station. Anywhere else it's for planning. Each ship's loadout is saved with the fleet.
import { HULLS, MODULES, modulesFor, modulePrice, refitPrice, defaultLoadout, validLoadout, shipStats, composeShip } from "./ships.js?v=31";
import { money } from "./goods.js?v=31";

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

// open(current, { docked, credits, held }, onSave): shows the panel. `held` is the cargo that has to fit.
// onSave(loadout, price) is called when the player applies it.
export function createShipyard(root) {
  let working = null;
  let onSave = null;
  let original = null, terms = null, onClose = null;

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
      <p class="yard-price"></p>
      <div class="yard-buttons">
        <button class="yard-cancel">Cancel (Esc)</button>
        <button class="yard-apply"></button>
      </div>
    </div>`;
  const $ = (sel) => root.querySelector(sel);
  const hullSelect = $(".yard-hull");
  for (const [id, h] of Object.entries(HULLS)) {
    const o = document.createElement("option");
    o.value = id;
    o.textContent = `${h.name}, ${money(h.price)} (${h.hardpoints.length} hardpoints)`;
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
        o.textContent = `${m.name}, ${money(modulePrice(id) * (hp.pair ? 2 : 1))}`;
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

    const price = refitPrice(original, working), same = price === 0 && JSON.stringify(original.modules) === JSON.stringify(working.modules) && original.hull === working.hull;
    const why = same ? "" : !terms.docked ? "You can plan here, but parts are only sold at stations. Dock at one to buy."
      : terms.held > stats.cargo ? `Your cargo (${terms.held}) won't fit in a hold of ${stats.cargo}. Sell some first.`
      : price > terms.credits ? `That's ${money(price - terms.credits)} more than you have.` : "";
    $(".yard-price").textContent = `${price < 0 ? `You get ${money(-price)} back` : same ? "No changes to pay for" : `This refit costs ${money(price)}`}. You have ${money(terms.credits)}. ${why || "Old parts are taken back at half price."}`;
    $(".yard-price").classList.toggle("no", !!why);
    const apply = $(".yard-apply");
    apply.disabled = !!why;
    apply.textContent = same ? "Done" : price > 0 ? `Buy for ${money(price)}` : "Refit";
  }

  hullSelect.addEventListener("change", () => {
    // Keep the name; refit the new hull with its default modules.
    working = { ...defaultLoadout(hullSelect.value), name: working.name };
    refresh();
  });
  $(".yard-name").addEventListener("input", (e) => (working.name = e.target.value.slice(0, 24)));
  const close = () => { root.hidden = true; onClose?.(); };
  $(".yard-cancel").addEventListener("click", close);
  $(".yard-apply").addEventListener("click", () => {
    const final = validLoadout(working), price = refitPrice(original, final);
    root.hidden = true;
    onSave?.(final, price);
    onClose?.();
  });
  // Keys typed in the panel shouldn't fly the ship.
  root.addEventListener("keydown", (e) => {
    e.stopPropagation();
    if (e.key === "Escape") close();
  });

  return {
    open(current, where, save, closed) {
      onClose = closed;
      working = JSON.parse(JSON.stringify(current));
      original = current;
      terms = where;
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
