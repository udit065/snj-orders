// Makers: the cutters, stitchers, fabricators, dyers and pressers who do the work. Tally has no
// "maker" record. A maker shows up there as a godown (where goods sent to them are kept) and,
// for outside makers, as a supplier ledger (how they are paid). Nothing links the two, so this
// keeps one record per maker that ties them together, with a phone number and agreed rates.
// It suggests records from Tally names; staff confirm or fix them. Nothing is written to Tally.
const express = require("express");
const mongoose = require("mongoose");
const db = require("./db");
const { holdings, godownKind, byUnit, ProdVoucher } = require("./production");

const KINDS = ["cutter", "stitcher", "fabricator", "dyer", "presser", "packer", "other"];
const UNITS = ["Doz", "Pcs", "Kg", "Mtr", "Set"];

const { Schema } = mongoose;
const rateSchema = new Schema({
  process: String, item: String, rate: Number, per: String,
}, { _id: false });
const makerSchema = new Schema({
  name: { type: String, required: true, unique: true },
  kind: { type: String, enum: KINDS, default: "other" },
  inhouse: { type: Boolean, default: false },
  godowns: { type: [String], index: true },
  ledgers: [String],
  phone: { type: String, default: "" },
  active: { type: Boolean, default: true },
  rates: [rateSchema],
  note: { type: String, default: "" },
  source: { type: String, default: "manual" },
}, { timestamps: { createdAt: "created_at", updatedAt: "updated_at" } });
const Maker = mongoose.models.Maker || mongoose.model("Maker", makerSchema);

// ---- Names ---------------------------------------------------------------------------------

// The part of a Tally name that is the person or firm: "Cutter-Krishan" -> "krishan",
// "JMD HOSIERY-(FABRICATOR)" -> "jmd hosiery", "M/s. A.K. Press" -> "a k press".
function cleanName(s) {
  return String(s || "")
    .replace(/\s*-?\s*\([^)]*\)\s*$/g, "")
    .replace(/^(cutter|in-?house|dyer|press(er)?|fabricator)\s*[-:]\s*/i, "")
    .replace(/^m\/?s\.?\s+/i, "")
    .toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

// Words that say nothing about who it is, so two names sharing only these don't match.
const COMMON = new Set(["hosiery", "industries", "enterprises", "garments", "fabrics", "dyeing", "dyers", "press",
  "pressing", "and", "the", "co", "company", "works", "knit", "knits", "textiles", "textile", "creation", "creations"]);
const words = (s) => cleanName(s).split(" ").filter((w) => w.length > 1 && !COMMON.has(w));

// How sure a godown and a ledger are the same maker: 3 same name, 2 one inside the other,
// 1 the first real word is the same and long enough not to be chance, 0 no match.
function nameScore(a, b) {
  const [x, y] = [cleanName(a), cleanName(b)];
  if (!x || !y) return 0;
  if (x === y) return 3;
  const [wx, wy] = [words(a), words(b)];
  if (!wx.length || !wy.length) return 0;
  if ((x.includes(y) || y.includes(x)) && Math.min(x.length, y.length) >= 4) return 2;
  if (wx[0] === wy[0] && wx[0].length >= 4) return 1;
  return 0;
}

// The kind of maker a Tally name suggests. Ledger tags (SNJ writes "-(FABRICATOR)") and the
// charge ledgers a supplier is billed under win over guesses from a godown's name.
function kindOf({ godown = "", ledger = "", processes = [] } = {}) {
  const tag = `${ledger} ${processes.join(" ")}`;
  if (/fabricat|stitch|silai/i.test(tag)) return { kind: "fabricator", inhouse: false };
  if (/dy(e)?(ing|r)\b|dyer/i.test(tag)) return { kind: "dyer", inhouse: false };
  if (/press/i.test(tag)) return { kind: "presser", inhouse: false };
  if (/pack/i.test(tag)) return { kind: "packer", inhouse: false };
  if (/cutt/i.test(tag)) return { kind: "cutter", inhouse: false };
  if (ledger) return { kind: "other", inhouse: false };
  const g = godownKind(godown);
  if (g === "cutter") return { kind: "cutter", inhouse: true };
  if (g === "in-house stitcher") return { kind: "stitcher", inhouse: true };
  if (g === "dyer") return { kind: "dyer", inhouse: false };
  if (/press/i.test(godown)) return { kind: "presser", inhouse: false };
  return { kind: "fabricator", inhouse: false };
}

// A readable maker name from the Tally names: the godown's person ("Krishan"), else the ledger's.
function displayName(godown, ledger) {
  const pick = godown && cleanName(godown) ? godown : ledger;
  const raw = String(pick || "").replace(/\s*-?\s*\([^)]*\)\s*$/, "")
    .replace(/^(cutter|in-?house|dyer|fabricator)\s*[-:]\s*/i, "").trim();
  return raw || String(pick || "");
}

