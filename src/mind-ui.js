// The screens for ship minds and combat: the rule editor, the panel shown during a fight,
// and the report after a loss. Each takes data and callbacks; the game itself is in main.js.
import { SHARDS, CONDITIONS, ACTIONS, LOOP_COUNTS, startingMind, validMind, usedShards, roomFor, limitOf, lineText, lineName } from "./rules.js?v=30";
import { distance, explainLoss, SIGHT } from "./combat.js?v=30";

const STORAGE_KEY = "space-roguelike:mind";

// What's kept in the browser: { mind, kills, seed, cleared }. `cleared` belongs to one galaxy
// (`seed`): { star seed: { husk id: null once salvaged, or its wreck [x, y, shard] } }.
export function loadProgress() {
  let saved = null;
  try {
    saved = JSON.parse(localStorage.getItem(STORAGE_KEY));
  } catch {
    // Unreadable or blocked storage: start fresh.
  }
  const cleared = saved?.cleared && typeof saved.cleared === "object" ? saved.cleared : {};
  return { mind: validMind(saved?.mind), kills: Math.max(0, Math.floor(Number(saved?.kills)) || 0), seed: saved?.seed ?? null, cleared };
}

export function saveProgress(p) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(p));
  } catch {
    // Private browsing or storage full: it still works, it just won't be remembered.
  }
}

// el("div.cls", { onclick }, ...children). Text goes in as text, never as HTML.
export function el(spec, props = {}, ...children) {
  const [tag, ...classes] = spec.split(".");
  const node = document.createElement(tag);
  if (classes.length) node.className = classes.join(" ");
  const { data, ...rest } = props;
  Object.assign(node, rest);
  Object.assign(node.dataset, data);
  node.append(...children.filter((c) => c !== null && c !== false));
  return node;
}

export function select(options, value, onchange, label) {
  const s = el("select", { ariaLabel: label }, ...options.map(([v, text]) => el("option", { value: v }, text)));
  s.value = value;
  s.addEventListener("change", () => onchange(s.value));
  return s;
}

// --- The rule editor ------------------------------------------------------------------

