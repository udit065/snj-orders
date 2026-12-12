// Production from Tally: what each godown (maker) holds.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { godownKind, byUnit } = require("../production");

test("godown names say what kind of place it is", () => {
  assert.equal(godownKind("Cutter-Krishan"), "cutter");
  assert.equal(godownKind("Inhouse-SARVESH"), "in-house stitcher");
  assert.equal(godownKind("Anam Dyeing"), "dyer");
  assert.equal(godownKind("Main Location"), "SNJ");
  assert.equal(godownKind("Pack-SJ"), "SNJ");
  assert.equal(godownKind("JMD Hosiery MGF CO"), "outside");
});

test("totals add up per unit", () => {
  assert.deepEqual(byUnit([{ unit: "Doz", qty: 2.5 }, { unit: "Doz", qty: 1 }, { unit: "Kgs", qty: 3 }]), { Doz: 3.5, Kgs: 3 });
});
