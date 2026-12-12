// Lots and job work challans: pure rules, no database.
const test = require("node:test");
const assert = require("node:assert/strict");
const { readLines, pending, status, readReturn, rateFor, earned, lotBalance, numbered } = require("../work");

const C = (extra = {}) => ({ date: "2026-12-01", due: "2026-12-08", rate: 42, lines: [
  { item: "BRA", size: "32", qty: 10, unit: "Doz" }, { item: "BRA", size: "34", qty: 5, unit: "Doz" }], returns: [], ...extra });

test("numbers are padded", () => assert.equal(numbered("JW", 7), "JW-0007"));

test("readLines needs items and quantities, and adds up repeats", () => {
  assert.match(readLines([]).error, /at least one/);
  assert.match(readLines([{ item: "BRA", qty: 0 }]).error, /above 0/);
  assert.match(readLines([{ qty: 3 }]).error, /item/);
  const { lines } = readLines([{ item: "BRA", size: "32", qty: "4" }, { item: "BRA", size: "32", qty: 2.5 }, { item: "", qty: "" }], { unit: "Doz" });
  assert.deepEqual(lines, [{ item: "BRA", size: "32", qty: 6.5, unit: "Doz" }]);
});

test("pending and status follow the returns", () => {
  assert.deepEqual(status(C(), "2026-12-05"), { state: "open", late: false, days_late: 0 });
  assert.deepEqual(status(C(), "2026-12-10"), { state: "open", late: true, days_late: 2 });
  const part = C({ returns: [{ lines: [{ item: "BRA", size: "32", ok: 8, short: 1, damaged: 0 }] }] });
  assert.deepEqual(pending(part).map((l) => l.qty), [1, 5]);
  assert.equal(status(part, "2026-12-05").state, "part");
  const done = C({ returns: [{ lines: [{ item: "BRA", size: "32", ok: 9, short: 0, damaged: 1 }, { item: "BRA", size: "34", ok: 5, short: 0, damaged: 0 }] }] });
  assert.deepEqual(status(done, "2026-12-20"), { state: "done", late: false, days_late: 0 });
  assert.equal(earned(done), 14 * 42);
});

test("readReturn can't take back more than is owed, or lines not on the challan", () => {
  const part = C({ returns: [{ lines: [{ item: "BRA", size: "32", ok: 8, short: 0, damaged: 0 }] }] });
  assert.match(readReturn([{ item: "BRA", size: "32", ok: 3 }], part).error, /only 2 Doz/);
  assert.match(readReturn([{ item: "PANTY", size: "M", ok: 1 }], part).error, /not on this challan/);
  assert.match(readReturn([{ item: "BRA", size: "32", ok: -1 }], part).error, /0 or more/);
  assert.match(readReturn([{ item: "BRA", size: "32", ok: 0 }], part).error, /what came back/);
  assert.deepEqual(readReturn([{ item: "BRA", size: "32", ok: 1, short: 1 }], part).lines,
    [{ item: "BRA", size: "32", ok: 1, short: 1, damaged: 0 }]);
});

test("rateFor prefers the item's own rate, then the all-items one", () => {
  const m = { rates: [{ process: "Stitching", item: "", rate: 40, per: "Doz" }, { process: "stitching ", item: "BRA", rate: 45, per: "Doz" }] };
  assert.equal(rateFor(m, "Stitching", "BRA").rate, 45);
  assert.equal(rateFor(m, "STITCHING", "PANTY").rate, 40);
  assert.equal(rateFor(m, "Pressing", "BRA"), null);
});

test("lotBalance shows where each size is", () => {
  const lot = { item: "BRA", sizes: [{ size: "32", qty: 12 }, { size: "34", qty: 5 }] };
  const part = C({ returns: [{ lines: [{ item: "BRA", size: "32", ok: 8, short: 1, damaged: 0 }] }] });
  assert.deepEqual(lotBalance(lot, [part]), [
    { size: "32", cut: 12, sent: 10, with_makers: 1, back: 8, lost: 1, not_sent: 2 },
    { size: "34", cut: 5, sent: 5, with_makers: 5, back: 0, lost: 0, not_sent: 0 },
  ]);
});
