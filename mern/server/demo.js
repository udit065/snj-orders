// Demo data for trying the app: two distributor logins and two makers (with phone logins), a lot,
// job work challans with a return, and an advance. Built from the real Tally names already copied
// (customers, godowns, items) so screens look real. Everything made is listed in Meta "demo_data"
// so "Remove demo data" deletes exactly that and nothing else.
const crypto = require("crypto");
const express = require("express");
const db = require("./db");
const { Maker, tallyNames, suggest } = require("./makers");
const { Lot, Challan, nextNumber, todayIST, addDays } = require("./work");
const { MakerPayment } = require("./hisab");

const DIST_PHONES = ["9000000101", "9000000102"];
const MAKER_PHONES = ["9000000201", "9000000202"];

// Pure: what to make, from what Tally gives us. parties = customer names, busiest first.
function plan({ parties = [], suggestions = [], items = [], takenNames = [], today }) {
  const taken = new Set(takenNames);
  const pickMaker = (kinds, fallback, skip) => {
    const s = suggestions.find((x) => kinds.includes(x.kind) && x !== skip)
      || suggestions.find((x) => x !== skip && !kinds.includes("cutter") && x.kind !== "cutter") || null;
    const name = s && !taken.has(s.name) ? s.name : fallback;
    return { s, m: { name, kind: s?.kind || kinds[0], inhouse: Boolean(s?.inhouse), godowns: s ? s.godowns : [], ledgers: s ? s.ledgers : [] } };
  };
  const cut = pickMaker(["cutter"], "Demo cutter");
  const sew = pickMaker(["stitcher", "fabricator"], "Demo stitcher", cut.s);
  const item = items[0] || { name: "Demo item", unit: "Doz" };
  const unit = item.unit || "Doz";
  const sizes = [{ size: "75", qty: 20 }, { size: "80", qty: 30 }, { size: "85", qty: 20 }];
  cut.m.rates = [{ process: "Cutting", item: "", rate: 8, per: unit }];
  sew.m.rates = [{ process: "Stitching", item: "", rate: 30, per: unit }];
  const sent = addDays(today, -10);
  return {
    distributors: DIST_PHONES.map((phone, i) => ({
      phone, name: `Demo distributor ${i + 1}`,
      parties: parties.slice(i * 2, i * 2 + 2).length ? parties.slice(i * 2, i * 2 + 2) : parties.slice(0, 1),
    })).filter((d) => d.parties.length),
    makers: [{ ...cut.m, phone: MAKER_PHONES[0] }, { ...sew.m, phone: MAKER_PHONES[1] }],
    lot: { date: addDays(today, -12), item: item.name, unit, sizes },
    challans: [
      { maker: 0, process: "Cutting", rate: 8, date: addDays(today, -12), due: addDays(today, -11),
        lines: sizes.map((s) => ({ item: item.name, size: s.size, qty: s.qty, unit })),
        returns: [{ date: addDays(today, -11), lines: sizes.map((s) => ({ item: item.name, size: s.size, ok: s.qty, short: 0, damaged: 0 })) }] },
      { maker: 1, process: "Stitching", rate: 30, date: sent, due: addDays(sent, 7),
        lines: sizes.map((s) => ({ item: item.name, size: s.size, qty: s.qty / 2, unit })),
        returns: [{ date: addDays(today, -3), lines: [
          { item: item.name, size: "75", ok: 8, short: 0, damaged: 1 },
          { item: item.name, size: "80", ok: 12, short: 0, damaged: 0 }] }] },
      { maker: 1, process: "Stitching", rate: 30, date: addDays(today, -2), due: addDays(today, 5),
        lines: sizes.map((s) => ({ item: item.name, size: s.size, qty: s.qty / 2, unit })), returns: [] },
    ],
    payments: [{ maker: 1, date: addDays(today, -5), amount: 200, kind: "advance", mode: "Cash" }],
  };
}

const password = () => `demo${crypto.randomInt(1000, 10000)}`;

async function busiestParties() {
  const rows = await db.Order.aggregate([{ $match: { kind: "sales" } }, { $group: { _id: "$party", n: { $sum: 1 } } },
    { $sort: { n: -1 } }, { $limit: 4 }]);
  const names = rows.map((r) => r._id).filter(Boolean);
  if (names.length >= 4) return names;
  const m = await db.Masters.findById("tally", { customers: 1 }).lean();
  return [...new Set([...names, ...(m?.customers || []).map((c) => c.name).filter(Boolean)])].slice(0, 4);
}

async function surveyItems() {
  try { return (JSON.parse((await db.getMeta("tally_survey")) || "null")?.items || []).filter((i) => i.name); }
  catch { return []; }
}

