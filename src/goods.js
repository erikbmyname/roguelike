// Goods, the kinds of station that make and want them, and what they cost. See "Trade and money"
// in DESIGN.md.
//
// A price is a pure function of the market, the good, the day and `pressure`, which is how far
// recent trades have pushed it. Pressure is the only thing stored, and only where someone traded.
//
// Pure logic, no DOM, so tests run it in Node.
import { hash2 } from "./rng.js?v=31";
import { TERRAIN } from "./tiles.js?v=31";

export const GOODS = {
  ice: { name: "Ice", base: 10, color: "#b8e0f0" },
  ore: { name: "Ore", base: 14, color: "#c49a6c" },
  food: { name: "Food", base: 20, color: "#8fd06a" },
  gas: { name: "Gas", base: 24, color: "#e0b060" },
  alloys: { name: "Alloys", base: 45, color: "#a8b4c8" },
  machines: { name: "Machines", base: 80, color: "#9fb4ff" },
  relics: { name: "Relics", base: 120, color: "#ff8a8a" },
};
const INDEX = Object.fromEntries(Object.keys(GOODS).map((g, i) => [g, i]));

// What a station trades follows from the world it orbits.
export const MARKETS = {
  farm: { name: "Farm", makes: ["food"], wants: ["ice", "gas", "machines"] },
  workshop: { name: "Workshop", makes: ["machines"], wants: ["food", "gas", "alloys"] },
  forge: { name: "Forge", makes: ["alloys"], wants: ["ice", "ore", "food"] },
  mine: { name: "Deep mine", makes: ["ice", "ore"], wants: ["food", "gas", "machines"] },
  skimmer: { name: "Skimmer", makes: ["gas"], wants: ["ice", "food", "alloys"] },
};

// The market of the system with this body layout, or null if it has no station. All the stations
// round one star share a market, set by the first one's world.
export function marketKind(bodies, seed) {
  const world = bodies.find((b) => b.kind === TERRAIN.STATION)?.parent?.kind;
  if (!world) return null;
  if (world === TERRAIN.PLANET_LAVA) return "forge";
  if (world === TERRAIN.PLANET_ICE) return "mine";
  if (world === TERRAIN.GAS_GIANT) return "skimmer";
  return hash2(1, 2, seed ^ 0x3a7) < 0.5 ? "farm" : "workshop";
}

const MADE = 0.65, WANTED = 1.35, ELSEWHERE = 0.8;
export const FEE = 0.05;
const DEPTH = 8000; // trading about this much of a good moves its price by a factor of e
const HALF_LIFE = 15; // days for half the pressure to wear off

export const role = (kind, good) => (MARKETS[kind].makes.includes(good) ? "makes" : MARKETS[kind].wants.includes(good) || good === "relics" ? "wants" : "takes");
export const sells = (kind, good) => role(kind, good) === "makes";

const depthOf = (good) => DEPTH / GOODS[good].base;

// pressure: { v, day } or undefined.
export const pressureNow = (p, day) => (p ? p.v * 2 ** (-Math.max(0, day - p.day) / HALF_LIFE) : 0);

// The price of the next unit, before the station's fee. market: { kind, seed }.
export function priceAt({ kind, seed }, good, day, pressure) {
  const i = INDEX[good], r = role(kind, good);
  const place = 0.85 + 0.3 * hash2(i, 11, seed);
  const season = 1 + 0.12 * Math.sin(Math.PI * 2 * (day / (60 + 80 * hash2(i, 12, seed)) + hash2(i, 13, seed)));
  const share = good === "relics" ? 1 : r === "makes" ? MADE : r === "wants" ? WANTED : ELSEWHERE;
  return GOODS[good].base * share * place * season * Math.exp(pressureNow(pressure, day));
}

// What n units cost to buy, or bring in when sold. Each unit moves the price for the next, and
// rounding always favours the station, so splitting a trade up never pays.
export const costOf = (price, good, n, fee = FEE) => Math.ceil(price * (1 + fee) * depthOf(good) * (Math.exp(n / depthOf(good)) - 1) - 1e-9);
export const incomeOf = (price, good, n, fee = FEE) => Math.floor(price * (1 - fee) * depthOf(good) * (1 - Math.exp(-n / depthOf(good))) + 1e-9);

// How far buying (n > 0) or selling (n < 0) n units moves the price.
export const push = (good, n) => n / depthOf(good);

// The most units `credits` can buy.
export function affordable(price, good, credits, fee = FEE) {
  const d = depthOf(good);
  let n = Math.max(0, Math.floor(d * Math.log(1 + Math.max(0, credits) / (price * (1 + fee) * d))));
  while (n > 0 && costOf(price, good, n, fee) > credits) n--;
  return n;
}

export const held = (cargo) => Object.values(cargo).reduce((a, b) => a + b, 0);
export const cargoText = (cargo) => Object.entries(cargo).filter(([, n]) => n).map(([g, n]) => `${n} ${GOODS[g].name.toLowerCase()}`).join(", ");
export const validCargo = (c) => Object.fromEntries(Object.keys(GOODS).map((g) => [g, Math.max(0, Math.floor(Number(c?.[g])) || 0)]).filter(([, n]) => n));
export const money = (n) => `${Math.floor(n).toLocaleString("en-US")} cr`;
