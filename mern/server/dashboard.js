// The dashboard page (../public, the "Sachin Dashboard" screens) on Tally's own data.
// Those screens read a list of tables ("imports") and the rows of each. Nobody imports anything
// here: every table is built from what the bridge last read from Tally, and is read only.
// What people type on the dashboard (follow-ups, calls, users) is kept as small documents.
const crypto = require("crypto");
const zlib = require("zlib");
const { promisify } = require("util");
const express = require("express");
const db = require("./db");
const { openBills, today } = require("./accounts");

const gzip = promisify(zlib.gzip);
const round2 = (n) => Math.round((n || 0) * 100) / 100;
const isDate = (s) => /^\d{4}-\d{2}-\d{2}$/.test(s || "") && !Number.isNaN(Date.parse(s));
const text = (v) => String(v ?? "").replace(/\s+/g, " ").trim();
const blank0 = (n) => (n ? round2(n) : "");
const readJson = (s) => { try { return JSON.parse(s || "null"); } catch { return null; } };

// "2026-27" for any date from 1 April 2026 to 31 March 2027.
function fyOf(date) {
  const y = Number(date.slice(0, 4)) - (Number(date.slice(5, 7)) >= 4 ? 0 : 1);
  return `${y}-${String((y + 1) % 100).padStart(2, "0")}`;
}

// --- the tables, built from Tally's copy ----------------------------------------------

const REGISTER = ["Date", "Particulars", "Vch Type", "Vch No.", "Debit", "Credit"];
const BILLS = ["Date", "Ref. No.", "Party's Name", "Group", "Debit", "Credit", "Pending"];
const KINDS = {  // dashboard table: [name, Tally voucher types in it]
  sales: ["Sales Register", ["Sales", "Credit Note"]],
  purchase: ["Purchase Register", ["Purchase", "Debit Note"]],
  receipt: ["Receipt Register", ["Receipt"]],
  payment: ["Payment Register", ["Payment"]],
  daybook: ["Sales Orders", ["Sales Order"]],
};
const KIND_OF = Object.fromEntries(Object.entries(KINDS).flatMap(([k, [, bases]]) => bases.map((b) => [b, k])));

// The screens tell returns and orders apart by the voucher type's name; SNJ-style names
// ("SNJ Order") say what they are only through Tally's built-in type.
function typeName(r) {
  if (r.base === "Sales Order") return "Sales Order";
  if (r.base === "Credit Note" && !/credit\s*note|return/i.test(r.type)) return "Credit Note";
  if (r.base === "Debit Note" && !/debit\s*note|return/i.test(r.type)) return "Debit Note";
  return r.type || r.base;
}

function registerTables(rows) {
  const by = new Map();
  for (const r of rows) {
    const key = `${KIND_OF[r.base]}|${fyOf(r.date)}`;
    if (!KIND_OF[r.base]) continue;
    if (!by.has(key)) by.set(key, []);
    by.get(key).push(r);
  }
  return [...by].map(([key, list]) => {
    const [kind, fy] = key.split("|");
    list.sort((a, b) => a.date.localeCompare(b.date) || a.number.localeCompare(b.number) || a.party.localeCompare(b.party));
    const range = { from: list[0].date, to: list[list.length - 1].date };
    return { kind, fy, name: `${KINDS[kind][0]} ${fy}`, headers: REGISTER, range, span: range,
             rows: list.map((r) => [r.date, r.party, typeName(r), r.number, blank0(r.dr), blank0(r.cr)]) };
  });
}

const FINISHED = /finish(ed)?\s*goods?/i;

// The stock groups an item sits in, from the top one down, starting at Finished Goods if it is there.
function stockPaths(survey) {
  const groupOf = new Map((survey?.items || []).map((i) => [text(i.name), i.group]));
  const parentOf = new Map((survey?.stock_groups || []).map((g) => [g.name, g.parent]));
  const isTop = (g) => !g || /primary$/i.test(g);
  return (item) => {
    const path = [];
    for (let g = groupOf.get(item); !isTop(g) && !path.includes(g); g = parentOf.get(g)) path.unshift(g);
    const fin = path.findIndex((g) => FINISHED.test(g));  // the screens look for it at the top
    return path.length ? path.slice(Math.max(0, fin)) : ["Not in a stock group"];
  };
}