export function createMindEditor(root) {
  let mind = null, onChange = null, onClose = null, note = null, confirming = false;

  const changed = () => {
    onChange(mind);
    render();
  };

  // LOOP sits on a line, in front of its action: a button to add one, then how many repeats.
  function loopControl(line) {
    if (!line.loop) {
      if (roomFor(mind.shards, usedShards(mind)).loop < 1) return null;
      return el("button.add-loop", { title: "Repeat this action in one turn. Every repeat runs hotter.", onclick: () => addLoop(line) }, "+ LOOP");
    }
    return el("span.loop", {},
      select(LOOP_COUNTS.map((n) => [String(n), `LOOP x${n}`]), String(line.loop), (v) => { line.loop = Number(v); changed(); }, "Repeat"),
      el("button", { title: "Remove the LOOP", onclick: () => { line.loop = 0; changed(); } }, "✕"));
  }

  function addLoop(line) {
    line.loop = LOOP_COUNTS[0];
    changed();
  }

  const actionSelect = (line) => select(Object.entries(ACTIONS).map(([id, a]) => [id, `${a.label} (${a.hint})`]), line.act, (v) => {
    line.act = v;
    changed();
  }, "Action");

  function render() {
    const used = usedShards(mind), room = roomFor(mind.shards, used);
    const rows = mind.rules.map((r, i) => {
      const swap = (j) => () => {
        [mind.rules[i], mind.rules[j]] = [mind.rules[j], mind.rules[i]];
        changed();
      };
      return el("div.mind-row", {},
        el("span.mind-num", {}, String(i + 1)),
        el("b.shard-if", {}, "IF"),
        select(Object.entries(CONDITIONS).map(([id, c]) => [id, c.label]), r.when, (v) => { r.when = v; changed(); }, "Condition"),
        el("b", {}, "THEN"), loopControl(r), actionSelect(r),
        el("span.mind-tools", {},
          el("button", { title: "Move up", disabled: i === 0, onclick: swap(i - 1) }, "▲"),
          el("button", { title: "Move down", disabled: i === mind.rules.length - 1, onclick: swap(i + 1) }, "▼"),
          el("button", { title: "Remove", onclick: () => {
            mind.rules.splice(i, 1);
            if (!mind.rules.length) mind.otherwise = null;
            changed();
          } }, "✕")));
    });
    if (mind.otherwise) rows.push(el("div.mind-row", {},
      el("span.mind-num", {}, ""), el("b.shard-else", {}, "ELSE"), loopControl(mind.otherwise), actionSelect(mind.otherwise),
      el("span.mind-tools", {}, el("button", { title: "Remove", onclick: () => { mind.otherwise = null; changed(); } }, "✕"))));

    const addText = (k) => `+ ${SHARDS[k].word} (${used[k]} of ${limitOf(mind.shards, k)} used)`;
    const free = [...mind.rules, mind.otherwise].filter((l) => l && !l.loop);
    const unlooped = free.find((l) => l.act === "fire") ?? free[0];
    const shards = Object.entries(SHARDS).map(([k, s]) => {
      const have = mind.shards[k];
      return el(`div.shard${have ? "" : ".missing"}`, {},
        el(`b.shard-${k}`, {}, s.word), ` ${s.name}`,
        el("div", {}, have ? s.gives : "Not found yet. Salvage husk wrecks."),
        el("div.shard-count", {}, have ? k === "else" ? "You own it. Every ship and station can use one." : `You own ${have}. Every ship and station can use up to ${have}.` : ""));
    });

    root.replaceChildren(el("div.yard-panel.mind-panel", { role: "dialog", ariaLabel: "Ship's mind" },
      el("h2", {}, "Ship's mind"),
      note ? el("div.mind-note", {}, note) : null,
      el("p.mind-lore", {}, "Thinking machines are outlawed, and every working one was destroyed. These shards are what's left. Each still knows how to do one kind of thinking, and all your ships and stations share them."),
      el("div.shards", {}, ...shards),
      el("p", {}, "Checked from the top each turn. The first line that applies is what your ship does."),
      el("div.mind-rows", {}, ...(rows.length ? rows : [el("div.mind-empty", {}, "No rules. You fly every turn by hand.")])),
      el("div.mind-add", {},
        el("button", { disabled: room.if < 1, onclick: () => { mind.rules.push({ when: "in_range", act: "fire", loop: 0 }); changed(); } }, addText("if")),
        mind.shards.else ? el("button", { disabled: !!mind.otherwise || !mind.rules.length, onclick: () => { mind.otherwise = { act: "approach", loop: 0 }; changed(); } }, addText("else")) : null,
        // Goes on the first line that fires, or else the first line without one.
        mind.shards.loop ? el("button", { disabled: room.loop < 1 || !unlooped, title: "Adds a LOOP to a line. You can also add one on the line itself.", onclick: () => addLoop(unlooped) }, addText("loop")) : null),
      el("div.yard-buttons", {},
        el("button", { onclick: () => {
          if (!confirming) { confirming = true; return render(); }
          confirming = false;
          mind = startingMind();
          changed();
        } }, confirming ? "Lose every shard? Click to confirm" : "Start over with one IF"),
        el("button.yard-apply", { onclick: close }, "Done (Esc)"))));
  }

  function close() {
    root.hidden = true;
    onClose?.();
  }

  return {
    // change(mind) runs after every edit; closed() when the panel shuts.
    open(current, change, { message = null, closed = null } = {}) {
      mind = structuredClone(current);
      onChange = change;
      onClose = closed;
      note = message;
      confirming = false;
      root.hidden = false;
      render();
    },
    close,
    get isOpen() { return !root.hidden; },
  };
}

// --- The fight panel ------------------------------------------------------------------

export function bar(label, value, max, cls) {
  const fill = el(`div.fill.${cls}`);
  fill.style.width = `${max ? Math.max(0, Math.min(100, (value / max) * 100)) : 0}%`;
  return el("div.bar", {}, el("span", {}, label), el("div.track", {}, fill), el("span.num", {}, max ? `${Math.round(value)}/${max}` : "none"));
}

const bars = (u) => [
  bar("Hull", u.hull, u.maxHull, "hull"),
  u.maxShield ? bar("Shield", u.shield, u.maxShield, "shield") : null,
  bar("Heat", u.heat, u.maxHeat, "heat"),
];

function program(p, { active, known }) {
  const lines = p.rules.map((_, i) => i).concat(p.otherwise ? ["else"] : []);
  return el("ol.program", {}, ...lines.map((r) => {
    const seen = !known || known.has(r);
    return el(`li${r === active ? ".next" : ""}${seen ? "" : ".unknown"}`, {}, seen ? lineText(p, r) : "???");
  }));
}