// Suggested maker records for the godowns and ledgers no maker has yet. Each godown is paired
// with the best-scoring ledger (each ledger used once); paid ledgers left over become makers too.
function suggest({ godowns = [], ledgers = [], makers = [] }) {
  const takenG = new Set(makers.flatMap((m) => m.godowns || []));
  const takenL = new Set(makers.flatMap((m) => m.ledgers || []));
  const freeL = ledgers.filter((l) => !takenL.has(l.name));
  const used = new Set();
  const out = [];
  for (const g of godowns) {
    if (takenG.has(g) || godownKind(g) === "SNJ") continue;
    let best = null;
    for (const l of freeL) {
      if (used.has(l.name)) continue;
      const s = nameScore(g, l.name);
      if (s && (!best || s > best.score)) best = { l, score: s };
    }
    if (best) used.add(best.l.name);
    const l = best?.l;
    out.push({
      name: displayName(g, l?.name), godowns: [g], ledgers: l ? [l.name] : [],
      ...kindOf({ godown: g, ledger: l?.name || "", processes: l?.processes || [] }),
      sure: best ? (best.score >= 2 ? "sure" : "check") : "no ledger",
      paid: l ? { charged: l.charged || 0, paid: l.paid || 0, how_often: l.paid_how_often || "" } : null,
    });
  }
  for (const l of freeL) {
    if (used.has(l.name) || !(l.charges > 0)) continue;  // only suppliers actually billed for job work
    out.push({ name: displayName("", l.name), godowns: [], ledgers: [l.name],
      ...kindOf({ ledger: l.name, processes: l.processes || [] }), sure: "no godown",
      paid: { charged: l.charged || 0, paid: l.paid || 0, how_often: l.paid_how_often || "" } });
  }
  const order = { sure: 0, check: 1, "no ledger": 2, "no godown": 3 };
  return out.sort((a, b) => order[a.sure] - order[b.sure] || a.name.localeCompare(b.name));
}

// ---- Checking what staff send ---------------------------------------------------------------

// A 10-digit Indian mobile, from "+91 98310 40404" or "098310-40404". "" when empty, null when wrong.
function cleanPhone(s) {
  const d = String(s || "").replace(/\D/g, "").replace(/^(91|0)(?=\d{10}$)/, "");
  if (!d) return "";
  return /^[6-9]\d{9}$/.test(d) ? d : null;
}

const strList = (v) => [...new Set((Array.isArray(v) ? v : []).map((x) => String(x || "").trim()).filter(Boolean))];

// The fields of a maker from a request body, or { error }.
function readMaker(b = {}) {
  const name = String(b.name || "").trim();
  if (!name) return { error: "Give the maker a name" };
  const kind = KINDS.includes(b.kind) ? b.kind : "other";
  const phone = cleanPhone(b.phone);
  if (phone === null) return { error: "Mobile number should be 10 digits, like 98310 40404" };
  const rates = [];
  for (const r of Array.isArray(b.rates) ? b.rates : []) {
    if (!r || (r.rate === "" || r.rate === undefined || r.rate === null)) continue;
    const rate = Number(r.rate);
    if (!Number.isFinite(rate) || rate < 0) return { error: "A rate should be a number like 42 or 42.50" };
    rates.push({ process: String(r.process || "").trim(), item: String(r.item || "").trim(), rate,
                 per: UNITS.includes(r.per) ? r.per : "Doz" });
  }
  return { maker: { name, kind, inhouse: !!b.inhouse, godowns: strList(b.godowns), ledgers: strList(b.ledgers), phone,
    active: b.active !== false, rates, note: String(b.note || "").slice(0, 500), source: b.source === "tally" ? "tally" : "manual" } };
}

// ---- Tally data the suggestions need --------------------------------------------------------

async function survey() {
  try { return JSON.parse((await db.getMeta("tally_survey")) || "null"); } catch { return null; }
}

// Godowns from the survey and from the production entries; maker ledgers from the survey.
async function tallyNames() {
  const s = await survey();
  const moved = await ProdVoucher.distinct("lines.godown");
  const godowns = [...new Set([...(s?.godowns || []).map((g) => g.name), ...moved].filter(Boolean))].sort();
  const ledgers = (s?.makers || []).map((m) => ({ name: m.name, processes: m.processes || [], charges: m.charges || 0,
    charged: m.charged || 0, paid: m.paid || 0, paid_how_often: m.paid_how_often || "" }));
  const creditors = (s?.creditors || []).map((c) => c.name).filter(Boolean);
  return { godowns, ledgers, ledgerNames: [...new Set([...ledgers.map((l) => l.name), ...creditors])].sort() };
}

const plain = ({ _id, __v, ...m }) => ({ id: String(_id), ...m });