// Item-wise sales as Tally's stock tree: each group, its sub-groups and items, with its level.
function stockTables(items, pathOf) {
  const years = new Map();
  for (const d of items) {
    const fy = fyOf(d.date);
    if (!years.has(fy)) years.set(fy, { from: d.date, to: d.date, items: new Map() });
    const y = years.get(fy);
    if (d.date < y.from) y.from = d.date;
    if (d.date > y.to) y.to = d.date;
    if (!y.items.has(d.item)) y.items.set(d.item, { amount: 0, units: new Map() });
    const it = y.items.get(d.item);
    it.amount += d.amount;
    it.units.set(d.unit || "", (it.units.get(d.unit || "") || 0) + d.qty);
  }
  return [...years].map(([fy, y]) => {
    const root = { kids: new Map(), amount: 0 };
    for (const [item, it] of y.items) {
      if (!round2(it.amount) && ![...it.units.values()].some((q) => round2(q))) continue;
      let node = root;
      for (const g of pathOf(item)) {
        if (!node.kids.has(g)) node.kids.set(g, { kids: new Map(), amount: 0 });
        node = node.kids.get(g);
        node.amount += it.amount;
      }
      const [unit, qty] = [...it.units].sort((a, b) => Math.abs(b[1]) - Math.abs(a[1]))[0];
      node.kids.set(`item:${item}`, { item, amount: it.amount, qty: `${round2(qty)}${unit ? ` ${unit}` : ""}` });
    }
    const rows = [];
    const walk = (node, level) => {
      const kids = [...node.kids].sort((a, b) => (a[1].item || a[0]).localeCompare(b[1].item || b[0]));
      for (const [name, n] of kids) {
        rows.push([n.item || name, n.qty || "", round2(n.amount), level, n.item ? "" : "group"]);
        if (n.kids) walk(n, level + 1);
      }
    };
    walk(root, 0);
    const range = { from: y.from, to: y.to };
    return { kind: "stock", fy, name: `Stock Sale ${fy}`, headers: ["Particulars", "Quantity", "Value", "Level", "Row"],
             range, span: range, rows };
  }).filter((t) => t.rows.length);
}

// What each party bought from each group of finished goods (Bra, Panty, ...), one table per group and year.
function partyStockTables(items, pathOf) {
  const paths = new Map(items.map((d) => [d.item, pathOf(d.item)]));
  const finished = [...paths.values()].some((p) => FINISHED.test(p[0]));
  const tables = new Map();
  for (const d of items) {
    const path = paths.get(d.item);
    if (!d.party || (finished && !FINISHED.test(path[0]))) continue;
    const grp = finished ? path[1] || "Other finished goods" : path[0];
    const key = `${fyOf(d.date)}|${grp}`;
    if (!tables.has(key)) tables.set(key, { units: new Set(), parties: new Map() });
    const t = tables.get(key);
    const unit = d.unit || "";
    if (d.qty) t.units.add(unit);
    if (!t.parties.has(d.party)) t.parties.set(d.party, { amount: 0, qty: new Map() });
    const p = t.parties.get(d.party);
    p.amount += d.amount;
    p.qty.set(unit, (p.qty.get(unit) || 0) + d.qty);
  }
  return [...tables].map(([key, t]) => {
    const [fy, grp] = [key.slice(0, 7), key.slice(8)];
    // Dozens and pieces can't be added up, so a group sold in both shows amounts only, as Tally does.
    const unit = t.units.size === 1 ? [...t.units][0] : null;
    const rows = [...t.parties].map(([party, p]) => [party, unit === null ? null : round2(p.qty.get(unit)), round2(p.amount)])
      .filter((r) => r[1] || r[2]).sort((a, b) => a[0].localeCompare(b[0]));
    const sum = (i) => round2(rows.reduce((s, r) => s + (r[i] || 0), 0));
    return { kind: "stkparty", fy, grp, unit: unit || "", qty: sum(1), amt: sum(2), name: `${grp} party-wise ${fy}`,
             headers: ["Party", "Quantity", "Amount"], rows };
  }).filter((t) => t.rows.length);
}

const billRow = (b, party, group, amount) => [b.date || "", b.ref || "", party, group, amount > 0 ? round2(amount) : "",
                                              amount < 0 ? round2(-amount) : "", round2(amount)];
