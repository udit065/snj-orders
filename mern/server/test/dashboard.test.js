// The dashboard's tables, built from what the bridge sends, and who may read or change what.
const { test, before, after, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const request = require("supertest");
const { MongoMemoryServer } = require("mongodb-memory-server");
const db = require("../db");
const { createApp } = require("../app");
const { fyOf } = require("../dashboard");

let mongo;
let app;
let staff;
const send = (path, body) => request(app).post(`/api/bridge/${path}`).set("Authorization", "Bearer secret-token").send(body);

before(async () => {
  mongo = await MongoMemoryServer.create();
  await mongoose.connect(mongo.getUri());
});
after(async () => { await mongoose.disconnect(); await mongo.stop(); });

// Made up fresh on every run, so no password is written in the code.
const firstPass = crypto.randomUUID();
const secondPass = crypto.randomUUID();

async function signIn(username, password) {
  const agent = request.agent(app);
  await agent.post("/api/login").send({ username, password }).expect(200);
  return agent;
}
beforeEach(async () => {
  await mongoose.connection.db.dropDatabase();
  app = createApp({ bridgeToken: "secret-token", sessionSecret: "test" });
  await db.setUser("sidharth", "Sidharth", "password123");
  staff = await signIn("sidharth", "password123");
});

const ROW = (date, base, party, dr, cr, number = "1", type = base) => ({ date, type, base, number, party, dr, cr });
async function list(agent = staff) {
  const { docs } = (await agent.get("/api/dash/list/imports").expect(200)).body;
  return Object.fromEntries(docs.map((d) => [`${d.data.kind}${d.data.fy ? ` ${d.data.fy}` : ""}`, { id: d.id, ...d.data }]));
}
async function rows(table, agent = staff) {
  const { docs } = (await agent.get(`/api/dash/rows/${table.id}`).expect(200)).body;
  return docs[0].data.rows.map((r) => JSON.parse(r));
}
const october = (extra = []) => ({ from: "2026-10-01", to: "2026-10-31", rows: [
  ROW("2026-10-14", "Sales", "Agarwal", 5040, 0, "S/1", "GST Sales"), ROW("2026-10-15", "Credit Note", "Agarwal", 0, 40, "C/1", "CN-Local"),
  ROW("2026-10-20", "Receipt", "Agarwal", 0, 3000, "R/1"), ROW("2026-10-21", "Payment", "Cotton Mills", 9000, 0, "P/1"),
  ROW("2026-10-05", "Purchase", "Cotton Mills", 0, 30000, "B/1"), ROW("2026-10-02", "Sales Order", "Agarwal", 4800, 0, "O/1", "SNJ Order"),
  ...extra], items: [{ date: "2026-10-14", party: "Agarwal", item: "BRA 32", unit: "Doz", qty: 4, amount: 4800 }, { date: "2026-10-14", party: "Agarwal", item: "BRA 34", unit: "Doz", qty: 1, amount: 200 }] });

test("financial years run from April to March", () => {
  assert.deepEqual(["2026-04-01", "2027-03-31", "2026-03-31", "1999-12-01"].map(fyOf), ["2026-27", "2026-27", "2025-26", "1999-00"]);
});

test("registers become one table per kind and year, and ids change only with the content", async () => {
  await send("registers", october()).expect(200);
  await send("registers", { from: "2026-01-01", to: "2026-01-31", rows: [ROW("2026-01-10", "Sales", "Agarwal", 100, 0)] }).expect(200);
  const t = await list();
  assert.deepEqual(Object.keys(t).sort(), ["daybook 2026-27", "payment 2026-27", "purchase 2026-27", "receipt 2026-27", "sales 2025-26", "sales 2026-27", "stkparty 2026-27", "stock 2026-27"]);
  assert.deepEqual(await rows(t["sales 2026-27"]), [["2026-10-14", "Agarwal", "GST Sales", "S/1", 5040, ""], ["2026-10-15", "Agarwal", "Credit Note", "C/1", "", 40]]);
  assert.equal((await rows(t["daybook 2026-27"]))[0][2], "Sales Order");  // whatever SNJ calls it

  const rev = (await staff.get("/api/dash/rev")).body.rev;
  assert.equal((await send("registers", october()).expect(200)).body.changed, false);
  assert.equal((await staff.get("/api/dash/rev")).body.rev, rev);
  await send("registers", october([ROW("2026-10-22", "Receipt", "Agarwal", 0, 5, "R/2")])).expect(200);
  const u = await list();
  assert.notEqual((await staff.get("/api/dash/rev")).body.rev, rev);
  assert.notEqual(u["receipt 2026-27"].id, t["receipt 2026-27"].id);
  assert.equal(u["sales 2026-27"].id, t["sales 2026-27"].id);
  await rows(t["receipt 2026-27"]);  // a page that is still opening the table before gets it
});

test("an empty read never blanks the registers, and the bridge needs its token", async () => {
  await send("registers", october()).expect(200);
  await send("registers", { from: "2026-10-01", to: "2026-10-31", rows: [] }).expect(400);
  await request(app).post("/api/bridge/registers").send(october()).expect(401);
  assert.equal(await db.RegRow.countDocuments(), 6);
});

test("days the bridge hasn't sent registers for come from the customers' accounts", async () => {
  await send("accounts", { from: "2026-10-01", to: "2026-10-31", entries: [
    { guid: "a", date: "2026-10-03", number: "S/0", voucher_type: "Sales", base: "Sales", party: "Agarwal", amount: 700, lines: [{ item: "BRA 32", qty: 1, unit: "Doz", amount: 700 }] },
    { guid: "b", date: "2026-10-14", number: "S/1", voucher_type: "Sales", base: "Sales", party: "Agarwal", amount: 5040 },
    { guid: "c", date: "2026-10-04", number: "J/1", voucher_type: "Journal", base: "Journal", party: "Agarwal", amount: 9 }] }).expect(200);
  await send("registers", october()).expect(200);
  const t = await list();
  assert.deepEqual((await rows(t["sales 2026-27"])).map((r) => [r[0], r[4]]), [["2026-10-03", 700], ["2026-10-14", 5040], ["2026-10-15", ""]]);
});

test("item sales follow Tally's stock groups, finished goods on top", async () => {
  await send("survey", { items: [{ name: "BRA 32", group: "Sport Bra" }, { name: "BRA 34", group: "Sport Bra" }], godowns: [], creditors: [], voucher_types: [],
    stock_groups: [{ name: "Sport Bra", parent: "Finished Goods" }, { name: "Finished Goods", parent: "All Stock" }, { name: "All Stock", parent: "" }] }).expect(200);
  await send("registers", october()).expect(200);
  assert.deepEqual(await rows((await list())["stock 2026-27"]), [["Finished Goods", "", 5000, 0, "group"], ["Sport Bra", "", 5000, 1, "group"],
    ["BRA 32", "4 Doz", 4800, 2, ""], ["BRA 34", "1 Doz", 200, 2, ""]]);
});

test("party-wise sales of each stock group, for people with Other Reports ticked", async () => {
  await send("survey", { items: [{ name: "BRA 32", group: "Sport Bra" }, { name: "PANTY M", group: "Panty" }, { name: "Elastic", group: "Raw Material" }], godowns: [], creditors: [],
    voucher_types: [], stock_groups: [{ name: "Sport Bra", parent: "Bra" }, { name: "Bra", parent: "Finished Goods" }, { name: "Panty", parent: "Finished Goods" }, { name: "Finished Goods", parent: "" }] }).expect(200);
  const sold = (party, item, qty, amount, unit = "Doz") => ({ date: "2026-10-14", party, item, unit, qty, amount });
  await send("registers", { ...october(), items: [sold("Agarwal", "BRA 32", 4, 4800), sold("Mehta", "BRA 32", 2, 2500), { ...sold("Agarwal", "BRA 32", -1, -1200), date: "2026-10-20" },
    sold("Agarwal", "PANTY M", 1, 600), sold("Mehta", "PANTY M", 6, 300, "Pcs"), sold("Mehta", "Elastic", 9, 90)] }).expect(200);
  await staff.post("/api/dash/users").send({ user: { label: "O", login: "other", password: firstPass, perms: { other: true } } }).expect(200);
  const agent = await signIn("other", firstPass);
  const { docs } = (await agent.get("/api/dash/list/imports").expect(200)).body;
  const got = {};
  for (const { id, data: d } of docs) got[d.grp] = [d.kind, d.fy, d.unit, d.qty, d.amt, await rows({ id }, agent)];
  assert.deepEqual(got, { Bra: ["stkparty", "2026-27", "Doz", 5, 6100, [["Agarwal", 3, 3600], ["Mehta", 2, 2500]]],
    Panty: ["stkparty", "2026-27", "", 0, 900, [["Agarwal", null, 600], ["Mehta", null, 300]]] });  // dozens and pieces don't add up
});

test("each party's outstanding adds up to its balance in Tally, credits and advances included", async () => {
  await send("ledgers", { ledgers: [{ name: "Agarwal", group: "AGENT RAVI", kind: "customer", state: "Bihar", mobile: "9876543210" },
    { name: "Mehta", group: "Sundry Debtors", kind: "customer" }, { name: "Cotton Mills", group: "Sundry Creditors", kind: "supplier" }] }).expect(200);
  await send("balances", { as_of: "2026-10-26", bills_source: "tally", parties: [{ name: "Agarwal", closing: 9000 }, { name: "Mehta", closing: -500 }],
    bills: [{ party: "Agarwal", ref: "S/1", date: "2026-10-14", amount: 12000 }] }).expect(200);
  await send("payables", { suppliers: [{ name: "Cotton Mills", closing: 21000 }],
    bills: [{ party: "Cotton Mills", ref: "B/1", date: "2026-10-05", amount: -30000 }, { party: "Agarwal", ref: "ADV", date: "2026-10-16", amount: -1000 }] }).expect(200);
  const t = await list();
  assert.equal(t.outstanding.at, "2026-10-26");
  const net = (rs) => rs.reduce((m, r) => ({ ...m, [r[2]]: (m[r[2]] || 0) + r[6] }), {});
  const out = await rows(t.outstanding);
  assert.deepEqual(net(out), { Agarwal: 9000, Mehta: -500 });
  assert.deepEqual(out.filter((r) => r[2] === "Agarwal").map((r) => [r[1], r[3], r[6]]),
    [["S/1", "AGENT RAVI", 12000], ["ADV", "AGENT RAVI", -1000], ["On Account", "AGENT RAVI", -2000]]);
  assert.deepEqual((await rows(t.payables)).map((r) => [r[1], r[6]]), [["B/1", 30000], ["On Account", -9000]]);
  assert.deepEqual(await rows(t.contacts), [["Agarwal", "", "9876543210", "", "", "", ""]]);
});

test("office people see only the pages ticked for them", async () => {
  await send("registers", october()).expect(200);
  const add = (who, user, code = 200) => who.post("/api/dash/users").send({ user: { label: "Asha", login: " Asha  Rani", email: "Asha@snj.in", password: firstPass, ...user } }).expect(code);
  await add(staff, { perms: {} }, 400);
  await add(staff, { password: "short", perms: { comparison: true } }, 400);
  const { id } = (await add(staff, { perms: { comparison: true } })).body;
  await add(staff, { email: "", perms: { insight: true } }, 400);  // the username is taken
  await add(staff, { login: "asha2", perms: { insight: true } }, 400);  // the email is taken
  await add(staff, { login: "asha@snj.in", email: "", perms: { insight: true } }, 400);  // it is someone's email
  await signIn("ASHA RANI", firstPass);
  const asha = await signIn("asha@snj.in", firstPass);
  assert.deepEqual(Object.keys(await list(asha)), ["stock 2026-27"]);
  await asha.get(`/api/dash/rows/${(await list())["sales 2026-27"].id}`).expect(403);
  await asha.get("/api/dash/list/followups").expect(403);
  await add(asha, { login: "b", email: "", perms: { insight: true } }, 403);
  assert.deepEqual((await asha.get("/api/dash/list/users")).body.docs.map((d) => [d.data.login, d.data.email]), [["asha rani", "asha@snj.in"]]);

  // An admin manages users, but not other admins.
  const { id: boss } = (await add(staff, { label: "Boss", login: "boss", email: "", role: "admin" })).body;
  const admin = await signIn("boss", firstPass);
  await add(admin, { login: "c1", email: "", role: "admin" }, 403);
  await admin.delete(`/api/dash/users/${boss}`).expect(403);
  // A new password signs the person out everywhere.
  await admin.post("/api/dash/users").send({ id, user: { label: "Asha", login: "asha rani", email: "asha@snj.in", password: secondPass, perms: { payments: true } } }).expect(200);
  await asha.get("/api/dash/me").expect(401);
  await admin.delete(`/api/dash/users/${id}`).expect(200);
  await request(app).post("/api/login").send({ username: "asha@snj.in", password: secondPass }).expect(401);
});

test("follow-ups are saved, merged and removed, and need the follow-up tick", async () => {
  const path = "followups/agarwal hosiery";
  const read = async () => (await staff.get("/api/dash/doc").query({ path })).body;
  await staff.post("/api/dash/doc").send({ path, data: { p: "Agarwal", status: "called", log: [{ at: 1, "a.b": "$x" }] } }).expect(200);
  await staff.post("/api/dash/doc").send({ path, data: { next: "2026-11-01" }, merge: true }).expect(200);
  assert.deepEqual((await read()).data, { p: "Agarwal", status: "called", log: [{ at: 1, "a.b": "$x" }], next: "2026-11-01" });
  await staff.post("/api/dash/doc").send({ path: "imports/x", data: { kind: "sales" } }).expect(404);
  await staff.post("/api/dash/doc").send({ path: "config/owner", data: { uid: "x" } }).expect(404);
  await staff.post("/api/dash/users").send({ user: { label: "V", login: "viewer", password: firstPass, perms: { payments: true } } }).expect(200);
  const viewer = await signIn("viewer", firstPass);
  assert.equal((await viewer.get("/api/dash/list/followups").expect(200)).body.docs.length, 1);
  await viewer.post("/api/dash/doc").send({ path, data: {} }).expect(403);
  await viewer.delete("/api/dash/doc").query({ path }).expect(403);
  await staff.delete("/api/dash/doc").query({ path }).expect(200);
  assert.equal((await read()).exists, false);
  await request(app).get("/api/dash/list/followups").expect(401);
});
