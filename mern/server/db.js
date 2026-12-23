// MongoDB models and the queries that keep the website's copy of Tally up to date.
const crypto = require("crypto");
const mongoose = require("mongoose");

const { Schema } = mongoose;

const lineSchema = new Schema({
  idx: Number, item: String, size: String, qty: Number, unit: String, rate: Number,
  amount: Number, due_date: String, godown: String, order_no: String,
}, { _id: false });

const orderSchema = new Schema({
  guid: { type: String, unique: true }, kind: String, number: String, date: { type: String, index: true },
  party: String, voucher_type: String, reference: String, narration: String, total: Number,
  optional: Boolean, master_id: String, alter_id: String, cancelled: Boolean, lines: [lineSchema],
});
orderSchema.index({ kind: 1, date: -1, number: -1 });
orderSchema.index({ kind: 1, party: 1 });
const Order = mongoose.model("Order", orderSchema);

const fulfilmentSchema = new Schema({
  kind: String, party: String, order_no: String, item: String, size: String, qty: Number,
  date: { type: String, index: true }, voucher: String,
});
fulfilmentSchema.index({ kind: 1, party: 1, order_no: 1, item: 1, size: 1 });
const Fulfilment = mongoose.model("Fulfilment", fulfilmentSchema);

const Meta = mongoose.model("Meta", new Schema({ _id: String, value: String }));

// Staff see everything. An office person (role "office", added on the Users page) sees the pages
// ticked for them. Logins with another role, from when distributors and makers had screens, are kept but can't sign in.
const User = mongoose.model("User", new Schema({
  username: { type: String, unique: true }, email: String, name: String, pw_hash: String, active: { type: Boolean, default: true },
  role: { type: String, default: "staff" }, parties: [String], phone: String, maker: String,
  dash: { type: new Schema({ role: String, perms: Schema.Types.Mixed }, { _id: false }), default: undefined },
}, { timestamps: true }));

// What the order form offers, as last sent by the bridge from Tally.
const Masters = mongoose.model("Masters", new Schema({
  _id: String, customers: [{ _id: false, name: String, gstin: String, state: String }],
  items: [{ _id: false, name: String, unit: String }], updated_at: Date,
}));

// A new order entered on the website, on its way into Tally, with its history.
// waiting -> sending -> done | failed; or withdrawn before sending (see changes.js).
const Change = mongoose.model("Change", new Schema({
  kind: { type: String, default: "create_order" },
  status: { type: String, index: true },
  order: {
    order_no: String, date: String, party: String, reference: String, narration: String,
    lines: [{ _id: false, item: String, unit: String, rate: Number, discount: String,
              sizes: [{ _id: false, size: String, qty: Number, due_date: String }] }],
  },
  total: Number,
  created_by: String,
  error: String,
  history: [{ _id: false, at: Date, by: String, status: String, note: String }],
}, { timestamps: true }));

// Accounts from Tally (read only): one entry per voucher and customer. `amount` is
// positive when it adds to what the customer owes (a bill), negative when it reduces it.
const acctEntrySchema = new Schema({
  key: { type: String, unique: true }, guid: String, date: String, number: String, voucher_type: String,
  base: String, party: String, amount: Number, reference: String, narration: String,
  bills: [{ _id: false, ref: String, type: { type: String }, amount: Number, credit_days: Number }],
  ship: { doc_no: String, shipped_by: String, lr_no: String, lr_date: String, vehicle: String, destination: String },
  lines: [{ _id: false, item: String, size: String, qty: Number, unit: String, rate: Number, amount: Number }],
});
acctEntrySchema.index({ party: 1, date: 1 });
acctEntrySchema.index({ date: 1 });
const AcctEntry = mongoose.model("AcctEntry", acctEntrySchema);

// Each customer's balance as Tally last reported it (positive = owes SNJ).
const PartyAccount = mongoose.model("PartyAccount", new Schema({
  name: { type: String, unique: true }, opening: Number, closing: Number, credit_limit: Number, credit_days: Number,
}));

// Bills not yet fully paid, from Tally's Bills Receivable report.
const OpenBill = mongoose.model("OpenBill", new Schema({
  party: { type: String, index: true }, ref: String, date: String, due_date: String, amount: Number,
}));

// For the office dashboard: every sale, purchase, receipt, payment and order as its register
// shows it (all parties, last financial year too), and what was sold per item and day.
const RegRow = mongoose.model("RegRow", new Schema({
  date: { type: String, index: true }, type: String, base: String, number: String, party: String, dr: Number, cr: Number,
}));
const ItemDay = mongoose.model("ItemDay", new Schema({
  date: { type: String, index: true }, party: String, item: String, unit: String, qty: Number, amount: Number,
}));