const onAccount = (party, group, amount) => billRow({ ref: "On Account" }, party, group, amount);
const isOpening = (b) => b.ref === "Opening balance";

// What customers owe, bill by bill. An "On Account" row takes each party to exactly the
// balance Tally shows, whatever its open bills add up to.
function outstandingTable({ parties, bills, payables, ledgers, fromTally }) {
  const rows = [];
  const credits = new Map();
  if (fromTally) {  // a customer's credits sit in Tally's Bills Payable
    for (const b of payables?.bills || []) {
      if (!credits.has(b.party)) credits.set(b.party, []);
      credits.get(b.party).push(b);
    }
  }
  for (const p of parties) {
    const group = ledgers.get(p.name)?.group || "Sundry Debtors";
    const own = (bills.get(p.name) || []).filter((b) => b.ref !== "On account");
    const has = new Set(own.map((b) => `${b.ref}|${round2(b.amount)}`));
    own.push(...(credits.get(p.name) || []).filter((b) => !has.has(`${b.ref}|${round2(b.amount)}`)));
    let left = p.closing || 0;
    for (const b of own) {
      if (!round2(b.amount)) continue;
      rows.push(billRow(isOpening(b) ? { ref: b.ref } : b, p.name, group, b.amount));
      left -= b.amount;
    }
    if (round2(left)) rows.push(onAccount(p.name, group, left));
  }
  return { kind: "outstanding", fy: "", name: "Receivable", format: "group", headers: BILLS, rows };
}

// What SNJ owes everyone who isn't a customer. Here a positive amount is owed by SNJ.
function payablesTable(payables, customers, ledgers) {
  const rows = [];
  const left = new Map((payables.suppliers || []).map((s) => [s.name, s.closing]));
  const groupOf = (n) => ledgers.get(n)?.group || "Sundry Creditors";
  for (const b of payables.bills || []) {
    if (customers.has(b.party) || ledgers.get(b.party)?.kind === "customer" || !round2(b.amount)) continue;
    rows.push(billRow(b, b.party, groupOf(b.party), -b.amount));
    if (left.has(b.party)) left.set(b.party, left.get(b.party) + b.amount);
  }
  for (const [name, amount] of left) if (round2(amount) && !customers.has(name)) rows.push(onAccount(name, groupOf(name), amount));
  return { kind: "payables", fy: "", name: "Payable", format: "group", headers: BILLS, rows };
}

function peopleTables(ledgers) {
  const all = [...ledgers.values()];
  const contacts = all.filter((l) => l.kind !== "other" && (l.contact || l.phone || l.mobile || l.email || l.address));
  const tables = [{ kind: "team", fy: "", name: "Chart of Accounts", headers: ["Name", "Under", "State", "GSTIN"],
                    map: { a: "Under", d: "Name", s: "", c: "", r: "", t: "State", g: "GSTIN" },
                    rows: all.map((l) => [l.name, l.group || "", l.state || "", l.gstin || ""]) }];
  if (contacts.length) {
    tables.push({ kind: "contacts", fy: "", name: "Contacts", map: { d: "Name" },
                  headers: ["Name", "Contact person", "Mobile", "Phone", "Email", "Address", "Pincode"],
                  rows: contacts.map((l) => [l.name, l.contact, l.mobile, l.phone, l.email, l.address, l.pincode].map(text)) });
  }
  return tables;
}

// Until the bridge has sent the registers for a day, that day's customer bills and payments
// come from the customers' accounts, which the site already had.
async function registerData() {
  const [rows, items, days] = await Promise.all([
    db.RegRow.find({}, { _id: 0, __v: 0 }).lean(), db.ItemDay.find({}, { _id: 0, __v: 0 }).lean(), db.RegRow.distinct("date")]);
  const older = await db.AcctEntry.find({ date: { $nin: days }, base: { $in: Object.keys(KIND_OF) } },
                                        { bills: 0, ship: 0, narration: 0 }).lean();
  for (const e of older) {
    rows.push({ date: e.date, type: e.voucher_type, base: e.base, number: e.number || "", party: e.party,
                dr: Math.max(0, e.amount), cr: Math.max(0, -e.amount) });
    const sign = { Sales: 1, "Credit Note": -1 }[e.base];
    if (sign) for (const l of e.lines || []) items.push({ date: e.date, party: e.party, item: l.item, unit: l.unit, qty: sign * l.qty, amount: sign * l.amount });
  }
  return { rows, items, older: older.length > 0 };
}

