// Your stations. Each stores ship designs and runs a program, limited by your shards like a ship's:
//   { rules: [{ when, n, design, act }], order: { act, design, loop }, otherwise: { act, design } | null }
//   rules      checked first and from the top, for as long as they're there. Each counts as an IF.
//   order      free. Done once each time you tell it to, or again and again if it has a LOOP.
//   otherwise  what to do when nothing above applies. Counts as an ELSE.
//
// A station does one job at a time and picks the next when it finishes, so the order of its
// rules matters. fleet.js runs the clock and calls `planFor` and the service's `start` and `finish`.
//
// To add a service, add it to SERVICES: { label, design, possible, start, finish }. `start` returns
// the job, with `days` it takes. Nothing else needs to know about it.
//
// Pure logic, no DOM, so tests run it in Node.
import { HULLS, shipPrice, validLoadout } from "./ships.js?v=30";

export const BERTHS = 4; // ships each station lets you keep
export const MAX_DESIGNS = 6;
export const MAX_COUNT = 9; // the N in "fewer than N"
const BUILD_DAYS = { scout: 15, corvette: 30, frigate: 60, cruiser: 120 };

export const buildDays = (design) => BUILD_DAYS[design.loadout.hull] ?? 30;
const copy = (o) => JSON.parse(JSON.stringify(o));

// test(fleet, line). `design` and `count` say which pickers the line needs.
export const STATION_CONDITIONS = {
  below: { label: "you have fewer than", design: true, count: true, test: (fleet, l) => fleet.count(l.design) < l.n },
  rich: { label: "your money is at least", count: true, unit: ",000 cr", test: (fleet, l) => fleet.credits >= l.n * 1000 },
  lost: { label: "you lost a", design: true, test: (fleet, l) => (fleet.owed[l.design] ?? 0) > 0 },
};

export const designPrice = (design) => shipPrice(design.loadout);

export const SERVICES = {
  build: {
    label: "build one", design: true,
    possible: (fleet, station, line) => fleet.berthsUsed() < fleet.berths() && !!designOf(station, line.design) && designPrice(designOf(station, line.design)) <= fleet.credits,
    start(fleet, station, line) {
      const design = copy(designOf(station, line.design));
      fleet.credits -= designPrice(design);
      if (fleet.owed[design.name]) fleet.owed[design.name]--;
      return { design, days: buildDays(design) };
    },
    finish: (fleet, station, job) => fleet.commission(station, job.design),
    status: (job) => `building a ${job.design.name}`,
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

// Fix up a station from storage. `pool` limits its program and those of its designs, which
// fleet.js's `validProgram` checks. Lines for services that no longer exist are dropped.
export function validStation(s, pool, validProgram) {
  const designs = (Array.isArray(s?.designs) ? s.designs : []).filter((d) => d && HULLS[d.loadout?.hull] && d.name).slice(0, MAX_DESIGNS)
    .map((d) => validDesign(d, pool, validProgram));
  if (!designs.length || !Number.isFinite(s.x) || !Number.isFinite(s.y)) return null;
  const out = { ...newStation({ x: s.x, y: s.y, name: String(s.name) }, designs) };
  const left = { ...pool };
  const take = (k) => left[k] > 0 && !!left[k]--;
  const known = (l) => l && Object.hasOwn(SERVICES, l.act) && designs.some((d) => d.name === l.design);
  const p = s.program ?? {};
  for (const r of Array.isArray(p.rules) ? p.rules : []) {
    if (known(r) && Object.hasOwn(STATION_CONDITIONS, r.when) && take("if")) {
      out.program.rules.push({ when: r.when, n: Math.max(1, Math.min(MAX_COUNT, Math.floor(Number(r.n)) || 1)), design: r.design, act: r.act });
    }
  }
  if (known(p.order)) {
    out.program.order = { act: p.order.act, design: p.order.design, loop: !!p.order.loop && take("loop") };
    out.armed = !!s.armed;
  }
  if (known(p.otherwise) && take("else")) out.program.otherwise = { act: p.otherwise.act, design: p.otherwise.design };
  const j = s.job;
  if (j && Object.hasOwn(SERVICES, j.act) && Number.isFinite(j.until) && HULLS[j.design?.loadout?.hull]) {
    out.job = { ...j, design: validDesign(j.design, pool, validProgram) };
  }
  return out;
}

function validDesign(d, pool, validProgram) {
  const name = String(d.name).slice(0, 24);
  return { name, loadout: { ...validLoadout(d.loadout), name }, program: validProgram(d.program, pool), launch: d.launch !== false, flagship: !!d.flagship };
}
