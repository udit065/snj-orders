// Lots and job work challans, kept on this site (Tally is not written to).
// A lot is one cutting of one item, in sizes. A challan sends work to a maker (out), and the
// maker's returns are entered against it: good pieces back, pieces short, pieces damaged.
// What a challan still owes = sent - (good + short + damaged). Pay earned = good x the rate.
const express = require("express");
const mongoose = require("mongoose");
const db = require("./db");
const { Maker } = require("./makers");

const { Schema } = mongoose;
const Counter = mongoose.models.Counter || mongoose.model("Counter", new Schema({ _id: String, n: Number }));
const lineSchema = new Schema({ item: String, size: String, qty: Number, unit: String }, { _id: false });
const backSchema = new Schema({ item: String, size: String, ok: Number, short: Number, damaged: Number }, { _id: false });

const Lot = mongoose.models.Lot || mongoose.model("Lot", new Schema({
  number: { type: String, unique: true }, date: String, item: String, unit: String,
  sizes: [{ _id: false, size: String, qty: Number }], cutter: { type: Schema.Types.ObjectId, ref: "Maker" },
  note: String, closed: { type: Boolean, default: false }, by: String,
}, { timestamps: { createdAt: "created_at", updatedAt: "updated_at" } }));

const challanSchema = new Schema({
  number: { type: String, unique: true }, date: String, due: String,
  maker: { type: Schema.Types.ObjectId, ref: "Maker", index: true }, maker_name: String,
  lot: { type: Schema.Types.ObjectId, ref: "Lot", index: true }, lot_number: String,
  process: String, rate: Number, per: String, lines: [lineSchema], note: String, by: String,
  returns: [{ date: String, lines: [backSchema], note: String, by: String, at: Date }],
  done: { type: Boolean, default: false, index: true },
}, { timestamps: { createdAt: "created_at", updatedAt: "updated_at" } });
const Challan = mongoose.models.Challan || mongoose.model("Challan", challanSchema);

// ---- Pure rules ------------------------------------------------------------------------------

const isDate = (s) => /^\d{4}-\d{2}-\d{2}$/.test(s || "") && !Number.isNaN(Date.parse(s));
const round = (n) => Math.round((n || 0) * 1000) / 1000;
const num = (v) => (v === "" || v === null || v === undefined ? 0 : Number(v));
const key = (l) => `${l.item}\u0001${l.size || ""}`;
const todayIST = () => new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 10);
const addDays = (d, n) => new Date(Date.parse(d) + n * 864e5).toISOString().slice(0, 10);

const numbered = (prefix, n) => `${prefix}-${String(n).padStart(4, "0")}`;
async function nextNumber(prefix) {
  const c = await Counter.findOneAndUpdate({ _id: prefix }, { $inc: { n: 1 } }, { upsert: true, new: true }).lean();
  return numbered(prefix, c.n);
}

// Lines from a form: each needs an item and a quantity above zero; the same item and size twice
// are added together. Returns { lines } or { error }.
function readLines(raw, { unit = "" } = {}) {
  const by = new Map();
  for (const l of Array.isArray(raw) ? raw : []) {
    if (!l || (!l.item && !num(l.qty))) continue;
    const item = String(l.item || "").trim();
    const qty = num(l.qty);
    if (!item) return { error: "Each line needs an item" };
    if (!Number.isFinite(qty) || qty <= 0) return { error: `Give a quantity above 0 for ${item}${l.size ? ` size ${l.size}` : ""}` };
    const line = { item, size: String(l.size || "").trim(), qty: round(qty), unit: String(l.unit || unit || "").trim() };
    const old = by.get(key(line));
    if (old) old.qty = round(old.qty + line.qty); else by.set(key(line), line);
  }
  if (!by.size) return { error: "Add at least one line with a quantity" };
  return { lines: [...by.values()] };
}

// What each line of a challan still owes, after all returns.
function pending(c) {
  const left = new Map(c.lines.map((l) => [key(l), { ...l, sent: l.qty, ok: 0, short: 0, damaged: 0 }]));
  for (const r of c.returns || []) for (const b of r.lines) {
    const l = left.get(key(b));
    if (!l) continue;
    l.ok = round(l.ok + num(b.ok)); l.short = round(l.short + num(b.short)); l.damaged = round(l.damaged + num(b.damaged));
  }
  return [...left.values()].map((l) => ({ ...l, qty: round(l.sent - l.ok - l.short - l.damaged) }));
}

