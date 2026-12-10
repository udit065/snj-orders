---
name: browser-qa
description: Run the SNJ website and check it in a real browser at phone and desktop size, with screenshots and automatic checks. Use after any UI change and before saying a screen works.
---

# Check the website in a real browser

1. **Start the app.**
   - UI only (no data): `cd mern/client && npx vite --port 5173` (API calls return 502; fine for layout).
   - Full app: the server needs MongoDB. Use `MONGODB_URI` from the environment if set (never print it),
     otherwise start one with mongodb-memory-server:
     `cd mern/server && node -e "require('mongodb-memory-server').MongoMemoryServer.create({instance:{port:27099}}).then(()=>console.log('ready'))" &`
     then `MONGODB_URI=mongodb://127.0.0.1:27099/snj SESSION_SECRET=dev-only STAFF_LOGINS=qa:qa-pass-123 BRIDGE_TOKEN=dev-only PORT=8000 node index.js`.
     Load sample data by POSTing `mern/server/test/fixtures/sample-sync.json` to `/api/sync` with the dev token
     (see `test/api.test.js` for the header). Build the client (`npm run build --prefix mern/client`) if the
     server serves `client/dist`, or run Vite with its proxy.
   - In Claude's cloud, mongodb-memory-server downloads from `fastdl.mongodb.org`; if the network blocks it,
     say so and fall back to the UI-only check. Don't fake data.
2. **Run the checks:** `NODE_PATH=$(npm root -g) node .claude/skills/browser-qa/check.cjs http://localhost:5173 / /orders /portal`
   It saves phone (360 px) and desktop (1280 px) screenshots to `/tmp/browser-qa/` and lists console errors,
   sideways scrolling, tap targets under 40 px, unlabeled fields and images without alt text.
3. **Look at every screenshot yourself** with the Read tool. Check: spacing, alignment, Hindi text fitting,
   numbers in Indian format, empty/loading/error states, nothing that looks like a generic template.
4. **Click through the main flow** with the Playwright MCP tools (`browser_navigate`, `browser_click`,
   `browser_type`, `browser_snapshot`) as the real user would: e.g. a distributor signs in, opens Account,
   downloads the statement.
5. **Report honestly:** what you checked, what you couldn't (and why), and attach the screenshots that
   matter. Screenshots a person will see: take them at `deviceScaleFactor: 2`.
