// The data map: what the Tally company holds (sent once a day by the bridge's survey), with the
// sizes seen on orders, and plain findings that answer step 1's questions. Read only, no amounts.
const express = require("express");
const db = require("./db");

// Stock Journal is left out: many companies use it for godown transfers, not job work.
const JOB_WORK_BASES = new Set(["Job Work In Order", "Job Work Out Order", "Material In", "Material Out"]);
// Companies name their own production voucher types ("Job Work-Out", "Stock Issue-Cutting").
const JOB_WORDS = /job\s*-?\s*work|cutt|stitch|silai|dy(e)?ing|press|pack|embroid|print/i;
const isJobWork = (v) => JOB_WORK_BASES.has(v.base) || JOB_WORDS.test(v.name);
// Words in a supplier's name or group that suggest a maker rather than a material seller.
const MAKER_WORDS = /job|fabricat|cutt|stitch|silai|sila|tailor|pack|label|labou?r|thek|karigar|work/i;
const LETTER_SIZES = ["XXS", "XS", "S", "M", "L", "XL", "XXL", "2XL", "XXXL", "3XL", "4XL", "5XL"];

function sortSizes(sizes) {
  const rank = (s) => {
    const n = parseFloat(s);
    if (!Number.isNaN(n)) return [0, n, s];
    const i = LETTER_SIZES.indexOf(String(s).toUpperCase());
    return i >= 0 ? [1, i, s] : [2, 0, s];
  };
  return [...sizes].sort((a, b) => {
    const [x, y] = [rank(a), rank(b)];
    return x[0] - y[0] || x[1] - y[1] || String(x[2]).localeCompare(String(y[2]));
  });
}

const plural = (n, one, many = `${one}s`) => `${n.toLocaleString("en-IN")} ${n === 1 ? one : many}`;

