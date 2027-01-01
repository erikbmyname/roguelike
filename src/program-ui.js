// The editor for a self-flying ship's program, used for ships and for the designs in stations.
import { TRIP_CONDITIONS, TRIP_ACTIONS, ORDERS, ELSE_ACTIONS, usedByProgram, tripLineText } from "./fleet.js?v=31";
import { SHARDS, limitOf, roomFor } from "./rules.js?v=31";
import { el, select } from "./mind-ui.js?v=31";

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

// A program as plain text, for ships you aren't aboard. running: the line being followed, if any.
export function programText(p, running) {
  const lines = [...p.rules.keys(), "order", ...(p.otherwise ? ["else"] : [])];
  return el("ol.program", {}, ...lines.map((l) => el(`li${l === running ? ".next" : ""}`, {}, `${l === "order" ? "ORDER " : ""}${tripLineText(p, l)}`)));
}

// p: the program. pool: the shards you own.
export function programRows(p, { pool, edit }) {
  const room = roomFor(pool, usedByProgram(p));
  const pick = (table, line, key, label) => select(options(table), line[key], edit((v) => {
    line[key] = v;
    if (line === p.otherwise && !ORDERS[v]) line.loop = false;
  }), label);
  const loop = (line) =>
    line.loop ? el("span.loop", {}, el("b.shard-loop", {}, "LOOP"), removeButton(edit(() => { line.loop = false; })))
    : room.loop > 0 && ORDERS[line.act] ? el("button.add-loop", { title: "Keep doing this job until something stops it. Wears the ship out faster.", onclick: edit(() => { line.loop = true; }) }, "+ LOOP")
    : null;
  const rows = p.rules.map((r, i) => el("div.mind-row", {},
    el("span.mind-num", {}, String(i + 1)), el("b.shard-if", {}, "IF"),
    pick(TRIP_CONDITIONS, r, "when", "Condition"), el("b", {}, "THEN"), pick(TRIP_ACTIONS, r, "act", "Action"),
    ruleTools(p.rules, i, edit)));
  rows.push(el("div.mind-row", {}, el("span.mind-num", {}, ""), el("b", {}, "ORDER"), loop(p.order), pick(ORDERS, p.order, "act", "Order")));
  if (p.otherwise) rows.push(el("div.mind-row", {}, el("span.mind-num", {}, ""), el("b.shard-else", {}, "ELSE"), loop(p.otherwise),
    pick(ELSE_ACTIONS, p.otherwise, "act", "Otherwise"), el("span.mind-tools", {}, removeButton(edit(() => { p.otherwise = null; })))));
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
