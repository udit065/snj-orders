// How each maker is doing (from the challans on this site) and whether this site agrees with
// Tally about what each maker holds. Tally is only read: differences are shown for staff to fix
// in whichever place is wrong.
const express = require("express");
const mongoose = require("mongoose");
const { Maker } = require("./makers");
const { Challan, pending } = require("./work");
const { holdings } = require("./production");

const round = (n) => Math.round((n || 0) * 1000) / 1000;
const todayIST = () => new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 10);
const days = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 864e5);
const addDays = (d, n) => new Date(Date.parse(d) + n * 864e5).toISOString().slice(0, 10);

// One maker's record from their challans. A challan counts for "on time" once it is all back:
// on time when the last return came by the due date. Short and damaged are a share of what came back.
function score(challans, today = todayIST(), window = 90) {
  const since = addDays(today, -window);
  let done = 0, onTime = 0, daysSum = 0, back = 0, lost = 0, earned = 0, lateNow = 0, open = 0;
  for (const c of challans) {
    const p = pending(c);
    const owed = p.some((l) => l.qty > 0.0005);
    if (owed) { open += 1; if (c.due && c.due < today) lateNow += 1; }
    for (const r of c.returns || []) {
      if (r.date < since) continue;
      for (const l of r.lines) { back += l.ok + l.short + l.damaged; lost += l.short + l.damaged; earned += l.ok * (c.rate || 0); }
    }
    if (!owed && c.returns?.length) {
      const last = c.returns.reduce((a, r) => (r.date > a ? r.date : a), "");
      if (last < since) continue;
      done += 1;
      daysSum += Math.max(0, days(c.date, last));
      if (!c.due || last <= c.due) onTime += 1;
    }
  }
  return { challans: challans.length, open, late_now: lateNow, finished: done,
    on_time: done ? Math.round((onTime / done) * 100) : null, avg_days: done ? Math.round((daysSum / done) * 10) / 10 : null,
    lost_pct: back ? Math.round((lost / back) * 1000) / 10 : null, earned: Math.round(earned), window };
}

// This site's "still with the maker" against Tally's stock in the maker's godowns, item by item
// and size by size. Only rows that differ are returned, biggest first.
function compare(appRows, tallyRows) {
  const key = (r) => `${r.item}\u0001${r.size || r.batch || ""}\u0001${r.unit || ""}`;
  const by = new Map();
  for (const r of appRows) {
    const k = key(r);
    const x = by.get(k) || { item: r.item, size: r.size || "", unit: r.unit || "", app: 0, tally: 0 };
    x.app = round(x.app + r.qty); by.set(k, x);
  }
  for (const r of tallyRows) {
    const k = key(r);
    const x = by.get(k) || { item: r.item, size: r.batch || "", unit: r.unit || "", app: 0, tally: 0 };
    x.tally = round(x.tally + r.qty); by.set(k, x);
  }
  return [...by.values()].map((x) => ({ ...x, diff: round(x.app - x.tally) }))
    .filter((x) => Math.abs(x.diff) >= 0.001).sort((a, b) => Math.abs(b.diff) - Math.abs(a.diff));
}

const owedRows = (challans) => challans.flatMap((c) => pending(c).filter((l) => l.qty > 0.0005));

function routes({ requireLogin, requireStaff }) {
  const r = express.Router();
  r.use(["/scorecard", "/makers/:id/check"], requireLogin, requireStaff);

  // Every maker: their score and whether they match Tally.
  r.get("/scorecard", async (req, res) => {
    const today = todayIST();
    const window = [30, 90, 365].includes(Number(req.query.days)) ? Number(req.query.days) : 90;
    const [makers, challans, held] = await Promise.all([
      Maker.find().sort({ name: 1 }).lean(), Challan.find().lean(), holdings(),
    ]);
    const byMaker = new Map();
    for (const c of challans) (byMaker.get(String(c.maker)) || byMaker.set(String(c.maker), []).get(String(c.maker))).push(c);
    const byGodown = new Map();
    for (const h of held) (byGodown.get(h.godown) || byGodown.set(h.godown, []).get(h.godown)).push(h);
    const rows = makers.map((m) => {
      const cs = byMaker.get(String(m._id)) || [];
      const tallyRows = m.godowns.flatMap((g) => byGodown.get(g) || []);
      const diffs = m.godowns.length ? compare(owedRows(cs), tallyRows) : [];
      return { id: String(m._id), name: m.name, kind: m.kind, inhouse: m.inhouse, active: m.active,
        ...score(cs, today, window), linked: m.godowns.length > 0, differences: diffs.length,
        uses_app: cs.length > 0 };
    });
    res.json({ makers: rows, window, today });
  });

  // One maker, item by item: where this site and Tally disagree about what they hold.
  r.get("/makers/:id/check", async (req, res) => {
    const m = mongoose.isValidObjectId(req.params.id) && await Maker.findById(req.params.id).lean();
    if (!m) return res.status(404).json({ detail: "No such maker" });
    const challans = await Challan.find({ maker: m._id }).lean();
    const tallyRows = (await Promise.all(m.godowns.map((g) => holdings(g)))).flat();
    res.json({ name: m.name, godowns: m.godowns, rows: compare(owedRows(challans), tallyRows),
      uses_app: challans.length > 0, score: score(challans) });
  });
  return r;
}

module.exports = { routes, score, compare };
