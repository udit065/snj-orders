// Customers' accounts from Tally, read only: their vouchers, balances and open bills.
// The bridge sends vouchers a period at a time, and balances with Tally's open bills every half hour.
const express = require("express");
const db = require("./db");

const round2 = (n) => Math.round((n || 0) * 100) / 100;
const isDate = (s) => /^\d{4}-\d{2}-\d{2}$/.test(s || "") && !Number.isNaN(Date.parse(s));
const addDays = (date, days) => new Date(Date.parse(date) + days * 864e5).toISOString().slice(0, 10);

// Today in India, as YYYY-MM-DD (the server itself runs on UTC).
function today() {
  return new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
}

// 1 April of the financial year `date` falls in.
function fyStart(date = today()) {
  const [y, m] = date.split("-").map(Number);
  return `${m >= 4 ? y : y - 1}-04-01`;
}

function toEntry(e) {
  return {
    key: String(e.id || `${e.guid}|${e.party}`), guid: e.guid, date: e.date, number: e.number || "",
    voucher_type: e.voucher_type || "", base: e.base, party: e.party, amount: round2(e.amount),
    reference: e.reference || "", narration: e.narration || "",
    bills: (e.bills || []).map((b) => ({ ref: b.ref || "", type: b.type || "", amount: round2(b.amount),
                                         credit_days: Number.isInteger(b.credit_days) ? b.credit_days : undefined })),
    ship: e.ship || undefined, lines: e.lines || [],
  };
}

// Open bills for these parties. From Tally's Bills Receivable report when it came; otherwise
// worked out from the vouchers' bill allocations, with the opening balance as one bill.
async function openBills(parties) {
  const accounts = await db.PartyAccount.find({ name: { $in: parties } }).lean();
  const acct = new Map(accounts.map((a) => [a.name, a]));
  const out = new Map(parties.map((p) => [p, []]));
  if ((await db.getMeta("bills_source")) === "tally") {
    for (const b of await db.OpenBill.find({ party: { $in: parties } }).lean()) {
      out.get(b.party).push({ ref: b.ref, date: b.date, due_date: b.due_date || b.date, amount: b.amount });
    }
    return out;
  }
  const from = fyStart();
  const entries = await db.AcctEntry.find({ party: { $in: parties }, date: { $gte: from } }, { lines: 0 }).lean();
  const byParty = new Map(parties.map((p) => [p, []]));
  for (const e of entries) byParty.get(e.party).push(e);
  for (const party of parties) {
    const refs = new Map();
    let againstOpening = 0;
    let onAccount = 0;
    for (const e of byParty.get(party)) {
      for (const b of e.bills || []) {
        if (b.type === "On Account" || !b.ref) { onAccount += b.amount; continue; }
        if (!refs.has(b.ref)) refs.set(b.ref, { ref: b.ref, date: "", credit_days: null, amount: 0 });
        const r = refs.get(b.ref);
        r.amount += b.amount;
        if (b.type === "New Ref" && (!r.date || e.date < r.date)) { r.date = e.date; r.credit_days = b.credit_days ?? null; }
      }
    }
    const a = acct.get(party) || {};
    const bills = [];
    for (const r of refs.values()) {
      if (!r.date) { againstOpening += r.amount; continue; }  // a bill from before these vouchers
      if (Math.abs(r.amount) < 0.5) continue;
      bills.push({ ref: r.ref, date: r.date, due_date: addDays(r.date, r.credit_days ?? a.credit_days ?? 0), amount: round2(r.amount) });
    }
    const opening = round2((a.opening || 0) + againstOpening);
    if (Math.abs(opening) >= 0.5) bills.push({ ref: "Opening balance", date: from, due_date: from, amount: opening });
    if (Math.abs(onAccount) >= 0.5) bills.push({ ref: "On account", date: from, due_date: from, amount: round2(onAccount) });
    out.set(party, bills);
  }
  return out;
}

function bridgeRoutes({ requireBridge }) {
  const r = express.Router();
  r.use(requireBridge);

  // One period of vouchers replaces what the website had for those dates.
  r.post("/accounts", express.json({ limit: "100mb" }), async (req, res) => {
    const { from, to, entries } = req.body || {};
    if (!isDate(from) || !isDate(to) || !Array.isArray(entries)) return res.status(400).json({ detail: "from, to and entries" });
    const docs = entries.filter((e) => e && e.party && isDate(e.date) && e.date >= from && e.date <= to).map(toEntry);
    await db.exclusive(async () => {
      await db.AcctEntry.deleteMany({ date: { $gte: from, $lte: to } });
      if (docs.length) await db.AcctEntry.insertMany(docs);
      await db.setMeta("accounts_at", new Date().toISOString());
    });
    res.json({ entries: docs.length });
  });

  r.post("/balances", express.json({ limit: "50mb" }), async (req, res) => {
    const { parties = [], bills = [], bills_source: source, as_of: asOf } = req.body || {};
    if (!parties.length) return res.status(400).json({ detail: "No balances." });
    await db.exclusive(async () => {
      await db.PartyAccount.deleteMany({});
      await db.PartyAccount.insertMany(parties.map((p) => ({
        name: p.name, opening: round2(p.opening), closing: round2(p.closing),
        credit_limit: p.credit_limit || null, credit_days: Number.isInteger(p.credit_days) ? p.credit_days : null,
      })));
      await db.OpenBill.deleteMany({});
      if (source === "tally" && bills.length) {
        await db.OpenBill.insertMany(bills.map((b) => ({ party: b.party, ref: b.ref || "", date: b.date,
                                                         due_date: b.due_date || b.date, amount: round2(b.amount) })));
      }
      await db.setMeta("bills_source", source === "tally" && bills.length ? "tally" : "vouchers");
      await db.setMeta("balances_as_of", isDate(asOf) ? asOf : today());
      await db.setMeta("accounts_at", new Date().toISOString());
    });
    res.json({ parties: parties.length, bills: source === "tally" ? bills.length : 0 });
  });

  return r;
}

module.exports = { bridgeRoutes, openBills, fyStart, today };
