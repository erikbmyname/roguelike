// The fleet screen: what each ship is doing, its program, and the latest reports.
// The ships themselves are in fleet.js.
import { TRIP_CONDITIONS, TRIP_ACTIONS, ORDERS, ELSE_ACTIONS, MAX_WEAR, DAY, usedByProgram } from "./fleet.js?v=22";
import { el, select, bar } from "./mind-ui.js?v=22";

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

const options = (table) => Object.entries(table).map(([id, o]) => [id, o.label]);

// What a ship is doing, in a few words.
function status(fleet, ship) {
  const days = Math.max(1, Math.ceil((ship.until - fleet.time) / DAY));
  const left = `${days} day${days === 1 ? "" : "s"}`;
  const name = (p) => fleet.placeName(p);
  switch (ship.phase) {
    case "piloted": return "you are aboard";
    case "docked": return `docked at ${name(ship)}`;
    case "waiting": return `waiting at ${name(ship)}${ship.until === null ? "" : ", exposed to husks"}`;
    case "travel": return `flying to ${name(ship.to)}, ${left}`;
    case "survey": return `surveying ${name(ship)}`;
    case "repair": return `under repair at ${name(ship)}, ${left}`;
    case "adrift": return `broken down at ${name(ship)}, ${left}`;
    case "lost": return `lost, replacement in ${left}`;
  }
}

