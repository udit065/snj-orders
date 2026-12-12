// Production from Tally (read only): every voucher that moves goods between godowns, and the
// item masters' opening stock by godown. A maker is a godown in Tally, so what a maker holds is
// opening + what came in - what went out. The bridge sends a period at a time.
const express = require("express");
const mongoose = require("mongoose");
const db = require("./db");

const { Schema } = mongoose;
const lineSchema = new Schema({
  side: String, item: String, godown: String, batch: String, qty: Number, unit: String,
}, { _id: false });
const prodSchema = new Schema({
  guid: { type: String, unique: true }, master_id: String, date: String, type: String, base: String,
  number: String, party: String, narration: String, lines: [lineSchema],
});
prodSchema.index({ date: 1 });
prodSchema.index({ "lines.godown": 1, date: -1 });
const ProdVoucher = mongoose.models.ProdVoucher || mongoose.model("ProdVoucher", prodSchema);
const StockOpening = mongoose.models.StockOpening || mongoose.model("StockOpening", new Schema({
  item: String, godown: { type: String, index: true }, batch: String, qty: Number, unit: String,
}));

const isDate = (s) => /^\d{4}-\d{2}-\d{2}$/.test(s || "") && !Number.isNaN(Date.parse(s));
const round = (n) => Math.round((n || 0) * 1000) / 1000;

// What kind of place a godown is, from the way companies like SNJ name them. Makers get their
// own records in the next step; until then this is a guess, shown as one.
function godownKind(name) {
  if (/^cutter\b|^cutter-/i.test(name)) return "cutter";
  if (/^in-?house\b|^inhouse-/i.test(name)) return "in-house stitcher";
  if (/dy(e)?ing|dyer/i.test(name)) return "dyer";
  if (/^(main location|cutting|unpack|pack|bra mold|scrap|store|godown|finished|rejection)/i.test(name)) return "SNJ";
  return "outside";
}

const plain = (v) => ({ ...v, _id: undefined, __v: undefined });

// Per godown, item, batch and unit: opening + in - out. Lines with no godown are left out
// (a company that keeps one godown sees nothing here, which is right: there are no makers to show).
async function holdings(godown) {
  const match = godown ? { "lines.godown": godown } : { "lines.godown": { $nin: ["", null] } };
  const moved = await ProdVoucher.aggregate([
    { $match: match }, { $unwind: "$lines" }, { $match: match },
    { $group: {
      _id: { godown: "$lines.godown", item: "$lines.item", batch: "$lines.batch", unit: "$lines.unit" },
      qty: { $sum: { $cond: [{ $eq: ["$lines.side", "in"] }, "$lines.qty", { $multiply: ["$lines.qty", -1] }] } },
      last: { $max: "$date" },
    } },
  ]);
  const key = (x) => [x.godown, x.item, x.batch || "", x.unit || ""].join("\u0001");
  const rows = new Map();
  for (const o of await StockOpening.find(godown ? { godown } : { godown: { $nin: ["", null] } }).lean()) {
    rows.set(key(o), { godown: o.godown, item: o.item, batch: o.batch || "", unit: o.unit || "", qty: o.qty, last: "" });
  }
  for (const m of moved) {
    const k = key(m._id);
    const r = rows.get(k) || { ...m._id, batch: m._id.batch || "", unit: m._id.unit || "", qty: 0, last: "" };
    r.qty += m.qty;
    r.last = m.last > r.last ? m.last : r.last;
    rows.set(k, r);
  }
  return [...rows.values()].map((r) => ({ ...r, qty: round(r.qty) })).filter((r) => Math.abs(r.qty) >= 0.001);
}

// Totals per unit, e.g. { Doz: 120, Kgs: 35.5 }.
function byUnit(rows) {
  const out = {};
  for (const r of rows) out[r.unit || "?"] = round((out[r.unit || "?"] || 0) + r.qty);
  return out;
}

