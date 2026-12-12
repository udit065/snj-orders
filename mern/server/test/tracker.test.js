// Order to dispatch: pure rules, no database.
const test = require("node:test");
const assert = require("node:assert/strict");
const { allocate, supplyFrom, stageOf, materials } = require("../tracker");

const rows = [
  { godown: "Main Location", item: "BRA", batch: "32", qty: 5, unit: "Doz" },
  { godown: "JMD Hosiery", item: "BRA", batch: "32", qty: 4, unit: "Doz" },
  { godown: "Cutter-Krishan", item: "BRA", batch: "32", qty: 3, unit: "Doz" },
  { godown: "Inhouse-SARVESH", item: "BRA", batch: "34", qty: -2, unit: "Doz" },  // negative stock is ignored
];
const L = (id, due, left, size = "32") => ({ id, guid: id, number: id, date: "2026-11-01", item: "BRA", size, left, due });

test("supply splits ready stock from goods with makers", () => {
  const s = supplyFrom(rows);
  assert.equal(s.ready.get("BRA\u000132"), 5);
  assert.deepEqual(s.makers.get("BRA\u000132").map((m) => m.stage), ["with makers", "cutting"]);
  assert.equal(s.makers.has("BRA\u000134"), false);
});

test("earliest due order takes ready stock first, then makers, rest not started", () => {
  const out = allocate([L("late", "2026-12-20", 6), L("early", "2026-12-01", 4), L("other", "", 2, "34")], supplyFrom(rows));
  assert.deepEqual(out.get("early"), { ready: 4, at_makers: 0, where: [], not_started: 0 });
  assert.deepEqual(out.get("late"), { ready: 1, at_makers: 5, not_started: 0,
    where: [{ godown: "JMD Hosiery", stage: "with makers", qty: 4 }, { godown: "Cutter-Krishan", stage: "cutting", qty: 1 }] });
  assert.equal(out.get("other").not_started, 2);
});

test("stageOf names where an order stands", () => {
  assert.equal(stageOf({ left: 5, ready: 5, at_makers: 0, not_started: 0 }), "ready");
  assert.equal(stageOf({ left: 5, ready: 2, at_makers: 3, not_started: 0 }), "at makers");
  assert.equal(stageOf({ left: 5, ready: 0, at_makers: 0, not_started: 5 }), "not started");
  assert.equal(stageOf({ left: 5, ready: 1, at_makers: 0, not_started: 4 }), "part started");
});

test("materials: BOM per quantity, against stock, items without BOM listed", () => {
  const boms = [{ item: "BRA", per_qty: 1, components: [{ item: "Lycra", qty: 2.5, unit: "Kg" }, { item: "Elastic", qty: 10, unit: "Mtr" }] },
                { item: "PANTY", per_qty: 2, components: [{ item: "Lycra", qty: 1, unit: "Kg" }] }];
  const m = materials([{ item: "BRA", qty: 4 }, { item: "PANTY", qty: 6 }, { item: "VEST", qty: 1 }], boms,
    new Map([["Lycra", 8], ["Elastic", 50]]));
  assert.deepEqual(m.rows, [
    { item: "Lycra", unit: "Kg", need: 13, have: 8, short: 5, for_items: 2 },
    { item: "Elastic", unit: "Mtr", need: 40, have: 50, short: 0, for_items: 1 },
  ]);
  assert.deepEqual(m.no_bom, ["VEST"]);
});