// What the survey tells us, in plain words, plus the two "decide in step 1" answers.
function findings(s, sizes = []) {
  const out = [];
  const add = (key, tone, text) => out.push({ key, tone, text });

  const batched = s.items.filter((i) => i.batches).length;
  add("items", "info", `Tally has ${plural(s.items.length, "item")} in ${plural(s.stock_groups.length, "stock group")}.`
    + (batched ? ` ${plural(batched, "item is", "items are")} kept by batch, which is how SNJ stores sizes.` : ""));
  if (sizes.length) {
    const all = new Set(sizes.flatMap((x) => x.sizes));
    add("sizes", "info", `Orders on this site use ${plural(all.size, "size")} across ${plural(sizes.length, "item")}.`);
  }

  const jobTypes = s.voucher_types.filter(isJobWork);
  const used = jobTypes.filter((v) => v.count > 0);
  let jobWork = "app";
  if (s.counts_ok === false) {
    jobWork = "unknown";
    add("job_work", "warn", "Tally didn't answer the voucher count, so it isn't known yet whether job work is entered there.");
  } else if (used.length) {
    jobWork = "tally";
    add("job_work", "ok", `Job work is entered in Tally: ${used.map((v) => `${v.name} (${v.count})`).join(", ")}`
      + ` in the last ${s.days} days. The maker app can read these instead of asking for them again.`);
  } else if (jobTypes.length) {
    add("job_work", "warn", `Tally has job work voucher types (${jobTypes.map((v) => v.name).join(", ")}) but none were`
      + ` used in the last ${s.days} days. Job work lives outside Tally, so the maker app is where it gets entered.`);
  } else {
    add("job_work", "warn", "Tally has no job work voucher types. Lots sent to makers are not in Tally,"
      + " so the maker app is where they get entered.");
  }

  if (s.flows?.length) {
    const steps = s.flows.filter((f) => isJobWork(f));
    const withParty = steps.filter((f) => f.parties.length);
    add("flow", "info", `In the last ${s.flow_days} days before ${s.last_entry || "today"}, goods moved through `
      + `${plural(s.flows.length, "kind of voucher", "kinds of voucher")}: `
      + s.flows.slice(0, 6).map((f) => `${f.name} (${f.vouchers})`).join(", ") + ". "
      + (withParty.length ? `${withParty.map((f) => f.name).join(", ")} ${withParty.length === 1 ? "names" : "name"} the maker as the party.`
        : "None names a maker as the party, so makers show up as godowns."));
  }

  const external = s.godowns.filter((g) => g.with_third_party);
  if (external.length) {
    add("godowns", "info", `${plural(external.length, "godown holds", "godowns hold")} SNJ stock at a third party,`
      + ` probably makers: ${external.slice(0, 8).map((g) => g.name).join(", ")}${external.length > 8 ? " and more" : ""}.`);
  }
  // Once the bridge finds makers from job work charges and vouchers, trust that over name guesses.
  const found = new Set((s.makers || []).map((m) => m.name));
  const makers = s.makers_ok ? s.creditors.filter((c) => found.has(c.name))
    : s.creditors.filter((c) => MAKER_WORDS.test(c.name) || MAKER_WORDS.test(c.group));
  add("makers", makers.length ? "info" : "warn", `Tally has ${plural(s.creditors.length, "supplier")}. `
    + (makers.length ? `${plural(makers.length, "looks", "look")} like a maker by name or group.`
      : "None looks like a maker by name, so the makers' list must come from the Excel sheets."));

  let pay = "unknown";
  if (s.makers_ok) {
    const charged = (s.makers || []).filter((m) => m.charges > 0);
    const paid = (s.makers || []).filter((m) => m.payments > 1);
    const words = paid.map((m) => m.paid_how_often);
    const usual = words.sort((a, b) => words.filter((w) => w === b).length - words.filter((w) => w === a).length)[0];
    const advances = (s.makers || []).filter((m) => m.advances > 0).length;
    const { doz = 0, pcs = 0 } = s.rate_basis || {};
    pay = usual || "unknown";
    add("payments", charged.length ? "ok" : "warn", charged.length
      ? `${plural(charged.length, "maker was", "makers were")} charged job work through ${(s.charge_ledgers || []).join(", ")}.`
        + (usual ? ` Most are paid ${usual}.` : "")
        + ` ${plural(advances, "maker gets", "makers get")} advances or on-account payments.`
        + (doz || pcs ? ` Charge entries mention ${doz >= pcs ? "dozens" : "pieces"} (${doz} dozen, ${pcs} piece), so rates look per ${doz >= pcs ? "dozen" : "piece"}.` : "")
      : `No job work charges were found in the last ${s.money_days || s.days} days, so makers' pay is worked out outside Tally.`);
  }

  const bom = s.bom_items == null ? "unknown" : s.bom_items > 0 ? "tally" : "excel";
  add("bom", bom === "tally" ? "ok" : "warn", {
    tally: `${plural(s.bom_items || 0, "item has a BOM", "items have a BOM")} in Tally (material per unit made). Step 3 can read it.`,
    excel: "No item has a BOM in Tally, so material per dozen must come from the Excel sheets.",
    unknown: "Tally didn't answer the BOM question, so it isn't known yet whether items have one.",
  }[bom]);
  return { findings: out, decisions: { job_work: jobWork, bom, pay }, likely_makers: makers.map((c) => c.name) };
}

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
    res.json({ items: s.items.length });
  });
  return r;
}

function routes({ requireLogin, requireStaff }) {
  const r = express.Router();
  r.get("/data-map", requireLogin, requireStaff, async (req, res) => {
    const raw = await db.getMeta("tally_survey");
    if (!raw) return res.json({ survey: null });
    const survey = JSON.parse(raw);
    const rows = await db.Order.aggregate([
      { $match: { kind: "sales" } }, { $unwind: "$lines" }, { $match: { "lines.size": { $nin: ["", null] } } },
      { $group: { _id: "$lines.item", sizes: { $addToSet: "$lines.size" }, orders: { $sum: 1 } } },
    ]);
    const sizes = rows.map((x) => ({ item: x._id, sizes: sortSizes(x.sizes), lines: x.orders }))
      .sort((a, b) => a.item.localeCompare(b.item));
    res.json({ survey, sizes, ...findings(survey, sizes) });
  });
  return r;
}

module.exports = { routes, bridgeRoutes, findings, sortSizes, isJobWork };