function bridgeRoutes({ requireBridge }) {
  const r = express.Router();
  r.use("/production", requireBridge);
  r.use("/openings", requireBridge);

  // One period of production vouchers replaces what the website had for those dates.
  r.post("/production", express.json({ limit: "100mb" }), async (req, res) => {
    const { from, to, vouchers } = req.body || {};
    if (!isDate(from) || !isDate(to) || !Array.isArray(vouchers)) return res.status(400).json({ detail: "from, to and vouchers" });
    const docs = vouchers.filter((v) => v && v.guid && isDate(v.date) && v.date >= from && v.date <= to)
      .map((v) => ({ guid: v.guid, master_id: v.master_id || "", date: v.date, type: v.type || "", base: v.base || "",
                     number: v.number || "", party: v.party || "", narration: v.narration || "",
                     lines: (v.lines || []).map((l) => ({ side: l.side === "in" ? "in" : "out", item: String(l.item || ""),
                       godown: String(l.godown || ""), batch: String(l.batch || ""), qty: Number(l.qty) || 0, unit: String(l.unit || "") })) }));
    await ProdVoucher.deleteMany({ date: { $gte: from, $lte: to } });
    await ProdVoucher.deleteMany({ guid: { $in: docs.map((d) => d.guid) } });  // a voucher whose date was changed
    if (docs.length) await ProdVoucher.insertMany(docs, { ordered: false });
    await db.setMeta("production_at", new Date().toISOString());
    res.json({ vouchers: docs.length });
  });

  r.post("/openings", express.json({ limit: "50mb" }), async (req, res) => {
    const { from, rows } = req.body || {};
    if (!isDate(from) || !Array.isArray(rows)) return res.status(400).json({ detail: "from and rows" });
    await StockOpening.deleteMany({});
    const docs = rows.filter((o) => o && o.item).map((o) => ({ item: String(o.item), godown: String(o.godown || ""),
      batch: String(o.batch || ""), qty: Number(o.qty) || 0, unit: String(o.unit || "") }));
    if (docs.length) await StockOpening.insertMany(docs);
    await db.setMeta("production_from", from);
    res.json({ rows: docs.length });
  });
  return r;
}

function routes({ requireLogin, requireStaff }) {
  const r = express.Router();

  // Every godown that holds something, with what it holds per unit, newest movement first.
  r.get("/godowns", requireLogin, requireStaff, async (req, res) => {
    const rows = await holdings();
    const by = new Map();
    for (const h of rows) {
      const g = by.get(h.godown) || { name: h.godown, kind: godownKind(h.godown), items: 0, totals: {}, last: "", rows: [] };
      g.rows.push(h);
      g.items += 1;
      if (h.last > g.last) g.last = h.last;
      by.set(h.godown, g);
    }
    const godowns = [...by.values()].map(({ rows: rs, ...g }) => ({ ...g, totals: byUnit(rs.filter((x) => x.qty > 0)),
      negative: rs.filter((x) => x.qty < 0).length }))
      .sort((a, b) => (a.kind === "SNJ") - (b.kind === "SNJ") || b.last.localeCompare(a.last) || a.name.localeCompare(b.name));
    res.json({ godowns, from: await db.getMeta("production_from"), at: await db.getMeta("production_at") });
  });

  // One godown: what it holds, item by item, and its latest movements.
  r.get("/godowns/:name", requireLogin, requireStaff, async (req, res) => {
    const name = req.params.name;
    const rows = (await holdings(name)).sort((a, b) => a.item.localeCompare(b.item) || a.batch.localeCompare(b.batch));
    const recent = (await ProdVoucher.find({ "lines.godown": name }).sort({ date: -1, number: -1 }).limit(50).lean())
      .map((v) => ({ ...plain(v), lines: v.lines.filter((l) => l.godown === name) }));
    res.json({ name, kind: godownKind(name), totals: byUnit(rows.filter((x) => x.qty > 0)), rows, recent,
               from: await db.getMeta("production_from") });
  });
  return r;
}

module.exports = { routes, bridgeRoutes, holdings, godownKind, byUnit, ProdVoucher, StockOpening };
