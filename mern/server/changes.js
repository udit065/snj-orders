// Tally's customer and item lists, and the bridge's queue of orders to write into Tally.
// No screen adds to the queue now; orders entered before still go through.
const express = require("express");
const db = require("./db");

// waiting -> sending -> done | failed, or withdrawn before the bridge picks it up.
// to_approve / approved / rejected are from when orders needed approval; approved counts as waiting.
const STATUS_LABEL = {
  waiting: "Waiting for Tally", sending: "Being written to Tally", done: "In Tally", failed: "Failed",
  withdrawn: "Withdrawn", to_approve: "Waiting for approval", approved: "Waiting for Tally", rejected: "Rejected",
};
const WAITING = ["waiting", "approved"];
const MASTERS_MAX_AGE = 6 * 3600 * 1000;

function view(c) {
  return {
    id: String(c._id), status: c.status, status_label: STATUS_LABEL[c.status], order: c.order, total: c.total,
    created_by: c.created_by, created_at: c.createdAt, error: c.error || "", history: c.history,
  };
}

// Moves a change on, only from the statuses given; returns null if it had already moved.
async function move(id, from, status, by, extra = {}) {
  const note = extra.error || "";
  const c = await db.Change.findOneAndUpdate(
    { _id: id, status: { $in: from } },
    { status, ...extra, $push: { history: { at: new Date(), by, status, note } } },
    { returnDocument: "after" },
  ).lean().catch(() => null);
  return c;
}

function bridgeRoutes({ requireBridge }) {
  const r = express.Router();
  r.use(requireBridge);

  r.post("/masters", express.json({ limit: "50mb" }), async (req, res) => {
    const { customers = [], items = [] } = req.body || {};
    await db.Masters.updateOne({ _id: "tally" }, { customers, items, updated_at: new Date() }, { upsert: true });
    res.json({ customers: customers.length, items: items.length });
  });

  r.get("/changes", async (req, res) => {
    const list = await db.Change.find({ status: { $in: WAITING } }).sort({ createdAt: 1 }).lean();
    res.json(list.map((c) => ({ id: String(c._id), order: c.order })));
  });

  // sending only from waiting, so an order is never sent twice; done/failed after sending.
  const NEXT = { sending: WAITING, done: ["sending"], failed: [...WAITING, "sending"] };
  r.post("/changes/:id", express.json(), async (req, res) => {
    const { status, error = "" } = req.body || {};
    if (!NEXT[status]) return res.status(400).json({ detail: "Unknown status." });
    const moved = await move(req.params.id, NEXT[status], status, "bridge", status === "failed" ? { error } : {});
    if (!moved) return res.status(409).json({ detail: "That order isn't waiting for this step." });
    res.json(view(moved));
  });
  return r;
}

// What the bridge needs to know after each sync.
async function bridgeHints() {
  const m = await db.Masters.findById("tally", { updated_at: 1 }).lean();
  return {
    masters_stale: !m || Date.now() - new Date(m.updated_at).getTime() > MASTERS_MAX_AGE,
    changes_waiting: await db.Change.countDocuments({ status: { $in: WAITING } }),
  };
}

module.exports = { bridgeRoutes, bridgeHints };
