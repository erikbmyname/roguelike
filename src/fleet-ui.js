// The fleet screen: what each ship is doing, its program, your stations, and the latest reports.
// The ships themselves are in fleet.js.
import { MAX_WEAR, DAY, usedByProgram, shardList } from "./fleet.js?v=23";
import { planFor } from "./stations.js?v=23";
import { el, bar } from "./mind-ui.js?v=23";
import { programRows, addLineButtons } from "./program-ui.js?v=23";
import { stationsTab } from "./station-ui.js?v=23";

const STORAGE_KEY = "space-roguelike:fleet";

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
    case "docked": return `docked at ${name(ship)}${ship.wants ? ", waiting for shards" : ""}`;
    case "waiting": return `waiting at ${name(ship)}${ship.until === null ? "" : ", exposed to husks"}`;
    case "travel": return `flying to ${name(ship.to)}, ${left}`;
    case "survey": return `surveying ${name(ship)}`;
    case "repair": return `under repair at ${name(ship)}, ${left}`;
    case "adrift": return `broken down at ${name(ship)}, ${left}`;
  }
}

// on: { jump(ship), sendOut(ship), recall(ship), order(station), scan(station, ship), edited(), wait(), closed() }
export function createFleetScreen(root, on) {
  let fleet = null, spareNow = null, tab = "ships";

  function shipCard(ship) {
    const p = ship.program, spare = spareNow();
    const refit = fleet.canRefit(ship), idle = fleet.isIdle(ship);
    const piloted = ship.phase === "piloted";
    const recharge = fleet.jumpAt === null ? 0 : Math.ceil((fleet.jumpAt - fleet.time) / DAY);
    const shards = Object.values(usedByProgram(p)).some(Boolean);
    // Once you change its rules by hand, a new ship stops waiting for the ones in its design.
    const edit = (fn) => (v) => { fn(v); ship.wants = null; on.edited(); };
    const missing = ship.wants && fleet.missing(ship.wants);
    const canRecall = ["travel", "survey", "waiting"].includes(ship.phase) && !ship.recalled;
    return el(`div.ship-card${piloted ? ".piloted" : ""}`, {},
      el("h3", {}, ship.name, el("span.ship-status", {}, ` ${status(fleet, ship)}`)),
      el("div.ship-bars", {}, bar("Hull", ship.hull, ship.maxHull, "hull"), bar("Wear", ship.wear, MAX_WEAR, "heat")),
      piloted ? el("p", {}, "What it does when you jump to another ship:") : null,
      missing ? el("p", {}, `Newly built. It sets out by itself once you have ${shardList(missing)} more to spare.`) : null,
      programRows(p, { spare, refit, canOrder: refit || idle, running: idle ? null : ship.line, edit }),
      piloted ? el("p.mind-lore", {}, `${shards ? "It starts on these as soon as you leave." : "With no shards here it won't follow its order. It sits where you leave it, and husks in that system can shoot at it."} Leave it near a station and it docks there first.`) : null,
      refit ? addLineButtons(p, { spare, edit }) : el("p.mind-lore", {}, "Its shards can only be changed while it is docked."),
      refit && spare.if + spare.else + spare.loop < 1 ? el("p.mind-lore", {}, "No spare shards. Free some from your own ship's mind (T), or salvage husk wrecks.") : null,
      el("div.fight-buttons", {},
        piloted ? null : el("button.jump", { disabled: !fleet.canJump(ship), title: "Take the controls of this ship, wherever it is", onclick: () => on.jump(ship) },
          recharge ? `Jump aboard (ready in ${recharge} day${recharge === 1 ? "" : "s"})` : "Jump aboard"),
        idle ? el("button.think", { onclick: () => on.sendOut(ship) }, ship.wants ? "Send it out without them" : "Send it out") : null,
        canRecall ? el("button", { onclick: () => on.recall(ship) }, "Recall to the nearest dock") : null));
  }

  function render() {
    root.replaceChildren(el("div.yard-panel.mind-panel", { role: "dialog", ariaLabel: "Fleet" },
      el("h2", {}, `Fleet, day ${Math.floor(fleet.time / DAY)}`),
      el("div.tabs", {}, ...[["ships", `Ships (${fleet.ships.length})`], ["stations", `Stations (${fleet.stations.length})`]].map(([id, text]) =>
        el(`button${tab === id ? ".on" : ""}`, { onclick: () => { tab = id; render(); } }, text))),
      ...(tab === "stations" ? stationsTab(fleet, spareNow(), on) : [
        el("p", {}, "You fly one ship and can jump to any other. The rest fly themselves. IF lines are checked first, from the top. Then the order runs: once, or over and over with a LOOP. ELSE is for when nothing else applies."),
        ...[...fleet.ships].sort((a, b) => (b.phase === "piloted") - (a.phase === "piloted")).map(shipCard)]),
      el("div.fleet-news", {}, el("h3", {}, "Reports"),
        ...(fleet.news.length ? fleet.news.map((r) => el(`div${r.lost ? ".blame" : ""}`, {}, el("span.day", {}, `Day ${r.day} `), r.text, r.fix ? el("p", {}, `Try this: ${r.fix}`) : null))
          : [el("div.mind-empty", {}, "Nothing yet.")])),
      el("div.yard-buttons", {},
        el("button", { disabled: fleet.nextEvent() === null && !fleet.stations.some((s) => planFor(fleet, s)), onclick: on.wait }, "Wait for news"),
        el("button.yard-apply", { onclick: close }, "Done (Esc)"))));
  }

  function close() {
    root.hidden = true;
    on.closed();
  }

  return {
    // spare(): shards nobody is using.
    open(f, spare, show = "ships") {
      tab = show;
      fleet = f;
      spareNow = spare;
      root.hidden = false;
      render();
    },
    refresh() {
      if (root.hidden) return;
      const scroll = root.firstChild?.scrollTop ?? 0;
      render();
      root.firstChild.scrollTop = scroll;
    },
    close,
    status,
    get isOpen() { return !root.hidden; },
  };
}
