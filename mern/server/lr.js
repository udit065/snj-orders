// LR copies: the transporter's receipt (lorry receipt) for a bill, photographed or scanned by
// staff when goods leave, so the distributor can see it on the bill and track the parcel.
// Tally has the transporter and LR number; this adds the copy itself. Keyed by party + bill
// number because bills are copied afresh from Tally on every sync.
const express = require("express");
const mongoose = require("mongoose");
const db = require("./db");

const TYPES = ["image/jpeg", "image/png", "image/webp", "application/pdf"];
const LrCopy = mongoose.models.LrCopy || mongoose.model("LrCopy", new mongoose.Schema({
  party: String, number: String, file_id: mongoose.Schema.Types.ObjectId, content_type: String, size: Number, by: String,
}, { timestamps: true }).index({ party: 1, number: 1 }, { unique: true }));

const EXT = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "application/pdf": "pdf" };

// Bills of these parties that have an LR copy: a Set of "party|number".
async function lrSet(parties) {
  const rows = await LrCopy.find({ party: { $in: parties } }, { party: 1, number: 1 }).lean();
  return new Set(rows.map((r) => `${r.party}|${r.number}`));
}

function routes({ requireLogin, requireStaff }) {
  const r = express.Router();
  // Staff, or the distributor the bill belongs to.
  const canSee = (req, res, next) => {
    const party = String(req.query.party || "");
    const number = String(req.query.number || "");
    if (!party || !number) return res.status(400).json({ detail: "party and number" });
    if (req.user.role !== "staff" && !req.user.parties.includes(party)) return res.status(404).json({ detail: "Not found." });
    req.bill = { party, number };
    next();
  };

  r.get("/lr", requireLogin, canSee, async (req, res) => {
    const c = await LrCopy.findOne(req.bill).lean();
    if (!c) return res.status(404).json({ detail: "No LR copy for this bill yet." });
    db.sendFile(res, c.file_id, c.content_type, `LR-${req.bill.number.replace(/[^\w-]+/g, "_")}.${EXT[c.content_type]}`);
  });

  r.post("/lr", requireLogin, requireStaff, canSee, express.raw({ type: TYPES, limit: "10mb" }), async (req, res) => {
    const type = req.get("content-type");
    if (!TYPES.includes(type) || !Buffer.isBuffer(req.body) || !req.body.length) {
      return res.status(400).json({ detail: "Choose a photo or PDF of the LR." });
    }
    const exists = await db.AcctEntry.exists({ party: req.bill.party, number: req.bill.number, base: "Sales" });
    if (!exists) return res.status(404).json({ detail: "That bill is not on the site." });
    const fileId = await db.saveFile(req.body, `lr-${Date.now()}.${EXT[type]}`, type);
    const old = await LrCopy.findOneAndUpdate(req.bill, { file_id: fileId, content_type: type, size: req.body.length, by: req.user.username },
      { upsert: true, new: false }).lean();
    if (old?.file_id) await db.deleteFile(old.file_id);
    res.json({ ok: true });
  });

  r.delete("/lr", requireLogin, requireStaff, canSee, async (req, res) => {
    const c = await LrCopy.findOneAndDelete(req.bill).lean();
    if (c?.file_id) await db.deleteFile(c.file_id);
    res.json({ ok: true });
  });
  return r;
}

module.exports = { routes, lrSet, LrCopy };
