// Production from Tally (read only): every voucher that moves goods between godowns, and the
// item masters' opening stock by godown. The bridge sends a period at a time. No screen shows
// this now; the copy is kept up to date so one can.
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

module.exports = { bridgeRoutes };
