// Production routes: the bridge sends vouchers and openings, staff see what each godown holds.
const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");

// The routes need MongoDB (mongodb-memory-server downloads it from fastdl.mongodb.org).
let mongo, app, db, mongoose, request;
const BRIDGE = { Authorization: "Bearer secret-token" };
before(async () => {
  mongoose = require("mongoose");
  request = require("supertest");
  db = require("../db");
  const { MongoMemoryServer } = require("mongodb-memory-server");
  mongo = await MongoMemoryServer.create();
  await mongoose.connect(mongo.getUri());
  app = require("../app").createApp({ bridgeToken: "secret-token", sessionSecret: "test" });
});
after(async () => { if (mongo) { await mongoose.disconnect(); await mongo.stop(); } });

const V = (guid, date, lines) => ({ guid, date, type: "Job Work-Out", base: "Stock Journal", number: guid, lines });
test("holdings = opening + in - out, per godown", async () => {
  await request(app).post("/api/bridge/openings").set(BRIDGE)
    .send({ from: "2026-04-01", rows: [{ item: "2 WAY BRA", godown: "JMD Hosiery", batch: "32", qty: 5, unit: "Doz" }] }).expect(200);
  await request(app).post("/api/bridge/production").set(BRIDGE).send({ from: "2026-10-01", to: "2026-10-31", vouchers: [
    V("a", "2026-10-02", [{ side: "out", item: "2 WAY BRA", godown: "Cutting", batch: "32", qty: 20, unit: "Doz" },
                          { side: "in", item: "2 WAY BRA", godown: "JMD Hosiery", batch: "32", qty: 20, unit: "Doz" }]),
    V("b", "2026-10-09", [{ side: "out", item: "2 WAY BRA", godown: "JMD Hosiery", batch: "32", qty: 15, unit: "Doz" }]),
  ] }).expect(200);
  await request(app).post("/api/bridge/production").send({ from: "2026-10-01", to: "2026-10-31", vouchers: [] }).expect(401);
  await db.setUser("sidharth", "Sidharth", "password123");
  const staff = request.agent(app);
  await staff.post("/api/login").send({ username: "sidharth", password: "password123" }).expect(200);
  const list = (await staff.get("/api/godowns").expect(200)).body.godowns;
  const jmd = list.find((g) => g.name === "JMD Hosiery");
  assert.deepEqual([jmd.kind, jmd.totals, jmd.last], ["outside", { Doz: 10 }, "2026-10-09"]);
  const one = (await staff.get("/api/godowns/JMD%20Hosiery").expect(200)).body;
  assert.equal(one.rows[0].qty, 10);
  assert.deepEqual(one.recent.map((v) => v.guid), ["b", "a"]);
  // Sending the same month again replaces it, it doesn't add to it.
  await request(app).post("/api/bridge/production").set(BRIDGE).send({ from: "2026-10-01", to: "2026-10-31", vouchers: [] }).expect(200);
  assert.equal((await staff.get("/api/godowns/JMD%20Hosiery").expect(200)).body.rows[0].qty, 5);
});
