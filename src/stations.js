// Your stations. Each stores ship designs and runs a program made of the same shards as ships:
//   { rules: [{ when, n, design, act }], order: { act, design, loop }, otherwise: { act, design } | null }
//   rules      checked first and from the top, for as long as they're there. Each uses an IF shard.
//   order      free. Done once each time you tell it to, or again and again if it holds a LOOP shard.
//   otherwise  what to do when nothing above applies. Uses an ELSE shard.
//
// A station does one job at a time and picks the next when it finishes, so the order of its
// rules matters. fleet.js runs the clock and calls `planFor` and the service's `start` and `finish`.
//
// To add a service, add it to SERVICES: { label, design, possible, start, finish }. `start` returns
// the job, with `days` it takes. Nothing else needs to know about it.
//
// Pure logic, no DOM, so tests run it in Node.
import { HULLS, validLoadout } from "./ships.js?v=23";

export const BERTHS = 4; // ships each station lets you keep
export const MAX_DESIGNS = 6;
export const MAX_COUNT = 9; // the N in "fewer than N"
const BUILD_DAYS = { scout: 15, corvette: 30, frigate: 60, cruiser: 120 };
const TUG_READY = 5; // days a tug needs besides the flight there and back

export const buildDays = (design) => BUILD_DAYS[design.loadout.hull] ?? 30;
const copy = (o) => JSON.parse(JSON.stringify(o));

// test(fleet, line). `design` and `count` say which pickers the line needs.
export const STATION_CONDITIONS = {
  below: { label: "you have fewer than", design: true, count: true, test: (fleet, l) => fleet.count(l.design) < l.n },
  lost: { label: "you lost a", design: true, test: (fleet, l) => (fleet.owed[l.design] ?? 0) > 0 },
  wreck: { label: "a wreck holds your shards", test: (fleet) => fleet.wrecks.length > 0 },
  short: { label: "a new ship is waiting for shards", test: (fleet) => fleet.ships.some((s) => s.wants) },
};

const nextWreck = (fleet, station) => {
  const taken = fleet.stations.map((s) => s.job?.wreck).filter(Boolean);
  const d = (w) => Math.hypot(w.x - station.x, w.y - station.y);
  return fleet.wrecks.filter((w) => !taken.some((t) => sameWreck(t, w))).sort((a, b) => d(a) - d(b))[0] ?? null;
};
const sameWreck = (a, b) => a.x === b.x && a.y === b.y && a.name === b.name;

export const SERVICES = {
  build: {
    label: "build one", design: true,
    possible: (fleet, station, line) => fleet.berthsUsed() < fleet.berths() && !!designOf(station, line.design),
    start(fleet, station, line) {
      const design = copy(designOf(station, line.design));
      if (fleet.owed[design.name]) fleet.owed[design.name]--;
      return { design, days: buildDays(design) };
    },
    finish: (fleet, station, job) => fleet.commission(station, job.design),
    status: (job) => `building a ${job.design.name}`,
  },
  recover: {
    label: "send a tug for the shards in a wreck",
    possible: (fleet, station) => !!nextWreck(fleet, station),
    start(fleet, station) {
      const { x, y, name } = nextWreck(fleet, station);
      return { wreck: { x, y, name }, days: Math.ceil(2 * Math.hypot(x - station.x, y - station.y)) + TUG_READY };
    },
    finish(fleet, station, job) {
      const wreck = fleet.wrecks.find((w) => sameWreck(w, job.wreck));
      if (!wreck) return; // you got there first
      fleet.salvage(wreck);
      fleet.say(`A tug from ${station.name} brings back the shards from ${wreck.name}'s wreck.`);
    },
    status: (job) => `a tug is fetching the shards from ${job.wreck.name}'s wreck`,
  },
};

export const designOf = (station, name) => station.designs.find((d) => d.name === name) ?? null;

export const newStationProgram = (design) => ({ rules: [], order: { act: "build", design, loop: false }, otherwise: null });

export const newStation = ({ x, y, name }, designs) => ({ x, y, name, designs, program: newStationProgram(designs[0].name), armed: false, job: null });

// The job a free station would take now, or null: { line, ...the program line }.
export function planFor(fleet, station) {
  const { rules, order, otherwise } = station.program;
  const can = (l) => SERVICES[l.act].possible(fleet, station, l);
  for (let i = 0; i < rules.length; i++) if (STATION_CONDITIONS[rules[i].when].test(fleet, rules[i]) && can(rules[i])) return { ...rules[i], line: i };
  if ((order.loop || station.armed) && can(order)) return { ...order, line: "order" };
  if (otherwise && can(otherwise)) return { ...otherwise, line: "else" };
  return null;
}

// Does this station rebuild a design by itself?
export const replaces = (station, design) => {
  const { rules, order, otherwise } = station.program;
  return [...rules.filter((r) => r.when === "below" || r.when === "lost"), order.loop && order, otherwise].some((l) => l && l.act === "build" && l.design === design);
};

// Fix up a station from storage. `spare` is used up like in fleet.js, whose `validProgram`
// checks the designs' programs: those are only plans, so they may ask for shards you don't have.
export function validStation(s, spare, validProgram) {
  const designs = (Array.isArray(s?.designs) ? s.designs : []).filter((d) => d && HULLS[d.loadout?.hull] && d.name).slice(0, MAX_DESIGNS)
    .map((d) => validDesign(d, validProgram));
  if (!designs.length || !Number.isFinite(s.x) || !Number.isFinite(s.y)) return null;
  const out = { ...newStation({ x: s.x, y: s.y, name: String(s.name) }, designs), armed: !!s.armed };
  const take = (k) => spare[k] > 0 && !!spare[k]--;
  const known = (l) => l && Object.hasOwn(SERVICES, l.act) && designs.some((d) => d.name === l.design);
  const p = s.program ?? {};
  for (const r of Array.isArray(p.rules) ? p.rules : []) {
    if (known(r) && Object.hasOwn(STATION_CONDITIONS, r.when) && take("if")) {
      out.program.rules.push({ when: r.when, n: Math.max(1, Math.min(MAX_COUNT, Math.floor(Number(r.n)) || 1)), design: r.design, act: r.act });
    }
  }
  if (known(p.order)) out.program.order = { act: p.order.act, design: p.order.design, loop: !!p.order.loop && take("loop") };
  if (known(p.otherwise) && take("else")) out.program.otherwise = { act: p.otherwise.act, design: p.otherwise.design };
  const j = s.job;
  if (j && Object.hasOwn(SERVICES, j.act) && Number.isFinite(j.until) && (j.act === "build" ? HULLS[j.design?.loadout?.hull] : j.wreck)) {
    out.job = j.act === "build" ? { ...j, design: validDesign(j.design, validProgram) } : j;
  }
  return out;
}

function validDesign(d, validProgram) {
  const name = String(d.name).slice(0, 24);
  return { name, loadout: { ...validLoadout(d.loadout), name }, program: validProgram(d.program, { if: Infinity, else: Infinity, loop: Infinity }), launch: d.launch !== false, flagship: !!d.flagship };
}
