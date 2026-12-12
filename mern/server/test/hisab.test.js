// Maker hisab: pure rules, no database.
const test = require("node:test");
const assert = require("node:assert/strict");
const { hisab, readPayment } = require("../hisab");

const challans = [
  { _id: "c1", number: "JW-0001", process: "Stitching", rate: 42, lines: [{ item: "BRA", size: "32", qty: 10, unit: "Doz" }],
    returns: [{ date: "2026-12-02", lines: [{ item: "BRA", size: "32", ok: 4, short: 0, damaged: 1 }] },
              { date: "2026-12-09", lines: [{ item: "BRA", size: "32", ok: 5, short: 0, damaged: 0 }] }] },
  { _id: "c2", number: "JW-0002", process: "Pressing", rate: 0, lines: [{ item: "PANTY", size: "M", qty: 2, unit: "Doz" }],
    returns: [{ date: "2026-12-10", lines: [{ item: "PANTY", size: "M", ok: 2, short: 0, damaged: 0 }] }] },
];
const payments = [{ _id: "p1", date: "2026-12-03", amount: 100, kind: "advance" }, { _id: "p2", date: "2026-12-10", amount: 150, kind: "payment" }];

test("hisab for all time: earned on good pieces only, minus payments", () => {
  const h = hisab(challans, payments);
  assert.equal(h.earned, 9 * 42);
  assert.equal(h.paid, 250);
  assert.equal(h.opening, 0);
  assert.equal(h.closing, 378 - 250);
  assert.equal(h.unpriced, 1);  // pressing came back with no rate agreed
  assert.deepEqual(h.entries.map((e) => [e.date, e.kind, e.amount]), [
    ["2026-12-02", "work", 168], ["2026-12-03", "advance", 100], ["2026-12-09", "work", 210],
    ["2026-12-10", "work", 0], ["2026-12-10", "payment", 150]]);
});

test("hisab for a week brings the earlier balance forward", () => {
  const h = hisab(challans, payments, "2026-12-07", "2026-12-13");
  assert.equal(h.opening, 168 - 100);
  assert.equal(h.earned, 210);
  assert.equal(h.paid, 150);
  assert.equal(h.closing, 68 + 210 - 150);
  assert.equal(h.entries[0].unit, "Doz");
});

test("readPayment needs a positive amount and no future date", () => {
  assert.match(readPayment({ amount: 0 }).error, /amount/);
  assert.match(readPayment({ amount: 5, date: "2026-12-20" }, "2026-12-12").error, /future/);
  assert.deepEqual(readPayment({ amount: "2500.50", kind: "advance", mode: "UPI", date: "2026-12-11" }, "2026-12-12").payment,
    { amount: 2500.5, date: "2026-12-11", kind: "advance", mode: "UPI", note: "" });
  assert.equal(readPayment({ amount: 1, mode: "Bitcoin" }, "2026-12-12").payment.mode, "");
});
