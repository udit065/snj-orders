// End-to-end tests of the API with a throwaway MongoDB. The sample is what the Python
// bridge reads from tests/fake_tally.py (regenerate with mern/server/test/make-sample.py).
// Without internet access to MongoDB's downloads, point MONGOMS_SYSTEM_BINARY at a mongod.
const { test, before, after, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const zlib = require("zlib");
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
  await db.Order.syncIndexes();
  app = createApp({ bridgeToken: "secret-token", sessionSecret: "test" });
});

after(async () => {
  await mongoose.disconnect();
  await mongo.stop();
});

beforeEach(async () => {
  await mongoose.connection.db.dropDatabase();
  await db.Order.syncIndexes();
  await db.setUser("ramesh", "Ramesh Kumar", "password123");
});

function sync(body, { gzip = true, token = "secret-token" } = {}) {
  const raw = Buffer.from(JSON.stringify({ synced_at: "2026-10-17T10:42:00+05:30", ...body }));
  const r = request(app).post("/api/sync").set("Authorization", `Bearer ${token}`)
    .set("Content-Type", "application/json").serialize((x) => x);  // send the bytes as they are
  return gzip ? r.set("Content-Encoding", "gzip").send(zlib.gzipSync(raw)) : r.send(raw);
}

async function signIn() {
  const agent = request.agent(app);
  await agent.post("/api/login").send({ username: "Ramesh", password: "password123" }).expect(200);
  return agent;
}

test("bridge token is required", async () => {
  await sync({}, { token: "wrong" }).expect(401);
});

test("a quick sync replaces only its own days", async () => {
  await sync({ full: true, ...sample });
  const withoutMehta = sample.orders.filter((o) => o.number !== "SO/26-27/0420");
  const r = await sync({ full: false, from: "2026-10-14", to: "2026-10-16", orders: withoutMehta.filter(
    (o) => o.date >= "2026-10-14" && o.date <= "2026-10-16"), fulfilments: sample.fulfilments.filter(
    (f) => f.date >= "2026-10-14" && f.date <= "2026-10-16") }, { gzip: false });
  assert.equal(r.body.has_full, true);
  const parties = await db.Order.distinct("party", { kind: "sales" });
  assert.ok(!parties.includes("Mehta & Sons") && parties.includes("Agarwal Hosiery"));
});

test("a full copy arrives month by month and only counts once complete", async () => {
  let r = await sync({ start_full: true, run: "run-1" });
  assert.deepEqual(r.body, { orders: 0, fulfilments: 0, has_full: false, run: "run-1",
                            masters_stale: true, changes_waiting: 0 });
  await db.Order.create({ guid: "old", kind: "sales", number: "OLD/1", date: "2025-01-01", party: "Gone", lines: [] });
  await sync({ full: false, from: "2026-09-01", to: "2026-11-30", ...sample });
  r = await sync({ complete: true, run: "stale-run", from: "2026-06-01", to: "2026-12-31" });
  assert.equal(r.body.has_full, false);  // a complete for another run is ignored
  r = await sync({ complete: true, run: "run-1", from: "2026-06-01", to: "2026-12-31" });
  assert.equal(r.body.has_full, true);
  assert.equal(await db.Order.countDocuments({ guid: "old" }), 0);  // outside the period: dropped
  assert.equal(await db.Order.countDocuments(), 4);
});

test("signing out ends the session", async () => {
  const agent = await signIn();
  await agent.get("/api/dash/me").expect(200);
  await agent.post("/api/logout").expect(200);
  await agent.get("/api/dash/me").expect(401);
});

test("logins from the screens that are gone can't get in, and wrong passwords make a login wait", async () => {
  await db.User.create({ username: "9831040404", role: "distributor", parties: ["Agarwal Hosiery"], pw_hash: db.hashPassword("dist-pass") });
  const post = (username, password) => request(app).post("/api/login").send({ username, password });
  assert.match((await post("9831040404", "dist-pass").expect(403)).body.detail, /no access/);
  for (let i = 0; i < 8; i++) await post("ramesh", "nope").expect(401);
  await post("ramesh", "password123").expect(429);
});

test("an old link goes to the dashboard", async () => {
  assert.equal((await request(app).get("/tracker").expect(302)).headers.location, "/");
  assert.match((await request(app).get("/").expect(200)).text, /SNJ Orders/);
  await request(app).get("/api/orders/sales").expect(404);
});

test("the survey is kept when a busy Tally answers with no items", async () => {
  const survey = require("./fixtures/survey.json");
  const post = (b) => request(app).post("/api/bridge/survey").set("Authorization", "Bearer secret-token").send(b);
  await post(survey).expect(200);
  await post({ ...survey, items: [] }).expect(409);
});
