// The station screen: its market, and what else you can do while docked. Prices are in goods.js, and
// buying and selling in fleet.js.
import { GOODS, MARKETS, role, held, costOf, incomeOf, money } from "./goods.js?v=30";
import { el } from "./mind-ui.js?v=30";

const NEARBY = 20; // stations compared for "best price elsewhere"
const ROLE_TEXT = { makes: "makes it", wants: "wants it", takes: "" };

// on: { trade(good, n), charter(), shipyard(), stations(), closed() }. n is negative to sell.
export function createDockScreen(root, on) {
  let fleet = null, market = null, note = null;

  // The best price for a good among the nearest other stations you know: { price, m, days }, or null.
  function bestElsewhere(good) {
    let best = null;
    const near = fleet.findPorts().filter((m) => m.x !== market.x || m.y !== market.y)
      .map((m) => ({ m, days: Math.max(1, Math.round(Math.hypot(m.x - market.x, m.y - market.y))) }))
      .sort((a, b) => a.days - b.days).slice(0, NEARBY);
    for (const { m, days } of near) {
      const price = fleet.price(m, good) * (1 - fleet.fee(m));
      if (!best || price > best.price) best = { price, m, days };
    }
    return best;
  }

  function goodRow(good) {
    const ship = fleet.pilot, r = role(market.kind, good), price = fleet.price(market, good), fee = fleet.fee(market);
    const have = ship.cargo[good] ?? 0, most = fleet.canBuy(ship, market, good), best = bestElsewhere(good);
    const buyAt = price * (1 + fee), sellAt = price * (1 - fee);
    // Worth carrying there? Only for what you can buy here or already hold.
    const from = have ? sellAt : r === "makes" ? buyAt : null;
    const gain = best && from !== null ? Math.round((best.price / from - 1) * 100) : null;
    const button = (n, text, title) => el("button", { disabled: n === 0, title, onclick: () => on.trade(good, n) }, text);
    const swatch = el("span.swatch");
    swatch.style.background = GOODS[good].color;
    return el(`tr${have ? ".held" : ""}`, {},
      el("td", {}, swatch, ` ${GOODS[good].name}`, el(`span.role.${r}`, {}, ` ${ROLE_TEXT[r]}`)),
      el("td.num", {}, r === "makes" ? buyAt.toFixed(0) : "–"),
      el("td.num", {}, sellAt.toFixed(0)),
      el("td.num", {}, have ? String(have) : ""),
      el("td", {}, el("div.fight-buttons", {},
        r === "makes" ? button(Math.min(1, most), "Buy 1", "") : null,
        r === "makes" ? button(most, most ? `Buy ${most}` : "Buy max", most ? `For ${money(costOf(price, good, most, fee))}` : fleet.room(ship) ? "You can't afford any" : "Your hold is full") : null,
        have > 1 ? button(-1, "Sell 1", "") : null,
        have ? button(-have, `Sell ${have}`, `For ${money(incomeOf(price, good, have, fee))}`) : null)),
      el("td.best", {}, best ? el("span", {}, `${best.price.toFixed(0)} at ${best.m.name}, ${best.days} days`, gain > 5 ? el("b.gain", {}, ` +${gain}%`) : null) : "–"));
  }

  function render() {
    const ship = fleet.pilot, mine = fleet.stationAt(market), kind = MARKETS[market.kind], price = fleet.charterPrice();
    const scroll = root.firstChild?.scrollTop ?? 0;
    root.replaceChildren(el("div.yard-panel.mind-panel", { role: "dialog", ariaLabel: "Station" },
      el("h2", {}, `${market.name} Station: ${kind.name}${mine ? " (yours)" : ""}`),
      note ? el("div.mind-note", {}, note) : null,
      el("div.dock-facts", {}, el("b", {}, money(fleet.credits)), el("span", {}, `Hold ${held(ship.cargo)} of ${fleet.hold(ship)}`), el("span", {}, `${ship.name}, hull ${Math.ceil(ship.hull)}/${ship.maxHull}`)),
      el("div.table-wrap", {}, el("table.market", {},
        el("tr", {}, ...["Good", "Buy", "Sell", "Have", "", "Sells best nearby"].map((t) => el("th", {}, t))),
        ...Object.keys(GOODS).map(goodRow))),
      el("p.mind-lore", {}, `Prices fall as you sell, rise as you buy, and drift back over a few weeks. ${mine ? "You own this station, so you trade without its 5% fee." : "They include the station's 5% fee."}${fleet.findPorts().length < 2 ? " You don't know any other station to compare with yet. Explorers find them." : ""}`),
      el("div.yard-buttons.dock-buttons", {},
        el("button", { onclick: on.shipyard }, "Shipyard (F)"),
        mine ? el("button", { onclick: on.stations }, "Station program")
          : el("button", { disabled: fleet.credits < price, title: "4 more berths, a shipbuilder you can program, and no fees here", onclick: on.charter }, `Charter it, ${money(price)}`),
        el("button.yard-apply", { onclick: close }, "Undock (Esc)"))));
    root.firstChild.scrollTop = scroll;
  }

  function close() {
    root.hidden = true;
    on.closed();
  }

  return {
    open(f, m, message = null) {
      fleet = f;
      market = m;
      note = message;
      root.hidden = false;
      render();
    },
    refresh() { if (!root.hidden) render(); },
    hide() { root.hidden = true; },
    close,
    get isOpen() { return !root.hidden; },
  };
}
