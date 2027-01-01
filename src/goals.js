// What to do next: a list of first steps and milestones, each with a reward. The first one not yet
// met shows in the top bar, but they can be met in any order.
//
// Each `met` gets { fleet, progress }, as in main.js. Pure logic, no DOM.
import { HULLS } from "./ships.js?v=29";
import { dangerAt } from "./region.js?v=29";

const cleared = (p) => Object.values(p.cleared).flatMap((system) => Object.values(system));
const usesShards = (program) => program.rules.length > 0 || !!program.otherwise;
const order = Object.keys(HULLS);

export const GOALS = [
  { id: "enter", text: "Fly onto a star and press Enter to visit its system", reward: 50, met: ({ fleet }) => fleet.stats.entered > 0 || Object.values(fleet.known).includes(1) },
  { id: "salvage", text: "Destroy a husk (red dot on the minimap), then fly onto its wreck and press Enter", reward: 100, met: ({ progress }) => cleared(progress).includes(null) },
  { id: "think", text: "Open the ship's mind (T) and use the ELSE you found", reward: 100, met: ({ progress }) => !!progress.mind.otherwise },
  { id: "sell", text: "Dock at a station and sell your relics", reward: 100, met: ({ fleet }) => fleet.stats.sold > 0 },
  { id: "explore", text: "Open the fleet (G) and send Pathfinder out to survey", reward: 150, met: ({ fleet }) => Object.values(fleet.known).filter((k) => k === 2).length > 1 },
  { id: "map", text: "Find 5 stations. Press V on a map to see their markets", reward: 200, met: ({ fleet }) => fleet.findPorts().length >= 5 },
  { id: "profit", text: "Sell 1,000 cr of goods. Each market shows who pays best for what it makes", reward: 200, met: ({ fleet }) => fleet.stats.sold >= 1000 },
  { id: "hauler", text: "Order a Packrat from your home port (G, Stations), a ship that trades by itself", reward: 300, met: ({ fleet }) => fleet.stats.hauled > 0 },
  { id: "upgrade", text: "Dock and buy yourself a Corvette or better in the shipyard (F)", reward: 400, met: ({ fleet }) => fleet.pilot?.flagship && order.indexOf(fleet.pilot.loadout.hull) > 0 },
  { id: "replace", text: "Give your home port an IF, so it replaces the ships you lose", reward: 500, met: ({ fleet }) => fleet.stations.some((s) => usesShards(s.program) || s.program.order.loop) },
  { id: "charter", text: "Dock at another station and charter it", reward: 500, met: ({ fleet }) => fleet.stations.length > 1 },
  { id: "fleet", text: "Have 6 ships", reward: 800, met: ({ fleet }) => fleet.ships.length >= 6 },
  { id: "deeper", text: "Visit a system in the mid arms, closer to the core", reward: 1000, met: ({ fleet }) => visited(fleet, 2) },
  { id: "rich", text: "Save up 20,000 cr", reward: 1000, met: ({ fleet }) => fleet.credits >= 20000 },
  { id: "frigate", text: "Fly a Frigate or better", reward: 2000, met: ({ fleet }) => order.indexOf(fleet.pilot?.loadout.hull) > 1 },
  { id: "inner", text: "Visit a system in the inner arms", reward: 3000, met: ({ fleet }) => visited(fleet, 3) },
  { id: "core", text: "Visit a system in the galactic core", reward: 10000, met: ({ fleet }) => visited(fleet, 4) },
];

const visited = (fleet, tier) => Object.entries(fleet.known).some(([k, v]) => v === 1 && dangerAt(...k.split(",").map(Number)).tier >= tier);

export const nextGoal = (fleet) => GOALS.find((g) => !fleet.goals.includes(g.id)) ?? null;

// Marks the goals that have been met and pays for them. Returns the new ones.
export function checkGoals(game, pay = true) {
  const { fleet } = game;
  const met = GOALS.filter((g) => !fleet.goals.includes(g.id) && g.met(game));
  for (const g of met) {
    fleet.goals.push(g.id);
    if (pay) fleet.credits += g.reward;
  }
  return met;
}
