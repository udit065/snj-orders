// Order to dispatch: for every open sales order, where its goods are right now.
// Open order lines take goods in order of due date: first ready stock in the company's own
// godowns, then pieces sitting with makers (cutters, stitchers, dyers...), and whatever is left
// has not been started. For the not-started part, the BOM from Tally says what material it
// needs, against the material in stock. Everything is read from Tally's data on this site;
// nothing is written anywhere.
const express = require("express");
const db = require("./db");
const { withProgress, today } = require("./orders");
const { holdings, godownKind } = require("./production");

const round = (n) => Math.round((n || 0) * 1000) / 1000;
const key = (item, size) => `${item}\u0001${size || ""}`;
const STAGE_OF_KIND = { cutter: "cutting", "in-house stitcher": "stitching", dyer: "dyeing", outside: "with makers" };

// Supply per item and size: ready stock, and what each maker godown holds.
function supplyFrom(rows) {
  const ready = new Map();
  const makers = new Map();
  for (const r of rows) {
    if (!(r.qty > 0)) continue;
    const k = key(r.item, r.batch);
    if (godownKind(r.godown) === "SNJ") ready.set(k, round((ready.get(k) || 0) + r.qty));
    else (makers.get(k) || makers.set(k, []).get(k)).push({ godown: r.godown, stage: STAGE_OF_KIND[godownKind(r.godown)] || "with makers", qty: r.qty });
  }
  return { ready, makers };
}

// Give each order line its share of the supply, earliest due first (then oldest order).
// Returns per line: ready, at makers (with where), not started.
function allocate(lines, supply) {
  const ready = new Map(supply.ready);
  const makers = new Map([...supply.makers].map(([k, v]) => [k, v.map((x) => ({ ...x }))]));
  const sorted = [...lines].sort((a, b) => (a.due || "9999").localeCompare(b.due || "9999")
    || a.date.localeCompare(b.date) || a.number.localeCompare(b.number));
  const out = new Map();
  for (const l of sorted) {
    const k = key(l.item, l.size);
    let need = l.left;
    const fromStock = Math.min(need, ready.get(k) || 0);
    ready.set(k, round((ready.get(k) || 0) - fromStock));
    need = round(need - fromStock);
    const at = [];
    for (const m of makers.get(k) || []) {
      if (need <= 0) break;
      const take = Math.min(need, m.qty);
      if (take <= 0) continue;
      m.qty = round(m.qty - take);
      need = round(need - take);
      at.push({ godown: m.godown, stage: m.stage, qty: round(take) });
    }
    out.set(l.id, { ready: round(fromStock), at_makers: round(at.reduce((a, x) => a + x.qty, 0)), where: at, not_started: round(need) });
  }
  return out;
}

// One word for where an order stands, from its lines' shares.
function stageOf(t) {
  if (!t.left) return "done";
  if (t.not_started > 0.0005) return t.ready > 0.0005 || t.at_makers > 0.0005 ? "part started" : "not started";
  if (t.at_makers > 0.0005) return "at makers";
  return "ready";
}

// Material for the not-started quantities, from the BOM: { material: { need, unit, have } }.
function materials(notStarted, boms, stock) {
  const byItem = new Map(boms.map((b) => [b.item, b]));
  const need = new Map();
  const noBom = new Set();
  for (const { item, qty } of notStarted) {
    const b = byItem.get(item);
    if (!b) { noBom.add(item); continue; }
    const per = b.per_qty || 1;
    for (const c of b.components) {
      const m = need.get(c.item) || { item: c.item, unit: c.unit || "", need: 0, for_items: new Set() };
      m.need = round(m.need + (qty / per) * c.qty);
      m.for_items.add(item);
      need.set(c.item, m);
    }
  }
  const rows = [...need.values()].map((m) => {
    const have = round(stock.get(m.item) || 0);
    return { item: m.item, unit: m.unit, need: m.need, have, short: round(Math.max(0, m.need - have)), for_items: m.for_items.size };
  }).sort((a, b) => b.short - a.short || a.item.localeCompare(b.item));
  return { rows, no_bom: [...noBom].sort() };
}