const STAMPS = ["registers_at", "accounts_at", "balances_as_of", "bills_source", "ledgers_at", "payables_at", "survey_at"];
async function stamps() {
  const docs = await db.Meta.find({ _id: { $in: STAMPS } }).lean();
  return Object.fromEntries(docs.map((d) => [d._id, d.value]));
}

// One set of tables for everyone, kept in memory and rebuilt only when Tally's copy has changed.
// The rows of the set before are kept too, for a page that is still opening them.
function tableStore() {
  let snap = null;
  let building = null;
  let registers = null;  // the big part, rebuilt only when a register changed

  async function pack(t, at) {
    const json = JSON.stringify(t.rows);
    const { rows, ...meta } = t;
    const id = [t.kind, t.fy, crypto.createHash("sha1").update((t.grp || "") + JSON.stringify(t.headers) + json).digest("hex").slice(0, 12)]
      .filter(Boolean).join("-");
    const before = snap?.tables.get(id);
    const body = before ? before.body
      : await gzip(JSON.stringify({ docs: [{ id: "c0000", data: { i: 0, rows: rows.map((r) => JSON.stringify(r)) } }] }));
    return { id, kind: t.kind, body, meta: { ...meta, title: t.name, rowCount: rows.length, at: at || before?.meta.at || new Date().toISOString() } };
  }

  async function build() {
    const st = await stamps();
    const key = JSON.stringify(st);
    if (snap?.key === key) return snap;
    const rkey = (older) => JSON.stringify([st.registers_at, st.survey_at, older ? st.accounts_at : ""]);
    if (!registers || registers.key !== rkey(registers.older)) {
      const { rows, items, older } = await registerData();
      const pathOf = stockPaths(readJson(await db.getMeta("tally_survey")));
      const tables = [...registerTables(rows), ...stockTables(items, pathOf), ...partyStockTables(items, pathOf)];
      registers = { key: rkey(older), older, packed: await Promise.all(tables.map((t) => pack(t))) };
    }
    const [ledgerList, payables, masters, parties] = await Promise.all([
      db.getMeta("dash_ledgers").then(readJson), db.getMeta("dash_payables").then(readJson),
      db.Masters.findById("tally").lean(), db.PartyAccount.find({}, { _id: 0, name: 1, closing: 1 }).sort({ name: 1 }).lean()]);
    const list = ledgerList || (masters?.customers || []).map((c) => ({ ...c, group: "Sundry Debtors", kind: "customer" }));
    const ledgers = new Map(list.map((l) => [l.name, l]));
    const rest = ledgers.size ? peopleTables(ledgers).map((t) => [t]) : [];
    const asOf = st.balances_as_of || today();
    if (parties.length) {
      const bills = await openBills(parties.map((p) => p.name));
      rest.push([outstandingTable({ parties, bills, payables, ledgers, fromTally: st.bills_source === "tally" }), asOf]);
    }
    if (payables) rest.push([payablesTable(payables, new Set(parties.map((p) => p.name)), ledgers), asOf]);
    const packed = [...registers.packed, ...await Promise.all(rest.map(([t, at]) => pack(t, at)))];
    const tables = new Map(packed.map((t) => [t.id, t]));
    const sig = crypto.createHash("sha1").update(packed.map((t) => `${t.id}@${t.meta.at}`).join()).digest("hex").slice(0, 12);
    snap = { key, sig, tables, old: snap?.tables || new Map() };
    return snap;
  }

  return {
    async get() {
      if (snap?.key === JSON.stringify(await stamps())) return snap;
      building ||= db.exclusive(build).finally(() => { building = null; });
      return building;
    },
    async rows(id) {
      const s = await this.get();
      return s.tables.get(id) || s.old.get(id);
    },
  };
}

// --- who may see what -------------------------------------------------------------------
// Staff logins (STAFF_LOGINS) are the owners. Everyone else is added on the Users page as an
// admin or a user with ticked pages. The page hides what a person can't use; this enforces it.

