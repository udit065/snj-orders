// Pure maker logic: no database needed.
const test = require("node:test");
const assert = require("node:assert/strict");
const { cleanName, nameScore, kindOf, displayName, suggest, cleanPhone, readMaker } = require("../makers");

test("cleanName keeps only the person or firm", () => {
  assert.equal(cleanName("Cutter-Krishan"), "krishan");
  assert.equal(cleanName("Inhouse-SARVESH"), "sarvesh");
  assert.equal(cleanName("JMD HOSIERY-(FABRICATOR)"), "jmd hosiery");
  assert.equal(cleanName("M/s. A.K. Press"), "a k press");
});

test("nameScore pairs a godown with its ledger, not with a namesake by chance", () => {
  assert.equal(nameScore("JMD Hosiery", "JMD HOSIERY-(FABRICATOR)"), 3);
  assert.equal(nameScore("Pooja", "Pooja Garments-(FABRICATOR)"), 2);
  assert.equal(nameScore("Rishabh Knits", "Rishabh Enterprises-(JOBWORKER-PRESS)"), 1);
  assert.equal(nameScore("Shiv Hosiery", "Om Hosiery-(FABRICATOR)"), 0);  // only the common word
  assert.equal(nameScore("AK", "AK Traders"), 0);                          // too short to trust
});

test("kindOf trusts the ledger tag over the godown name", () => {
  assert.deepEqual(kindOf({ godown: "Cutter-Krishan" }), { kind: "cutter", inhouse: true });
  assert.deepEqual(kindOf({ godown: "Inhouse-SARVESH" }), { kind: "stitcher", inhouse: true });
  assert.deepEqual(kindOf({ godown: "Anam Dyeing" }), { kind: "dyer", inhouse: false });
  assert.deepEqual(kindOf({ godown: "X", ledger: "X-(JOBWORKER-PRESS)" }), { kind: "presser", inhouse: false });
  assert.deepEqual(kindOf({ ledger: "Y", processes: ["Stitching Charges (GST5%)"] }), { kind: "fabricator", inhouse: false });
  assert.deepEqual(kindOf({ godown: "JMD Hosiery" }), { kind: "fabricator", inhouse: false });
});

test("displayName reads like a person", () => {
  assert.equal(displayName("Cutter-Krishan", ""), "Krishan");
  assert.equal(displayName("", "JMD HOSIERY-(FABRICATOR)"), "JMD HOSIERY");
});

test("suggest pairs godowns with ledgers once, skips SNJ's own and taken ones", () => {
  const out = suggest({
    godowns: ["Main Location", "Cutter-Krishan", "JMD Hosiery", "Pooja", "Taken One"],
    ledgers: [
      { name: "JMD HOSIERY-(FABRICATOR)", processes: ["Stitching Charges"], charges: 4, charged: 1000, paid: 800, paid_how_often: "weekly" },
      { name: "Pooja Garments-(FABRICATOR)", processes: ["Stitching Charges"], charges: 2 },
      { name: "Anam Dyeing-(JOBWORK-DYER)", processes: ["Dyeing Charges"], charges: 1 },
      { name: "Never Billed", processes: [], charges: 0 },
    ],
    makers: [{ godowns: ["Taken One"], ledgers: [] }],
  });
  const by = Object.fromEntries(out.map((s) => [s.name, s]));
  assert.deepEqual(Object.keys(by).sort(), ["Anam Dyeing", "JMD Hosiery", "Krishan", "Pooja"]);
  assert.deepEqual(by["JMD Hosiery"].ledgers, ["JMD HOSIERY-(FABRICATOR)"]);
  assert.equal(by["JMD Hosiery"].sure, "sure");
  assert.equal(by["JMD Hosiery"].paid.how_often, "weekly");
  assert.equal(by.Krishan.sure, "no ledger");
  assert.equal(by.Krishan.kind, "cutter");
  assert.equal(by["Anam Dyeing"].sure, "no godown");
  assert.equal(by["Anam Dyeing"].kind, "dyer");
  assert.equal(out[0].sure, "sure");
});

test("cleanPhone takes Indian mobiles in any spacing", () => {
  assert.equal(cleanPhone("+91 98310 40404"), "9831040404");
  assert.equal(cleanPhone("098310-40404"), "9831040404");
  assert.equal(cleanPhone(""), "");
  assert.equal(cleanPhone("12345"), null);
});

test("readMaker checks name, phone and rates", () => {
  assert.match(readMaker({}).error, /name/);
  assert.match(readMaker({ name: "A", phone: "123" }).error, /10 digits/);
  assert.match(readMaker({ name: "A", rates: [{ rate: "abc" }] }).error, /rate/);
  const { maker } = readMaker({ name: " Krishan ", kind: "nope", godowns: ["G", "G", ""], phone: "9831040404",
    rates: [{ process: "Cutting", rate: "4.5", per: "Pcs" }, { process: "blank", rate: "" }] });
  assert.equal(maker.name, "Krishan");
  assert.equal(maker.kind, "other");
  assert.deepEqual(maker.godowns, ["G"]);
  assert.deepEqual(maker.rates, [{ process: "Cutting", item: "", rate: 4.5, per: "Pcs" }]);
  assert.equal(maker.active, true);
});
