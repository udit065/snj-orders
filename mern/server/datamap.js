// The survey of the Tally company, sent once a day by the bridge: its items with their stock
// groups (the Comparison page's groups), godowns, suppliers and voucher types. Read only.
const express = require("express");
const db = require("./db");

function bridgeRoutes({ requireBridge }) {
  const r = express.Router();
  r.post("/survey", requireBridge, express.json({ limit: "8mb" }), async (req, res) => {
    const s = req.body || {};
    for (const key of ["items", "stock_groups", "godowns", "creditors", "voucher_types"]) {
      if (!Array.isArray(s[key])) return res.status(400).json({ detail: `survey needs ${key}` });
    }
    // A busy Tally can answer with empty lists; never let that replace a good survey.
    const saved = await db.getMeta("tally_survey");
    if (!s.items.length && saved && JSON.parse(saved).items.length) {
      return res.status(409).json({ detail: "Survey has no items; the last good one is kept." });
    }
    await db.setMeta("tally_survey", JSON.stringify(s));
    await db.setMeta("survey_at", new Date().toISOString());
    res.json({ items: s.items.length });
  });
  return r;
}

module.exports = { bridgeRoutes };