const PAGES = ["insight", "comparison", "reports", "ageing", "payments", "other"];
const PERMS = [...PAGES, "followup", "export"];
const MONEY = ["team", "contacts", "outstanding", "payables"];
const REGISTERS = ["sales", "purchase", "receipt", "payment", "daybook"];
const PAGE_KINDS = { insight: [...REGISTERS, ...MONEY], comparison: ["stock"], reports: [...REGISTERS, ...MONEY, "stock"],
                     ageing: MONEY, payments: MONEY, other: ["stkparty", "team"] };

const isOwner = (u) => u.role === "staff";
const isAdmin = (u) => isOwner(u) || u.dash?.role === "admin";
const can = (u, perm) => isAdmin(u) || u.dash?.perms?.[perm] === true;
const canKind = (u, kind) => isAdmin(u) || PAGES.some((p) => PAGE_KINDS[p].includes(kind) && can(u, p));
const aclOf = (u) => crypto.createHash("sha1").update(JSON.stringify([u.role, u.dash?.role, u.dash?.perms])).digest("hex").slice(0, 12);

const permsOf = (perms, all) => Object.fromEntries(PERMS.map((k) => [k, all || perms?.[k] === true]));
const userDoc = (u) => ({ id: String(u._id), data: {
  uid: String(u._id), label: u.name || "", login: u.username, email: u.email || "", phone: u.phone || "", role: u.dash?.role || "user",
  perms: permsOf(u.dash?.perms, u.dash?.role === "admin"), active: u.active !== false, at: +new Date(u.updatedAt || 0) } });

class Refused extends Error {
  constructor(message, status = 400) { super(message); this.status = status; this.expose = true; }
}
const NO = () => new Refused("You don't have permission for this.", 403);
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const isId = (s) => /^[0-9a-f]{24}$/.test(s || "");

async function manageable(me, id) {
  const u = isId(id) && await db.User.findOne({ _id: id, role: "office" }).lean();
  if (!u) throw new Refused("This user no longer exists.", 404);
  if (!isOwner(me) && u.dash?.role === "admin") throw new Refused("Only the main admin can change another admin.", 403);
  return u;
}