// Someone else already has this godown or phone: say who, so staff can fix the right record.
async function clash(m, id) {
  const not = id ? { _id: { $ne: id } } : {};
  if (m.godowns.length) {
    const o = await Maker.findOne({ ...not, godowns: { $in: m.godowns } }).lean();
    if (o) return `${o.godowns.find((g) => m.godowns.includes(g))} already belongs to ${o.name}`;
  }
  if (m.phone) {
    const o = await Maker.findOne({ ...not, phone: m.phone }).lean();
    if (o) return `${o.name} already has mobile ${m.phone}`;
  }
  const o = await Maker.findOne({ ...not, name: m.name }).lean();
  if (o) return `There is already a maker called ${m.name}`;
  return null;
}

function routes({ requireLogin, requireStaff }) {
  const r = express.Router();
  r.use("/makers", requireLogin, requireStaff);

  // Every maker with what they hold now, plus suggestions for the Tally names not linked yet.
  r.get("/makers", async (req, res) => {
    const makers = await Maker.find().sort({ active: -1, name: 1 }).lean();
    const held = await holdings();
    const byGodown = new Map();
    for (const h of held) (byGodown.get(h.godown) || byGodown.set(h.godown, []).get(h.godown)).push(h);
    const names = await tallyNames();
    const list = makers.map((m) => {
      const rows = m.godowns.flatMap((g) => byGodown.get(g) || []);
      return { ...plain(m), holds: byUnit(rows.filter((x) => x.qty > 0)),
               last: rows.reduce((a, x) => (x.last > a ? x.last : a), "") };
    });
    res.json({ makers: list, suggestions: suggest({ ...names, makers }), godowns: names.godowns,
               ledgers: names.ledgerNames, kinds: KINDS, units: UNITS });
  });

  // Add one maker, or several at once (staff ticking suggestions). Each is checked on its own.
  r.post("/makers", express.json({ limit: "1mb" }), async (req, res) => {
    const many = Array.isArray(req.body?.makers);
    const bodies = many ? req.body.makers : [req.body];
    const added = [], skipped = [];
    for (const b of bodies) {
      const { maker, error } = readMaker(b);
      const why = error || await clash(maker);
      if (why) { skipped.push({ name: b?.name || "", why }); continue; }
      added.push(plain((await Maker.create(maker)).toObject()));
    }
    if (!many && skipped.length) return res.status(400).json({ detail: skipped[0].why });
    res.status(201).json(many ? { added: added.length, skipped } : added[0]);
  });

  r.get("/makers/:id", async (req, res) => {
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(404).json({ detail: "No such maker" });
    const m = await Maker.findById(req.params.id).lean();
    if (!m) return res.status(404).json({ detail: "No such maker" });
    const rows = (await Promise.all(m.godowns.map((g) => holdings(g)))).flat()
      .sort((a, b) => a.item.localeCompare(b.item) || a.batch.localeCompare(b.batch));
    const recent = m.godowns.length
      ? (await ProdVoucher.find({ "lines.godown": { $in: m.godowns } }).sort({ date: -1, number: -1 }).limit(30).lean())
        .map((v) => ({ guid: v.guid, date: v.date, type: v.type, number: v.number,
                       lines: v.lines.filter((l) => m.godowns.includes(l.godown)) }))
      : [];
    const s = await survey();
    const pay = (s?.makers || []).filter((x) => m.ledgers.includes(x.name))
      .map((x) => ({ ledger: x.name, processes: x.processes || [], charged: x.charged || 0, paid: x.paid || 0,
                     payments: x.payments || 0, how_often: x.paid_how_often || "", advances: x.advances || 0 }));
    const names = await tallyNames();
    res.json({ maker: plain(m), holds: byUnit(rows.filter((x) => x.qty > 0)), rows, recent, pay,
               pay_days: s?.money_days || null, godowns: names.godowns, ledgers: names.ledgerNames, kinds: KINDS, units: UNITS });
  });

  r.put("/makers/:id", express.json({ limit: "1mb" }), async (req, res) => {
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(404).json({ detail: "No such maker" });
    const old = await Maker.findById(req.params.id).lean();
    if (!old) return res.status(404).json({ detail: "No such maker" });
    const { maker, error } = readMaker({ ...req.body, source: old.source });
    const why = error || await clash(maker, old._id);
    if (why) return res.status(400).json({ detail: why });
    const saved = await Maker.findByIdAndUpdate(old._id, maker, { new: true }).lean();
    // A new mobile moves their phone login with it, so they sign in with the number on file.
    const login = await db.makerLogin(String(old._id));
    let note = null;
    if (login && saved.phone && login.username !== saved.phone) {
      note = await db.setMakerLogin({ maker: String(old._id), phone: saved.phone, name: saved.name, active: login.active });
    }
    res.json({ ...plain(saved), ...(note ? { login_note: `Saved, but the login stays on ${login.username}: ${note}` } : {}) });
  });
  return r;
}

module.exports = { routes, tallyNames, Maker, cleanName, nameScore, kindOf, displayName, suggest, cleanPhone, readMaker, KINDS };
