// The editor for a self-flying ship's program, used for ships and for the designs in stations.
import { TRIP_CONDITIONS, TRIP_ACTIONS, ORDERS, ELSE_ACTIONS, usedByProgram } from "./fleet.js?v=25";
import { SHARDS, limitOf, roomFor } from "./rules.js?v=25";
import { el, select } from "./mind-ui.js?v=25";

export const options = (table) => Object.entries(table).map(([id, o]) => [id, o.label]);

// The up, down and remove buttons at the end of a rule. `edit(fn)` makes a handler that runs fn
// and then redraws.
export function ruleTools(rules, i, edit) {
  const swap = (j) => edit(() => { [rules[i], rules[j]] = [rules[j], rules[i]]; });
  return el("span.mind-tools", {},
    el("button", { title: "Move up", disabled: i === 0, onclick: swap(i - 1) }, "▲"),
    el("button", { title: "Move down", disabled: i === rules.length - 1, onclick: swap(i + 1) }, "▼"),
    removeButton(edit(() => { rules.splice(i, 1); })));
}

export const removeButton = (onclick) => el("button", { title: "Remove", onclick }, "✕");

// p: the program. pool: the shards you own. refit: may its lines change? canOrder: may the
// order change? running: the line being followed, if any.
export function programRows(p, { pool, refit, canOrder = refit, running = null, edit }) {
  const room = roomFor(pool, usedByProgram(p));
  const cls = (line) => (running === line ? ".running" : "");
  const pick = (table, line, key, label, can) => {
    const s = select(options(table), line[key], edit((v) => {
      line[key] = v;
      if (line === p.otherwise && !ORDERS[v]) line.loop = false;
    }), label);
    s.disabled = !can;
    return s;
  };
  const loop = (line) =>
    line.loop ? el("span.loop", {}, el("b.shard-loop", {}, "LOOP"), refit ? removeButton(edit(() => { line.loop = false; })) : null)
    : refit && room.loop > 0 && ORDERS[line.act] ? el("button.add-loop", { title: "Keep doing this job until something stops it. Wears the ship out faster.", onclick: edit(() => { line.loop = true; }) }, "+ LOOP")
    : null;
  const rows = p.rules.map((r, i) => el(`div.mind-row${cls(i)}`, {},
    el("span.mind-num", {}, String(i + 1)), el("b.shard-if", {}, "IF"),
    pick(TRIP_CONDITIONS, r, "when", "Condition", refit), el("b", {}, "THEN"), pick(TRIP_ACTIONS, r, "act", "Action", refit),
    refit ? ruleTools(p.rules, i, edit) : null));
  rows.push(el(`div.mind-row${cls("order")}`, {}, el("span.mind-num", {}, ""), el("b", {}, "ORDER"), loop(p.order), pick(ORDERS, p.order, "act", "Order", canOrder)));
  if (p.otherwise) rows.push(el(`div.mind-row${cls("else")}`, {}, el("span.mind-num", {}, ""), el("b.shard-else", {}, "ELSE"), loop(p.otherwise),
    pick(ELSE_ACTIONS, p.otherwise, "act", "Otherwise", refit), el("span.mind-tools", {}, refit ? removeButton(edit(() => { p.otherwise = null; })) : null)));
  return el("div.mind-rows", {}, ...rows);
}

// The text on a button that adds an IF, ELSE or LOOP. `room` is how many more fit.
export const addText = (k, pool, room) => `+ ${SHARDS[k].word} (${pool[k] ? `${limitOf(pool, k) - room[k]} of ${limitOf(pool, k)} used` : "not found yet"})`;

// The buttons that add a line.
export function addLineButtons(p, { pool, edit }) {
  const room = roomFor(pool, usedByProgram(p));
  return el("div.mind-add", {},
    el("button", { disabled: room.if < 1, onclick: edit(() => { p.rules.push({ when: p.rules.some((r) => r.when === "hull_low") ? "wear_high" : "hull_low", act: "dock" }); }) }, addText("if", pool, room)),
    p.otherwise ? null : el("button", { disabled: room.else < 1, onclick: edit(() => { p.otherwise = { act: "dock", loop: false }; }) }, addText("else", pool, room)),
    p.order.loop ? null : el("button", { disabled: room.loop < 1, onclick: edit(() => { p.order.loop = true; }) }, addText("loop", pool, room)));
}
