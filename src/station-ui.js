// The Stations tab of the fleet screen: what each station is doing, its program, and the ship
// designs it stores. The stations themselves are in stations.js and fleet.js.
import { DAY, usedByProgram, shardList } from "./fleet.js?v=23";
import { STATION_CONDITIONS, SERVICES, MAX_COUNT, buildDays, designOf } from "./stations.js?v=23";
import { HULLS, shipStats } from "./ships.js?v=23";
import { el, select, bar } from "./mind-ui.js?v=23";
import { options, ruleTools, removeButton, programRows, addLineButtons } from "./program-ui.js?v=23";

const ANY = { if: Infinity, else: Infinity, loop: Infinity };
const openDesigns = new Set(); // "station|design", the ones whose rules are showing

export function stationsTab(fleet, spare, on) {
  const here = fleet.pilot && fleet.stationAt(fleet.pilot);
  return [
    el("p", {}, "A station builds ships from the designs it stores, one job at a time. IF lines are checked first, from the top, for as long as they're there. The order runs once when you tell it to, or over and over with a LOOP. ELSE is for when nothing else applies."),
    el("p", {}, `Berths: ${fleet.berthsUsed()} of ${fleet.berths()} used. Each station has 4, and docking at another one makes it yours.`),
    ...[...fleet.stations].sort((a, b) => (b === here) - (a === here)).map((s) => stationCard(fleet, s, spare, on, s === here)),
  ];
}

function stationCard(fleet, station, spare, on, here) {
  const p = station.program, { job, designs } = station;
  const edit = (fn) => (v) => { fn(v); on.edited(); };
  const names = designs.map((d) => [d.name, d.name]);
  const design = (line) => select(names, line.design, edit((v) => { line.design = v; }), "Design");
  const act = (line) => select(options(SERVICES), line.act, edit((v) => { line.act = v; }), "Service");
  const cls = (line) => (job?.line === line ? ".running" : "");

  const rows = p.rules.map((r, i) => {
    const c = STATION_CONDITIONS[r.when];
    return el(`div.mind-row${cls(i)}`, {},
      el("span.mind-num", {}, String(i + 1)), el("b.shard-if", {}, "IF"),
      select(options(STATION_CONDITIONS), r.when, edit((v) => { r.when = v; }), "Condition"),
      c.count ? select(Array.from({ length: MAX_COUNT }, (_, n) => [String(n + 1), String(n + 1)]), String(r.n), edit((v) => { r.n = Number(v); }), "How many") : null,
      c.design ? design(r) : null,
      el("b", {}, "THEN"), act(r), !c.design && SERVICES[r.act].design ? design(r) : null,
      ruleTools(p.rules, i, edit));
  });
  const { order, otherwise } = p;
  rows.push(el(`div.mind-row${cls("order")}`, {}, el("span.mind-num", {}, ""), el("b", {}, "ORDER"),
    order.loop ? el("span.loop", {}, el("b.shard-loop", {}, "LOOP"), removeButton(edit(() => { order.loop = false; })))
    : spare.loop > 0 ? el("button.add-loop", { title: "Keep doing this until the berths are full.", onclick: edit(() => { order.loop = true; }) }, "+ LOOP") : null,
    act(order), SERVICES[order.act].design ? design(order) : null,
    order.loop ? null : el("span.mind-tools", {}, el("button.go", {
      disabled: station.armed || (!job && !SERVICES[order.act].possible(fleet, station, order)),
      title: "Do this once. It needs no shards.", onclick: () => on.order(station),
    }, station.armed ? "Queued" : "Do it once"))));
  if (otherwise) rows.push(el(`div.mind-row${cls("else")}`, {}, el("span.mind-num", {}, ""), el("b.shard-else", {}, "ELSE"), act(otherwise), SERVICES[otherwise.act].design ? design(otherwise) : null,
    el("span.mind-tools", {}, removeButton(edit(() => { p.otherwise = null; })))));

  const days = job ? Math.max(1, Math.ceil((job.until - fleet.time) / DAY)) : 0;
  const status = job ? `${SERVICES[job.act].status(job)}, ${days} day${days === 1 ? "" : "s"} left` : "idle";
  const full = fleet.berthsUsed() >= fleet.berths();
  const docked = fleet.ships.filter((s) => fleet.canScan(station, s));
  const first = designs[0].name;
  return el(`div.ship-card${here ? ".piloted" : ""}`, {},
    el("h3", {}, station.name, el("span.ship-status", {}, ` ${status}${here ? " (you are here)" : ""}`)),
    job ? el("div.ship-bars", {}, bar("Work", Math.floor((fleet.time - job.start) / DAY), Math.ceil((job.until - job.start) / DAY), "shield")) : null,
    el("div.mind-rows", {}, ...rows),
    full ? el("p.mind-lore", {}, "Your berths are full, so no station can build until a ship is lost or you dock at another station.") : null,
    el("div.mind-add", {},
      el("button", { disabled: spare.if < 1, onclick: edit(() => { p.rules.push({ when: "below", n: Math.max(1, Math.min(MAX_COUNT, fleet.count(first))), design: first, act: "build" }); }) }, `+ IF (${spare.if} spare)`),
      el("button", { disabled: spare.else < 1 || !!otherwise, onclick: edit(() => { p.otherwise = { act: "recover", design: first }; }) }, `+ ELSE (${spare.else} spare)`),
      el("button", { disabled: spare.loop < 1 || order.loop, onclick: edit(() => { order.loop = true; }) }, `+ LOOP (${spare.loop} spare)`)),
    spare.if + spare.else + spare.loop < 1 ? el("p.mind-lore", {}, "No spare shards. \"Do it once\" works without any. To make a station act by itself, free a shard from your own ship's mind (T) or salvage husk wrecks.") : null,
    el("h4", {}, "Ship designs"),
    ...designs.map((d) => designCard(fleet, station, d, edit)),
    el("div.fight-buttons", {}, ...docked.map((s) => el("button", { title: "Copies its hull, modules and rules", onclick: () => on.scan(station, s) },
      designOf(station, s.base) ? `Update the ${s.base} design${s.name === s.base ? "" : ` from ${s.name}`}` : `Store ${s.name} as a design`))),
    docked.length ? null : el("p.mind-lore", {}, "Dock a ship here to store its hull, modules and rules as a design."));
}

