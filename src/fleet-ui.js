// The fleet screen: what each ship is doing, its program, your stations, and the latest reports.
// The ships themselves are in fleet.js.
import { MAX_WEAR, DAY, NAME_LENGTH, hasShards } from "./fleet.js?v=29";
import { planFor } from "./stations.js?v=29";
import { HULLS } from "./ships.js?v=29";
import { held, cargoText, money } from "./goods.js?v=29";
import { el } from "./mind-ui.js?v=29";
import { programRows, programText, addLineButtons } from "./program-ui.js?v=29";
import { stationsTab } from "./station-ui.js?v=29";

const STORAGE_KEY = "space-roguelike:fleet";
const FEW_REPORTS = 4;

export function loadFleet() {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_KEY));
  } catch {
    return null; // Unreadable or blocked storage: start fresh.
  }
}

export function saveFleet(fleet, seedText) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ ...fleet.toJSON(), seedText }));
  } catch {
    // Private browsing or storage full: it still works, it just won't be remembered.
  }
}

// What a ship is doing, in a few words.
function status(fleet, ship) {
  const days = Math.max(1, Math.ceil((ship.until - fleet.time) / DAY));
  const left = `${days} day${days === 1 ? "" : "s"}`;
  const name = (p) => fleet.placeName(p);
  switch (ship.phase) {
    case "piloted": return "you are aboard";
    case "docked": return `docked at ${name(ship)}`;
    case "waiting": return `waiting at ${name(ship)}${ship.until === null ? "" : ", exposed to husks"}`;
    case "travel": return `${ship.trade ? ship.trade.step === "buy" ? `off to buy ${ship.trade.good}` : `bringing ${ship.trade.good}` : "flying"} to ${name(ship.to)}, ${left}`.replace(/^(off to buy \w+) to/, "$1 at");
    case "survey": return `surveying ${name(ship)}`;
    case "market": return `${ship.stalled ? "waiting for better prices" : ship.trade?.step === "buy" ? "loading" : "unloading"} at ${name(ship)}`;
    case "repair": return `under repair at ${name(ship)}, ${left}`;
    case "adrift": return `broken down at ${name(ship)}, ${left}`;
  }
}

// A bar small enough for a ship's line. The numbers are in its tooltip and the ship's details.
const meter = (label, value, max, cls) => {
  const fill = el(`span.fill.${cls}`);
  fill.style.width = `${Math.max(0, Math.min(100, (100 * value) / max))}%`;
  return el("span.meter", { title: `${label} ${value}/${max}` }, el("span.meter-label", {}, label), el("span.track", {}, fill));
};

