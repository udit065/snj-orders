// Maker scorecard and the Tally check: pure rules, no database.
const test = require("node:test");
const assert = require("node:assert/strict");
const { score, compare } = require("../scorecard");

const L = (qty) => [{ item: "BRA", size: "32", qty, unit: "Doz" }];
const R = (date, ok, short = 0, damaged = 0) => ({ date, lines: [{ item: "BRA", size: "32", ok, short, damaged }] });

test("score: on time, days taken, short and damaged, late now", () => {
  const s = score([
    { date: "2026-12-01", due: "2026-12-08", rate: 40, lines: L(10), returns: [R("2026-12-05", 9, 1)] },          // on time, 4 days
    { date: "2026-12-01", due: "2026-12-04", rate: 40, lines: L(10), returns: [R("2026-12-03", 5), R("2026-12-07", 5)] },  // late, 6 days
    { date: "2026-12-02", due: "2026-12-05", rate: 40, lines: L(10), returns: [] },                                 // late now
    { date: "2026-12-10", due: "2026-12-17", rate: 40, lines: L(10), returns: [] },                                 // open, not late
  ], "2026-12-12");
  assert.equal(s.challans, 4);
  assert.equal(s.open, 2);
  assert.equal(s.late_now, 1);
  assert.equal(s.finished, 2);
  assert.equal(s.on_time, 50);
  assert.equal(s.avg_days, 5);
  assert.equal(s.lost_pct, 5);  // 1 of 20 back
  assert.equal(s.earned, 19 * 40);
});

test("score with no finished challans says unknown, not zero", () => {
  const s = score([], "2026-12-12");
  assert.equal(s.on_time, null);
  assert.equal(s.avg_days, null);
  assert.equal(s.lost_pct, null);
});

test("compare lists only the rows that differ, biggest first", () => {
  const rows = compare(
    [{ item: "BRA", size: "32", qty: 4, unit: "Doz" }, { item: "BRA", size: "34", qty: 6, unit: "Doz" }],
    [{ item: "BRA", batch: "32", qty: 4, unit: "Doz" }, { item: "BRA", batch: "34", qty: 2, unit: "Doz" }, { item: "PANTY", batch: "M", qty: 10, unit: "Doz" }]);
  assert.deepEqual(rows, [
    { item: "PANTY", size: "M", unit: "Doz", app: 0, tally: 10, diff: -10 },
    { item: "BRA", size: "34", unit: "Doz", app: 6, tally: 2, diff: 4 },
  ]);
});