function designCard(fleet, station, d, edit) {
  const key = `${station.x},${station.y}|${d.name}`, open = openDesigns.has(key), { program } = station;
  const stats = shipStats(d.loadout), cost = shardList(usedByProgram(d.program));
  const uses = [...program.rules, program.order, program.otherwise].filter((l) => l?.design === d.name && (SERVICES[l.act].design || STATION_CONDITIONS[l.when]?.design)).length;
  return el("div.design", {},
    el("div.mind-row", {},
      el("b", {}, d.name), el("span", {}, `${HULLS[d.loadout.hull].name}, ${stats.damage} firepower, ${buildDays(d)} days, ${cost ? `needs ${cost}` : "no shards"}`),
      el("span.mind-tools", {},
        select([["out", "then send it out"], ["dock", "then keep it docked"]], d.launch ? "out" : "dock", edit((v) => { d.launch = v === "out"; }), "When it is built"),
        el("button", { onclick: edit(() => { open ? openDesigns.delete(key) : openDesigns.add(key); }) }, open ? "Hide rules" : "Edit rules"),
        el("button", { title: uses ? "The station's program uses this design" : "Delete this design", disabled: uses > 0 || station.designs.length < 2, onclick: edit(() => { station.designs = station.designs.filter((o) => o !== d); }) }, "✕"))),
    open ? el("div.design-rules", {},
      el("p.mind-lore", {}, "Writing rules here is free. Each ship built takes the shards it needs from your spare ones, and waits in dock if there aren't enough."),
      programRows(d.program, { spare: ANY, refit: true, edit }), addLineButtons(d.program, { spare: ANY, edit, count: false })) : null);
}