async function build() {
  const orders = await db.Order.find({ kind: "sales", status: { $in: ["pending", "partly"] }, cancelled: { $ne: true } }).lean();
  const progress = await withProgress(orders, { kind: "sales", party: { $in: [...new Set(orders.map((o) => o.party))] } });
  const lines = [];
  for (const o of orders) {
    (progress.get(o.guid) || []).forEach((l, i) => {
      if (l.left > 0) lines.push({ id: `${o.guid}#${i}`, guid: o.guid, number: o.number, date: o.date, party: o.party,
        item: l.item, size: l.size || "", unit: l.unit || "", left: l.left, qty: l.qty, sent: l.sent, due: l.due_date || "" });
    });
  }
  const rows = await holdings();
  const share = allocate(lines, supplyFrom(rows));
  const stock = new Map();
  for (const r of rows) if (r.qty > 0 && godownKind(r.godown) === "SNJ") stock.set(r.item, round((stock.get(r.item) || 0) + r.qty));
  let survey = null;
  try { survey = JSON.parse((await db.getMeta("tally_survey")) || "null"); } catch { survey = null; }
  return { orders, lines: lines.map((l) => ({ ...l, ...share.get(l.id) })), stock, boms: survey?.bom || [],
    production_from: await db.getMeta("production_from") };
}

function summarise(o, ls, now) {
  const sum = (f) => round(ls.reduce((a, l) => a + l[f], 0));
  const t = { left: sum("left"), ready: sum("ready"), at_makers: sum("at_makers"), not_started: sum("not_started") };
  const dues = ls.map((l) => l.due).filter(Boolean).sort();
  const stages = [...new Set(ls.flatMap((l) => l.where.map((w) => w.stage)))];
  return { guid: o.guid, number: o.number, date: o.date, party: o.party, due: dues[0] || "",
    late: !!(dues[0] && dues[0] < now), ...t, stage: stageOf(t), maker_stages: stages, units: [...new Set(ls.map((l) => l.unit))] };
}

function routes({ requireLogin, requireStaff }) {
  const r = express.Router();
  r.use("/tracker", requireLogin, requireStaff);

  r.get("/tracker", async (req, res) => {
    const { orders, lines, stock, boms, production_from } = await build();
    const now = today();
    const byOrder = new Map();
    for (const l of lines) (byOrder.get(l.guid) || byOrder.set(l.guid, []).get(l.guid)).push(l);
    const list = orders.filter((o) => byOrder.has(o.guid)).map((o) => summarise(o, byOrder.get(o.guid), now))
      .sort((a, b) => (a.due || "9999").localeCompare(b.due || "9999") || a.date.localeCompare(b.date));
    const notStarted = new Map();
    for (const l of lines) if (l.not_started > 0) notStarted.set(l.item, round((notStarted.get(l.item) || 0) + l.not_started));
    const mat = materials([...notStarted].map(([item, qty]) => ({ item, qty })), boms, stock);
    const count = (f) => list.filter(f).length;
    res.json({ orders: list, today: now, production_from,
      counts: { open: list.length, late: count((o) => o.late), ready: count((o) => o.stage === "ready"),
        at_makers: count((o) => o.stage === "at makers"), not_started: count((o) => o.stage === "not started" || o.stage === "part started") },
      materials: mat.rows.slice(0, 200), materials_short: mat.rows.filter((m) => m.short > 0).length,
      no_bom: mat.no_bom.length, bom_known: boms.length > 0 });
  });

  r.get("/tracker/:guid", async (req, res) => {
    const { orders, lines, stock, boms } = await build();
    const o = orders.find((x) => x.guid === req.params.guid);
    if (!o) return res.status(404).json({ detail: "This order is not open, or not found" });
    const ls = lines.filter((l) => l.guid === o.guid);
    const notStarted = new Map();
    for (const l of ls) if (l.not_started > 0) notStarted.set(l.item, round((notStarted.get(l.item) || 0) + l.not_started));
    const mat = materials([...notStarted].map(([item, qty]) => ({ item, qty })), boms, stock);
    res.json({ order: summarise(o, ls, today()), lines: ls, materials: mat.rows, no_bom: mat.no_bom.length, bom_known: boms.length > 0 });
  });
  return r;
}

module.exports = { routes, allocate, supplyFrom, stageOf, materials };