function totals(rows, field) {
  const out = {};
  for (const r of rows) out[r.unit || "?"] = round((out[r.unit || "?"] || 0) + (r[field] || 0));
  return out;
}

// open: nothing back yet; part: some back; done: nothing owed. Late when owed past the due date.
function status(c, today = todayIST()) {
  const p = pending(c);
  const owed = p.some((l) => l.qty > 0.0005);
  const state = !owed ? "done" : (c.returns || []).length ? "part" : "open";
  return { state, late: owed && !!c.due && c.due < today, days_late: owed && c.due && c.due < today
    ? Math.round((Date.parse(today) - Date.parse(c.due)) / 864e5) : 0 };
}

// A return checked against what the challan still owes. { lines } or { error }.
function readReturn(raw, c) {
  const owed = new Map(pending(c).map((l) => [key(l), l]));
  const lines = [];
  for (const b of Array.isArray(raw) ? raw : []) {
    if (!b) continue;
    const [ok, short, damaged] = [num(b.ok), num(b.short), num(b.damaged)];
    if (![ok, short, damaged].every((n) => Number.isFinite(n) && n >= 0)) return { error: "Quantities should be 0 or more" };
    if (!(ok + short + damaged)) continue;
    const l = owed.get(key({ item: b.item, size: b.size || "" }));
    if (!l) return { error: `${b.item} ${b.size || ""} is not on this challan` };
    if (ok + short + damaged > l.qty + 0.0005) {
      return { error: `${l.item}${l.size ? ` size ${l.size}` : ""}: only ${l.qty} ${l.unit} is still with the maker` };
    }
    lines.push({ item: l.item, size: l.size, ok: round(ok), short: round(short), damaged: round(damaged) });
  }
  if (!lines.length) return { error: "Enter what came back" };
  return { lines };
}

// The agreed rate for a process and item: the item's own rate first, then the "all items" one.
function rateFor(maker, process, item) {
  const p = String(process || "").trim().toLowerCase();
  const rs = (maker?.rates || []).filter((r) => String(r.process || "").trim().toLowerCase() === p);
  return rs.find((r) => r.item && r.item === item) || rs.find((r) => !r.item) || null;
}

// Money earned on a challan so far: good pieces back x the rate.
const earned = (c) => round(pending(c).reduce((a, l) => a + l.ok, 0) * (c.rate || 0));

// Where a lot's pieces are, size by size: cut, sent to makers, still with makers, back good.
function lotBalance(lot, challans) {
  const by = new Map(lot.sizes.map((s) => [s.size || "", { size: s.size || "", cut: s.qty, sent: 0, with_makers: 0, back: 0, lost: 0 }]));
  for (const c of challans) for (const l of pending(c)) {
    if (l.item !== lot.item) continue;
    const s = by.get(l.size) || by.set(l.size, { size: l.size, cut: 0, sent: 0, with_makers: 0, back: 0, lost: 0 }).get(l.size);
    s.sent = round(s.sent + l.sent); s.with_makers = round(s.with_makers + l.qty);
    s.back = round(s.back + l.ok); s.lost = round(s.lost + l.short + l.damaged);
  }
  return [...by.values()].map((s) => ({ ...s, not_sent: round(s.cut - s.sent) }));
}

// ---- Routes ----------------------------------------------------------------------------------

const id = (v) => (mongoose.isValidObjectId(v) ? v : null);
const who = (req) => req.user?.username || "";
const plain = ({ _id, __v, ...x }) => ({ id: String(_id), ...x });

function view(c, today) {
  const p = pending(c);
  return { ...plain(c), maker: c.maker ? String(c.maker) : null, lot: c.lot ? String(c.lot) : null,
    ...status(c, today), sent: totals(p, "sent"), owed: totals(p.filter((l) => l.qty > 0), "qty"),
    earned: earned(c), pending: p };
}