// on: { jump(ship), rename(ship, name), sendOut(ship), recall(ship), order(station), scan(station, ship), edited(), wait(), closed() }
export function createFleetScreen(root, on) {
  let fleet = null, poolNow = null, tab = "ships", openShip = null, allNews = false;

  // One line per ship. Clicking it opens the rest underneath, one ship at a time.
  function shipRow(ship) {
    const isOpen = ship === openShip, piloted = ship.phase === "piloted";
    const recharge = fleet.jumpAt === null ? 0 : Math.ceil((fleet.jumpAt - fleet.time) / DAY);
    const doing = status(fleet, ship);
    const name = el("b.ship-name", {}, ship.name);
    const toggle = el("button.ship-toggle", { ariaExpanded: String(isOpen), title: `${ship.name}: ${doing}`, onclick: () => {
      openShip = isOpen ? null : ship;
      redraw();
      root.querySelector(`[data-ship="${fleet.ships.indexOf(ship)}"]`)?.focus({ preventScroll: true });
    }, data: { ship: fleet.ships.indexOf(ship) } },
      el("span.ship-arrow", {}, isOpen ? "▾" : "▸"), name, el("span.ship-status", {}, doing),
      meter("Hull", ship.hull, ship.maxHull, "hull"), meter("Wear", ship.wear, MAX_WEAR, "heat"));
    return el(`div.ship-row${piloted ? ".piloted" : ""}`, {},
      el("div.ship-line", {}, toggle,
        el("div.fight-buttons", {},
          fleet.isIdle(ship) ? el("button.think", { title: "Send it out to follow its program", onclick: () => on.sendOut(ship) }, "Send out") : null,
          piloted ? null : el("button.jump", { disabled: !fleet.canJump(ship), title: recharge ? `Your jump is ready in ${recharge} day${recharge === 1 ? "" : "s"}` : "Take the controls of this ship, wherever it is", onclick: () => on.jump(ship) },
            recharge ? `Jump (${recharge}d)` : "Jump"))),
      isOpen ? shipDetails(ship, name) : null);
  }

  function shipDetails(ship, title) {
    const p = ship.program, pool = poolNow(), piloted = ship.phase === "piloted";
    const edit = (fn) => (v) => { fn(v); on.edited(); };
    const canRecall = ["travel", "survey", "waiting", "market"].includes(ship.phase) && !ship.recalled;
    return el("div.ship-details", {},
      el("div.ship-facts", {}, nameField(ship, title),
        el("span.narrow-only", {}, status(fleet, ship)),
        el("span", {}, `${HULLS[ship.loadout.hull].name}${ship.name === ship.base ? "" : `, ${ship.base} design`}`),
        el("span", {}, `Hull ${ship.hull}/${ship.maxHull}`), el("span", {}, `Wear ${ship.wear}/${MAX_WEAR}`),
        el("span", {}, `Hold ${held(ship.cargo)}/${fleet.hold(ship)}${held(ship.cargo) ? ` (${cargoText(ship.cargo)})` : ""}`),
        ship.earned ? el("span", {}, `Earned ${money(ship.earned)}`) : null,
        canRecall ? el("div.fight-buttons", {}, el("button", { title: "Bring it back to the nearest dock", onclick: () => on.recall(ship) }, "Recall")) : null),
      piloted ? el("p", {}, "What it does when you jump to another ship. IF lines are checked first, from the top. Then the order runs: once, or over and over with a LOOP. ELSE is for when nothing else applies.") : null,
      piloted ? programRows(p, { pool, edit }) : programText(p, fleet.isIdle(ship) ? null : ship.line),
      piloted ? el("p.mind-lore", {}, `${hasShards(ship) ? "It starts on these as soon as you leave." : "Without an IF, ELSE or LOOP it won't follow its order. It sits where you leave it, and husks in that system can shoot at it."} Leave it near a station and it docks there first.`) : null,
      piloted ? addLineButtons(p, { pool, edit }) : el("p.mind-lore", {}, "Jump aboard to change its rules."));
  }

  // Updates the title in place rather than redrawing, because a redraw between pressing and
  // releasing the mouse would swallow the click that left the field.
  function nameField(ship, title) {
    const input = el("input", { value: ship.name, maxLength: NAME_LENGTH, spellcheck: false, title: "Leave it blank for the name it was built with" });
    input.addEventListener("change", () => {
      on.rename(ship, input.value);
      input.value = title.textContent = ship.name;
    });
    // Letters typed here aren't shortcuts.
    input.addEventListener("keydown", (e) => {
      e.stopPropagation();
      if (e.key === "Escape") input.value = ship.name;
      if (e.key === "Escape" || e.key === "Enter") input.blur();
    });
    return el("label", {}, "Name ", input);
  }

  function reports() {
    const shown = allNews ? fleet.news : fleet.news.slice(0, FEW_REPORTS), more = fleet.news.length - FEW_REPORTS;
    return el("div.fleet-news", {}, el("h3", {}, "Reports"),
      ...(shown.length ? shown.map((r) => el(`div${r.lost ? ".blame" : ""}`, {}, el("span.day", {}, `Day ${r.day} `), r.text, r.fix ? el("p", {}, `Try this: ${r.fix}`) : null))
        : [el("div.mind-empty", {}, "Nothing yet.")]),
      more > 0 ? el("button.more", { onclick: () => { allNews = !allNews; redraw(); } }, allNews ? "Show fewer" : `Show ${more} more`) : null);
  }

  function render() {
    root.replaceChildren(el("div.yard-panel.mind-panel", { role: "dialog", ariaLabel: "Fleet" },
      el("h2", {}, `Fleet, day ${Math.floor(fleet.time / DAY)}`, el("span.ship-status", {}, `  ${money(fleet.credits)}`)),
      el("div.tabs", {}, ...[["ships", `Ships (${fleet.ships.length})`], ["stations", `Stations (${fleet.stations.length})`]].map(([id, text]) =>
        el(`button${tab === id ? ".on" : ""}`, { onclick: () => { tab = id; render(); } }, text))),
      ...(tab === "stations" ? stationsTab(fleet, poolNow(), on) : [
        el("div.ship-list", {}, ...[...fleet.ships].sort((a, b) => (b.phase === "piloted") - (a.phase === "piloted")).map(shipRow)),
        el("p.mind-lore", {}, "Click a ship to name it and see its rules.")]),
      reports(),
      el("div.yard-buttons", {},
        el("button", { disabled: fleet.nextEvent() === null && !fleet.stations.some((s) => planFor(fleet, s)), onclick: on.wait }, "Wait for news"),
        el("button.yard-apply", { onclick: close }, "Done (Esc)"))));
  }

  function redraw() {
    const scroll = root.firstChild?.scrollTop ?? 0;
    render();
    root.firstChild.scrollTop = scroll;
  }

  function close() {
    root.hidden = true;
    on.closed();
  }

  return {
    // pool(): the shards you own.
    open(f, pool, show = "ships") {
      tab = show;
      fleet = f;
      poolNow = pool;
      root.hidden = false;
      render();
    },
    refresh() {
      if (!root.hidden) redraw();
    },
    close,
    status,
    get isOpen() { return !root.hidden; },
  };
}