async function saveUser(me, id, u) {
  if (!isAdmin(me)) throw NO();
  const field = (k, max) => (typeof u?.[k] === "string" ? u[k].trim().slice(0, max) : "");
  const name = field("label", 60);
  const email = field("email", 190).toLowerCase();
  const login = db.cleanLogin(field("login", 200));
  const password = typeof u?.password === "string" ? u.password : "";
  const role = u?.role === "admin" ? "admin" : "user";
  const perms = permsOf(u?.perms, role === "admin");
  const active = u?.active !== false;
  if (!name) throw new Refused("Type a name.");
  if (login.length < 2 || login.length > 60 || /[\p{C}<>"]/u.test(login)) throw new Refused("Type a username of 2 to 60 letters or numbers.");
  if (email && !EMAIL.test(email)) throw new Refused("Enter a valid email address.");
  if (role === "admin" && !isOwner(me)) throw new Refused("Only the main admin can make someone an admin.", 403);
  if (role === "user" && active && !PAGES.some((p) => perms[p])) throw new Refused("Tick at least one page this person can open.");
  if ((!id || password) && (password.length < 8 || password.length > 200)) throw new Refused("Password must be at least 8 characters.");
  if (id) await manageable(me, id);
  for (const [what, v] of [["username", login], ["email", email]]) {
    const same = v && await db.User.findOne({ $or: [{ username: v }, { email: v }], ...(id ? { _id: { $ne: id } } : {}) }).lean();
    if (same) throw new Refused(`Another user already has this ${what}. Choose a different one.`);
  }
  const doc = { username: login, email, name, phone: field("phone", 20), active, role: "office", dash: { role, perms } };
  if (password) doc.pw_hash = db.hashPassword(password);
  if (!id) return String((await db.User.create(doc))._id);
  await db.User.updateOne({ _id: id }, doc);
  return id;
}

// --- follow-ups and calls ---------------------------------------------------------------

const NOTES = ["followups", "calls"];
const noteOf = (path) => {
  const [coll, id, more] = String(path || "").split("/");
  if (!NOTES.includes(coll) || !id || id.length > 250 || more !== undefined) throw new Refused("Page not found.", 404);
  return { coll, id };
};
const bump = () => db.setMeta("dash_rev", crypto.randomBytes(6).toString("hex"));

function routes({ signedIn }) {
  const r = express.Router();
  const store = tableStore();
  const json = express.json({ limit: "1mb" });
  const uid = (req) => String(req.user.id);

  r.get("/dash/me", signedIn, (req, res) => {
    const u = req.user;
    res.json({ id: uid(req), name: u.name, login: u.username, email: u.email || "", isOwner: isOwner(u), isAdmin: isAdmin(u), acl: aclOf(u),
               perms: isAdmin(u) ? null : permsOf(u.dash?.perms) });
  });

  // Asked every few seconds by an open page; the page fetches again only when `rev` changes.
  r.get("/dash/rev", signedIn, async (req, res) => {
    const [s, rev, synced] = await Promise.all([store.get(), db.getMeta("dash_rev"), db.getMeta("accounts_at")]);
    res.json({ rev: `${rev || ""}.${s.sig}`, acl: aclOf(req.user), synced_at: synced });
  });

  // The rows of one table. The id changes with the content, so a browser can keep its copy.
  r.get("/dash/rows/:id", signedIn, async (req, res) => {
    const t = await store.rows(req.params.id);
    if (!t) return res.status(404).json({ detail: "This table was just updated from Tally. Open the page again." });
    if (!canKind(req.user, t.kind)) throw NO();
    res.set({ "Content-Type": "application/json; charset=utf-8", "Cache-Control": "private, max-age=604800, immutable", Vary: "Accept-Encoding, Cookie" });
    if (req.acceptsEncodings("gzip")) return res.set("Content-Encoding", "gzip").end(t.body);
    res.end(zlib.gunzipSync(t.body));
  });

  r.get("/dash/list/:coll", signedIn, async (req, res) => {
    const { coll } = req.params;
    if (coll === "imports") {
      const s = await store.get();
      return res.json({ docs: [...s.tables.values()].filter((t) => canKind(req.user, t.kind)).map((t) => ({ id: t.id, data: t.meta })) });
    }
    if (coll === "users") {
      const mine = isAdmin(req.user) ? {} : { _id: req.user.id };
      return res.json({ docs: (await db.User.find({ role: "office", ...mine }).lean()).map(userDoc) });
    }
    if (coll === "aliases") return res.json({ docs: [] });  // all names come from the same Tally, so none need matching
    if (!NOTES.includes(coll)) throw new Refused("Page not found.", 404);
    if (!can(req.user, "payments")) throw NO();
    res.json({ docs: (await db.DashDoc.find({ coll }).sort({ id: 1 }).lean()).map((d) => ({ id: d.id, data: JSON.parse(d.json) })) });
  });

  r.get("/dash/doc", signedIn, async (req, res) => {
    if (req.query.path === "config/owner") {
      const o = isOwner(req.user) ? { _id: req.user.id } : await db.User.findOne({ role: "staff" }).sort({ _id: 1 }).lean();
      return res.json({ exists: !!o, data: o ? { uid: String(o._id) } : null });
    }
    const note = noteOf(req.query.path);
    if (!can(req.user, "payments")) throw NO();
    const d = await db.DashDoc.findOne(note).lean();
    res.json({ exists: !!d, data: d ? JSON.parse(d.json) : null });
  });

  const canWrite = (req) => { if (!can(req.user, "payments") || !can(req.user, "followup")) throw NO(); };
  r.post("/dash/doc", signedIn, json, async (req, res) => {
    const note = noteOf(req.body?.path);
    canWrite(req);
    let { data } = req.body;
    if (!data || typeof data !== "object" || Array.isArray(data)) throw new Refused("Nothing to save.");
    if (req.body.merge || req.body.update) {
      const old = await db.DashDoc.findOne(note).lean();
      if (!old && req.body.update) throw new Refused("This entry was removed.", 404);
      data = { ...(old ? JSON.parse(old.json) : {}), ...data };
    }
    await db.DashDoc.updateOne(note, { json: JSON.stringify(data), by: req.user.username }, { upsert: true });
    await bump();
    res.json({ ok: true });
  });

  r.delete("/dash/doc", signedIn, async (req, res) => {
    const note = noteOf(req.query.path);
    canWrite(req);
    await db.DashDoc.deleteOne(note);
    await bump();
    res.json({ ok: true });
  });

  r.post("/dash/users", signedIn, json, async (req, res) => {
    const id = await saveUser(req.user, String(req.body?.id || ""), req.body?.user);
    await bump();
    res.json({ ok: true, id });
  });

  r.delete("/dash/users/:id", signedIn, async (req, res) => {
    if (!isAdmin(req.user)) throw NO();
    await manageable(req.user, req.params.id);
    await db.User.deleteOne({ _id: req.params.id, role: "office" });
    await bump();
    res.json({ ok: true });
  });

  return r;
}

// --- from the bridge ------------------------------------------------------------------

function bridgeRoutes({ requireBridge }) {
  const r = express.Router();
  r.use(requireBridge);
  const json = express.json({ limit: "100mb" });

  // One period of the registers replaces what the website had for those dates.
  r.post("/registers", json, async (req, res) => {
    const { from, to, rows, items = [] } = req.body || {};
    if (!isDate(from) || !isDate(to) || !Array.isArray(rows) || !Array.isArray(items)) return res.status(400).json({ detail: "from, to, rows and items" });
    if (!rows.length) return res.status(400).json({ detail: "No rows." });  // an empty read never blanks the site
    const inside = (x) => x && isDate(x.date) && x.date >= from && x.date <= to;
    const docs = rows.filter((x) => inside(x) && KIND_OF[x.base]).map((x) => ({
      date: x.date, type: text(x.type), base: x.base, number: text(x.number), party: text(x.party), dr: round2(x.dr), cr: round2(x.cr) }));
    const sold = items.filter((x) => inside(x) && x.item).map((x) => ({
      date: x.date, party: text(x.party), item: text(x.item), unit: text(x.unit), qty: Math.round((x.qty || 0) * 1000) / 1000, amount: round2(x.amount) }));
    const period = { date: { $gte: from, $lte: to } };
    const changed = await db.exclusive(async () => {
      const [had, hadItems] = await Promise.all([db.RegRow, db.ItemDay].map((m) => m.find(period, { _id: 0, __v: 0 }).lean()));
      const same = (a, b, keys) => {
        const flat = (l) => l.map((x) => JSON.stringify(keys.map((k) => x[k]))).sort().join("\n");
        return a.length === b.length && flat(a) === flat(b);
      };
      // The same days come every few minutes and mostly haven't changed: then nothing is rewritten or redrawn.
      if (same(had, docs, ["date", "type", "base", "number", "party", "dr", "cr"])
          && same(hadItems, sold, ["date", "party", "item", "unit", "qty", "amount"])) return false;
      await db.RegRow.deleteMany(period);
      await db.RegRow.insertMany(docs);
      await db.ItemDay.deleteMany(period);
      if (sold.length) await db.ItemDay.insertMany(sold);
      await db.setMeta("registers_at", new Date().toISOString());
      return true;
    });
    res.json({ rows: docs.length, items: sold.length, changed });
  });

  r.post("/ledgers", json, async (req, res) => {
    const ledgers = (Array.isArray(req.body?.ledgers) ? req.body.ledgers : []).filter((l) => l && l.name);
    if (!ledgers.length) return res.status(400).json({ detail: "No ledgers." });
    await db.exclusive(async () => {
      await db.setMeta("dash_ledgers", JSON.stringify(ledgers));
      await db.setMeta("ledgers_at", new Date().toISOString());
    });
    res.json({ ledgers: ledgers.length });
  });

  r.post("/payables", json, async (req, res) => {
    const { suppliers = [], bills = [] } = req.body || {};
    if (!Array.isArray(suppliers) || !Array.isArray(bills)) return res.status(400).json({ detail: "suppliers and bills" });
    await db.exclusive(async () => {
      await db.setMeta("dash_payables", JSON.stringify({ suppliers, bills }));
      await db.setMeta("payables_at", new Date().toISOString());
    });
    res.json({ suppliers: suppliers.length, bills: bills.length });
  });

  return r;
}

module.exports = { routes, bridgeRoutes, fyOf, registerTables, stockTables, outstandingTable, payablesTable };