// on: { jump(ship), sendOut(ship), recall(ship), edited(), wait(), closed() }
export function createFleetScreen(root, on) {
  let fleet = null, spareNow = null;

  function shipCard(ship) {
    const p = ship.program, spare = spareNow();
    const refit = fleet.canRefit(ship), idle = fleet.isIdle(ship);
    const lost = ship.phase === "lost", piloted = ship.phase === "piloted";
    const recharge = fleet.jumpAt === null ? 0 : Math.ceil((fleet.jumpAt - fleet.time) / DAY);
    const shards = Object.values(usedByProgram(p)).some(Boolean);
    const edit = (fn) => (v) => { fn(v); on.edited(); };
    const pick = (table, line, key, label, can) => {
      const s = select(options(table), line[key], edit((v) => {
        line[key] = v;
        if (line === p.otherwise && !ORDERS[v]) line.loop = false;
      }), label);
      s.disabled = !can;
      return s;
    };
    const running = (line) => (!idle && !lost && ship.line === line ? ".running" : "");
    const remove = (fn) => (refit ? el("button", { title: "Remove, and get the shard back", onclick: edit(fn) }, "✕") : null);
    const loop = (line) =>
      line.loop ? el("span.loop", {}, el("b.shard-loop", {}, "LOOP"), remove(() => { line.loop = false; }))
      : refit && spare.loop > 0 && ORDERS[line.act] ? el("button.add-loop", { title: "Keep doing this job until something stops it. Wears the ship out faster.", onclick: edit(() => { line.loop = true; }) }, "+ LOOP")
      : null;

    const rows = p.rules.map((r, i) => {
      const swap = (j) => edit(() => { [p.rules[i], p.rules[j]] = [p.rules[j], p.rules[i]]; });
      return el(`div.mind-row${running(i)}`, {},
        el("span.mind-num", {}, String(i + 1)), el("b.shard-if", {}, "IF"),
        pick(TRIP_CONDITIONS, r, "when", "Condition", refit), el("b", {}, "THEN"), pick(TRIP_ACTIONS, r, "act", "Action", refit),
        refit ? el("span.mind-tools", {},
          el("button", { title: "Move up", disabled: i === 0, onclick: swap(i - 1) }, "▲"),
          el("button", { title: "Move down", disabled: i === p.rules.length - 1, onclick: swap(i + 1) }, "▼"),
          remove(() => { p.rules.splice(i, 1); })) : null);
    });
    rows.push(el(`div.mind-row${running("order")}`, {}, el("span.mind-num", {}, ""), el("b", {}, "ORDER"), loop(p.order), pick(ORDERS, p.order, "act", "Order", refit || idle)));
    if (p.otherwise) rows.push(el(`div.mind-row${running("else")}`, {}, el("span.mind-num", {}, ""), el("b.shard-else", {}, "ELSE"), loop(p.otherwise),
      pick(ELSE_ACTIONS, p.otherwise, "act", "Otherwise", refit), el("span.mind-tools", {}, remove(() => { p.otherwise = null; }))));

    const canRecall = ["travel", "survey", "waiting"].includes(ship.phase) && !ship.recalled;
    return el(`div.ship-card${piloted ? ".piloted" : ""}`, {},
      el("h3", {}, ship.name, el("span.ship-status", {}, ` ${status(fleet, ship)}`)),
      lost ? null : el("div.ship-bars", {}, bar("Hull", ship.hull, ship.maxHull, "hull"), bar("Wear", ship.wear, MAX_WEAR, "heat")),
      piloted ? el("p", {}, "What it does when you jump to another ship:") : null,
      lost ? null : el("div.mind-rows", {}, ...rows),
      piloted ? el("p.mind-lore", {}, `${shards ? "It starts on these as soon as you leave." : "With no shards here it won't follow its order. It sits where you leave it, and husks in that system can shoot at it."} Leave it near a station and it docks there first.`) : null,
      refit ? el("div.mind-add", {},
        el("button", { disabled: spare.if < 1, onclick: edit(() => { p.rules.push({ when: p.rules.some((r) => r.when === "hull_low") ? "wear_high" : "hull_low", act: "dock" }); }) }, `+ IF (${spare.if} spare)`),
        el("button", { disabled: spare.else < 1 || !!p.otherwise, onclick: edit(() => { p.otherwise = { act: "dock", loop: false }; }) }, `+ ELSE (${spare.else} spare)`),
        el("button", { disabled: spare.loop < 1 || p.order.loop, onclick: edit(() => { p.order.loop = true; }) }, `+ LOOP (${spare.loop} spare)`))
      : lost ? null : el("p.mind-lore", {}, "Its shards can only be changed while it is docked."),
      refit && spare.if + spare.else + spare.loop < 1 ? el("p.mind-lore", {}, "No spare shards. Free some from your own ship's mind (T), or salvage husk wrecks.") : null,
      el("div.fight-buttons", {},
        lost || piloted ? null : el("button.jump", { disabled: !fleet.canJump(ship), title: "Take the controls of this ship, wherever it is", onclick: () => on.jump(ship) },
          recharge ? `Jump aboard (ready in ${recharge} day${recharge === 1 ? "" : "s"})` : "Jump aboard"),
        idle ? el("button.think", { onclick: () => on.sendOut(ship) }, "Send it out") : null,
        canRecall ? el("button", { onclick: () => on.recall(ship) }, "Recall to the nearest dock") : null));
  }

  function render() {
    root.replaceChildren(el("div.yard-panel.mind-panel", { role: "dialog", ariaLabel: "Fleet" },
      el("h2", {}, `Fleet, day ${Math.floor(fleet.time / DAY)}`),
      el("p", {}, "You fly one ship and can jump to any other. The rest fly themselves. IF lines are checked first, from the top. Then the order runs: once, or over and over with a LOOP. ELSE is for when nothing else applies."),
      ...[...fleet.ships].sort((a, b) => (b.phase === "piloted") - (a.phase === "piloted")).map(shipCard),
      el("div.fleet-news", {}, el("h3", {}, "Reports"),
        ...(fleet.news.length ? fleet.news.map((r) => el(`div${r.lost ? ".blame" : ""}`, {}, el("span.day", {}, `Day ${r.day} `), r.text, r.fix ? el("p", {}, `Try this: ${r.fix}`) : null))
          : [el("div.mind-empty", {}, "Nothing yet.")])),
      el("div.yard-buttons", {},
        el("button", { disabled: fleet.nextEvent() === null, onclick: on.wait }, "Wait for news"),
        el("button.yard-apply", { onclick: close }, "Done (Esc)"))));
  }

  function close() {
    root.hidden = true;
    on.closed();
  }

  return {
    // spare(): shards nobody is using.
    open(f, spare) {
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
