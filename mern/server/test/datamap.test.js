// The data map: the bridge's survey of Tally, and what the staff page says about it.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { findings, sortSizes } = require("../datamap");

const SURVEY = require("./fixtures/survey.json");

test("sizes sort as people read them", () => {
  assert.deepEqual(sortSizes(["XL", "32", "S", "Free", "28", "M"]), ["28", "32", "S", "M", "XL", "Free"]);
});

test("findings answer step 1's questions in plain words", () => {
  const f = findings(SURVEY, [{ item: "001 SPORT BRA", sizes: ["28", "30"], lines: 3 }]);
  const by = Object.fromEntries(f.findings.map((x) => [x.key, x]));
  assert.match(by.items.text, /2 items in 2 stock groups\. 1 item is kept by batch/);
  assert.match(by.sizes.text, /2 sizes across 1 item/);
  assert.equal(by.job_work.tone, "warn");  // the type exists but nothing was entered
  assert.match(by.job_work.text, /Stitching Out\) but none were used in the last 90 days/);
  assert.match(by.godowns.text, /1 godown holds SNJ stock at a third party, probably makers: At Ramesh/);
  assert.deepEqual(f.likely_makers, ["Ramesh Stitching"]);
  assert.deepEqual(f.decisions, { job_work: "app", bom: "excel", pay: "unknown" });
});

test("job work and BOM found in Tally are read from there", () => {
  const s = { ...SURVEY, bom_items: 12, voucher_types: [{ name: "Stitching Out", base: "Material Out", count: 7 }] };
  const f = findings(s);
  assert.deepEqual(f.decisions, { job_work: "tally", bom: "tally", pay: "unknown" });
  assert.match(f.findings.find((x) => x.key === "job_work").text, /Stitching Out \(7\) in the last 90 days/);
  assert.equal(f.findings.find((x) => x.key === "sizes"), undefined);
});

test("a survey Tally didn't fully answer says 'not known', never a guess", () => {
  const f = findings({ ...SURVEY, counts_ok: false, bom_items: null });
  assert.deepEqual(f.decisions, { job_work: "unknown", bom: "unknown", pay: "unknown" });
  assert.match(f.findings.find((x) => x.key === "bom").text, /isn't known yet/);
});

test("stock journals alone don't count as job work", () => {
  const f = findings({ ...SURVEY, voucher_types: [{ name: "Stock Journal", base: "Stock Journal", count: 9 }] });
  assert.equal(f.decisions.job_work, "app");
});

test("makers' pay is read from job work charges and payments", () => {
  const m = (name, gap, word, advances = 0) => ({ name, processes: ["Stitching Charges"], charges: 3, charged: 9000,
    payments: 4, paid: 8000, advances, pay_gap_days: gap, paid_how_often: word });
  const f = findings({ ...SURVEY, makers_ok: true, charge_ledgers: ["Stitching Charges"], rate_basis: { doz: 5, pcs: 1 },
    makers: [m("Ramesh Stitching", 7, "weekly", 2), m("Noor Cutting", 6, "weekly"), m("Gupta Packing", 30, "monthly")] });
  const pay = f.findings.find((x) => x.key === "payments");
  assert.match(pay.text, /3 makers were charged job work through Stitching Charges\. Most are paid weekly\. 1 maker gets advances/);
  assert.match(pay.text, /rates look per dozen/);
  assert.equal(f.decisions.pay, "weekly");
});

test("a company's own job work voucher names count, and flows are described", () => {
  const f = findings({ ...SURVEY, last_entry: "2026-11-30", flow_days: 30,
    voucher_types: [{ name: "Job Work-Out", base: "Stock Journal", count: 179 }, { name: "Stock Transfer", base: "Stock Journal", count: 284 }],
    flows: [{ name: "Job Work-Out", base: "Stock Journal", vouchers: 60, parties: [["Ramesh Stitching", 20]], from: [], to: [] },
            { name: "Stock Transfer", base: "Stock Journal", vouchers: 90, parties: [], from: [], to: [] }] });
  assert.equal(f.decisions.job_work, "tally");
  const flow = f.findings.find((x) => x.key === "flow");
  assert.match(flow.text, /before 2026-11-30.*Job Work-Out \(60\), Stock Transfer \(90\)\. Job Work-Out names the maker/);
});
