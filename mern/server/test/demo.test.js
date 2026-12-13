const test = require("node:test");
const assert = require("node:assert");
const { plan, DIST_PHONES, MAKER_PHONES } = require("../demo");
const { pending, status, earned } = require("../work");

const today = "2026-12-13";
const suggestions = [
  { name: "Ramesh Cutter", kind: "cutter", inhouse: true, godowns: ["Cutter-Ramesh"], ledgers: [] },
  { name: "Asha Fabricator", kind: "fabricator", inhouse: false, godowns: ["Asha"], ledgers: ["ASHA-(FABRICATOR)"] },
];

test("demo plan uses real Tally names and valid phones", () => {
  const p = plan({ parties: ["A", "B", "C", "D"], suggestions, items: [{ name: "Brief 75", unit: "Doz" }], today });
  assert.deepStrictEqual(p.distributors.map((d) => d.parties), [["A", "B"], ["C", "D"]]);
  assert.deepStrictEqual(p.makers.map((m) => m.name), ["Ramesh Cutter", "Asha Fabricator"]);
  assert.strictEqual(p.makers[1].kind, "fabricator");
  for (const ph of [...DIST_PHONES, ...MAKER_PHONES]) assert.match(ph, /^[6-9]\d{9}$/);
  assert.strictEqual(p.lot.item, "Brief 75");
});

test("demo challans are consistent: returns never exceed what was sent", () => {
  const p = plan({ parties: ["A"], suggestions, items: [], today });
  assert.strictEqual(p.distributors.length, 2);
  const states = p.challans.map((c) => {
    for (const l of pending(c)) assert.ok(l.ok + l.short + l.damaged <= l.sent && l.qty >= 0);
    return status(c, today).state;
  });
  assert.strictEqual(states[0], "done");
  assert.notStrictEqual(states[1], "done");
  assert.strictEqual(earned(p.challans[1]), 600);
});

test("falls back to demo names when Tally has no makers or the name is taken", () => {
  const p = plan({ parties: ["A"], suggestions: [suggestions[0]], takenNames: ["Ramesh Cutter"], items: [], today });
  assert.deepStrictEqual(p.makers.map((m) => m.name), ["Demo cutter", "Demo stitcher"]);
  assert.deepStrictEqual(plan({ parties: [], today }).distributors, []);
});

// ---- Through the API, with a real database
const { before, after, beforeEach } = require("node:test");
const mongoose = require("mongoose");
const request = require("supertest");
const { MongoMemoryServer } = require("mongodb-memory-server");
const db = require("../db");
const { createApp } = require("../app");
const sample = require("./fixtures/sample-sync.json");

let mongo;
let app;
before(async () => {
  mongo = await MongoMemoryServer.create();
  await mongoose.connect(mongo.getUri());
  app = createApp({ bridgeToken: "secret-token", sessionSecret: "test" });
});
after(async () => { await mongoose.disconnect(); await mongo.stop(); });
beforeEach(async () => {
  await mongoose.connection.db.dropDatabase();
  await db.setUser("sidharth", "Sidharth", "password123");
  await db.setUser("othermaker", "Real maker login", "password123");
  const raw = JSON.stringify({ synced_at: "2026-10-26T10:00:00+05:30", full: true, ...sample });
  await request(app).post("/api/sync").set("Authorization", "Bearer secret-token")
    .set("Content-Type", "application/json").send(raw).expect(200);
});

test("staff load demo data, every demo login works, and remove takes it all away", async () => {
  const staff = request.agent(app);
  await staff.post("/api/login").send({ username: "sidharth", password: "password123" }).expect(200);
  assert.strictEqual((await staff.get("/api/demo").expect(200)).body.loaded, false);
  const { Maker } = require("../makers");
  await Maker.create({ name: "Real maker", kind: "cutter" });

  const made = (await staff.post("/api/demo").expect(201)).body;
  assert.match(made.password, /^demo\d{4}$/);
  assert.strictEqual(made.logins.length, 4);
  await staff.post("/api/demo").expect(400);

  const dist = request.agent(app);
  await dist.post("/api/login").send({ username: DIST_PHONES[0], password: made.password }).expect(200);
  const maker = request.agent(app);
  await maker.post("/api/login").send({ username: MAKER_PHONES[1], password: made.password }).expect(200);
  const hisab = (await maker.get("/api/my/hisab").expect(200)).body;
  assert.ok(JSON.stringify(hisab).includes("600"));
  const challans = (await staff.get("/api/challans?show=all").expect(200)).body.challans;
  assert.strictEqual(challans.length, 3);

  assert.strictEqual((await staff.delete("/api/demo").expect(200)).body.removed, true);
  assert.strictEqual((await staff.get("/api/challans?show=all").expect(200)).body.challans.length, 0);
  assert.deepStrictEqual((await Maker.find().lean()).map((m) => m.name), ["Real maker"]);
  assert.ok(await db.User.findOne({ username: "othermaker" }));
  assert.strictEqual(await db.User.findOne({ username: DIST_PHONES[0] }), null);
  await request(app).post("/api/login").send({ username: MAKER_PHONES[1], password: made.password }).expect(401);
});

test("only staff can load demo data", async () => {
  await request(app).post("/api/demo").expect(401);
});
