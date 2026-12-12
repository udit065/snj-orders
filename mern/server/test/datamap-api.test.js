// The data map routes: the bridge sends its survey of Tally, staff read it.
const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const SURVEY = require("./fixtures/survey.json");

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

test("bridge sends the survey; staff see it with sizes from orders; distributors don't", async () => {
  await request(app).post("/api/bridge/survey").send(SURVEY).expect(401);
  await request(app).post("/api/bridge/survey").set(BRIDGE).send({ items: [] }).expect(400);
  await request(app).post("/api/bridge/survey").set(BRIDGE).send(SURVEY).expect(200);
  // An empty answer from a busy Tally doesn't replace the good survey.
  await request(app).post("/api/bridge/survey").set(BRIDGE).send({ ...SURVEY, items: [], company: "X" }).expect(409);
  await db.Order.create({ guid: "g1", kind: "sales", number: "SO/1", date: "2026-12-01", party: "Agarwal Hosiery",
                          lines: [{ item: "001 SPORT BRA", size: "32", qty: 1 }, { item: "001 SPORT BRA", size: "28", qty: 2 }] });
  await db.setUser("sidharth", "Sidharth", "password123");
  const staff = request.agent(app);
  await staff.post("/api/login").send({ username: "sidharth", password: "password123" }).expect(200);
  const d = (await staff.get("/api/data-map").expect(200)).body;
  assert.equal(d.survey.company, "Test");
  assert.deepEqual(d.sizes, [{ item: "001 SPORT BRA", sizes: ["28", "32"], lines: 2 }]);
  assert.equal(d.decisions.job_work, "app");
  await request(app).get("/api/data-map").expect(401);
});