// on: { think, auto, act(id), edit }
export function createFightPanel(root, on) {
  // Buttons drop focus after a click, so Space keeps meaning "let the mind act".
  const button = (spec, props, text) => el(spec, { ...props, onclick: (e) => { e.currentTarget.blur(); props.onclick(); } }, text);
  return {
    // odds: how the fight would end if you followed the mind, see forecast() in combat.js.
    update(fight, auto, status, odds) {
      root.hidden = !fight;
      if (!fight) return root.replaceChildren();
      const { hero } = fight, foe = fight.target;
      const next = fight.next();
      root.replaceChildren(
        el("div.fight-side", {},
          el("h3", {}, hero.name, hero.overheated ? el("em", {}, " shut down") : null),
          ...bars(hero),
          program(hero.program, { active: next?.rule })),
        foe ? el("div.fight-side", {},
          el("h3", {}, `${foe.name}, ${distance(hero, foe)} tiles away`, foe.overheated ? el("em", {}, " overheated: hits do double") : null),
          ...bars(foe),
          program(foe.program, { known: foe.seen }),
          fight.foes.length > 1 ? el("div", {}, `${fight.foes.length} husks are awake`) : null) : null,
        el("div.fight-status", {}, status),
        odds ? el(`div.odds${odds.won ? "" : ".bad"}`, {}, odds.won ? `${next || hero.overheated ? "Your" : "Close in by hand (2), and your"} rules win this with ${odds.hull} hull left.`
          : `Your rules ${odds.won === false ? "lose" : "don't win"} this. Change them (T), or retreat (3) until you're more than ${SIGHT} tiles away.`) : null,
        el("div.fight-buttons", {},
          button("button.think", { onclick: on.think }, hero.overheated ? "Wait it out (Space)" : next ? "Follow the mind (Space)" : "No rule applies"),
          button(`button${auto ? ".on" : ""}`, { onclick: on.auto }, auto ? "Stop auto (P)" : "Auto (P)"),
          button("button", { onclick: on.edit }, "Edit rules (T)")),
        el("div.fight-buttons", {}, el("span", {}, "By hand:"),
          ...Object.entries(ACTIONS).map(([id, a], i) => button("button", { title: a.hint, onclick: () => on.act(id) }, `${i + 1} ${a.label}`))));
      // An idle mind can't act: the button only explains why.
      if (!next && !hero.overheated) root.querySelector(".think").classList.add("idle");
    },
  };
}

// --- The loss report ------------------------------------------------------------------

export function createLossReport(root) {
  let actions = null;
  return {
    // on: { edit, done }. `next` names the ship you wake up in; without one the run is over and
    // `summary` says how it went.
    open(history, { name, next, summary }, on) {
      actions = on;
      const { findings, byLine } = explainLoss(history);
      const top = findings[0];
      const label = (h) => (h.shutdown ? "Shut down" : h.rule === null ? "You" : lineName(h.rule));
      const what = (h) => h.shutdown ? "overheated, no turn"
        : `${h.act === "move" ? "moved" : ACTIONS[h.act]?.label ?? "drifted"}${h.times > 1 ? ` x${h.times}` : ""}${h.ok ? "" : ` (${h.why})`}${h.overheated ? ", overheated" : ""}`;
      root.replaceChildren(el("div.yard-panel.report", { role: "dialog", ariaLabel: "Loss report" },
        el("h2", {}, `${name} was destroyed on turn ${history.length}`),
        next ? null : el("div.run-over", {}, el("b", {}, "That was your last ship. The run is over."), el("p", {}, summary)),
        el("div.blame", {},
          el("div", {}, top.rule === null ? "What let you down" : "The rule that let you down"),
          el("b", {}, top.line ?? "Flying by hand"),
          el("p", {}, top.text),
          el("p", {}, `Try this: ${top.fix}`)),
        ...findings.slice(1, 3).map((f) => el("p", {}, `Also: ${f.text}`)),
        history[0].hull < history[0].maxHull * 0.7 ? el("p", {}, `You also went in damaged, with ${history[0].hull} of ${history[0].maxHull} hull. Your hull recovers slowly as you fly.`) : null,
        el("table", {}, el("tr", {}, ...["Who decided", "Turns", "Dealt", "Taken"].map((t) => el("th", {}, t))),
          ...byLine.map((t) => el("tr", {}, el("td", {}, t.shutdown ? "Shut down from overheating" : t.line ?? "You, by hand"),
            ...[t.turns, t.dealt, t.taken].map((n) => el("td", {}, String(n)))))),
        el("details", {}, el("summary", {}, "Turn by turn"),
          el("table", {}, el("tr", {}, ...["Turn", "By", "Action", "Range", "Heat", "Dealt", "Taken", "Hull"].map((t) => el("th", {}, t))),
            ...history.map((h) => el(`tr${!h.shutdown && h.rule === top.rule && h.line === top.line ? ".blamed" : ""}`, {},
              ...[h.turn, label(h), what(h), h.distance, h.heat, h.dealt, h.taken, h.hullAfter].map((v) => el("td", {}, String(v))))))),
        el("div.yard-buttons", {},
          el("button", { onclick: on.edit }, "Edit rules (T)"),
          el("button.yard-apply", { onclick: on.done }, next ? `Wake up aboard ${next} (Enter)` : "Start a new galaxy (Enter)"))));
      root.hidden = false;
    },
    close() { root.hidden = true; },
    key(e) {
      if (e.key === "Enter") actions.done();
      else if (e.key === "t") actions.edit();
      else return;
      e.preventDefault();
    },
    get isOpen() { return !root.hidden; },
  };
}
