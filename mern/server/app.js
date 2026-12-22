// SNJ Orders website: the dashboard page (../public), its API, and what the bridge sends from Tally.
const crypto = require("crypto");
const path = require("path");
const express = require("express");
const cookieSession = require("cookie-session");
const db = require("./db");
const { bridgeRoutes, bridgeHints } = require("./changes");
const datamap = require("./datamap");
const production = require("./production");
const accounts = require("./accounts");
const dashboard = require("./dashboard");

// Distributor and maker logins from before are kept, but there is no screen for them now.
const OFFICE = new Set(["staff", "office"]);
const TRIES = 8;           // wrong passwords in a row before a login has to wait
const WAIT_MS = 5 * 60e3;

function createApp({ bridgeToken = "", sessionSecret, httpsOnly = false } = {}) {
  const app = express();
  app.set("trust proxy", 1);
  app.use(cookieSession({
    name: "snj", keys: [sessionSecret || crypto.randomBytes(32).toString("hex")],
    maxAge: 12 * 3600 * 1000, secure: httpsOnly, sameSite: "lax", httpOnly: true,
  }));

  // Changes with the password, without giving anything of it away.
  const pwTag = (u) => crypto.createHash("sha256").update(u.pw_hash || "").digest("hex").slice(0, 16);

  // Each request re-reads the login, so a switched-off login or changed permissions apply at once.
  const signedIn = async (req, res, next) => {
    const s = req.session.user;
    const u = s && await db.User.findOne({ username: s.username, active: true }).lean();
    // A new password for an office person signs them out everywhere they were signed in.
    if (!u || !OFFICE.has(u.role) || (u.role === "office" && s.pw !== pwTag(u))) {
      req.session = null;
      return res.status(401).json({ detail: "Please sign in." });
    }
    req.user = { id: u._id, username: u.username, name: u.name || u.username, role: u.role, dash: u.dash };
    next();
  };
  const requireBridge = (req, res, next) => {
    const auth = Buffer.from(req.get("authorization") || "");
    const want = Buffer.from(`Bearer ${bridgeToken}`);
    if (!bridgeToken || auth.length !== want.length || !crypto.timingSafeEqual(auth, want)) {
      return res.status(401).json({ detail: "Bad bridge token" });
    }
    next();
  };

  const wrong = new Map();  // username -> { n, until }
  app.post("/api/login", express.json(), async (req, res) => {
    const username = String(req.body?.username || "").toLowerCase().trim();
    const seen = wrong.get(username);
    if (seen?.until > Date.now()) return res.status(429).json({ detail: "Too many wrong passwords. Try again in a few minutes." });
    const user = await db.authenticate(username, String(req.body?.password || ""));
    if (!user) {
      const n = (seen?.n || 0) + 1;
      if (wrong.size > 10000) wrong.clear();
      wrong.set(username, n >= TRIES ? { n: 0, until: Date.now() + WAIT_MS } : { n });
      return res.status(401).json({ detail: "Wrong username or password." });
    }
    wrong.delete(username);
    if (!OFFICE.has(user.role)) return res.status(403).json({ detail: "This login has no access now. Ask the SNJ office." });
    req.session.user = { username: user.username, ...(user.role === "office" ? { pw: pwTag(user) } : {}) };
    res.json({ ok: true });
  });

  app.post("/api/logout", (req, res) => {
    req.session = null;
    res.json({ ok: true });
  });

  // --- bridge endpoint: same messages as the Python website, so the bridge doesn't change ---
  app.post("/api/sync", requireBridge, express.raw({ type: () => true, limit: "300mb" }), async (req, res) => {
    const data = JSON.parse(req.body.toString("utf8"));  // gzip is undone by express.raw
    // A full copy comes a month at a time: "start_full", then the months, then "complete".
    if (data.start_full) {
      await db.setMeta("full_run", data.run);
    } else if (data.complete) {
      if (data.run === (await db.getMeta("full_run"))) {
        await db.finishFull(data.from, data.to, data.synced_at);
      }
    } else if (data.orders) {
      if (data.full === false) await db.replaceAll(data.orders, data.fulfilments, data.synced_at, data.from, data.to);
      else await db.replaceAll(data.orders, data.fulfilments, data.synced_at);
    }
    res.json({ orders: (data.orders || []).length, fulfilments: (data.fulfilments || []).length,
               has_full: await db.hasFull(), run: await db.getMeta("full_run"), ...(await bridgeHints()) });
  });

  app.use("/api/bridge", bridgeRoutes({ requireBridge }));
  app.use("/api/bridge", accounts.bridgeRoutes({ requireBridge }));
  app.use("/api/bridge", datamap.bridgeRoutes({ requireBridge }));
  app.use("/api/bridge", production.bridgeRoutes({ requireBridge }));
  app.use("/api/bridge", dashboard.bridgeRoutes({ requireBridge }));
  app.use("/api", dashboard.routes({ signedIn }));

  app.use("/api", (req, res) => res.status(404).json({ detail: "Page not found." }));

  // The page itself. Links to the screens this site had before go to the start.
  app.use(express.static(path.join(__dirname, "..", "public")));
  app.get("/{*path}", (req, res) => res.redirect("/"));

  app.use((err, req, res, next) => {  // eslint-disable-line no-unused-vars
    if (!err.expose) console.error(err);
    res.status(err.status || 500).json({ detail: err.expose ? err.message : "Something went wrong." });
  });
  return app;
}

module.exports = { createApp };