async function surveyItems() {
  try {
    const s = JSON.parse((await db.getMeta("tally_survey")) || "null");
    return (s?.items || []).map((i) => ({ name: i.name, unit: i.unit || "", group: i.group || "" }));
  } catch { return []; }
}

function routes({ requireLogin, requireStaff }) {
  const r = express.Router();
  for (const p of ["/lots", "/challans", "/work-options"]) r.use(p, requireLogin, requireStaff);

  // What the forms need: Tally items, makers with their rates, lots still open.
  r.get("/work-options", async (req, res) => {
    const [items, makers, lots] = await Promise.all([
      surveyItems(),
      Maker.find({ active: true }).sort({ name: 1 }).lean(),
      Lot.find({ closed: false }).sort({ created_at: -1 }).limit(300).lean(),
    ]);
    res.json({ items, makers: makers.map((m) => ({ id: String(m._id), name: m.name, kind: m.kind, inhouse: m.inhouse, rates: m.rates })),
      lots: lots.map((l) => ({ id: String(l._id), number: l.number, item: l.item, unit: l.unit, sizes: l.sizes, date: l.date })),
      today: todayIST() });
  });

  // ---- Lots
  r.get("/lots", async (req, res) => {
    const q = req.query.show === "all" ? {} : { closed: false };
    const lots = await Lot.find(q).sort({ created_at: -1 }).limit(500).lean();
    const challans = await Challan.find({ lot: { $in: lots.map((l) => l._id) } }).lean();
    const makers = new Map((await Maker.find({ _id: { $in: lots.map((l) => l.cutter).filter(Boolean) } }).lean())
      .map((m) => [String(m._id), m.name]));
    res.json({ lots: lots.map((l) => {
      const bal = lotBalance(l, challans.filter((c) => String(c.lot) === String(l._id)));
      const sum = (f) => round(bal.reduce((a, s) => a + s[f], 0));
      return { ...plain(l), cutter: l.cutter ? String(l.cutter) : null, cutter_name: makers.get(String(l.cutter)) || "",
        cut: sum("cut"), not_sent: sum("not_sent"), with_makers: sum("with_makers"), back: sum("back"), lost: sum("lost") };
    }) });
  });

  r.post("/lots", express.json(), async (req, res) => {
    const b = req.body || {};
    const item = String(b.item || "").trim();
    if (!item) return res.status(400).json({ detail: "Pick the item that was cut" });
    const read = readLines((b.sizes || []).map((s) => ({ item, size: s.size, qty: s.qty, unit: b.unit })));
    if (read.error) return res.status(400).json({ detail: read.error.replace(/ for .*$/, "") });
    const cutter = id(b.cutter) && await Maker.findById(b.cutter).lean();
    const lot = await Lot.create({ number: await nextNumber("LOT"), date: isDate(b.date) ? b.date : todayIST(), item,
      unit: String(b.unit || "").trim(), sizes: read.lines.map((l) => ({ size: l.size, qty: l.qty })),
      cutter: cutter ? cutter._id : undefined, note: String(b.note || "").slice(0, 500), by: who(req) });
    res.status(201).json(plain(lot.toObject()));
  });

  r.get("/lots/:id", async (req, res) => {
    const lot = id(req.params.id) && await Lot.findById(req.params.id).lean();
    if (!lot) return res.status(404).json({ detail: "No such lot" });
    const challans = await Challan.find({ lot: lot._id }).sort({ date: 1, number: 1 }).lean();
    const cutter = lot.cutter && await Maker.findById(lot.cutter).lean();
    const today = todayIST();
    res.json({ lot: { ...plain(lot), cutter: lot.cutter ? String(lot.cutter) : null, cutter_name: cutter?.name || "" },
      balance: lotBalance(lot, challans), challans: challans.map((c) => view(c, today)) });
  });

  r.post("/lots/:id/close", express.json(), async (req, res) => {
    const lot = id(req.params.id) && await Lot.findByIdAndUpdate(req.params.id, { closed: req.body?.closed !== false }, { new: true }).lean();
    if (!lot) return res.status(404).json({ detail: "No such lot" });
    res.json(plain(lot));
  });

  // ---- Challans
  r.get("/challans", async (req, res) => {
    const q = {};
    if (req.query.show !== "all") q.done = false;
    if (id(req.query.maker)) q.maker = req.query.maker;
    const today = todayIST();
    let list = (await Challan.find(q).sort({ date: -1, number: -1 }).limit(500).lean()).map((c) => view(c, today));
    if (req.query.show === "late") list = list.filter((c) => c.late);
    res.json({ challans: list.map(({ returns, pending: p, ...c }) => ({ ...c, returns: returns.length })), today });
  });

  // Send work to a maker. The rate comes from the maker's agreed rates unless staff type one.
  r.post("/challans", express.json({ limit: "1mb" }), async (req, res) => {
    const b = req.body || {};
    const maker = id(b.maker) && await Maker.findById(b.maker).lean();
    if (!maker) return res.status(400).json({ detail: "Pick the maker" });
    const process = String(b.process || "").trim();
    if (!process) return res.status(400).json({ detail: "Say what work is being sent, e.g. Stitching" });
    const lot = id(b.lot) && await Lot.findById(b.lot).lean();
    if (b.lot && !lot) return res.status(400).json({ detail: "That lot was not found" });
    const read = readLines(b.lines, { unit: lot?.unit });
    if (read.error) return res.status(400).json({ detail: read.error });
    const date = isDate(b.date) ? b.date : todayIST();
    const due = isDate(b.due) ? b.due : addDays(date, Number(b.days) > 0 ? Number(b.days) : 7);
    if (due < date) return res.status(400).json({ detail: "The due date is before the challan date" });
    const agreed = rateFor(maker, process, read.lines[0].item);
    const typed = b.rate === "" || b.rate === undefined || b.rate === null ? null : Number(b.rate);
    if (typed !== null && (!Number.isFinite(typed) || typed < 0)) return res.status(400).json({ detail: "The rate should be a number like 42" });
    const c = await Challan.create({ number: await nextNumber("JW"), date, due, maker: maker._id, maker_name: maker.name,
      lot: lot?._id, lot_number: lot?.number || "", process, rate: typed ?? agreed?.rate ?? 0,
      per: (typed === null && agreed?.per) || String(b.per || agreed?.per || read.lines[0].unit || ""), lines: read.lines,
      note: String(b.note || "").slice(0, 500), by: who(req) });
    res.status(201).json(view(c.toObject()));
  });

  r.get("/challans/:id", async (req, res) => {
    const c = id(req.params.id) && await Challan.findById(req.params.id).lean();
    if (!c) return res.status(404).json({ detail: "No such challan" });
    res.json(view(c));
  });

  // Goods back from the maker: good, short and damaged, per line. Can't exceed what is owed.
  r.post("/challans/:id/returns", express.json(), async (req, res) => {
    const c = id(req.params.id) && await Challan.findById(req.params.id).lean();
    if (!c) return res.status(404).json({ detail: "No such challan" });
    const read = readReturn(req.body?.lines, c);
    if (read.error) return res.status(400).json({ detail: read.error });
    const date = isDate(req.body?.date) ? req.body.date : todayIST();
    if (date < c.date) return res.status(400).json({ detail: "Goods can't come back before they were sent" });
    const returns = [...c.returns, { date, lines: read.lines, note: String(req.body?.note || "").slice(0, 500), by: who(req), at: new Date() }];
    const done = status({ ...c, returns }).state === "done";
    // Only apply if nobody else entered a return meanwhile, so two people can't over-receive.
    const saved = await Challan.findOneAndUpdate({ _id: c._id, returns: { $size: c.returns.length } },
      { returns, done }, { new: true }).lean();
    if (!saved) return res.status(409).json({ detail: "Someone else just entered a return on this challan. Reload and check." });
    res.json(view(saved));
  });

  // A challan entered by mistake can be removed while nothing has come back on it.
  r.delete("/challans/:id", async (req, res) => {
    const c = id(req.params.id) && await Challan.findOneAndDelete({ _id: req.params.id, returns: { $size: 0 } }).lean();
    if (!c) return res.status(400).json({ detail: "Only a challan with nothing back yet can be removed" });
    res.json({ removed: c.number });
  });
  return r;
}

module.exports = { routes, nextNumber, todayIST, addDays, Lot, Challan, Counter, readLines, pending, status, readReturn, rateFor, earned, lotBalance, numbered };
