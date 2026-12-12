// Hisab (the account) between SNJ and a maker: what they earned on work that came back good,
// what SNJ paid them, and what is still owed. Makers sign in on their phone to see their own
// work and hisab; staff record payments and set the maker's login. Nothing is written to Tally.
const express = require("express");
const mongoose = require("mongoose");
const db = require("./db");
const { Maker, cleanPhone } = require("./makers");
const { Challan, pending, status } = require("./work");

const { Schema } = mongoose;
const MakerPayment = mongoose.models.MakerPayment || mongoose.model("MakerPayment", new Schema({
  maker: { type: Schema.Types.ObjectId, ref: "Maker", index: true }, date: String, amount: Number,
  kind: { type: String, enum: ["payment", "advance"], default: "payment" }, mode: String, note: String, by: String,
}, { timestamps: { createdAt: "created_at", updatedAt: "updated_at" } }));

const isDate = (s) => /^\d{4}-\d{2}-\d{2}$/.test(s || "") && !Number.isNaN(Date.parse(s));
const round2 = (n) => Math.round((n || 0) * 100) / 100;
const todayIST = () => new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 10);
const MODES = ["Cash", "Bank", "UPI", "Cheque"];

// The hisab for a period: balance brought forward, each piece of work and payment in the period,
// and the balance at the end. Work counts on the day it came back. Positive balance = SNJ owes.
function hisab(challans, payments, from, to) {
  const work = [];
  for (const c of challans) for (const r of c.returns || []) for (const l of r.lines) {
    if (!(l.ok > 0)) continue;
    const unit = (c.lines.find((x) => x.item === l.item && (x.size || "") === (l.size || "")) || {}).unit || "";
    work.push({ date: r.date, kind: "work", challan: c.number, challan_id: String(c._id), process: c.process,
      item: l.item, size: l.size, qty: l.ok, unit, rate: c.rate || 0, amount: round2(l.ok * (c.rate || 0)), no_rate: !c.rate });
  }
  const paid = payments.map((p) => ({ date: p.date, kind: p.kind, id: String(p._id), amount: round2(p.amount), mode: p.mode || "",
    note: p.note || "" }));
  const before = (x) => from && x.date < from;
  const inside = (x) => (!from || x.date >= from) && (!to || x.date <= to);
  const sum = (xs) => round2(xs.reduce((a, x) => a + x.amount, 0));
  const opening = round2(sum(work.filter(before)) - sum(paid.filter(before)));
  const entries = [...work.filter(inside), ...paid.filter(inside)]
    .sort((a, b) => a.date.localeCompare(b.date) || (a.kind === "work" ? -1 : 1) - (b.kind === "work" ? -1 : 1));
  const earned = sum(entries.filter((e) => e.kind === "work"));
  const paidIn = sum(entries.filter((e) => e.kind !== "work"));
  return { from: from || null, to: to || null, opening, earned, paid: paidIn, closing: round2(opening + earned - paidIn),
    entries, unpriced: entries.filter((e) => e.no_rate).length };
}

// A payment from a form, or { error }.
function readPayment(b = {}, today = todayIST()) {
  const amount = Number(b.amount);
  if (!Number.isFinite(amount) || amount <= 0) return { error: "Give the amount paid, like 2500" };
  const date = isDate(b.date) ? b.date : today;
  if (date > today) return { error: "The payment date is in the future" };
  return { payment: { amount: round2(amount), date, kind: b.kind === "advance" ? "advance" : "payment",
    mode: MODES.includes(b.mode) ? b.mode : "", note: String(b.note || "").slice(0, 300) } };
}

const id = (v) => (mongoose.isValidObjectId(v) ? v : null);
const range = (q) => ({ from: isDate(q.from) ? q.from : null, to: isDate(q.to) ? q.to : null });