// What the office types on the dashboard: payment follow-ups and calls, kept as the page sends them.
const dashDocSchema = new Schema({ coll: String, id: String, json: String, by: String }, { timestamps: true });
dashDocSchema.index({ coll: 1, id: 1 }, { unique: true });
const DashDoc = mongoose.model("DashDoc", dashDocSchema);

// Runs one at a time, so nothing reads Tally's copy while a part of it is being swapped.
let queue = Promise.resolve();
function exclusive(fn) {
  const run = queue.then(fn);
  queue = run.catch(() => {});
  return run;
}

function toOrder(o) {
  return {
    guid: o.guid, kind: o.kind, number: o.number, date: o.date, party: o.party, voucher_type: o.voucher_type,
    reference: o.reference || "", narration: o.narration || "", total: o.total || 0, optional: !!o.optional,
    master_id: o.master_id || "", alter_id: o.alter_id || "", cancelled: !!o.cancelled,
    lines: (o.lines || []).map((l, idx) => ({
      idx, item: l.item, size: l.size || "", qty: l.qty, unit: l.unit, rate: l.rate, amount: l.amount,
      due_date: l.due_date || "", godown: l.godown || "", order_no: l.order_no || o.number,
    })),
  };
}

function toFulfilment(f) {
  return { kind: f.kind, party: f.party, order_no: f.order_no, item: f.item, size: f.size || "",
           qty: f.qty, date: f.date, voucher: f.voucher };
}

async function setMeta(key, value) {
  await Meta.updateOne({ _id: key }, { value }, { upsert: true });
}

async function getMeta(key) {
  const m = await Meta.findById(key).lean();
  return m ? m.value : null;
}

// Swap in a fresh copy from Tally. With dates, only that period is replaced (a quick
// sync, or one month of a full copy); everything is replaced otherwise.
async function replaceAll(orders, fulfilments, syncedAt, from, to) {
  const period = from ? { date: { $gte: from, $lte: to } } : {};
  await Order.deleteMany(period);
  await Fulfilment.deleteMany(period);
  if (orders.length) {
    // An order whose date was moved into this period replaces its old copy.
    await Order.bulkWrite(orders.map((o) => ({
      replaceOne: { filter: { guid: o.guid }, replacement: toOrder(o), upsert: true },
    })));
  }
  if (fulfilments.length) await Fulfilment.insertMany(fulfilments.map(toFulfilment), { ordered: false });
  await setMeta("synced_at", syncedAt);
  if (!from) await setMeta("full_synced_at", syncedAt);
}

// A full copy has arrived month by month; drop whatever lies outside its period.
async function finishFull(from, to, syncedAt) {
  const outside = { $or: [{ date: { $lt: from } }, { date: { $gt: to } }] };
  await Order.deleteMany(outside);
  await Fulfilment.deleteMany(outside);
  await setMeta("synced_at", syncedAt);
  await setMeta("full_synced_at", syncedAt);
}

async function hasFull() {
  return (await getMeta("full_synced_at")) !== null;
}

// --- logins: same format as the Python version (pbkdf2-sha256, salt$digest) ---

function hashPassword(password, salt = crypto.randomBytes(16)) {
  const digest = crypto.pbkdf2Sync(password, salt, 200000, 32, "sha256");
  return salt.toString("hex") + "$" + digest.toString("hex");
}

function checkPassword(password, stored) {
  const [saltHex] = stored.split("$");
  const a = Buffer.from(hashPassword(password, Buffer.from(saltHex, "hex")));
  const b = Buffer.from(stored);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

// "  Asha  Rani " and "asha rani" are the same username.
const cleanLogin = (s) => String(s || "").replace(/\s+/g, " ").trim().toLowerCase();

async function setUser(username, name, password) {
  await User.updateOne({ username: username.toLowerCase() },
    { name, pw_hash: hashPassword(password), active: true, role: "staff" }, { upsert: true });
}

// Office people may also sign in with the email saved for them. Usernames and emails are never shared (dashboard.js).
async function authenticate(username, password) {
  const user = await User.findOne({ username, active: true }).lean()
    || (username && await User.findOne({ email: username, role: "office", active: true }).lean());
  return user && checkPassword(password, user.pw_hash) ? user : null;
}

module.exports = {
  Order, Fulfilment, User, Meta, Masters, Change, AcctEntry, PartyAccount, OpenBill, RegRow, ItemDay, DashDoc,
  exclusive, setMeta, getMeta, replaceAll, finishFull, hasFull, setUser, cleanLogin, hashPassword, authenticate,
};