async function current() {
  try { return JSON.parse((await db.getMeta("demo_data")) || "null"); } catch { return null; }
}

async function load(by) {
  const today = todayIST();
  const phones = [...DIST_PHONES, ...MAKER_PHONES];
  const clash = await db.User.findOne({ username: { $in: phones } }).lean();
  if (clash) return { error: `Mobile ${clash.username} already has a login. Remove demo data first.` };
  const phoneUsed = await Maker.findOne({ phone: { $in: MAKER_PHONES } }).lean();
  if (phoneUsed) return { error: `${phoneUsed.name} already has mobile ${phoneUsed.phone}.` };
  const makersNow = await Maker.find().lean();
  const p = plan({ parties: await busiestParties(), items: await surveyItems(), today,
    suggestions: suggest({ ...(await tallyNames()), makers: makersNow }), takenNames: makersNow.map((m) => m.name) });
  if (!p.distributors.length) return { error: "No Tally customers copied yet, so there is nobody to link a demo distributor to." };
  const pw = password();
  const made = { users: [], makers: [], lots: [], challans: [], payments: [], at: new Date().toISOString(), by };
  const save = () => db.setMeta("demo_data", JSON.stringify(made));
  for (const d of p.distributors) {
    await db.setDistributor({ ...d, password: pw });
    made.users.push(d.phone);
  }
  const makers = [];
  for (const m of p.makers) {
    const doc = await Maker.create({ ...m, source: "demo", note: "Demo data" });
    makers.push(doc);
    made.makers.push(String(doc._id));
    await db.setMakerLogin({ maker: String(doc._id), phone: m.phone, name: m.name, password: pw });
    made.users.push(m.phone);
  }
  await save();
  const lot = await Lot.create({ ...p.lot, number: await nextNumber("LOT"), cutter: makers[0]._id, note: "Demo data", by });
  made.lots.push(String(lot._id));
  for (const c of p.challans) {
    const mk = makers[c.maker];
    const doc = await Challan.create({ ...c, number: await nextNumber("JW"), maker: mk._id, maker_name: mk.name,
      ...(c.process === "Cutting" ? {} : { lot: lot._id, lot_number: lot.number }), per: p.lot.unit, note: "Demo data", by,
      returns: c.returns.map((r) => ({ ...r, by, at: new Date() })),
      done: c.returns.length > 0 && c.process === "Cutting" });
    made.challans.push(String(doc._id));
  }
  for (const pay of p.payments) {
    const doc = await MakerPayment.create({ ...pay, maker: makers[pay.maker]._id, note: "Demo data", by });
    made.payments.push(String(doc._id));
  }
  await save();
  return { made, password: pw, plan: p };
}

async function remove() {
  const d = await current();
  if (!d) return { removed: false };
  await Promise.all([
    db.User.deleteMany({ username: { $in: d.users || [] }, role: { $in: ["distributor", "maker"] } }),
    db.User.deleteMany({ role: "maker", maker: { $in: d.makers || [] } }),
    Maker.deleteMany({ _id: { $in: d.makers || [] }, source: "demo" }),
    Lot.deleteMany({ _id: { $in: d.lots || [] } }),
    Challan.deleteMany({ _id: { $in: d.challans || [] } }),
    MakerPayment.deleteMany({ _id: { $in: d.payments || [] } }),
  ]);
  await db.Meta.deleteOne({ _id: "demo_data" });
  return { removed: true };
}

async function summary(d) {
  if (!d) return { loaded: false };
  const users = await db.User.find({ username: { $in: d.users || [] } }).lean();
  return { loaded: true, at: d.at, logins: users.map((u) => ({ username: u.username, name: u.name, role: u.role, parties: u.parties || [] })),
    counts: { makers: (d.makers || []).length, lots: (d.lots || []).length, challans: (d.challans || []).length, payments: (d.payments || []).length } };
}

function routes({ requireLogin, requireStaff }) {
  const r = express.Router();
  r.use("/demo", requireLogin, requireStaff);
  r.get("/demo", async (req, res) => res.json(await summary(await current())));
  r.post("/demo", async (req, res) => {
    if (await current()) return res.status(400).json({ detail: "Demo data is already loaded." });
    const out = await load(req.user?.username || "");
    if (out.error) return res.status(400).json({ detail: out.error });
    res.status(201).json({ ...(await summary(out.made)), password: out.password });
  });
  r.delete("/demo", async (req, res) => res.json(await remove()));
  return r;
}

module.exports = { routes, plan, DIST_PHONES, MAKER_PHONES };