async function makerHisab(makerId, q) {
  const [challans, payments] = await Promise.all([
    Challan.find({ maker: makerId, "returns.0": { $exists: true } }).lean(),
    MakerPayment.find({ maker: makerId }).lean(),
  ]);
  const { from, to } = range(q);
  return hisab(challans, payments, from, to);
}

// What a maker has in hand now: open challans, oldest due first.
async function inHand(makerId) {
  const today = todayIST();
  return (await Challan.find({ maker: makerId, done: false }).sort({ due: 1 }).lean()).map((c) => ({
    id: String(c._id), number: c.number, date: c.date, due: c.due, process: c.process, lot_number: c.lot_number || "",
    rate: c.rate || 0, per: c.per || "", ...status(c, today), lines: pending(c).filter((l) => l.qty > 0),
  }));
}

function routes({ requireLogin, requireStaff }) {
  const r = express.Router();
  const requireMaker = async (req, res, next) => {
    if (req.user.role !== "maker" || !req.user.maker) return res.status(403).json({ detail: "This page is for makers." });
    const m = await Maker.findById(req.user.maker).lean();
    if (!m || !m.active) return res.status(403).json({ detail: "Your login is switched off. Please call SNJ." });
    req.maker = m;
    next();
  };

  // ---- the maker's own phone screens
  r.get("/my/work", requireLogin, requireMaker, async (req, res) => {
    const open = await inHand(req.maker._id);
    const h = await makerHisab(req.maker._id, {});
    res.json({ name: req.maker.name, kind: req.maker.kind, open, late: open.filter((c) => c.late).length,
      balance: h.closing, today: todayIST() });
  });
  r.get("/my/hisab", requireLogin, requireMaker, async (req, res) => {
    res.json({ name: req.maker.name, ...(await makerHisab(req.maker._id, req.query)) });
  });

  // ---- staff
  const staff = [requireLogin, requireStaff];
  const loadMaker = async (req, res, next) => {
    const m = id(req.params.id) && await Maker.findById(req.params.id).lean();
    if (!m) return res.status(404).json({ detail: "No such maker" });
    req.maker = m;
    next();
  };

  r.get("/makers/:id/hisab", ...staff, loadMaker, async (req, res) => {
    res.json({ ...(await makerHisab(req.maker._id, req.query)), login: await db.makerLogin(String(req.maker._id)),
      modes: MODES, today: todayIST() });
  });

  r.post("/makers/:id/payments", ...staff, loadMaker, express.json(), async (req, res) => {
    const { payment, error } = readPayment(req.body);
    if (error) return res.status(400).json({ detail: error });
    const p = await MakerPayment.create({ ...payment, maker: req.maker._id, by: req.user.username });
    res.status(201).json({ id: String(p._id), ...payment });
  });

  r.delete("/makers/:id/payments/:pid", ...staff, loadMaker, async (req, res) => {
    const p = id(req.params.pid) && await MakerPayment.findOneAndDelete({ _id: req.params.pid, maker: req.maker._id }).lean();
    if (!p) return res.status(404).json({ detail: "No such payment" });
    res.json({ removed: String(p._id) });
  });

  r.get("/makers/:id/login", ...staff, loadMaker, async (req, res) => {
    res.json({ login: await db.makerLogin(String(req.maker._id)) });
  });

  // Their phone login: mobile from the maker record, password set by staff and told to them.
  r.post("/makers/:id/login", ...staff, loadMaker, express.json(), async (req, res) => {
    const phone = cleanPhone(req.maker.phone);
    if (!phone) return res.status(400).json({ detail: "Save the maker's mobile number first" });
    const password = String(req.body?.password || "");
    if (password && password.length < 6) return res.status(400).json({ detail: "Password should be at least 6 characters" });
    const error = await db.setMakerLogin({ maker: String(req.maker._id), phone, name: req.maker.name, password,
      active: req.body?.active !== false });
    if (error) return res.status(400).json({ detail: error });
    res.json({ login: await db.makerLogin(String(req.maker._id)) });
  });
  return r;
}

module.exports = { routes, MakerPayment, hisab, readPayment };
